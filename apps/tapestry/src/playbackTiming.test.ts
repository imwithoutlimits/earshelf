import test from 'node:test';
import assert from 'node:assert/strict';
import { passageGapMs } from './playbackTiming.ts';

test('passage handoff uses a brief breath rather than a loading-length pause', () => {
  assert.equal(passageGapMs(false), 180);
  assert.equal(passageGapMs(true), 650);
});
