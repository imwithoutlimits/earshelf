# AUTH-MAP — Better Auth in the Finishora Android shell

Status: spike mapping on `spike/android-finishora-cap9`. Draft only; no
production Worker, allowlist, or deployment change is made by this branch.

## 1. The existing model (unchanged)

- Better Auth runs on the earshelf-api Worker. The web client
  (`packages/auth/src/client.ts`) uses the server `bearer()` plugin: sign-in
  responses carry the session token in the `set-auth-token` header, the
  client persists it in `localStorage["better-auth-bearer-token"]`, and API
  calls send `Authorization: Bearer <token>` (shared helper
  `getAuthBearerToken` in `packages/shared/src/authClient.ts` reads the same
  key first, then falls back to `getSession()`).
- No new token architecture is introduced for Android. Same token, same
  server, same expiry/rotation semantics.

## 2. What the shell changes (SP-AUTH-4 fix)

WebView `localStorage` lives in `app_webview/` and is backup-exposed, so in
the shell ONLY (`apps/earshelf/src/native/nativeAuth.ts`):

1. **In-memory injection.** A storage guard diverts reads/writes of the one
   bearer key: writes go to memory + the Keystore-backed secure store
   (`FinishoraNative` plugin, AES-256-GCM, key in AndroidKeyStore,
   ciphertext in `files/secure-store.json`); reads are served from memory.
   Better Auth and the shared helpers keep working unchanged, and the token
   **never reaches localStorage in the shell** — including on rotation,
   because every `set-auth-token` write is diverted the same way.
2. **Boot restore.** `installNativeShell()` (main.tsx, before first render)
   restores the token from the secure store into memory. A legacy
   localStorage copy (pre-fix builds) is migrated into the secure store and
   deleted, never written back.
3. **API path.** `api.ts` prefers the in-memory token, mirrors every token it
   uses into the secure store (deduped; rotation re-mirrors), and sign-out
   clears memory + secure store + any localStorage residue.
4. **Backup.** `backup_rules.xml` (API 26-30) and `data_extraction_rules.xml`
   (API 31+, cloud + device transfer) exclude `secure-store.json`,
   `spike-shares/`, and the whole `app_webview/` tree. The AndroidKeyStore
   key is not backupable at all, so even a restored ciphertext is useless.
   Consequence, stated honestly: the on-device library (IndexedDB) is not
   device-backed-up either; account sync / export is the guarantee, and a
   restored device signs in again.

On the plain web build all of this is a no-op; localStorage behaviour is
byte-for-byte what it was.

## 3. The deliberate origin block (expected failure, D7)

The shell's WebView origin is `https://localhost` (Capacitor https scheme).
Production Worker `trustedOrigins`/CORS do **not** include it, and this spike
must not change production allowlists. Authenticated calls from the shell
therefore fail against production until the post-go change:

- **AUTH-P0 (post-go, one line, Abayomi-approved only):** add
  `"https://localhost"` to the Worker `trustedOrigins` (and CORS origins if
  separate). Until then, auth round-trip evidence comes from a preview/
  staging Worker with the origin added there, or is recorded as the expected
  D7 failure. A surprise success against production would be a red flag, not
  a pass.

## 4. App Links return path (AUTH-P1/P2, post-go)

The manifest declares `autoVerify` App Links for
`https://earshelf.lehemnetwork.org/auth` and `/app`. Verification needs
`/.well-known/assetlinks.json` carrying the **real** Play upload-key
fingerprint; the spike keystore is throwaway, so auto-verify failing during
the spike is expected evidence. Google OAuth (AUTH-P1) and magic-link
(AUTH-P2) returns via Custom Tab + App Link are post-go work; the spike
proves the declaration, the intent handling, and the token storage, not the
full OAuth round-trip against production.

## 5. Rotation (AUTH-P3)

When the server rotates the token, the next `set-auth-token` write is
diverted to memory + secure store (dedupe is by value, so a new value always
re-mirrors). Device test D10 verifies the store holds the rotated value.

## 6. Billing decision (D19, consumption-only)

The shell is consumption-only: **no Creem checkout, no billing portal, and
no steering copy is reachable in the native build.** PlanHost is not mounted
in the shell, Settings shows plan status only, upgrade notes drop their
"See plans" action, and `startCheckout`/`openBillingPortal` refuse to run
behind the native flag (`apps/earshelf/src/native/consumptionOnly.ts`) as
defence in depth. There is deliberately no generic open-URL/Custom-Tab
plugin method to steer through. Entitlements earned elsewhere sync down and
simply work; the server remains the sole source of entitlement. Any future
Play Billing decision is post-go and separate.
