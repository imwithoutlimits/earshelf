export function WellIllustration() {
  return <svg className="brand-illustration well-illustration" viewBox="0 0 320 210" role="img" aria-label="A quiet stone well with a page resting in its warm light" focusable="false">
    <defs><linearGradient id="well-stone" x1="0" y1="0" x2="1" y2="1"><stop stopColor="#e8d9c6"/><stop offset="1" stopColor="#c9b49c"/></linearGradient><radialGradient id="well-light"><stop stopColor="#d9b77e" stopOpacity=".5"/><stop offset="1" stopColor="#d9b77e" stopOpacity="0"/></radialGradient></defs>
    <ellipse cx="160" cy="174" rx="124" ry="25" fill="url(#well-light)"/>
    <path d="M83 93h154l-13 68c-2 10-11 17-21 17h-86c-10 0-19-7-21-17z" fill="url(#well-stone)" stroke="#a9957f" strokeWidth="2"/>
    <path d="M75 91c0-13 38-24 85-24s85 11 85 24-38 24-85 24S75 104 75 91z" fill="#e9ddce" stroke="#a9957f" strokeWidth="2"/>
    <path d="M91 92c0-8 31-15 69-15s69 7 69 15-31 15-69 15-69-7-69-15z" fill="#6c536c" opacity=".8"/>
    <path d="M105 125h110M110 143h100M119 160h82" stroke="#b39f88" strokeWidth="3" strokeLinecap="round" opacity=".7"/>
    <path d="M129 52c15-16 47-20 62-3 8 9 5 23-7 31l-22 14-20-16c-13-10-21-17-13-26z" fill="#fffcf7" stroke="#b99d79" strokeWidth="2"/>
    <path d="M158 47v39M139 57c8-4 15-3 19 1M177 56c-7-3-13-2-19 2" stroke="#c7b79f" strokeWidth="2" strokeLinecap="round"/>
    <path d="M160 18v13M146 25l-5 8M174 25l5 8" stroke="#c39562" strokeWidth="2.5" strokeLinecap="round"/><circle cx="160" cy="15" r="4" fill="#c39562"/>
    <path d="M50 83c-8 8-11 17-8 27M270 83c8 8 11 17 8 27" fill="none" stroke="#c39562" strokeWidth="2" strokeLinecap="round" opacity=".8"/>
  </svg>;
}
