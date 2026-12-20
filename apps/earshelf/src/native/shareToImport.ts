import { nativeImport } from './finishoraNative';
import type { NativePendingShare } from './finishoraNative';

/**
 * Bridges the plugin's share payloads to what the app layer consumes. The core
 * ShareIntent (packages/core share.ts) only knows url/text; native file shares are an
 * app-layer extension here so the shared core package stays untouched (spike rule).
 */

export type AppSharePayload =
  | { kind: 'text'; text: string; title?: string }
  | { kind: 'url'; url: string }
  | { kind: 'files'; files: File[] };

export function base64ToBytes(b64: string): Uint8Array {
  const binary = atob(b64);
  const out = new Uint8Array(binary.length);
  for (let i = 0; i < binary.length; i++) out[i] = binary.charCodeAt(i);
  return out;
}

export function bytesToFile(file: { name: string; mime: string; dataB64: string }): File {
  const bytes = base64ToBytes(file.dataB64);
  return new File([bytes], file.name || 'shared-file', { type: file.mime || 'application/octet-stream' });
}

/** Staged share files become real File objects; one unreadable file never sinks the whole share. */
export async function filesToAppShare(share: { kind: 'files'; files: Array<{ name: string; mime: string; path: string; bytes: number }> }): Promise<AppSharePayload> {
  const files: File[] = [];
  for (const meta of share.files) {
    try {
      const dataB64 = await nativeImport.readFile(meta);
      files.push(bytesToFile({ name: meta.name, mime: meta.mime, dataB64 }));
    } catch { /* skip the unreadable one */ }
  }
  return { kind: 'files', files };
}

export async function toAppShare(pending: NativePendingShare): Promise<AppSharePayload> {
  if (pending.kind === 'files') return filesToAppShare(pending);
  return pending;
}
