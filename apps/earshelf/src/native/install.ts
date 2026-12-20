import { isNativeShell } from './capacitor.ts';
import { installNativeAuth } from './nativeAuth.ts';
import { drainPendingImports, pendingImportToFile } from './shareToImport.ts';

/**
 * Shell boot wiring, called from main.tsx before first render:
 *  1. restore the bearer token from the Keystore-backed store into memory
 *     (never into localStorage) and install the diversion guard;
 *  2. drain any share-menu imports into the library through the same
 *     importer the file picker uses.
 * On the plain web build this resolves immediately and changes nothing.
 */
export async function installNativeShell(): Promise<void> {
  if (!isNativeShell()) return;
  // Never let a hung plugin block first render.
  await Promise.race([
    installNativeAuth(),
    new Promise<void>((resolve) => setTimeout(resolve, 3000)),
  ]);
  try {
    const pending = await Promise.race([drainPendingImports(), new Promise<never[]>((r) => setTimeout(() => r([]), 3000))]);
    if (!pending.length) return;
    const [{ importFile, importPaste }, { saveImport, defaultCleanup }] = await Promise.all([
      import('../importers/index'),
      import('../pipeline'),
    ]);
    for (const item of pending) {
      try {
        const file = pendingImportToFile(item);
        const imported = file
          ? await importFile(file)
          : item.text
            ? importPaste(item.text, item.name || undefined)
            : null;
        if (imported) await saveImport(imported, defaultCleanup(), 'clean');
      } catch { /* one bad share must not block boot or the other shares */ }
    }
  } catch { /* intake is best-effort at boot; the picker path still works */ }
}
