import test from 'node:test';
import assert from 'node:assert/strict';
import { gzipSync } from 'node:zlib';
import { parseStoredDocument } from './document.ts';

const payload = { parsed: { title: 'A test document', wordCount: 2, blocks: [] } };

test('stored document parser accepts plain JSON bytes', () => {
  assert.deepEqual(parseStoredDocument(Buffer.from(JSON.stringify(payload))), payload.parsed);
});

test('stored document parser transparently decompresses gzip bytes from R2', () => {
  const compressed = gzipSync(Buffer.from(JSON.stringify(payload)));
  assert.deepEqual(parseStoredDocument(compressed), payload.parsed);
});

test('stored document parser rejects unrelated or malformed bytes clearly', () => {
  assert.throws(() => parseStoredDocument(Buffer.from('not a document')), /JSON|Unexpected token/);
});
