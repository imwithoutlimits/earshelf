import assert from 'node:assert/strict';
import test from 'node:test';
import { shouldChasePlayback, shouldRebaselineOpening } from './readerOpening.ts';

test('follow-along does not chase the opening position away from the title', () => {
  assert.equal(shouldChasePlayback(0, 0), false);
  assert.equal(shouldChasePlayback(0, 1), false);
  assert.equal(shouldChasePlayback(0, 2), false);
  // A restored mid-article position is likewise not chased on open.
  assert.equal(shouldChasePlayback(41, 41), false);
  assert.equal(shouldChasePlayback(41, 43), false);
});

test('follow-along takes over once narration moves past the opening', () => {
  assert.equal(shouldChasePlayback(0, 3), true);
  assert.equal(shouldChasePlayback(41, 44), true);
  assert.equal(shouldChasePlayback(41, 38), true);
});

test('a restored-position jump inside the settle window re-baselines, later jumps do not', () => {
  assert.equal(shouldRebaselineOpening(1_000, 1_500), true);
  assert.equal(shouldRebaselineOpening(1_000, 3_000), true);
  assert.equal(shouldRebaselineOpening(1_000, 3_001), false);
  assert.equal(shouldRebaselineOpening(null, 1_500), false);
});

test('without a recorded opening position, follow-along behaves as before', () => {
  assert.equal(shouldChasePlayback(null, 0), true);
  assert.equal(shouldChasePlayback(null, 99), true);
});
