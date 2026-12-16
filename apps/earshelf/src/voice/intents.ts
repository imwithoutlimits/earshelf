import { db, type DocRecord, type WellRecord } from '../db';

/** What the person just said, turned into one thing the app can do. */
export type VoiceIntent =
  | { kind: 'play-doc'; docId: string; title: string }
  | { kind: 'play-queue' }
  | { kind: 'play-well'; wellId: string; name: string }
  | { kind: 'open-doc'; docId: string; title: string }
  | { kind: 'research'; prompt: string }
  | { kind: 'ask-library'; question: string; docIds?: string[] }
  | { kind: 'unknown'; text: string };

const normalize = (s: string) => s.toLowerCase().replace(/[^\p{L}\p{N}\s]/gu, ' ').replace(/\s+/g, ' ').trim();
const STOP = new Set(['the', 'a', 'an', 'my', 'of', 'for', 'to', 'on', 'in', 'about', 'please', 'book', 'document', 'article', 'library', 'shelf', 'well', 'playlist']);

/** Words that make a title match, ignoring little words and punctuation. */
function score(haystack: string, needle: string): number {
  const h = normalize(haystack);
  const n = normalize(needle);
  if (!n) return 0;
  if (h === n) return 1;
  if (h.includes(n) || n.includes(h)) return 0.85;
  const hWords = h.split(' ').filter(Boolean);
  const nWords = n.split(' ').filter(Boolean);
  const meaningful = nWords.filter((w) => !STOP.has(w));
  if (!meaningful.length) return 0;
  const hits = meaningful.filter((w) => hWords.some((x) => x === w || (w.length > 3 && x.startsWith(w)))).length;
  return hits / meaningful.length;
}

/** The best document for what was said, when at least most of the words line up. */
function matchDoc(text: string, docs: DocRecord[]): DocRecord | undefined {
  let best: DocRecord | undefined;
  let bestScore = 0;
  for (const doc of docs) {
    if (doc.ephemeral) continue;
    const s = Math.max(score(doc.title, text), doc.author ? score(doc.author, text) * 0.8 : 0);
    if (s > bestScore) { bestScore = s; best = doc; }
  }
  return bestScore >= 0.6 ? best : undefined;
}

function matchWell(text: string, wells: WellRecord[]): WellRecord | undefined {
  let best: WellRecord | undefined;
  let bestScore = 0;
  for (const well of wells) {
    const s = score(well.name, text);
    if (s > bestScore) { bestScore = s; best = well; }
  }
  return bestScore >= 0.6 ? best : undefined;
}

const strip = (text: string, words: Array<string | RegExp>): string => {
  let out = text.trim();
  for (const w of words) out = out.replace(w, '').trim();
  return out;
};

const QUESTION_START = /^(what|why|how|when|who|whom|whose|which|where|is|are|was|were|do|does|did|can|could|should|would|will|tell me)\b/i;

/**
 * Lead-in phrases people say before the real command — “help me play the true Nature of God”,
 * “can you open my last book”, “hey earshelf, please play the queue”. Stripped repeatedly from the
 * front so the verb matchers below see the actual command. A preamble is only removed when it is a
 * whole phrase at the start followed by more words, so a subject like “gothic architecture” keeps
 * its words.
 */
