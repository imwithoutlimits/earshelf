import { addPluginListener, isNativePlatform } from './capacitor';
import { nativeImport } from './finishoraNative';
import type { NativePendingShare } from './finishoraNative';
import { toAppShare } from './shareToImport';
import type { AppSharePayload } from './shareToImport';

/**
 * Boot glue between the Finishora shell and the web app: pulls any share that arrived
 * before the WebView was listening (cold start) and forwards live share events. The app
 * registers one handler; deliveries that arrive earlier are buffered until it does.
 */

type ShareHandler = (payload: AppSharePayload) => void;

let handler: ShareHandler | null = null;
let buffered: AppSharePayload | null = null;
let installed = false;

/** Called by App.tsx once. Replays anything that arrived before registration. */
export function setNativeShareHandler(next: ShareHandler | null): void {
  handler = next;
  if (next && buffered) {
    const payload = buffered;
    buffered = null;
    next(payload);
  }
}

/** Deletes the private staged copies once a share is consumed or dismissed. Never throws. */
export function clearNativeSharedFiles(): void {
  void nativeImport.clearShared().catch(() => { });
}

/**
 * Boots the shell glue once; a no-op on the plain web build. The share event is only a
 * nudge: the payload is always pulled through getPendingShare, so cold-start shares
 * (which fired before any listener existed) and live shares take the same single path.
 */
export async function installNativeBridge(): Promise<void> {
  if (installed || !isNativePlatform()) return;
  installed = true;
  const deliver = (payload: AppSharePayload | null) => {
    if (!payload) return;
    if (payload.kind === 'files' && payload.files.length === 0) { clearNativeSharedFiles(); return; }
    if (handler) handler(payload);
    else buffered = payload;
  };
  const pull = async () => {
    try {
      const pending: NativePendingShare | null = await nativeImport.pendingShare();
      if (pending) deliver(await toAppShare(pending));
    } catch { /* shell unavailable: the web import paths keep working */ }
  };
  await pull();
  addPluginListener('FinishoraNative', 'shareReceived', () => { void pull(); });
}

/** Test-only reset (node:test shares module state across cases in one file). */
export function __resetForTests(): void {
  handler = null;
  buffered = null;
  installed = false;
}
