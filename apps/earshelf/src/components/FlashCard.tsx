import { useRef, useState } from 'react';

const COLOURS = ['#6b1e3f', '#14547a', '#2f6b45', '#a4461f', '#4b3a8f', '#8a6414'];
let ctx: AudioContext | null = null;
function swoosh() {
  try {
    ctx ??= new AudioContext(); void ctx.resume();
    const n = Math.floor(ctx.sampleRate * 0.3), buf = ctx.createBuffer(1, n, ctx.sampleRate), d = buf.getChannelData(0);
    for (let i = 0; i < n; i++) d[i] = (Math.random() * 2 - 1) * Math.sin((Math.PI * i) / n);
    const src = ctx.createBufferSource(), f = ctx.createBiquadFilter(), g = ctx.createGain(), t = ctx.currentTime;
    src.buffer = buf; f.type = 'bandpass'; f.frequency.setValueAtTime(400, t); f.frequency.exponentialRampToValueAtTime(3200, t + 0.28); g.gain.value = 0.5;
    src.connect(f).connect(g).connect(ctx.destination); src.start();
  } catch { /* no audio */ }
}

/** Tap to flip; swipe right if you knew it, left if you did not. */
export function FlashCard({ id, front, back, shown, onFlip, onSwipe }: { id: string; front: string; back: string; shown: boolean; onFlip: () => void; onSwipe: (knew: boolean) => void }) {
  const [x, setX] = useState(0); const [drag, setDrag] = useState(false); const start = useRef<number | null>(null);
  const colour = COLOURS[[...id].reduce((n, c) => n + c.charCodeAt(0), 0) % COLOURS.length];
  const end = (cancel: boolean) => {
    if (start.current === null) return; start.current = null; setDrag(false);
    if (!cancel && Math.abs(x) > 90) { const knew = x > 0; swoosh(); setX(knew ? 700 : -700); window.setTimeout(() => { onSwipe(knew); setX(0); }, 220); return; }
    if (!cancel && Math.abs(x) < 8) onFlip();
    setX(0);
  };
  return (
    <div role="button" tabIndex={0} aria-label={shown ? back : front} className="reading"
      onPointerDown={(e) => { start.current = e.clientX; setDrag(true); e.currentTarget.setPointerCapture(e.pointerId); }}
      onPointerMove={(e) => { if (start.current !== null) setX(e.clientX - start.current); }}
      onPointerUp={() => end(false)} onPointerCancel={() => end(true)}
      onKeyDown={(e) => { if (e.key === 'Enter') onFlip(); }}
      style={{ touchAction: 'pan-y', userSelect: 'none', cursor: 'grab', minHeight: 300, display: 'flex', flexDirection: 'column', alignItems: 'center', justifyContent: 'center', textAlign: 'center', gap: 16, padding: 24, borderRadius: 22, color: '#fff', background: colour, boxShadow: '0 14px 30px rgba(0,0,0,.3)', transform: `translateX(${x}px) rotate(${x / 25}deg)`, transition: drag ? 'none' : 'transform .22s ease-out' }}>
      <small style={{ opacity: .75 }}>{shown ? 'Answer' : 'Question'}</small>
      <div style={{ fontSize: 22, lineHeight: 1.45 }}>{shown ? back : front}</div>
      <small style={{ opacity: .75 }}>Tap to flip · swipe right if you knew it, left if not</small>
    </div>
  );
}
