import { useState } from 'react';
import { useLiveQuery } from 'dexie-react-hooks';
import { X } from 'lucide-react';
import { NEW_CARD_STATE } from '@wells/core';
import { db, uid } from '../db';
import { ApiError, apiPost } from '../supabase';
import { ensureDocumentSynced } from '../sync';
import { askLibrary } from '../semantic';
import { useUser } from '../auth';
import { Sheet } from './Sheet';

export type HelpAction = 'explain' | 'keypoints' | 'example' | 'questions' | 'cards' | 'concepts' | 'compare';
interface Citation { sectionTitle?: string; snippet: string; blockId: string; documentTitle?: string }
interface Answer { found: boolean; answer: string; citations: Citation[] }
interface Question { type: 'mcq' | 'tf' | 'fill'; question: string; options?: string[]; answer: string | number | boolean; explanation: string; blockId: string }
interface Card { front: string; back: string; blockId: string }

const ACTIONS: Array<{ id: HelpAction; label: string; hint: string }> = [
  { id: 'explain', label: 'Explain it simply', hint: 'Plain language' },
  { id: 'keypoints', label: 'Key takeaways', hint: 'What matters most' },
  { id: 'example', label: 'Practical examples', hint: 'How to apply it' },
  { id: 'questions', label: 'Test my understanding', hint: '5 questions' },
  { id: 'cards', label: 'Make flashcards', hint: 'To review later' },
  { id: 'concepts', label: 'What to remember', hint: '5 key ideas, saved for review' },
  { id: 'compare', label: 'Compare with another', hint: 'Needs Pro' },
];
const norm = (s: string) => s.replace(/\s+/g, ' ').trim().toLowerCase();

/**
 * "Help me understand": one place to turn what you are reading into understanding and something to review.
 * It only calls what the app already has (document questions, quiz and flashcards, library questions), says what each answer is based on,
 * and never saves anything for review unless you choose to. Saving twice never makes duplicates.
 */
