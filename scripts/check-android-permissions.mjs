#!/usr/bin/env node
/**
 * Merged-manifest permission audit for the Android spikes.
 * Usage: node scripts/check-android-permissions.mjs <merged-AndroidManifest.xml>
 *
 * The application id is read from the merged manifest's `package` attribute and
 * must have an entry in ALLOWLIST below; the audit then fails (exit 1) on any
 * permission not listed for that app, so a library upgrade can never silently
 * widen what a shell asks for. Keep each app's list in sync with its
 * docs/android-spike[-wellgems]/PERMISSIONS.md.
 *
 * Apps: app.wellsapps.wellgems.spike (WellGems spike) and
 *       app.wellsapps.finishora.spike (Finishora spike).
 */
import { readFileSync } from 'node:fs';

/** Entries every Media3-based shell gets merged in from its libraries. */
const MERGED = [
  // Media3 ExoPlayer network-state checks (merged from media3-common/exoplayer).
  ['android.permission.ACCESS_NETWORK_STATE', 'Media3 ExoPlayer network-state checks (merged from media3-common/exoplayer)'],
];

const ALLOWLIST = {
  'app.wellsapps.wellgems.spike': new Map([
    ['android.permission.INTERNET', 'WebView + Capacitor runtime (declared)'],
    ['android.permission.POST_NOTIFICATIONS', 'Media3 media notification, runtime at first play (declared)'],
    ['android.permission.WAKE_LOCK', 'PlaybackService long screen-off device voice (declared)'],
    ['android.permission.FOREGROUND_SERVICE', 'PlaybackService (declared)'],
    ['android.permission.FOREGROUND_SERVICE_MEDIA_PLAYBACK', 'PlaybackService typed FGS (declared)'],
    ...MERGED,
    // Signature-level, app-defined by AndroidX Core for dynamic receivers; not user-facing.
    ['app.wellsapps.wellgems.spike.DYNAMIC_RECEIVER_NOT_EXPORTED_PERMISSION', 'AndroidX Core dynamic-receiver guard (merged, signature-level)'],
  ]),
  'app.wellsapps.finishora.spike': new Map([
    ['android.permission.INTERNET', 'WebView + Capacitor runtime (declared)'],
    ['android.permission.POST_NOTIFICATIONS', 'Media3 media notification, runtime at first play (declared)'],
    ['android.permission.WAKE_LOCK', 'PlaybackService long screen-off TTS (declared)'],
    ['android.permission.FOREGROUND_SERVICE', 'PlaybackService (declared)'],
    ['android.permission.FOREGROUND_SERVICE_MEDIA_PLAYBACK', 'PlaybackService typed FGS (declared)'],
    ['android.permission.RECORD_AUDIO', 'en-NG SpeechRecognizer probe only (declared)'],
    ...MERGED,
    ['app.wellsapps.finishora.spike.DYNAMIC_RECEIVER_NOT_EXPORTED_PERMISSION', 'AndroidX Core dynamic-receiver guard (merged, signature-level)'],
  ]),
};

const path = process.argv[2];
if (!path) {
  console.error('usage: check-android-permissions.mjs <merged-AndroidManifest.xml>');
  process.exit(2);
}
const xml = readFileSync(path, 'utf8');
const pkg = xml.match(/\bpackage="([^"]+)"/)?.[1];
const allowlist = pkg ? ALLOWLIST[pkg] : undefined;
if (!allowlist) {
  console.error(`Permission audit FAILED: unknown application id "${pkg ?? ''}" — add its allowlist to scripts/check-android-permissions.mjs.`);
  process.exit(1);
}
const found = [...xml.matchAll(/<uses-permission[^>]*android:name="([^"]+)"/g)].map((m) => m[1]);
const unique = [...new Set(found)].sort();
let failed = false;
console.log(`Merged-manifest permissions for ${pkg} (${unique.length}):`);
for (const permission of unique) {
  const owner = allowlist.get(permission);
  console.log(`  ${owner ? 'OK  ' : 'FAIL'} ${permission}${owner ? ` — ${owner}` : ' — NOT ALLOWLISTED'}`);
  if (!owner) failed = true;
}
const missing = [...allowlist.keys()].filter(
  (p) => !p.endsWith('DYNAMIC_RECEIVER_NOT_EXPORTED_PERMISSION') && !unique.includes(p),
);
for (const permission of missing) console.log(`  note: allowlisted but absent: ${permission}`);
if (failed) {
  console.error('Permission audit FAILED: update the manifest/PERMISSIONS.md or remove the dependency.');
  process.exit(1);
}
console.log('Permission audit passed.');
