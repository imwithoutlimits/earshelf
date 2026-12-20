#!/usr/bin/env node
/**
 * Merged-manifest permission audit for the Finishora Android spike.
 * Usage: node scripts/check-android-permissions.mjs <merged-AndroidManifest.xml>
 * Fails (exit 1) on any permission not in the allowlist below, so a library
 * upgrade can never silently widen what the shell asks for. Keep in sync
 * with docs/android-spike/PERMISSIONS.md.
 */
import { readFileSync } from 'node:fs';

const ALLOWLIST = new Map([
  ['android.permission.INTERNET', 'WebView + Capacitor runtime (declared)'],
  ['android.permission.POST_NOTIFICATIONS', 'Media3 media notification, runtime at first play (declared)'],
  ['android.permission.WAKE_LOCK', 'PlaybackService long screen-off TTS (declared)'],
  ['android.permission.FOREGROUND_SERVICE', 'PlaybackService (declared)'],
  ['android.permission.FOREGROUND_SERVICE_MEDIA_PLAYBACK', 'PlaybackService typed FGS (declared)'],
  ['android.permission.RECORD_AUDIO', 'en-NG SpeechRecognizer probe only (declared)'],
  ['android.permission.ACCESS_NETWORK_STATE', 'Media3 ExoPlayer network-state checks (merged from media3-common/exoplayer)'],
  // Signature-level, app-defined by AndroidX Core for dynamic receivers; not user-facing.
  ['app.wellsapps.finishora.spike.DYNAMIC_RECEIVER_NOT_EXPORTED_PERMISSION', 'AndroidX Core dynamic-receiver guard (merged, signature-level)'],
]);

const path = process.argv[2];
if (!path) {
  console.error('usage: check-android-permissions.mjs <merged-AndroidManifest.xml>');
  process.exit(2);
}
const xml = readFileSync(path, 'utf8');
const found = [...xml.matchAll(/<uses-permission[^>]*android:name="([^"]+)"/g)].map((m) => m[1]);
const unique = [...new Set(found)].sort();
let failed = false;
console.log(`Merged-manifest permissions (${unique.length}):`);
for (const permission of unique) {
  const owner = ALLOWLIST.get(permission);
  console.log(`  ${owner ? 'OK  ' : 'FAIL'} ${permission}${owner ? ` — ${owner}` : ' — NOT ALLOWLISTED'}`);
  if (!owner) failed = true;
}
const missing = [...ALLOWLIST.keys()].filter(
  (p) => !p.endsWith('DYNAMIC_RECEIVER_NOT_EXPORTED_PERMISSION') && !unique.includes(p),
);
for (const permission of missing) console.log(`  note: allowlisted but absent: ${permission}`);
if (failed) {
  console.error('Permission audit FAILED: update the manifest/PERMISSIONS.md or remove the dependency.');
  process.exit(1);
}
console.log('Permission audit passed.');
