import { useEffect, useState } from 'react';

export function AiPrivacyConsent({ userId }: { userId?: string }) {
  const key = `tapestry-gemini-consent:${userId ?? 'device'}`;
  const [choice, setChoice] = useState<string | null>(() => { try { return localStorage.getItem(key); } catch { return 'no'; } });
  useEffect(() => { try { setChoice(localStorage.getItem(key)); } catch { setChoice('no'); } }, [key]);
  const save = (value: 'yes' | 'no') => {
    try { localStorage.setItem(key, value); setChoice(value); }
    catch { setChoice('no'); }
  };
  return <div className="sec">
    <div className="b">AI privacy choice</div>
    <p className="mut sm" style={{ marginTop: 7 }}>Some advanced AI requests can use Google Gemini. If allowed, the passage text and prompt needed for that feature are sent to Google to generate a response. Google's free AI Studio tier may use submitted content to improve Google products; paid-tier data-use terms differ. If you decline, Tapestry uses the other configured providers. Scripture text itself continues to come from the app's Bible database, never from AI.</p>
    <p className="mut sm" role="status" style={{ marginTop: 7 }}>{choice === 'yes' ? 'Google Gemini is allowed on this device.' : choice === 'no' ? 'Google Gemini is not allowed.' : 'Choose whether Google Gemini may process your AI requests on this device.'}</p>
    <div className="row" role="group" aria-label="Gemini privacy choice" style={{ marginTop: 8, flexWrap: 'wrap', position: 'relative', zIndex: 1 }}><button className="btn" type="button" style={{ pointerEvents: 'auto', touchAction: 'manipulation' }} aria-pressed={choice === 'no'} onClick={(event) => { event.stopPropagation(); save('no'); }}>Don't allow</button><button className="btn primary" type="button" style={{ pointerEvents: 'auto', touchAction: 'manipulation' }} aria-pressed={choice === 'yes'} onClick={(event) => { event.stopPropagation(); save('yes'); }}>Allow Gemini</button></div>
  </div>;
}
