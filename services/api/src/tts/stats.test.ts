import test from 'node:test';
import assert from 'node:assert/strict';
import { recordRender, renderSummary, resetRenderStats } from './stats.ts';

test('speed is audio made per second of work, with queue time kept apart', () => {
  resetRenderStats();
  assert.equal(renderSummary().speedX, null, 'nothing measured yet');
  recordRender({ engine: 'kokoro', audioMs: 60_000, renderMs: 20_000, queuedMs: 1000, at: 1000 });
  recordRender({ engine: 'kokoro', audioMs: 30_000, renderMs: 30_000, queuedMs: 5000, at: 2000 });
  const s = renderSummary(3000);
  assert.equal(s.samples, 2);
  assert.equal(s.speedX, 1.8); // 90 s of audio in 50 s of work
  assert.equal(s.worstSpeedX, 1);
  assert.equal(s.avgQueuedMs, 3000);
});

test('old samples are not counted', () => {
  resetRenderStats();
  recordRender({ engine: 'kokoro', audioMs: 10_000, renderMs: 10_000, queuedMs: 0, at: 0 });
  assert.equal(renderSummary(2 * 60 * 60_000).samples, 0);
});
