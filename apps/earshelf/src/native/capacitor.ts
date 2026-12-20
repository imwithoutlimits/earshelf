/**
 * Runtime access to the Capacitor bridge the Finishora shell injects into the WebView.
 *
 * Zero npm dependencies (spike rule): the JS layer talks to `window.Capacitor`, which
 * exists only inside the Android shell. `@capacitor/cli` / `@capacitor/android` are
 * installed only inside the CI spike job for the native build, so package-lock and the
 * plain web build never change. Everything here degrades to nulls on the web build.
 */

export interface PluginListenerHandle {
  remove: () => Promise<void> | void;
}

export interface NativePluginProxy {
  addListener(event: string, listener: (data: unknown) => void): Promise<PluginListenerHandle>;
  [method: string]: unknown;
}

export interface CapacitorGlobal {
  isNativePlatform(): boolean;
  getPlatform(): string;
  Plugins: Record<string, NativePluginProxy | undefined>;
}

interface WindowWithCapacitor {
  Capacitor?: unknown;
}

/** Typed view of the injected global; null when this is the plain web build. */
export function getCapacitor(): CapacitorGlobal | null {
  const cap = (globalThis as unknown as { window?: WindowWithCapacitor }).window?.Capacitor as CapacitorGlobal | undefined;
  return cap && typeof cap.isNativePlatform === 'function' ? cap : null;
}

export function isNativePlatform(): boolean {
  try { return getCapacitor()?.isNativePlatform() ?? false; } catch { return false; }
}

export function nativePlatformName(): string {
  try { return getCapacitor()?.getPlatform() ?? 'web'; } catch { return 'web'; }
}

/** The registered plugin proxy, or null on the plain web build. */
export function plugin(name: string): NativePluginProxy | null {
  const cap = getCapacitor();
  const p = cap?.Plugins?.[name];
  return p ?? null;
}

/**
 * Subscribe to a plugin event. Returns an unsubscribe function that is always safe to
 * call, including before the async listener handle comes back (the subscription is
 * then cancelled as soon as it exists).
 */
export function addPluginListener(pluginName: string, event: string, listener: (data: unknown) => void): () => void {
  const p = plugin(pluginName);
  if (!p) return () => { };
  let disposed = false;
  let handle: PluginListenerHandle | null = null;
  void Promise.resolve()
    .then(() => p.addListener(event, listener))
    .then((h) => {
      if (disposed) void h.remove();
      else handle = h;
    })
    .catch(() => { /* the shell went away; nothing to unsubscribe */ });
  return () => {
    disposed = true;
    if (handle) void Promise.resolve(handle.remove()).catch(() => { });
    handle = null;
  };
}
