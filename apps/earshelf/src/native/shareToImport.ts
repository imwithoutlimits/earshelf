import { callPlugin, isNativeShell } from './capacitor.ts';

/**
 * Share-menu / ACTION_SEND intake (shell only). MainActivity copies every
 * shared URI into private storage (files/spike-shares/) immediately, before
 * the URI grant expires; this module drains that queue into the normal
 * importer. On web it is a no-op.
 */
export interface PendingImport {
  name: string;
  mime: string;
  /** Base64 file bytes (spike fidelity; large files are a known limit). */
  dataB64?: string;
  /** Shared plain text / link, when the share carried no file. */
  text?: string;
}

export async function drainPendingImports(): Promise<PendingImport[]> {
  if (!isNativeShell()) return [];
  const r = await callPlugin<{ imports?: PendingImport[] }>('FinishoraNative', 'drainPendingImports');
  return Array.isArray(r?.imports) ? r.imports : [];
}

export function pendingImportToFile(item: PendingImport): File | null {
  if (!item.dataB64) return null;
  const binary = atob(item.dataB64);
  const bytes = new Uint8Array(binary.length);
  for (let i = 0; i < binary.length; i++) bytes[i] = binary.charCodeAt(i);
  return new File([bytes], item.name || 'shared-file', { type: item.mime || 'application/octet-stream' });
}

export async function pickNativeDocument(): Promise<number> {
  const r = await callPlugin<{ queued?: number }>('FinishoraNative', 'pickDocument');
  return r?.queued ?? 0;
}
