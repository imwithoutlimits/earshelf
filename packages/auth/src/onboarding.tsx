/**
 * First-run onboarding, distinct per app (not one flow recoloured).
 * WellGems: contemplative 4 screens — welcome, pin Wells, weekly rhythm,
 * first listen/sync. Finishora: reading equivalent — welcome, what you
 * save, daily listening rhythm, first listen/import+sync.
 * Apps own persistence via callbacks; this component owns the flow/copy.
 */
import { useState } from "react";
import "./onboarding.css";

export type WellChoice = { id: string; name: string; blurb: string };
export const WELLGEM_WELLS: WellChoice[] = [
  { id: "peace-when-worried", name: "Peace When Worried", blurb: "Passages to quiet anxious thoughts and rest in God’s care." },
  { id: "courage-for-difficult-days", name: "Courage for Difficult Days", blurb: "Passages for strength and steadiness when the road feels heavy." },
  { id: "faith-and-trust", name: "Faith and Trust", blurb: "Passages about trusting when things are unclear." },
  { id: "wisdom-and-direction", name: "Wisdom and Direction", blurb: "Passages for clarity when decisions lie ahead." },
  { id: "healing-and-comfort", name: "Healing and Comfort", blurb: "Passages of restoration for weary bodies and minds." },
  { id: "grief-and-comfort", name: "Grief and Comfort", blurb: "Passages that sit gently with sorrow and hold onto hope." },
  { id: "purpose-and-calling", name: "Purpose and Calling", blurb: "Passages to anchor your work, gifts, and direction." },
  { id: "provision-and-contentment", name: "Provision and Contentment", blurb: "Passages on daily bread, gratitude, and peace with enough." },
];

const FINISHORA_FOCUS: WellChoice[] = [
  { id: "long-form", name: "Books & Long-Form", blurb: "Finish books, PDFs, reports and the long reads waiting on your shelf." },
  { id: "retention", name: "Study & Retention", blurb: "Summaries, flashcards and recall prompts that help ideas stick." },
  { id: "research", name: "Web Research Workstation", blurb: "Turn a question into a cited brief from sources you can inspect." },
  { id: "library-qa", name: "Library Q&A & Synthesis", blurb: "Ask across your documents and hear answers grounded in passages." },
];

function NextArrow({ onNext, disabled }: { onNext: () => void; disabled?: boolean }) {
  return <button type="button" className="ob-next" aria-label="Next slide" disabled={disabled} onClick={onNext}>→</button>;
}

function Dots({ step }: { step: number }) {
  return <div className="ob-dots" aria-label={`Step ${step + 1} of 4`}>{[0,1,2,3].map(i => <span key={i} className={i === step ? "ob-dot ob-dot--on" : "ob-dot"} />)}</div>;
}

