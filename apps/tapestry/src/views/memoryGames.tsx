import { useMemo, useState } from 'react';
import { checkArrange, checkWord, confidenceFromScore, formatReference, hintFor, makeArrange, makeCloze, makeFinish, parseRefKey, referenceChoices, scoreCloze, scoreFinish } from '@wells/scripture';
import { useLiveQuery } from 'dexie-react-hooks';
import { db } from '../db';

type Mode = 'blanks' | 'finish' | 'arrange' | 'reference';
const MODES: Array<[Mode, string]> = [['blanks', 'Blanks'], ['finish', 'Finish it'], ['arrange', 'Arrange'], ['reference', 'Which verse?']];
const WELL_KNOWN = ['JHN.3.16', 'PSA.23.1', 'ROM.8.28', 'PHP.4.13', 'ISA.41.10', 'PRO.3.5', 'JOS.1.9', 'MAT.11.28'];
const fresh = () => Math.floor(Math.random() * 1e9);
const labelOf = (k: string) => { const r = parseRefKey(k); return r ? formatReference(r) : k; };

/** Four ways to practise a passage you are memorising. The words come from the translation; nothing is made up. A result only suggests a rating: you choose whether to save it. */
export function MemoryGames({ text, refKey, onRate }: { text: string; refKey: string; onRate: (c: 1 | 2 | 3 | 4 | 5) => void }) {
  const [mode, setMode] = useState<Mode>('blanks');
  const [seed, setSeed] = useState(fresh);
  const [result, setResult] = useState<number | null>(null);
  const again = () => { setSeed(fresh()); setResult(null); };
  const pick = (m: Mode) => { setMode(m); again(); };
  return (
    <div className="sec" aria-label="Memory games">
      <div className="b">Practise with a game</div>
      <div className="seg-row" role="tablist" aria-label="Game" style={{ marginTop: 10 }}>
        {MODES.map(([m, l]) => <button key={m} role="tab" aria-selected={mode === m} className="pill" aria-pressed={mode === m} onClick={() => pick(m)}>{l}</button>)}
      </div>
      <div key={`${mode}-${seed}`} style={{ marginTop: 14 }}>
        {mode === 'blanks' && <Blanks text={text} seed={seed} onDone={setResult} />}
        {mode === 'finish' && <Finish text={text} onDone={setResult} />}
        {mode === 'arrange' && <Arrange text={text} seed={seed} onDone={setResult} />}
        {mode === 'reference' && <Reference refKey={refKey} seed={seed} onDone={setResult} />}
      </div>
      {result !== null && (
        <div className="row" style={{ marginTop: 12, gap: 8, flexWrap: 'wrap' }} role="status">
          <span className="b">{Math.round(result * 100)}%</span>
          <button className="btn" onClick={again}>New puzzle</button>
          <button className="btn primary" onClick={() => onRate(confidenceFromScore(result))}>Save as {confidenceFromScore(result)} of 5</button>
        </div>
      )}
      <p className="sm mut" style={{ marginTop: 8 }}>A game only suggests how well you recalled it. Save it, or rate it yourself below.</p>
    </div>
  );
}

function Blanks({ text, seed, onDone }: { text: string; seed: number; onDone: (f: number) => void }) {
  const [level, setLevel] = useState<1 | 2 | 3 | 4>(2);
  const tokens = useMemo(() => makeCloze(text, level, seed), [text, level, seed]);
  const [typed, setTyped] = useState<Record<number, string>>({});
  const [checked, setChecked] = useState(false); const [hints, setHints] = useState(false);
  const s = scoreCloze(tokens, typed);
  return (
    <>
      <div className="seg-row" role="group" aria-label="Difficulty">{([1, 2, 3, 4] as const).map((l) => <button key={l} className="pill" aria-pressed={level === l} onClick={() => { setLevel(l); setTyped({}); setChecked(false); }}>{['Easy', 'Medium', 'Hard', 'Expert'][l - 1]}</button>)}</div>
      <p className="read" style={{ marginTop: 12 }}>{tokens.map((t, i) => t.blank
        ? <span key={i}><input className="input" style={{ width: `${Math.max(4, t.answer.length + 2)}ch`, minHeight: 34, padding: '0 6px', textAlign: 'center', display: 'inline-block', borderRadius: 8, outline: checked ? `2px solid ${checkWord(t.answer, typed[i] ?? '') ? 'var(--ok, #3f9b5f)' : 'var(--err, #c0503f)'}` : 'none' }} aria-label={`Word ${i + 1}`} value={typed[i] ?? ''} placeholder={hints ? hintFor(t) : ''} autoCapitalize="off" autoCorrect="off" spellCheck={false} onChange={(e) => { setTyped((x) => ({ ...x, [i]: e.target.value })); setChecked(false); }} />{' '}</span>
        : <span key={i}>{t.text} </span>)}</p>
      <div className="row" style={{ gap: 8, flexWrap: 'wrap' }}>
        <button className="btn primary" onClick={() => { setChecked(true); onDone(s.fraction); }}>Check</button>
        <button className="btn" onClick={() => setHints(true)} disabled={hints}>First letters</button>
      </div>
      {checked && <p className="sm" role="status" style={{ marginTop: 8 }}>{s.correct} of {s.total} right.</p>}
    </>
  );
}

