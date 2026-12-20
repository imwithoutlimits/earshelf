# AUTH-MAP — Better Auth native mapping (Finishora Capacitor 9 spike)

Status: feasibility-spike evidence for the private draft PR. Nothing here changes
production: the Worker, the shared auth packages and the production allowlists are
touched by nothing in the spike. This document records what the shell maps, what is
deliberately left broken, and the exact post-go fixes.

## 0. Hard rules this mapping obeys

- No new token architecture: Better Auth keeps issuing the same session cookie plus
  the bearer() token; the shell only mirrors what already exists.
- No production Worker changes: `trustedOrigins` stays exactly as it is until go.
- No Play Billing: purchases stay web-only (Creem consumables) — see §6.
- Everything that exists in the shell exists behind `window.Capacitor`; the plain web
  build loads none of the native modules.

## 1. The web architecture today (unchanged by the spike)

- Better Auth runs on the earshelf-api Worker (`workers/earshelf-api/src/auth.ts`):
  email/password, magic link, Google OAuth, and the `bearer()` plugin.
- A session is a cookie (`sameSite=none, secure`, scoped to the Worker origin) plus a
  Bearer mirror: the shared client (`packages/auth/src/client.ts`) captures the
  `set-auth-token` response header into localStorage key `better-auth-bearer-token`,
  and every API call attaches `Authorization: Bearer <token>`
  (`packages/shared/src/authClient.ts`, `getAuthBearerToken`).
- Plans are never client-decided: `planStore` reads `/v1/plan?product=earshelf`, which
  only the server's verified Creem payment can change. Feature gating is
  `hasFeature`/`checkUsage` on that plan (`packages/billing/src/plans.ts`).

## 2. Flow-by-flow mapping (web → Finishora shell)

| Flow | Web today | Finishora shell | Spike status |
| --- | --- | --- | --- |
| Email/password sign-in | In-page form POSTs to the Worker | Same form inside the WebView | **Blocked against production, by design** — the WebView sends `Origin: https://localhost`, which is not in `trustedOrigins` (§3) |
| Session cookie | Browser cookie jar | WebView cookie jar (private to the app) | Works the same once §3 lands |
| Bearer token storage | localStorage only | localStorage **and** the Keystore-backed secure store | **Implemented** (`apps/earshelf/src/native/nativeAuth.ts`: restore at boot, mirror on every API call, cleared on sign-out) |
| Sign-out | `forceSignOut` + localStorage remove | + `clearMirroredToken()` drops the secure-store copy | **Implemented** (`apps/earshelf/src/api.ts` `signOutUser`) |
| Google OAuth | Full-page redirect in the browser | Google rejects embedded-WebView user agents → must open in a Custom Tab and return via App Links (manifest declares `earshelf.lehemnetwork.org/auth` and `/app`) | **Post-go (AUTH-P1)**; the spike proves the Custom Tabs + deep-link plumbing via the diagnostics panel |
| Magic link | E-mail link opens the Worker, redirects to the web origin | The link opens the system browser, whose cookie jar is not the WebView's → a session bridge is needed | **Post-go (AUTH-P2)** |
| Checkout / portal (Creem) | `location.assign(url)` | Custom Tab; the WebView never navigates away; the plan refreshes from the server on return | **Implemented** (`apps/earshelf/src/billing.ts`, `openExternally`) |
| Offline token survival | none (localStorage only) | Secure store survives WebView storage loss | **Implemented**; feeding the SP-AUTH-4 fix |

## 3. Why `https://localhost` is not in the production Worker trustedOrigins

- The shell's WebView origin is `https://localhost` (Capacitor 9's default
  `androidScheme: https`, `apps/earshelf/capacitor.config.ts`).
- The production Worker's `trustedOrigins`
  (`workers/earshelf-api/src/auth.ts`) lists the web origins only:
  `earshelf.pages.dev` (and subdomains), `earshelf.lehemnetwork.org`, and the local
  Vite dev ports.
