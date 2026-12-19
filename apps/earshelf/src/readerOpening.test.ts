// Reader opening: title landing, restored positions, follow-along.
import assert from 'node:assert/strict';
import test from 'node:test';
import { createReaderLandingGate, readerLandingDecision, shouldChasePlayback, shouldRebaselineOpening } from './readerOpening.ts';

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

test('async hydration with a restored mid-article position never lands on the title', () => {
  const gate = createReaderLandingGate();
  // Document still hydrating: no scroll, gate not settled.
  assert.equal(gate.decide({ docLoaded: false, research: true, savedIndex: undefined }), false);
  // Document rendered, saved progress still resolving: still wait.
  assert.equal(gate.decide({ docLoaded: true, research: true, savedIndex: undefined }), false);
  // Progress resolves to a mid-article position: preserve it.
  assert.equal(gate.decide({ docLoaded: true, research: true, savedIndex: 41 }), false);
  // Later updates cannot yank the reader to the top.
  assert.equal(gate.decide({ docLoaded: true, research: true, savedIndex: 0 }), false);
});

test('fresh research article lands on the title exactly once after hydration', () => {
  const gate = createReaderLandingGate();
  assert.equal(gate.decide({ docLoaded: false, research: true, savedIndex: undefined }), false);
  assert.equal(gate.decide({ docLoaded: true, research: true, savedIndex: null }), true);
  assert.equal(gate.decide({ docLoaded: true, research: true, savedIndex: null }), false);
  // Opening position (Introduction) and completed articles also land on the title.
  assert.equal(readerLandingDecision({ docLoaded: true, research: true, savedIndex: 2 }), 'land');
  assert.equal(readerLandingDecision({ docLoaded: true, research: true, savedIndex: 41, completed: true }), 'land');
  // A live mid-article player position is preserved even if saved progress lags.
  assert.equal(readerLandingDecision({ docLoaded: true, research: true, savedIndex: 0, currentIndex: 41 }), 'skip');
});

test('focus-block and non-research openings keep prior behaviour', () => {
  assert.equal(readerLandingDecision({ docLoaded: true, research: true, focusBlockId: 'b7', savedIndex: null }), 'skip');
  assert.equal(readerLandingDecision({ docLoaded: true, research: false, savedIndex: null }), 'skip');
  const gate = createReaderLandingGate();
  assert.equal(gate.decide({ docLoaded: true, research: false, savedIndex: undefined }), false);
  assert.equal(gate.decide({ docLoaded: true, research: true, savedIndex: null }), false);
});