function Finish({ text, onDone }: { text: string; onDone: (f: number) => void }) {
  const p = useMemo(() => makeFinish(text), [text]);
  const [typed, setTyped] = useState(''); const [done, setDone] = useState(false);
  if (!p) return <p className="mut">This passage is too short for this game. Try Blanks.</p>;
  return (
    <>
      <p className="read">{p.shown} …</p>
      <textarea className="ta" rows={3} value={typed} placeholder="Write the rest from memory" aria-label="The rest of the passage" autoCapitalize="off" autoCorrect="off" spellCheck={false} onChange={(e) => { setTyped(e.target.value); setDone(false); }} style={{ marginTop: 10, width: '100%' }} />
      <div className="row" style={{ marginTop: 8 }}><button className="btn primary" onClick={() => { setDone(true); onDone(scoreFinish(p.expected, typed).fraction); }}>Check</button></div>
      {done && <p className="read" style={{ marginTop: 10 }} role="status"><span className="sm mut">The passage continues:</span><br />{p.expected.join(' ')}</p>}
    </>
  );
}

function Arrange({ text, seed, onDone }: { text: string; seed: number; onDone: (f: number) => void }) {
  const p = useMemo(() => makeArrange(text, seed), [text, seed]);
  const [chosen, setChosen] = useState<string[]>([]); const [checked, setChecked] = useState(false);
  if (!p) return <p className="mut">This passage is too short for this game. Try Blanks.</p>;
  const left = p.pieces.filter((x) => chosen.filter((c) => c === x).length < p.pieces.filter((y) => y === x).length);
  const ok = checked && checkArrange(chosen, p.correct);
  return (
    <>
      <p className="sm mut">Tap the pieces in the order the passage goes.</p>
      <p className="read" style={{ minHeight: 48, marginTop: 8 }} aria-live="polite">{chosen.length ? chosen.map((c, i) => <button key={i} className="pill" style={{ margin: 3 }} onClick={() => { setChosen(chosen.filter((_, k) => k !== i)); setChecked(false); }} aria-label={`Remove ${c}`}>{c}</button>) : <span className="mut">Your order will appear here.</span>}</p>
      <div className="pills" style={{ marginTop: 8 }}>{left.map((x, i) => <button key={`${x}-${i}`} className="pill" onClick={() => { setChosen([...chosen, x]); setChecked(false); }}>{x}</button>)}</div>
      <div className="row" style={{ marginTop: 10, gap: 8 }}>
        <button className="btn primary" disabled={chosen.length !== p.correct.length} onClick={() => { setChecked(true); onDone(checkArrange(chosen, p.correct) ? 1 : chosen.filter((c, i) => c === p.correct[i]).length / p.correct.length); }}>Check</button>
        <button className="btn" onClick={() => { setChosen([]); setChecked(false); }}>Start over</button>
      </div>
      {checked && <p className="sm" role="status" style={{ marginTop: 8 }}>{ok ? 'In the right order.' : 'Not quite. Tap a piece to take it out and try again.'}</p>}
    </>
  );
}

function Reference({ refKey, seed, onDone }: { refKey: string; seed: number; onDone: (f: number) => void }) {
  const mine = useLiveQuery(async () => [...new Set([...(await db.items.toArray()).map((i) => i.ref ?? (i as { key?: string }).key ?? ''), ...(await db.memo.toArray()).map((m) => m.ref)])].filter(Boolean), [], [] as string[]);
  const choices = useMemo(() => referenceChoices(refKey, [...mine, ...WELL_KNOWN], seed), [refKey, mine, seed]);
  const [picked, setPicked] = useState<string | null>(null);
  return (
    <>
      <p className="sm mut">Which verse is this passage?</p>
      <div className="stack" style={{ marginTop: 8, display: 'flex', flexDirection: 'column', gap: 8 }}>
        {choices.map((c) => <button key={c} className="item" disabled={picked !== null} aria-pressed={picked === c} style={{ outline: picked ? (c === refKey ? '2px solid var(--ok, #3f9b5f)' : picked === c ? '2px solid var(--err, #c0503f)' : 'none') : 'none' }} onClick={() => { setPicked(c); onDone(c === refKey ? 1 : 0); }}><span className="t">{labelOf(c)}</span></button>)}
      </div>
      {picked && <p className="sm" role="status" style={{ marginTop: 8 }}>{picked === refKey ? 'Yes.' : `It is ${labelOf(refKey)}.`}</p>}
    </>
  );
}