export function HelpSheet({ docId, initial, onClose, onJump }: { docId: string; initial?: HelpAction; onClose: () => void; onJump?: (blockId: string) => void }) {
  const user = useUser();
  const doc = useLiveQuery(() => db.docs.get(docId), [docId]);
  const docs = useLiveQuery(() => db.docs.toArray(), [], []);
  const [section, setSection] = useState('');
  const [other, setOther] = useState('');
  const [busy, setBusy] = useState<HelpAction | null>(null);
  const [error, setError] = useState('');
  const [answer, setAnswer] = useState<{ title: string; data: Answer } | null>(null);
  const [questions, setQuestions] = useState<Question[] | null>(null);
  const [cards, setCards] = useState<{ title: string; items: Card[] } | null>(null);
  const [note, setNote] = useState('');
  const sections = doc?.parsed.sections.filter((s) => s.blockIds.length > 0).slice(0, 80) ?? [];
  const secTitle = sections.find((s) => s.id === section)?.title;
  const scopeText = secTitle ? `the section “${secTitle}”` : 'this document';

  const reset = () => { setError(''); setNote(''); setAnswer(null); setQuestions(null); setCards(null); };
  const go = async (id: HelpAction) => {
    if (!doc || busy) return;
    reset(); setBusy(id);
    try {
      await ensureDocumentSynced(doc.id);
      const ask = async (title: string, q: string) => setAnswer({ title, data: await apiPost<Answer>('/v1/ai/ask', { documentId: doc.id, question: q }) });
      if (id === 'explain') await ask('In plain language', `Explain ${scopeText} in simple, plain language for someone new to it.`);
      else if (id === 'keypoints') await ask('Key takeaways', `What are the most important takeaways from ${scopeText}? Give a short list.`);
      else if (id === 'example') await ask('Practical examples', `Give two or three practical examples of how the ideas in ${scopeText} can be applied.`);
      else if (id === 'questions') setQuestions((await apiPost<{ questions: Question[] }>('/v1/ai/quiz', { documentId: doc.id, count: 5, ...(section ? { sectionId: section } : {}) })).questions);
      else if (id === 'cards' || id === 'concepts') setCards({ title: id === 'cards' ? 'Flashcards' : 'What to remember', items: (await apiPost<{ cards: Card[] }>('/v1/ai/quiz', { documentId: doc.id, kind: 'flashcards', count: id === 'cards' ? 8 : 5, ...(section ? { sectionId: section } : {}) })).cards });
      else if (id === 'compare') {
        const b = docs.find((d) => d.id === other);
        if (!b) { setError('Choose a document to compare with.'); return; }
        const data = await askLibrary(`Compare “${doc.title}” and “${b.title}”. Where do they agree, where do they differ, and what does each add?`);
        setAnswer({ title: `${doc.title} and ${b.title}`, data: { found: data.found, answer: data.answer, citations: data.citations.map((c) => ({ blockId: c.blockId, snippet: c.snippet, sectionTitle: c.sectionTitle, documentTitle: c.documentTitle })) } });
      }
    } catch (e) { setError(e instanceof ApiError || e instanceof Error ? e.message : 'Something went wrong. Try again.'); }
    finally { setBusy(null); }
  };
  // Opened from the end-of-book offer with an action already chosen: run it once.
  const [started, setStarted] = useState(false);
  if (doc && initial && !started && initial !== 'compare') { setStarted(true); void go(initial); }

  const saveCards = async (items: Card[]) => {
    if (!doc) return;
    const have = new Set((await db.cards.where('docId').equals(doc.id).toArray()).filter((c) => !c.deletedAt).map((c) => norm(c.front)));
    const fresh = items.filter((c) => !have.has(norm(c.front)));
    const now = Date.now();
    if (fresh.length) await db.cards.bulkAdd(fresh.map((c) => ({ id: uid(), docId: doc.id, front: c.front, back: c.back, blockId: c.blockId, ...NEW_CARD_STATE(now), createdAt: now, updatedAt: now })));
    const skipped = items.length - fresh.length;
    setNote(fresh.length ? `Saved ${fresh.length} ${fresh.length === 1 ? 'card' : 'cards'}. They are due now, in your review.${skipped ? ` ${skipped} already saved, so skipped.` : ''}` : 'These are already saved, so nothing was added.');
  };

  return (
    <Sheet onClose={onClose} label="Help me understand" className="help-sheet">
      <header className="sheet-head"><h2>Help me understand</h2><button className="icon-btn" onClick={onClose} aria-label="Close"><X size={22} /></button></header>
      {!user ? <p className="hint">Sign in to use this.</p> : !doc ? <p className="hint">Loading…</p> : (
        <>
          <p className="hint">{doc.title}</p>
          <label className="field">What to look at
            <select value={section} onChange={(e) => { setSection(e.target.value); reset(); }}><option value="">The whole document</option>{sections.map((s) => <option key={s.id} value={s.id}>{s.title}</option>)}</select>
          </label>
          <div className="help-grid" role="group" aria-label="What would help">
            {ACTIONS.map((a) => <button key={a.id} className="help-card" disabled={!!busy} aria-busy={busy === a.id} onClick={() => void go(a.id)}><span className="help-title">{busy === a.id ? 'Working…' : a.label}</span><span className="help-hint">{a.hint}</span></button>)}
          </div>
          <label className="field">Compare with
            <select value={other} onChange={(e) => setOther(e.target.value)}><option value="">Choose a document…</option>{docs.filter((d) => d.id !== docId).map((d) => <option key={d.id} value={d.id}>{d.title}</option>)}</select>
          </label>
          {error && <p role="alert" className="error-text">{error}</p>}
          {note && <p className="hint" role="status">{note}</p>}

          {answer && (
            <div className="card stack" aria-live="polite">
              <p className="ai-label">AI-generated from {scopeText}. It can make mistakes, so check anything important against the document.</p>
              <h3 className="sub">{answer.title}</h3>
              {answer.data.found ? <p style={{ whiteSpace: 'pre-wrap' }}>{answer.data.answer}</p> : <p>This could not be found in the text, so nothing is claimed.</p>}
              {answer.data.citations.length > 0 && <div><p className="eyebrow">Based on</p><ul className="cite-list">{answer.data.citations.map((c, i) => <li key={i}><button className="cite" onClick={() => { if (onJump) { onJump(c.blockId); onClose(); } }} disabled={!onJump}><strong>{c.documentTitle ? `${c.documentTitle} · ` : ''}{c.sectionTitle}</strong><span>{c.snippet}</span></button></li>)}</ul></div>}
            </div>
          )}

          {questions && <QuestionList items={questions} />}

          {cards && (
            <div className="card stack">
              <h3 className="sub">{cards.title}</h3>
              <ul className="card-preview">{cards.items.map((c, i) => <li key={i}><strong>{c.front}</strong><span>{c.back}</span></li>)}</ul>
              <button className="btn primary" onClick={() => void saveCards(cards.items)}>Save {cards.items.length} for review</button>
            </div>
          )}
        </>
      )}
    </Sheet>
  );
}

/** Questions one at a time to answer in your head or tap; the answer and why appear when you ask. */
function QuestionList({ items }: { items: Question[] }) {
  const [shown, setShown] = useState<Record<number, boolean>>({});
  const [pick, setPick] = useState<Record<number, string | number | boolean>>({});
  return (
    <div className="card stack">
      <p className="ai-label">AI-generated. Check the answers against the document.</p>
      <ol className="quiz-list">
        {items.map((q, i) => (
          <li key={i}>
            <p><strong>{q.question}</strong></p>
            {q.type === 'mcq' && <div className="chip-row">{q.options!.map((o, k) => <button key={k} className="chip-pill" aria-pressed={pick[i] === k} onClick={() => { setPick({ ...pick, [i]: k }); setShown({ ...shown, [i]: true }); }}>{'ABCD'[k]}. {o}</button>)}</div>}
            {q.type === 'tf' && <div className="chip-row">{[true, false].map((v) => <button key={String(v)} className="chip-pill" aria-pressed={pick[i] === v} onClick={() => { setPick({ ...pick, [i]: v }); setShown({ ...shown, [i]: true }); }}>{v ? 'True' : 'False'}</button>)}</div>}
            {q.type === 'fill' && !shown[i] && <button className="chip" onClick={() => setShown({ ...shown, [i]: true })}>Show answer</button>}
            {shown[i] && <p className="hint" role="status">{q.type === 'mcq' ? `${'ABCD'[q.answer as number]}. ${q.options![q.answer as number]}` : q.type === 'tf' ? (q.answer ? 'True' : 'False') : String(q.answer)}. {q.explanation}{pick[i] !== undefined && (pick[i] === q.answer ? ' You got it.' : ' Not quite.')}</p>}
          </li>
        ))}
      </ol>
    </div>
  );
}
