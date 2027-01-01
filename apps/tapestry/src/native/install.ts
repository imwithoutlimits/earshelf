import { isNativeShell } from './capacitor.ts';
import { installNativeAuth } from './nativeAuth.ts';

/**
 * Shell boot wiring, called from main.tsx before first render: restore the
 * bearer token from the Keystore-backed store into memory (never into
 * localStorage) and install the diversion guard.
 *
 * Compared with the Finishora spike there is no share-menu import to drain:
 * WellGems imports no files. On the plain web build this resolves immediately
 * and changes nothing.
 */
export async function installNativeShell(): Promise<void> {
  if (!isNativeShell()) return;
  // Never let a hung plugin block first render.
  await Promise.race([
    installNativeAuth(),
    new Promise<void>((resolve) => setTimeout(resolve, 3000)),
  ]);
}