const PREAMBLE = /^(?:(?:hey|hi|ok|okay)\s+earshelf\s*[,.!]*\s*|(?:please|help me|can you|could you|would you|will you|i want to|i would like to|i'd like to|let me|go and|go)\s+)+/i;

function stripPreamble(raw: string): string {
  // Drop wrapping quotes speech recognition sometimes adds around the sentence.
  let out = raw.trim().replace(/^[\["'“”]+/, '').replace(/[\]"'“”]+$/, '').trim();
  let previous = '';
  while (out !== previous) {
    previous = out;
    out = out.replace(PREAMBLE, '').trim();
  }
  return out || raw.trim();
}

/**
 * Turns one spoken sentence into an intent: open or play a book, play the queue or a well
 * (a playlist), send a subject to the research workspace, or ask a question about one book
 * or the whole library.
 */
export async function resolveVoiceIntent(raw: string): Promise<VoiceIntent> {
  const text = stripPreamble(raw);
  if (!text) return { kind: 'unknown', text };

  // Playing: a book, the queue, or a well.
  const playMatch = /^(?:hey\s+earshelf,\s*)?(?:please\s+)?(?:play|listen to|start listening to|start reading|resume)\b\s*(.*)$/i.exec(text);
  if (playMatch) {
    const target = strip(playMatch[1], [/^(?:the|my)\s+/i]);
    if (!target || /^(?:my |the )?(queue|listening queue|playlist)$/i.test(target)) return { kind: 'play-queue' };
    const [docs, wells] = await Promise.all([db.docs.toArray(), db.wells.toArray()]);
    // “play my last book” — the book the person listened to most recently.
    if (/^(?:last|latest|most recent) (?:book|document|doc)$/i.test(target)) {
      const last = docs.filter((d) => !d.ephemeral).sort((a, b) => (b.lastPlayedAt ?? b.createdAt ?? 0) - (a.lastPlayedAt ?? a.createdAt ?? 0))[0];
      if (last) return { kind: 'play-doc', docId: last.id, title: last.title };
    }
    const well = matchWell(target, wells);
    const doc = matchDoc(target, docs);
    // "play my X well" is explicit; otherwise a well name that matches strongly wins over a book.
    if (well && (!doc || /well\b|playlist\b/i.test(target) || score(well.name, target) >= score(doc.title, target))) return { kind: 'play-well', wellId: well.id, name: well.name };
    if (doc) return { kind: 'play-doc', docId: doc.id, title: doc.title };
    if (well) return { kind: 'play-well', wellId: well.id, name: well.name };
    return { kind: 'unknown', text };
  }

  // Opening / surfacing a book.
  const openMatch = /^(?:open|find|show me|where is|surface|look up)\b\s*(.*)$/i.exec(text);
  if (openMatch) {
    const target = strip(openMatch[1], [/^(?:the|my)\s+/i]);
    // “open my last book” — the book the person had open most recently.
    if (/^(?:last|latest|most recent) (?:book|document|doc)$/i.test(target)) {
      const recent = await db.docs.toArray();
      const last = recent.filter((d) => !d.ephemeral).sort((a, b) => (b.lastPlayedAt ?? b.createdAt ?? 0) - (a.lastPlayedAt ?? a.createdAt ?? 0))[0];
      if (last) return { kind: 'open-doc', docId: last.id, title: last.title };
    }
    const docs = await db.docs.toArray();
    const doc = matchDoc(target, docs);
    if (doc) return { kind: 'open-doc', docId: doc.id, title: doc.title };
  }

  // Research a subject (the research workspace writes the article). Natural study phrasings —
  // “help me understand grace”, “learn about the Roman Republic”, “tell me about faith” — are
  // research subjects too, not dead ends.
  const researchMatch = /^(?:research|look into|investigate|study|write about|make me a report on|report on|understand|learn about|learn|teach me about|tell me about|help me understand)\b\s*(.*)$/i.exec(text)
    ?? /^explain\b\s*(.*)$/i.exec(text)
    ?? /^(?:what|why|how) (?:is|are|was|were) (.+?)(?:,? please)?$/i.exec(text);
  if (researchMatch && researchMatch[1] && researchMatch[1].trim().length > 2) {
    return { kind: 'research', prompt: text.trim().replace(/^(?:research|look into|investigate|study|explain|understand|learn about|learn|teach me about|tell me about|help me understand)\b\s*/i, '').trim() };
  }

  // A question about the library or a book: "ask my library ...", "what does <book> say about ...", or any question.
  const askMatch = /^ask\s+(?:my\s+|the\s+)?(?:library|earshelf|shelf)\b\s*(.*)$/i.exec(text);
  const target = askMatch ? askMatch[1] : text;
  if (askMatch || text.includes('?') || QUESTION_START.test(text)) {
    const question = (askMatch && target ? target : text).trim();
    // A book named inside the question scopes the answer to that book.
    const docs = await db.docs.toArray();
    const doc = matchDoc(question, docs);
    const words = normalize(question).split(' ').length;
    if (doc && words > 3) return { kind: 'ask-library', question, docIds: [doc.id] };
    return { kind: 'ask-library', question };
  }

  return { kind: 'unknown', text };
}

/** A short human line for each intent, shown on the confirmation card. */
export function describeIntent(intent: VoiceIntent): { title: string; detail: string } {
  switch (intent.kind) {
    case 'play-doc': return { title: `Play “${intent.title}”`, detail: 'Start listening now, from where you left off.' };
    case 'play-queue': return { title: 'Play your queue', detail: 'Continue the listening queue, or start it from the top.' };
    case 'play-well': return { title: `Play “${intent.name}”`, detail: 'Build a queue from this well and start it.' };
    case 'open-doc': return { title: `Open “${intent.title}”`, detail: 'Open the book in the reader.' };
    case 'research': return { title: 'Research this subject', detail: `“${intent.prompt}” — in the research workspace.` };
    case 'ask-library': return { title: 'Ask your library', detail: intent.question };
    default: return { title: 'Not sure what that meant', detail: 'Try “play …”, “open …”, “research …” — or name a book, a well, or a subject.' };
  }
}
