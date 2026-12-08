import { mergePrefsForPush, prefsToApply, type LocalPref } from '@wells/offline';
import { supabase } from './api';
import { db, settingsChanged } from './db';

/**
 * Settings that follow a person between their devices: the journeys they are on and the wells they pinned. Tapestry keeps everything
 * else on the device. They travel in the person's own row of `user_preferences` (the same table, and the same newest-change-wins
 * rules, that Earshelf uses), so no new table is needed and "delete my content" already clears it.
 * Everything is best effort: offline, nothing is lost, it is simply tried again the next time the app opens, comes back online or is brought to the front.
 */
export const SYNCED_SETTINGS = ['journeys', 'pinnedWells', 'reminderPrefs'] as const;
const PRODUCT = 'tapestry';
let running = false, timer: ReturnType<typeof setTimeout> | null = null;

async function localPrefs(): Promise<Map<string, LocalPref>> {
  const m = new Map<string, LocalPref>();
  for (const k of SYNCED_SETTINGS) { const r = await db.settings.get(k); if (r) m.set(k, { value: r.value, updatedAt: r.updatedAt }); }
  return m;
}

export async function syncPrefs(): Promise<void> {
  if (!supabase || running || !navigator.onLine) return;
  running = true;
  try {
    const { data } = await supabase.auth.getSession();
    const uid = data.session?.user.id;
    if (!uid) return;
    const cloud = await supabase.from('user_preferences').select('prefs').eq('user_id', uid).eq('product', PRODUCT).maybeSingle();
    if (cloud.error) return;
    const cloudPrefs = (cloud.data?.prefs as Record<string, unknown> | null | undefined) ?? null;
    // Take what is newer from the cloud (checked against the device right now, so a change made while loading is never undone).
    for (const a of prefsToApply(SYNCED_SETTINGS, await localPrefs(), cloudPrefs)) await db.settings.put({ key: a.key, value: a.value, updatedAt: a.updatedAt });
    // Send what is newer on this device.
    const merged = mergePrefsForPush(SYNCED_SETTINGS, await localPrefs(), cloudPrefs);
    if (JSON.stringify(merged) !== JSON.stringify(cloudPrefs ?? {})) await supabase.from('user_preferences').upsert({ user_id: uid, product: PRODUCT, prefs: merged }, { onConflict: 'user_id,product' });
  } catch { /* offline or not signed in: tried again later */ }
  finally { running = false; }
}

/** Starts syncing. Call once, when the app starts. */
export function startPrefsSync(): () => void {
  settingsChanged.run = (key) => { if ((SYNCED_SETTINGS as readonly string[]).includes(key)) { if (timer) clearTimeout(timer); timer = setTimeout(() => void syncPrefs(), 2500); } };
  const again = () => void syncPrefs();
  const visible = () => { if (document.visibilityState === 'visible') again(); };
  window.addEventListener('online', again);
  document.addEventListener('visibilitychange', visible);
  const auth = supabase?.auth.onAuthStateChange((_e, session) => { if (session) again(); });
  again();
  return () => { window.removeEventListener('online', again); document.removeEventListener('visibilitychange', visible); auth?.data.subscription.unsubscribe(); settingsChanged.run = () => {}; if (timer) clearTimeout(timer); };
}
