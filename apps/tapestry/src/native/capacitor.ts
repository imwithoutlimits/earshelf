/**
 * Zero-dependency access to the Capacitor bridge the Android shell injects as
 * `window.Capacitor`. The web build never loads @capacitor/* packages; inside
 * the shell the bridge (and the locally registered plugins) simply exist.
 * Every helper is a safe no-op / null on the plain web build.
 *
 * The WellGems counterpart of apps/earshelf/src/native/capacitor.ts (same
 * design on the Finishora spike branch, spike/android-finishora-cap9).
 */

export interface NativePluginProxy {
  addListener?: (event: string, listener: (data: unknown) => void) => Promise<{ remove: () => Promise<void> } | unknown>;
  [method: string]: unknown;
}

interface CapacitorBridge {
  isNativePlatform?: () => boolean;
  getPlatform?: () => string;
  Plugins?: Record<string, NativePluginProxy | undefined>;
}

function bridge(): CapacitorBridge | null {
  if (typeof window === 'undefined') return null;
  const cap = (window as unknown as { Capacitor?: CapacitorBridge }).Capacitor;
  return cap && typeof cap === 'object' ? cap : null;
}

/** True only inside the Android (or any native) Capacitor shell. */
export function isNativeShell(): boolean {
  const cap = bridge();
  if (!cap) return false;
  if (typeof cap.isNativePlatform === 'function') {
    try { return cap.isNativePlatform() === true; } catch { return false; }
  }
  return typeof cap.getPlatform === 'function' && cap.getPlatform() !== 'web';
}

/** The registered local plugin proxy, or null on web / when unregistered. */
export function plugin(name: string): NativePluginProxy | null {
  const cap = bridge();
  if (!cap || !isNativeShell()) return null;
  const p = cap.Plugins?.[name];
  return p && typeof p === 'object' ? p : null;
}

/** Subscribe to a plugin event; returns an unsubscribe function. No-op on web. */
export function addPluginListener(
  pluginName: string,
  event: string,
  listener: (data: unknown) => void,
): () => void {
  const p = plugin(pluginName);
  if (!p || typeof p.addListener !== 'function') return () => {};
  let removed = false;
  let handle: { remove?: () => Promise<void> } | null = null;
  try {
    const result = p.addListener(event, listener);
    if (result && typeof (result as Promise<unknown>).then === 'function') {
      void (result as Promise<{ remove?: () => Promise<void> }>).then((h) => {
        handle = h ?? null;
        if (removed) void handle?.remove?.().catch(() => {});
      }).catch(() => {});
    }
  } catch { /* bridge unavailable: the UI must never break over a listener */ }
  return () => {
    removed = true;
    void handle?.remove?.().catch(() => {});
  };
}

/** Call a plugin method if present; resolves null on web instead of throwing. */
export async function callPlugin<T = unknown>(
  pluginName: string,
  method: string,
  args: Record<string, unknown> = {},
): Promise<T | null> {
  const p = plugin(pluginName);
  if (!p) return null;
  const fn = p[method];
  if (typeof fn !== 'function') return null;
  // Staging a base64 part can take a moment on a slow phone; everything else is quick.
  const timeoutMs = method === 'setParts' || method === 'setPart' ? 60000 : 10000;
  return await Promise.race([
    (fn as (a: Record<string, unknown>) => Promise<T>)(args).then((v) => v ?? null),
    new Promise<null>((resolve) => setTimeout(() => resolve(null), timeoutMs)),
  ]);
}
