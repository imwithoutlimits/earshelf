/**
 * How fast the voice engine really makes audio. Every part that is made (not one found in the cache) adds one sample.
 * "Speed" is seconds of audio made per second of work: 2 means a minute of audio takes thirty seconds to make.
 * Queue time (waiting for the engine to be free) is kept apart from work time, so a busy server and a slow engine can be told apart.
 */
export interface RenderSample { engine: string; audioMs: number; renderMs: number; queuedMs: number; at: number }
const samples: RenderSample[] = [];
const KEEP = 40;

export function recordRender(s: RenderSample): void { samples.push(s); while (samples.length > KEEP) samples.shift(); }
export function resetRenderStats(): void { samples.length = 0; }

export function renderSummary(now = Date.now(), windowMs = 30 * 60_000) {
  const recent = samples.filter((s) => now - s.at <= windowMs);
  if (!recent.length) return { samples: 0, speedX: null as number | null, worstSpeedX: null as number | null, avgQueuedMs: 0, engines: [] as string[] };
  const audio = recent.reduce((n, s) => n + s.audioMs, 0), work = recent.reduce((n, s) => n + Math.max(1, s.renderMs), 0);
  const per = recent.map((s) => s.audioMs / Math.max(1, s.renderMs));
  return {
    samples: recent.length,
    speedX: Math.round((audio / work) * 100) / 100,
    worstSpeedX: Math.round(Math.min(...per) * 100) / 100,
    avgQueuedMs: Math.round(recent.reduce((n, s) => n + s.queuedMs, 0) / recent.length),
    engines: [...new Set(recent.map((s) => s.engine))],
  };
}
