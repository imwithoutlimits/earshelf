import { callPlugin, isNativeShell } from './capacitor.ts';

/**
 * Better Auth bearer-token handling inside the Android shell (WellGems).
 *
 * The model (docs/android-spike-wellgems/AUTH-MAP.md): the server's bearer()
 * plugin returns the session token in the `set-auth-token` header; the shared
 * web client (packages/auth) persists it in localStorage under
 * `better-auth-bearer-token` and reads it back for Authorization headers
 * (packages/shared/src/authClient.ts, used by api.ts and dataApi.ts).
 *
 * In the shell that persistence is the problem: WebView localStorage sits in
 * `app_webview/` and would be backup-exposed on older Android versions
 * (SP-AUTH-4). So in the shell ONLY, this module:
 *   1. diverts every write of that one key into memory + the Keystore-backed
 *      secure store (WellGemsNative plugin, files/secure-store.json), and
 *      never lets it reach localStorage;
 *   2. serves reads of that key from memory, so Better Auth and the shared
 *      getAuthBearerToken() keep working unchanged (in-memory injection);
 *   3. on boot, restores the token from the secure store into memory and
 *      deletes any legacy localStorage copy (migration), without writing it
 *      back to localStorage.
 * On the plain web build every function here is a no-op and localStorage
 * behaves exactly as before. Sign-out clears memory, the secure store and
 * any localStorage residue.
 */

export const BEARER_KEY = 'better-auth-bearer-token';
const SECURE_KEY = 'better-auth-bearer-token';
const PLUGIN = 'WellGemsNative';

export interface NativeAuthDeps {
  native(): boolean;
  secureGet(key: string): Promise<string | null>;
  secureSet(key: string, value: string): Promise<void>;
  secureDelete(key: string): Promise<void>;
  storage: Pick<Storage, 'getItem' | 'setItem' | 'removeItem'> | null;
}

const realDeps: NativeAuthDeps = {
  native: () => isNativeShell(),
  secureGet: async (key) => {
    const r = await callPlugin<{ value?: string | null }>(PLUGIN, 'secureGet', { key });
    return typeof r?.value === 'string' && r.value ? r.value : null;
  },
  secureSet: async (key, value) => { await callPlugin(PLUGIN, 'secureSet', { key, value }); },
  secureDelete: async (key) => { await callPlugin(PLUGIN, 'secureDelete', { key }); },
  storage: typeof localStorage !== 'undefined' ? localStorage : null,
};

let deps: NativeAuthDeps = realDeps;
let memoryToken: string | null = null;
let lastMirrored: string | null = null;
let guardInstalled = false;
let bypassGuard = false;
let persistenceDegraded = false;
let persistenceError: string | null = null;

/** D8: secure-store write health. Degraded = session will not survive force-stop. */
export function authPersistenceStatus(): { degraded: boolean; error: string | null } {
  return { degraded: persistenceDegraded, error: persistenceError };
}

/** Run a raw localStorage operation without the bearer-key diversion. */
function raw<T>(fn: () => T): T {
  bypassGuard = true;
  try { return fn(); } finally { bypassGuard = false; }
}

/** Test-only injection. */
export function __configureAuthForTests(next: NativeAuthDeps | null): void {
  deps = next ?? realDeps;
  memoryToken = null;
  lastMirrored = null;
  guardInstalled = false;
  persistenceDegraded = false;
  persistenceError = null;
}

/** The in-memory bearer token (shell only); null on web or when signed out. */
export function nativeBearerToken(): string | null {
  return deps.native() ? memoryToken : null;
}

/**
 * Copy a token the app just used into memory + the secure store, and make
 * sure no copy remains in localStorage. No-op on web. Deduped by value so
 * per-request mirroring in api.ts stays cheap; a rotated token re-mirrors.
 */
export async function mirrorBearerToken(token: string | null | undefined): Promise<void> {
  if (!deps.native() || !token) return;
  memoryToken = token;
  try { raw(() => deps.storage?.removeItem(BEARER_KEY)); } catch { /* restricted storage */ }
  if (token === lastMirrored) return;
  lastMirrored = token;
  try { await deps.secureSet(SECURE_KEY, token); persistenceDegraded = false; persistenceError = null; }
  catch (e) { persistenceDegraded = true; persistenceError = String(e); lastMirrored = null; }
}

/** Clear memory, the secure store and any localStorage residue. No-op-safe on web. */
export async function clearMirroredToken(): Promise<void> {
  memoryToken = null;
  lastMirrored = null;
  try { raw(() => deps.storage?.removeItem(BEARER_KEY)); } catch { /* restricted storage */ }
  if (!deps.native()) return;
  try { await deps.secureDelete(SECURE_KEY); } catch { /* already gone */ }
}

/**
 * Boot step (shell only): restore the token from the secure store into
 * memory, migrate/delete any legacy localStorage copy, and install the
 * storage guard so future Better Auth writes are diverted, never persisted
 * to localStorage. Safe to call on web (returns immediately).
 */
export async function installNativeAuth(): Promise<void> {
  if (!deps.native()) return;
  // Read any legacy localStorage copy BEFORE the guard starts serving reads
  // of this key from memory.
  let legacy: string | null = null;
  try { legacy = raw(() => deps.storage?.getItem(BEARER_KEY) ?? null); } catch { legacy = null; }
  installStorageGuard();
  let restored: string | null = null;
  try { restored = await deps.secureGet(SECURE_KEY); } catch { restored = null; }
  const token = restored ?? (legacy && legacy !== memoryToken ? legacy : null) ?? memoryToken;
  if (token) {
    memoryToken = token;
    if (!restored) {
      // Legacy localStorage token: move it into the secure store, then delete.
      try { await deps.secureSet(SECURE_KEY, token); lastMirrored = token; persistenceDegraded = false; persistenceError = null; }
      catch (e) { persistenceDegraded = true; persistenceError = String(e); }
    } else {
      lastMirrored = token;
    }
  }
  try { raw(() => deps.storage?.removeItem(BEARER_KEY)); } catch { /* restricted storage */ }
}

/**
 * Divert the one bearer key: writes go to memory + secure store, reads come
 * from memory, removes clear memory. Every other key passes through untouched.
 * Installed only in the shell; the web build's Storage prototype is unchanged.
 */
function installStorageGuard(): void {
  if (guardInstalled || typeof Storage === 'undefined') return;
  guardInstalled = true;
  const proto = Storage.prototype;
  const rawGet = proto.getItem;
  const rawSet = proto.setItem;
  const rawRemove = proto.removeItem;
  proto.getItem = function (key: string): string | null {
    if (key === BEARER_KEY && deps.native() && !bypassGuard) return memoryToken;
    return rawGet.call(this, key);
  };
  proto.setItem = function (key: string, value: string): void {
    if (key === BEARER_KEY && deps.native() && !bypassGuard) {
      void mirrorBearerToken(value);
      return;
    }
    rawSet.call(this, key, value);
  };
  proto.removeItem = function (key: string): void {
    if (key === BEARER_KEY && deps.native() && !bypassGuard) {
      memoryToken = null;
      lastMirrored = null;
      void deps.secureDelete(SECURE_KEY).catch(() => {});
    }
    rawRemove.call(this, key);
  };
}
