import type { Pcm, TtsContext, TtsEngine, Voice } from './types.ts';

/**
 * "Auto": one voice choice that is served by whichever open-source voice engine is healthy and least busy.
 * Each audio part is spoken by ONE engine from start to finish (so the voice never changes in the middle of a part).
 * Parts are shared out round-robin over the engines that are working. An engine that fails is rested for a minute and the sentence
 * is tried on the next engine, so a crashed or overloaded voice container never stops the listener.
 *
 * Two engines never sound exactly the same, so the pool offers a narrator by kind (a woman's or a man's voice) rather than a
 * voice by name. Every engine says which of its own voices to use for each.
 */
export interface PoolMember { id: string; label: string; engine: TtsEngine; female: string; male: string }
export const AUTO_VOICES: Voice[] = [
  { id: 'narrator-female', name: 'Narrator (woman)', lang: 'en' },
  { id: 'narrator-male', name: 'Narrator (man)', lang: 'en' },
];

export function makePoolEngine(members: PoolMember[], now: () => number = Date.now, restMs = 60_000): TtsEngine & { stats(): Array<{ id: string; ok: number; failed: number; restingMs: number }> } {
  const st = members.map(() => ({ until: 0, ok: 0, failed: 0 }));
  const owner = new Map<string, number>(); // audio part -> engine that speaks it
  let cursor = 0;

  const usable = () => members.map((_, i) => i).filter((i) => members[i].engine.available() && st[i].until <= now());
  const voiceFor = (m: PoolMember, voice: string) => (voice === 'narrator-male' ? m.male : m.female);

  return {
    id: 'auto', label: 'Auto (open voices, switches if one is busy)', commercialUseAllowed: members.every((m) => m.engine.commercialUseAllowed),
    concurrency: Math.max(1, Math.min(...members.map((m) => m.engine.concurrency ?? 4))),
    available: () => members.some((m) => m.engine.available()),
    async listVoices() { return AUTO_VOICES; },
    async synthesize(text: string, voice: string, ctx?: TtsContext): Promise<Pcm> {
      const part = ctx?.part ?? '';
      let first = part && owner.has(part) ? owner.get(part)! : -1;
      if (first < 0 || st[first].until > now()) {
        const ready = usable();
        const pool = ready.length ? ready : members.map((_, i) => i).filter((i) => members[i].engine.available());
        if (!pool.length) throw new Error('No natural voice engine is available right now.');
        first = pool[cursor++ % pool.length];
        if (part) owner.set(part, first);
      }
      const order = [first, ...usable().filter((i) => i !== first)];
      let last: unknown = null;
      for (const i of order) {
        try {
          const pcm = await members[i].engine.synthesize(text, voiceFor(members[i], voice), ctx);
          st[i].ok++;
          if (part) owner.set(part, i);
          if (owner.size > 500) owner.delete(owner.keys().next().value as string); // never grows without limit
          return pcm;
        } catch (e) { last = e; st[i].failed++; st[i].until = now() + restMs; }
      }
      throw last instanceof Error ? last : new Error('The natural voice engines did not answer.');
    },
    stats: () => members.map((m, i) => ({ id: m.id, ok: st[i].ok, failed: st[i].failed, restingMs: Math.max(0, st[i].until - now()) })),
  };
}