- Better Auth validates the `Origin` header of incoming requests against that list, so
  every auth request the shell sends carries an untrusted origin and is rejected.
- The spike is forbidden from changing production configuration, so the sign-in screen
  inside the shell cannot complete against the production Worker. This is EXPECTED
  spike evidence (captured on the device-test checklist), not something to work
  around silently.

**THE ONE-LINE POST-GO CHANGE** (the entire Worker-side native-auth migration):

```diff
    trustedOrigins: [
      "https://earshelf.pages.dev",
      "https://*.earshelf.pages.dev",
      "https://earshelf.lehemnetwork.org",
+     "https://localhost", // Finishora shell WebView origin (final appId decides the production value)
      "http://localhost:5173",
      "http://localhost:4173",
      "http://127.0.0.1:5173",
    ],
```

Nothing else changes server-side: same cookies, same bearer token, same endpoints.
The temporary spike appId (`app.wellsapps.finishora.spike`) must never be added —
the production value is chosen with the real applicationId when the Play account is
live.

## 4. Post-go items recorded (NOT spike work)

- **AUTH-P0** — the §3 origin change (one array entry). Everything else is blocked on
  this.
- **AUTH-P1** — Google OAuth through a Custom Tab with the App Links return. Needs a
  session-bridge decision: Custom Tabs hold cookies in the system browser, not in the
  WebView, so the callback must end in a token the shell can adopt (the bearer mirror
  is the natural landing place; no new endpoint is required if the callback page can
  hand over the existing `set-auth-token` value).
- **AUTH-P2** — magic-link return bridge (same root cause as AUTH-P1).
- **AUTH-P3** — verify token-rotation convergence on device: the mirror already
  re-syncs on every API call (`mirrorBearerToken` dedupes by last-seen value), so a
  rotated token converges on first use; confirm no race leaves a stale copy.

## 5. SP-AUTH-4 — Android 8-11 localStorage residual risk (post-go P0)

- On Android 12+ the WebView local storage, session storage and cookies are excluded
  from cloud backup and device transfer (`data_extraction_rules.xml`).
- On Android 8-11 (API 26-30) `full-backup-content` cannot address
  `app_webview/Default/Local Storage`, so the localStorage bearer token IS included in
  cloud backups. `backup_rules.xml` records this at the source instead of hiding it.
- Work item 4 already copies the token into the Keystore-backed secure store
  (`files/secure-store.json`, excluded from backup in both rule files; the AES key
  never leaves AndroidKeyStore, so a restored ciphertext is useless).
- **Post-go P0 fix:** stop writing/reading the localStorage bearer token on Android
  entirely — the native mirror is the durable copy. One shared-layer touch
  (`packages/auth/src/client.ts`, localStorage write becomes web-only), gated on
  AUTH-P0, because without the origin change nothing can sign in anyway.

## 6. Billing: consumable-only, web payments, no Play Billing

- The spike adds no Play Billing dependency, no app-side entitlement checks, and no
  changes to the production payment flow.
- Plans unlock only through Creem's server-confirmed payment (`/v1/plan`), exactly as
  on the web. `hasFeature`/`checkUsage` gating is untouched.
- Inside the shell, Creem checkout and the portal open in Custom Tabs
  (`apps/earshelf/src/billing.ts`); the WebView never navigates to the payment page,
  and the plan refreshes from the server when the person returns.
- Post-go decision to record: Play Billing (consumables) is optional and additive —
  the Creem path must keep working first, and the server remains the sole source of
  entitlement either way.

## 7. Evidence pointers

- Diagnostics panel (Settings → "Finishora shell diagnostics"): secure-store
  roundtrip, Custom Tabs test, share intake — the plumbing every mapping above relies
  on.
- Unit tests: `apps/earshelf/src/native/nativeAuth.test.ts` (mirror semantics),
  `apps/earshelf/src/native/native.test.ts` (bridge).
- Device test plan: `docs/android-spike/DEVICE-TEST-PLAN.md` — includes the expected
  origin-failure capture for in-WebView sign-in against production.
