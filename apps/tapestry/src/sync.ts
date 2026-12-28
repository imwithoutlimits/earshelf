import { mergePrefsForPush, prefsToApply, type LocalPref } from '@wells/offline';
import { sessionUserId } from './api';
import { dataApiGet, dataApiPut } from './dataApi';
import { db, settingsChanged } from './db';
import { syncNotes } from './notesSync';
import { syncLibrary } from './librarySync';
import { pullActivity } from './activity';

/**
 * Settings that follow a person between their devices: the journeys they are on, the wells they pinned, their note folders, well colours and playlist choices. WellGems keeps everything
 * else on the device. They travel in the person's own row of `user_preferences` (the same table, and the same newest-change-wins
 * rules, that Earshelf uses), so no new table is needed and "delete my content" already clears it.
 * Everything is best effort: offline, nothing is lost, it is simply tried again the next time the app opens, comes back online or is brought to the front.
 */
export const SYNCED_SETTINGS = ['journeys', 'pinnedWells', 'reminderPrefs', 'noteFolders', 'wellSkins', 'playlistStarters', 'hiddenStarters', 'playlistOrder', 'wellNames'] as const;
let running = false, timer: ReturnType<typeof setTimeout> | null = null;

async function localPrefs(): Promise<Map<string, LocalPref>> {
  const m = new Map<string, LocalPref>();
  for (const k of SYNCED_SETTINGS) { const r = await db.settings.get(k); if (r) m.set(k, { value: r.value, updatedAt: r.updatedAt }); }
  return m;
}

export async function syncPrefs(): Promise<void> {
  if (running || !navigator.onLine) return;
  running = true;
  try {
    // Better Auth returns { session, user } side by side; session.user does not exist,
    // so reading the id from there silently disabled every sync below.
    if (!(await sessionUserId())) return;
    try { await syncPrefsSettings(); } catch { /* settings failed: notes/library/activity below must still sync */ }
    // Separate, so a settings or notes problem never stops the rest from syncing.
    await syncNotes().catch(() => {});
    // Wells, passages, bookmarks, highlights, memorisation and progress follow the same way.
    await syncLibrary().catch(() => {});
    // Thread/XP/listening totals come back too, so a fresh install does not start at zero.
    await pullActivity().catch(() => {});
  } catch { /* offline or not signed in: tried again later */ }
  finally { running = false; }
}

async function syncPrefsSettings(): Promise<void> {
    const { prefs: cloudPrefsRaw } = await dataApiGet<{ prefs: Record<string, unknown> | null }>('/v1/preferences');
    const cloudPrefs = cloudPrefsRaw ?? null;
    // Take what is newer from the cloud (checked against the device right now, so a change made while loading is never undone).
    for (const a of prefsToApply(SYNCED_SETTINGS, await localPrefs(), cloudPrefs)) await db.settings.put({ key: a.key, value: a.value, updatedAt: a.updatedAt });
    const names = (await db.settings.get('wellNames'))?.value as Record<string, string> | undefined;
    if (names) for (const [id, name] of Object.entries(names)) { const w = await db.wells.get(id); if (w && !w.deleted && w.name !== name) await db.wells.update(id, { name, updatedAt: Date.now() }); }
    // Send what is newer on this device.
    const merged = mergePrefsForPush(SYNCED_SETTINGS, await localPrefs(), cloudPrefs);
    if (JSON.stringify(merged) !== JSON.stringify(cloudPrefs ?? {})) await dataApiPut('/v1/preferences', { prefs: merged });
}

/** Starts syncing. Call once, when the app starts. */
export function startPrefsSync(): () => void {
  settingsChanged.run = (key) => { if ((SYNCED_SETTINGS as readonly string[]).includes(key)) { if (timer) clearTimeout(timer); timer = setTimeout(() => void syncPrefs(), 2500); } };
  const again = () => void syncPrefs();
  const visible = () => { if (document.visibilityState === 'visible') again(); };
  window.addEventListener('online', again);
  document.addEventListener('visibilitychange', visible);
  const authPoll = window.setInterval(again, 30_000);
  again();
  return () => { window.removeEventListener('online', again); document.removeEventListener('visibilitychange', visible); window.clearInterval(authPoll); settingsChanged.run = () => {}; if (timer) clearTimeout(timer); };
}
