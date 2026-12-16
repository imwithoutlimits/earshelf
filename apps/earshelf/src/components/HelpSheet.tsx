import { useEffect, useState } from 'react';
import { useLiveQuery } from 'dexie-react-hooks';
import { X } from 'lucide-react';
import { db } from '../db';
import { launchAiResource, saveGeneratedCards } from '../aiResources';
import { ApiError, apiPost } from '../api';
import { ensureDocumentSynced } from '../sync';
import { askLibrary } from '../semantic';
import { useUser } from '../auth';
import { Sheet } from './Sheet';
import { UpgradeNote } from './UpgradeNote';
import { useHasFeature } from '../hooks';
import { Select } from '@wells/ui';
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

/**
 * "Help me understand": one place to turn what you are reading into understanding and something to review.
 * It only calls what the app already has (document questions, quiz and flashcards, library questions), says what each answer is based on,
 * and never saves anything for review unless you choose to. Saving twice never makes duplicates.
 */
export function HelpSheet({ docId, initial, onClose, onJump }: { docId: string; initial?: HelpAction; onClose: () => void; onJump?: (blockId: string) => void }) {
  const user = useUser();
  const canCompare = useHasFeature('cross_document_search');
  const doc = useLiveQuery(() => db.docs.get(docId), [docId]);
  const docs = useLiveQuery(() => db.docs.filter((doc) => !doc.ephemeral).toArray(), [], []);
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
    if (id === 'compare' && !canCompare) { setError('Comparing books is a Pro feature.'); return; }
    reset(); setBusy(id);
    try {
      await ensureDocumentSynced(doc.id);
      // The chosen section travels with the question (spec §4.2): the server restricts retrieval to that section.
      const ask = async (title: string, q: string) => ({ title, data: await apiPost<Answer>('/v1/ai/ask', { documentId: doc.id, question: q, ...(section ? { sectionId: section } : {}) }) });
      const task = async () => {
        if (id === 'explain') return { type: 'answer' as const, value: await ask('In plain language', `Explain ${scopeText} in simple, plain language for someone new to it.`) };
        if (id === 'keypoints') return { type: 'answer' as const, value: await ask('Key takeaways', `What are the most important takeaways from ${scopeText}? Give a short list.`) };
        if (id === 'example') return { type: 'answer' as const, value: await ask('Practical examples', `Give two or three practical examples of how the ideas in ${scopeText} can be applied.`) };
        if (id === 'questions') { const response = await apiPost<{ questions: Question[]; generationId?: string }>('/v1/ai/quiz', { documentId: doc.id, count: 5, ...(section ? { sectionId: section } : {}) }); return { type: 'questions' as const, value: response.questions, generationId: response.generationId }; }
        if (id === 'cards' || id === 'concepts') { const response = await apiPost<{ cards: Card[]; generationId?: string }>('/v1/ai/quiz', { documentId: doc.id, kind: 'flashcards', count: id === 'cards' ? 8 : 5, ...(section ? { sectionId: section } : {}) }); return { type: 'cards' as const, title: id === 'cards' ? 'Flashcards' : 'What to remember', value: response.cards, generationId: response.generationId }; }
        if (id === 'compare') {
          const b = docs.find((d) => d.id === other);
          if (!b) throw new Error('Choose a document to compare with.');
          const data = await askLibrary(`Compare “${doc.title}” and “${b.title}”. Where do they agree, where do they differ, and what does each add?`, [doc.id, b.id]);
          return { type: 'answer' as const, value: { title: `${doc.title} and ${b.title}`, data: { found: data.found, answer: data.answer, citations: data.citations.map((c) => ({ blockId: c.blockId, snippet: c.snippet, sectionTitle: c.sectionTitle, documentTitle: c.documentTitle })) } } };
        }
        throw new Error('That learning action is not available.');
      };
      const title = ACTIONS.find((a) => a.id === id)?.label ?? 'Learning resource';
      await launchAiResource({ docId: doc.id, title, kind: id === 'questions' ? 'quiz' : id === 'cards' || id === 'concepts' ? 'flashcards' : 'help', prompt: `${id}${section ? ` · ${secTitle}` : ''}` }, task, {
        onComplete: (result) => {
          if (result.type === 'answer') setAnswer(result.value);
          else if (result.type === 'questions') setQuestions(result.value);
          else { setCards({ title: result.title, items: result.value }); void saveGeneratedCards(doc.id, result.value).then((n) => setNote(`Generated and automatically saved ${n} new cards for spaced review. The resource is also in Activity for 90 days.`)); }
          if (result.type !== 'cards') setNote('Saved automatically in Activity. You can close this sheet while generation runs.');
        },
        onError: (e) => setError(e.message),
      });
      setNote('Generating in the background. You can close this sheet and continue using Earshelf; the result will appear in Activity when ready.');
    } catch (e) { setError(e instanceof ApiError || e instanceof Error ? e.message : 'Something went wrong. Try again.'); }
    finally { setBusy(null); }
  };
  // Opened from the end-of-book offer with an action already chosen: run it once.
  const [started, setStarted] = useState(false);
  useEffect(() => { if (doc && initial && !started && initial !== 'compare') { setStarted(true); void go(initial); } }, [doc?.id, initial, started]);



  return (
    <Sheet onClose={onClose} label="Help me understand" className="help-sheet">
      <header className="sheet-head"><h2>Help me understand</h2><button className="icon-btn" onClick={onClose} aria-label="Close"><X size={22} /></button></header>
      {!user ? <p className="hint">Sign in to use this.</p> : !doc ? <p className="hint">Loading…</p> : (
        <>
          <p className="hint">{doc.title}</p>
          <label className="field">What to look at
            <Select value={section} onChange={(e) => { setSection(e.target.value); reset(); }}><option value="">The whole document</option>{sections.map((s) => <option key={s.id} value={s.id}>{s.title}</option>)}</Select>
          </label>
          <div className="help-grid" role="group" aria-label="What would help">
            {ACTIONS.map((a) => <button key={a.id} className="help-card" disabled={!!busy || (a.id === 'compare' && !canCompare)} aria-busy={busy === a.id} onClick={() => void go(a.id)}><span className="help-title">{busy === a.id ? 'Working…' : a.label}</span><span className="help-hint">{a.hint}</span></button>)}
          </div>
          {!canCompare && <UpgradeNote>Compare this book with another one using Pro.</UpgradeNote>}
          <label className="field">Compare with
            <Select value={other} onChange={(e) => setOther(e.target.value)}><option value="">Choose a document…</option>{docs.filter((d) => d.id !== docId).map((d) => <option key={d.id} value={d.id}>{d.title}</option>)}</Select>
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
              <p className="ok-text">These cards were automatically saved to spaced review and will remain there until you delete them.</p>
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
