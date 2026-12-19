import test from 'node:test';
import assert from 'node:assert/strict';
import { normalizeDocumentFileKey } from './documentSyncPath.ts';

test('research legacy content path is not double-prefixed on download', () => {
  assert.equal(
    normalizeDocumentFileKey('user-1/doc-1/content.json', 'user-1', 'doc-1'),
    'originals/user-1/doc-1/content.json',
  );
});

test('client content path and bare document path normalise to the same key', () => {
  assert.equal(
    normalizeDocumentFileKey('originals/user-1/doc-1/content.json', 'user-1', 'doc-1'),
    'originals/user-1/doc-1/content.json',
  );
  assert.equal(
    normalizeDocumentFileKey('doc-1/content.json', 'user-1', 'doc-1'),
    'originals/user-1/doc-1/content.json',
  );
  assert.equal(normalizeDocumentFileKey('/avatars/avatar', null, 'doc-1'), 'avatars/avatar');
});
