import { isNativePlatform } from './capacitor';
import { nativeSecureStore } from './finishoraNative';

/**
 * The Better Auth native mapping (spike work item 4): NO new token architecture.
 * The same cookie session and the same localStorage bearer mirror keep working exactly
 * as on the web (packages/auth/src/client.ts + packages/shared/src/authClient.ts);
 * the only native addition is that the bearer token is COPIED into the Keystore-backed
 * secure store, so it survives WebView storage loss and is excluded from Auto Backup
 * (the localStorage copy is what SP-AUTH-4 records as the post-go P0 removal).
 *
 * Mapping details and post-go items: docs/android-spike/AUTH-MAP.md.
 */

export const LS_BEARER_KEY = 'better-auth-bearer-token';
export const STORE_BEARER_KEY = 'earshelf:bearer-token';

export interface AuthMirrorDeps {
  native(): boolean;
  localStorageLike(): Pick<Storage, 'getItem' | 'setItem' | 'removeItem'> | null;
  store: { get(key: string): Promise<string | null>; set(key: string, value: string): Promise<void>; remove(key: string): Promise<void> };
}

const realDeps: AuthMirrorDeps = {
  native: isNativePlatform,
  localStorageLike: () => {
    try { return typeof localStorage === 'undefined' ? null : localStorage; } catch { return null; }
  },
  store: nativeSecureStore,
};

let deps: AuthMirrorDeps = realDeps;

/** Test-only injection (node:test shares module state in one file). */
export function __configureForTests(next: AuthMirrorDeps | null): void {
  deps = next ?? realDeps;
  lastMirrored = undefined;
}

let lastMirrored: string | null | undefined; // undefined = not seen yet, so the first call always syncs

/**
 * Boot path: if the WebView storage lost the bearer token (fresh install of an
 * updated shell, cleared storage), restore it from the Keystore-backed store so the
 * existing Better Auth client and API calls keep working unchanged. The fresher
 * localStorage copy always wins and corrects the store once.
 */
export async function installNativeAuth(): Promise<void> {
  if (!deps.native()) return;
  const ls = deps.localStorageLike();
  if (!ls) return;
  try {
    const local = ls.getItem(LS_BEARER_KEY);
    if (local) {
      lastMirrored = undefined; // force the boot-time reconciliation with the store
      await mirrorBearerToken(local);
      return;
    }
    const saved = await deps.store.get(STORE_BEARER_KEY);
    if (saved) {
      ls.setItem(LS_BEARER_KEY, saved);
      lastMirrored = saved;
    }
  } catch { /* secure store unavailable: the plain web behavior applies */ }
}

/**
 * The app's API layer calls this with the bearer token it just used. Unchanged tokens
 * are a no-op (in-memory dedupe), so the store is written only on sign-in/rotation.
 */
export async function mirrorBearerToken(token: string | null): Promise<void> {
  if (!deps.native()) return;
  const next = token ?? null;
  if (lastMirrored !== undefined && next === lastMirrored) return;
  lastMirrored = next;
  try {
    if (next) await deps.store.set(STORE_BEARER_KEY, next);
    else await deps.store.remove(STORE_BEARER_KEY);
  } catch { /* mirroring must never break auth */ }
}

/** Sign-out: drop the mirrored copy (localStorage is cleared by the shared forceSignOut). */
export async function clearMirroredToken(): Promise<void> {
  lastMirrored = null;
  if (!deps.native()) return;
  try { await deps.store.remove(STORE_BEARER_KEY); } catch { }
}