export function WellGemsOnboarding({ onPinWells, onRhythm, onFirstListen, onSync, onSignIn, onDone }: {
  onPinWells: (ids: string[]) => void;
  onRhythm: (days: number, remindAt: string | null) => void;
  onFirstListen: (wellId: string) => void;
  onSync: () => void;
  onSignIn: () => void;
  onDone: () => void;
}) {
  const [step, setStep] = useState(0);
  const [picked, setPicked] = useState<string[]>(["peace-when-worried", "faith-and-trust", "courage-for-difficult-days"]);
  const [days, setDays] = useState(5);
  const [remind, setRemind] = useState(false);
  const toggle = (id: string) => setPicked(p => p.includes(id) ? p.filter(x => x !== id) : [...p, id]);
  const top = WELLGEM_WELLS.find(w => w.id === picked[0]) ?? WELLGEM_WELLS[0]!;
  return (
    <div className="ob-screen ob-screen--wellgems">
      <Dots step={step} />
      {step === 0 && <>
        <p className="ob-wordmark">WellGems</p>
        <div className="ob-constellation" aria-hidden="true">✦ · ✦<br/>· ✦ ·</div>
        <h1>Draw deeply from Scripture.</h1>
        <p className="ob-sub">Curated Wells of passages for the season you are walking through today.</p>
        <button className="ob-cta" onClick={() => setStep(1)}>Choose your Wells</button>
        <button className="ob-link" onClick={onSignIn}>Already have a thread? Sign in</button>
        <NextArrow onNext={() => setStep(1)} />
      </>}
      {step === 1 && <>
        <h1>Which Wells do you need right now?</h1>
        <p className="ob-sub">Select two or more to pin to your Home screen. You can rearrange or add your own anytime.</p>
        <div className="ob-cards">{WELLGEM_WELLS.map(w => (
          <button key={w.id} className={picked.includes(w.id) ? "ob-card ob-card--on" : "ob-card"} aria-pressed={picked.includes(w.id)} onClick={() => toggle(w.id)}>
            <strong>{w.name}</strong><span>{w.blurb}</span><em>{picked.includes(w.id) ? "Pinned" : "Pin"}</em>
          </button>))}</div>
        <button className="ob-cta" disabled={picked.length < 1} onClick={() => { onPinWells(picked); setStep(2); }}>Pin {picked.length} Well{picked.length === 1 ? "" : "s"}</button>
        <button className="ob-link" onClick={() => setStep(2)}>Skip for now</button>
        <NextArrow disabled={picked.length < 1} onNext={() => { onPinWells(picked); setStep(2); }} />
      </>}
      {step === 2 && <>
        <h1>Weave a gentle weekly thread.</h1>
        <p className="ob-sub">One minute of listening, saving, or reflecting counts. One rest day each week keeps your thread whole.</p>
        <div className="ob-pills" role="radiogroup" aria-label="Days per week">{[3,4,5,6,7].map(d => (
          <button key={d} role="radio" aria-checked={days === d} className={days === d ? "ob-pill ob-pill--on" : "ob-pill"} onClick={() => setDays(d)}>{d} days</button>))}</div>
        <label className="ob-toggle"><input type="checkbox" checked={remind} onChange={e => setRemind(e.target.checked)} /> Remind me gently at 8:00 AM</label>
        <button className="ob-cta" onClick={() => { onRhythm(days, remind ? "08:00" : null); setStep(3); }}>Set {days}-day target</button>
        <NextArrow onNext={() => { onRhythm(days, remind ? "08:00" : null); setStep(3); }} />
      </>}
      {step === 3 && <>
        <h1>Your first Well is ready.</h1>
        <p className="ob-sub">Begin with one quiet minute in {top.name}, or back up your local thread across devices.</p>
        <button className="ob-cta" onClick={() => { onFirstListen(top.id); onDone(); }}>▶ Listen for 1 minute</button>
        <button className="ob-link" onClick={onSync}>Back up with Google or Email</button>
        <button className="ob-link" onClick={onDone}>Explore on my own</button>
      </>}
    </div>
  );
}

