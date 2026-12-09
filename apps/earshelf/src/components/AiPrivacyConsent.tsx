import { useEffect, useState } from 'react';

export function AiPrivacyConsent({ userId }: { userId?: string }) {
  const key = `earshelf-gemini-consent:${userId ?? 'device'}`;
  const [choice, setChoice] = useState<string | null>(() => { try { return localStorage.getItem(key); } catch { return 'no'; } });
  useEffect(() => { try { setChoice(localStorage.getItem(key)); } catch { setChoice('no'); } }, [key]);
  const save = (value: 'yes' | 'no') => {
    try { localStorage.setItem(key, value); setChoice(value); }
    catch { setChoice('no'); }
  };
  return <div className="card stack">
    <h2 className="sub">AI privacy choice</h2>
    <p className="hint">Some advanced AI requests can use Google Gemini. If you allow it, the text needed for that feature (which may include excerpts from your documents) is sent to Google to generate the answer. Google's free AI Studio tier may use submitted content to improve Google products; paid-tier data-use terms differ. If you decline, Earshelf uses the other configured AI providers instead.</p>
    {choice === null ? <p className="hint">Choose whether Google Gemini may process your AI requests on this device.</p> : <p className="hint" role="status">{choice === 'yes' ? 'Google Gemini is allowed on this device. You can change this at any time.' : 'Google Gemini is not allowed. Other AI providers will be used.'}</p>}
    <div className="row-end" role="group" aria-label="Gemini privacy choice"><button className="btn" type="button" style={{ position: 'relative', zIndex: 1, pointerEvents: 'auto', touchAction: 'manipulation' }} aria-pressed={choice === 'no'} onClick={(event) => { event.stopPropagation(); save('no'); }}>Don't allow</button><button className="btn primary" type="button" style={{ position: 'relative', zIndex: 1, pointerEvents: 'auto', touchAction: 'manipulation' }} aria-pressed={choice === 'yes'} onClick={(event) => { event.stopPropagation(); save('yes'); }}>Allow Gemini</button></div>
  </div>;
}
