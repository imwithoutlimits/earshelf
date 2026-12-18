import { gunzipSync } from 'node:zlib';
import type { ParsedDocument } from '../../../../packages/core/src/index.ts';

/** R2 may return gzip bytes through the internal bridge; decode by signature, not headers. */
export function parseStoredDocument(input: Uint8Array): ParsedDocument {
  const bytes = Buffer.from(input);
  const payload = bytes.length >= 2 && bytes[0] === 0x1f && bytes[1] === 0x8b
    ? gunzipSync(bytes)
    : bytes;
  const value = JSON.parse(payload.toString('utf8')) as { parsed?: ParsedDocument };
  if (!value || typeof value !== 'object' || !value.parsed || typeof value.parsed !== 'object') {
    throw new Error('Stored document payload is missing its parsed document.');
  }
  return value.parsed;
}