export function FinishoraOnboarding({ onSaves, onRhythm, onImport, onResearch, onSync, onSignIn, onDone }: {
  onSaves: (ids: string[]) => void;
  onRhythm: (minutes: number, days: number, remindAt: string | null) => void;
  onImport: () => void;
  onResearch: () => void;
  onSync: () => void;
  onSignIn: () => void;
  onDone: () => void;
}) {
  const [step, setStep] = useState(0);
  const [picked, setPicked] = useState<string[]>(["long-form", "retention"]);
  const [minutes, setMinutes] = useState(15);
  const [days, setDays] = useState(5);
  const [remind, setRemind] = useState(false);
  const toggle = (id: string) => setPicked(p => p.includes(id) ? p.filter(x => x !== id) : [...p, id]);
  const saveFocus = () => { onSaves(picked); setStep(2); };
  const saveRhythm = () => { onRhythm(minutes, days, remind ? "08:00" : null); setStep(3); };
  return (
    <div className="ob-screen ob-screen--finishora">
      <Dots step={step} />
      {step === 0 && <>
        <p className="ob-wordmark">Finishora</p>
        <div className="ob-preview" aria-label="Preview: a passage being narrated, cited and turned into a flashcard">
          <div className="ob-preview-head"><span className="ob-preview-play" aria-hidden="true">▶</span><div><strong>Chapter 4 · Deep Work</strong><span>Narration · 12:40 left</span></div><em>✓</em></div>
          <p>“Attention is the rarest and purest form of generosity.”</p>
          <div className="ob-preview-meta"><span>Source passage · p. 84</span><span>Flashcard ready</span></div>
          <div className="ob-preview-progress" aria-hidden="true"><span /></div>
        </div>
        <h1>Read deeply. Listen anywhere. Remember what matters.</h1>
        <p className="ob-sub">Turn books, articles, reports and web research into an active library you can listen to, question and retain.</p>
        <button className="ob-cta" onClick={() => setStep(1)}>Set up your library</button>
        <button className="ob-link" onClick={onSignIn}>Already have a library? Sign in</button>
        <NextArrow onNext={() => setStep(1)} />
      </>}
      {step === 1 && <>
        <button className="ob-skip" onClick={() => setStep(2)}>Skip</button>
        <h1>How will you use Finishora most?</h1>
        <p className="ob-sub">Choose your focus. We’ll tune your shelves, study tools and first actions around it.</p>
        <div className="ob-cards">{FINISHORA_FOCUS.map(w => (
          <button key={w.id} className={picked.includes(w.id) ? "ob-card ob-card--on" : "ob-card"} aria-pressed={picked.includes(w.id)} onClick={() => toggle(w.id)}>
            <strong>{w.name}</strong><span>{w.blurb}</span><em>{picked.includes(w.id) ? "Selected" : "Select"}</em>
          </button>))}</div>
        <button className="ob-cta" disabled={picked.length < 1} onClick={saveFocus}>Continue</button>
        <NextArrow disabled={picked.length < 1} onNext={saveFocus} />
      </>}
      {step === 2 && <>
        <h1>Build a steady reading &amp; recall rhythm.</h1>
        <p className="ob-sub">A few focused minutes most days beats a perfect Sunday. Keep one rest day — your thread stays whole.</p>
        <div className="ob-pills" role="radiogroup" aria-label="Minutes a day">{[5,10,15,30].map(m => (
          <button key={m} role="radio" aria-checked={minutes === m} className={minutes === m ? "ob-pill ob-pill--on" : "ob-pill"} onClick={() => setMinutes(m)}>{m} min</button>))}</div>
        <div className="ob-pills" role="radiogroup" aria-label="Days a week">{[3,4,5,6,7].map(d => (
          <button key={d} role="radio" aria-checked={days === d} className={days === d ? "ob-pill ob-pill--on" : "ob-pill"} onClick={() => setDays(d)}>{d} days</button>))}</div>
        <label className="ob-toggle"><input type="checkbox" checked={remind} onChange={e => setRemind(e.target.checked)} /> Remind me gently at 8:00 AM</label>
        <button className="ob-cta" onClick={saveRhythm}>Set my rhythm</button>
        <NextArrow onNext={saveRhythm} />
      </>}
      {step === 3 && <>
        <div className="ob-shelf" aria-hidden="true">▮▮▮ ✓</div>
        <h1>Your library is ready on this device.</h1>
        <p className="ob-sub">Start with one document or one research question. Sign in whenever you want everything to sync.</p>
        <button className="ob-cta" onClick={onImport}>Import your first document</button>
        <button className="ob-link" onClick={onResearch}>Start a quick web research brief</button>
        <button className="ob-link" onClick={onSync}>Sign in to sync</button>
        <button className="ob-link" onClick={onDone}>Explore locally first</button>
        <p className="ob-trust">Your documents stay yours — AI answers always cite your source passages.</p>
      </>}
    </div>
  );
}
