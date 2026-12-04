import { h, s, num } from './ui.js';

const COLORS = ['var(--c1)', 'var(--c2)', 'var(--c3)', 'var(--c4)', 'var(--c5)', 'var(--c6)', 'var(--c7)'];
export const color = (i) => COLORS[i % COLORS.length];
const nice = (max) => { if (max <= 0) return 1; const p = 10 ** Math.floor(Math.log10(max)); const f = max / p; return (f <= 1 ? 1 : f <= 2 ? 2 : f <= 5 ? 5 : 10) * p; };

/** Redraws a chart when its box changes width. */
function responsive(box, draw) { let w = 0; const go = () => { const nw = Math.round(box.clientWidth); if (nw && nw !== w) { w = nw; draw(nw); } }; new ResizeObserver(go).observe(box); queueMicrotask(go); return box; }

/**
 * Line / area chart. series: [{ name, color, values: [number|null] }], labels: [string] (same length as values).
 * Hover or touch shows the value of every series on that day.
 */
export function lineChart({ labels, series, height = 230, fmt = num, area = true, yMax }) {
  const box = h('div', { class: 'chart' });
  const draw = (W) => {
    box.replaceChildren();
    const pad = { l: 38, r: 10, t: 10, b: 24 }, H = height, iw = W - pad.l - pad.r, ih = H - pad.t - pad.b;
    const all = series.flatMap((x) => x.values.filter((v) => v !== null && v !== undefined));
    const top = yMax ?? nice(Math.max(1, ...all) * 1.05);
    const X = (i) => pad.l + (labels.length < 2 ? iw / 2 : (i / (labels.length - 1)) * iw), Y = (v) => pad.t + ih - (v / top) * ih;
    const svg = s('svg', { viewBox: `0 0 ${W} ${H}`, role: 'img', 'aria-label': series.map((x) => x.name).join(', ') });
    const grid = s('g', { class: 'grid axis' });
    for (let i = 0; i <= 4; i++) { const v = (top / 4) * i, y = Y(v); grid.append(s('line', { x1: pad.l, x2: W - pad.r, y1: y, y2: y }), s('text', { x: pad.l - 6, y: y + 4, 'text-anchor': 'end' }, fmt(v))); }
    const step = Math.max(1, Math.ceil(labels.length / Math.max(2, Math.floor(iw / 78))));
    labels.forEach((l, i) => { const nearEnd = i !== labels.length - 1 && labels.length - 1 - i < Math.ceil(step * 0.75); if ((i % step === 0 && !nearEnd) || i === labels.length - 1) grid.append(s('text', { x: X(i), y: H - 6, 'text-anchor': i === 0 ? 'start' : i === labels.length - 1 ? 'end' : 'middle' }, l)); });
    svg.append(grid);
    series.forEach((ser, si) => {
      const pts = ser.values.map((v, i) => (v === null || v === undefined ? null : [X(i), Y(v)]));
      let d = '', pen = false; for (const p of pts) { if (!p) { pen = false; continue; } d += `${pen ? 'L' : 'M'}${p[0].toFixed(1)} ${p[1].toFixed(1)}`; pen = true; }
      const c = ser.color ?? color(si);
      if (area && si === 0 && pts.every(Boolean)) svg.append(s('path', { d: `${d}L${X(labels.length - 1)} ${Y(0)}L${X(0)} ${Y(0)}Z`, style: { fill: c, opacity: '.14' } }));
      svg.append(s('path', { d, class: 'line', style: { stroke: c } }));
    });
    const cursor = s('line', { y1: pad.t, y2: pad.t + ih, style: { stroke: 'var(--mut)', 'stroke-width': '1', opacity: '0' } }); svg.append(cursor);
    const dots = series.map((ser, si) => { const c = s('circle', { r: 4, style: { fill: ser.color ?? color(si), stroke: 'var(--panel)', 'stroke-width': '2', opacity: '0' } }); svg.append(c); return c; });
    const tip = h('div', { class: 'tip', style: { display: 'none' } });
    const move = (e) => {
      const r = svg.getBoundingClientRect(); const x = ((e.clientX - r.left) / r.width) * W; const i = Math.max(0, Math.min(labels.length - 1, Math.round(((x - pad.l) / iw) * (labels.length - 1))));
      cursor.setAttribute('x1', X(i)); cursor.setAttribute('x2', X(i)); cursor.style.opacity = '.5';
      const lines = [labels[i]]; let ty = Infinity;
      series.forEach((ser, si) => { const v = ser.values[i]; const dot = dots[si]; if (v === null || v === undefined) { dot.style.opacity = '0'; return; } dot.setAttribute('cx', X(i)); dot.setAttribute('cy', Y(v)); dot.style.opacity = '1'; ty = Math.min(ty, Y(v)); lines.push(`${series.length > 1 ? `${ser.name}: ` : ''}${fmt(v)}`); });
      tip.replaceChildren(...lines.map((t, k) => h('div', { style: k === 0 ? { opacity: '.7', 'font-weight': '600' } : {} }, t)));
      tip.style.display = 'block'; tip.style.left = `${(X(i) / W) * 100}%`; tip.style.top = `${Math.max(14, isFinite(ty) ? ty : 30)}px`;
    };
    const leave = () => { tip.style.display = 'none'; cursor.style.opacity = '0'; dots.forEach((d) => { d.style.opacity = '0'; }); };
    svg.addEventListener('pointermove', move); svg.addEventListener('pointerdown', move); svg.addEventListener('pointerleave', leave);
    box.append(svg, tip);
  };
  return responsive(box, draw);
}

/** Vertical bars, one group per label. series: [{ name, color, values }]. */
export function barChart({ labels, series, height = 220, fmt = num }) {
  const box = h('div', { class: 'chart' });
  const draw = (W) => {
    box.replaceChildren();
    const pad = { l: 42, r: 8, t: 10, b: 24 }, H = height, iw = W - pad.l - pad.r, ih = H - pad.t - pad.b;
    const top = nice(Math.max(1, ...series.flatMap((x) => x.values)) * 1.05), Y = (v) => pad.t + ih - (v / top) * ih;
    const svg = s('svg', { viewBox: `0 0 ${W} ${H}`, role: 'img', 'aria-label': series.map((x) => x.name).join(', ') }); const grid = s('g', { class: 'grid axis' });
    for (let i = 0; i <= 4; i++) { const v = (top / 4) * i; grid.append(s('line', { x1: pad.l, x2: W - pad.r, y1: Y(v), y2: Y(v) }), s('text', { x: pad.l - 6, y: Y(v) + 4, 'text-anchor': 'end' }, fmt(v))); }
    svg.append(grid);
    const gw = iw / labels.length, bw = Math.max(3, Math.min(26, (gw * 0.72) / series.length));
    const tip = h('div', { class: 'tip', style: { display: 'none' } });
    labels.forEach((l, i) => {
      const gx = pad.l + gw * i + gw / 2 - (bw * series.length) / 2;
      series.forEach((ser, si) => { const v = ser.values[i] ?? 0; const bar = s('rect', { x: gx + bw * si, y: Y(Math.max(0, v)), width: bw - 2, height: Math.max(0, Y(0) - Y(Math.max(0, v))), rx: 3, style: { fill: ser.color ?? color(si) } }); svg.append(bar); });
      if (labels.length <= 14 || i % 2 === 0) svg.append(s('text', { x: pad.l + gw * i + gw / 2, y: H - 6, 'text-anchor': 'middle', class: 'axis', style: { fill: 'var(--mut)', 'font-size': '11px' } }, l));
      const hit = s('rect', { x: pad.l + gw * i, y: pad.t, width: gw, height: ih, style: { fill: 'transparent' } });
      const show = () => { tip.replaceChildren(h('div', { style: { opacity: '.7' } }, l), ...series.map((ser) => h('div', {}, `${series.length > 1 ? `${ser.name}: ` : ''}${fmt(ser.values[i] ?? 0)}`))); tip.style.display = 'block'; tip.style.left = `${((pad.l + gw * i + gw / 2) / W) * 100}%`; tip.style.top = `${Math.min(...series.map((x) => Y(x.values[i] ?? 0)))}px`; };
      hit.addEventListener('pointermove', show); hit.addEventListener('pointerdown', show); hit.addEventListener('pointerleave', () => { tip.style.display = 'none'; }); svg.append(hit);
    });
    box.append(svg, tip);
  };
  return responsive(box, draw);
}

/** Horizontal ranked bars. items: [{ name, value, display, share (0-100), extra }]. */
export function hbars(items, { empty = 'Nothing yet.' } = {}) {
  if (!items.length) return h('div', { class: 'empty' }, empty);
  return h('div', { class: 'hbars' }, items.map((it) => h('div', { class: 'hb' },
    h('span', { class: 'name', title: it.name }, it.name),
    h('span', { class: 'track', role: 'presentation' }, h('span', { class: 'fill', style: { width: `${Math.max(it.value > 0 ? 2 : 0, Math.min(100, it.share))}%`, background: it.color ?? '' } })),
    h('span', { class: 'val' }, it.display ?? num(it.value)))));
}

/** Donut with a legend. items: [{ label, value }]. */
export function donut(items, { center, size = 140 } = {}) {
  const total = items.reduce((n, i) => n + i.value, 0);
  const svg = s('svg', { class: 'donut', viewBox: '0 0 100 100', role: 'img', 'aria-label': items.map((i) => `${i.label} ${i.value}`).join(', ') });
  const r = 38, C = 2 * Math.PI * r; let off = 0;
  svg.append(s('circle', { cx: 50, cy: 50, r, fill: 'none', style: { stroke: 'var(--panel2)', 'stroke-width': '14' } }));
  if (total) items.forEach((it, i) => { if (!it.value) return; const len = (it.value / total) * C; svg.append(s('circle', { cx: 50, cy: 50, r, fill: 'none', transform: 'rotate(-90 50 50)', 'stroke-dasharray': `${Math.max(0, len - 1)} ${C}`, 'stroke-dashoffset': -off, style: { stroke: it.color ?? color(i), 'stroke-width': '14' } })); off += len; });
  if (center) svg.append(s('text', { x: 50, y: 52, 'text-anchor': 'middle', style: { 'font-size': '15px', 'font-weight': '800' } }, center), s('text', { x: 50, y: 64, 'text-anchor': 'middle', style: { 'font-size': '6.5px', fill: 'var(--mut)' } }, 'total'));
  svg.setAttribute('width', size); svg.setAttribute('height', size);
  return h('div', { class: 'donut-wrap' }, svg, h('div', { class: 'stack sm' }, items.map((it, i) => h('div', { class: 'row', style: { gap: '8px' } }, h('i', { style: { width: '10px', height: '10px', 'border-radius': '3px', background: it.color ?? color(i), display: 'inline-block' } }), h('span', {}, it.label), h('b', {}, num(it.value)), total ? h('span', { class: 'mut xs' }, `${Math.round((it.value / total) * 100)}%`) : null))));
}

export function sparkline(values, { fill = true } = {}) {
  const v = values.map((x) => x ?? 0), W = 120, H = 30, max = Math.max(1, ...v), X = (i) => (v.length < 2 ? W / 2 : (i / (v.length - 1)) * W), Y = (x) => H - 2 - (x / max) * (H - 6);
  const d = v.map((x, i) => `${i ? 'L' : 'M'}${X(i).toFixed(1)} ${Y(x).toFixed(1)}`).join('');
  return s('svg', { class: 'spark', viewBox: `0 0 ${W} ${H}`, preserveAspectRatio: 'none', 'aria-hidden': 'true' }, fill ? s('path', { d: `${d}L${W} ${H}L0 ${H}Z`, style: { fill: 'var(--acc)', opacity: '.13' } }) : null, s('path', { d, fill: 'none', 'vector-effect': 'non-scaling-stroke', style: { stroke: 'var(--acc)', 'stroke-width': '2', 'stroke-linecap': 'round', 'stroke-linejoin': 'round' } }));
}

/** A progress bar that turns amber then red, with a tick where the month is heading. */
export function meterBar(pctUsed, level, projectedPct) {
  const m = h('div', { class: `meter ${level === 'warn' ? 'warn' : level === 'danger' ? 'danger' : ''}`, role: 'meter', 'aria-valuemin': 0, 'aria-valuemax': 100, 'aria-valuenow': Math.round(pctUsed ?? 0) }, h('i', { style: { width: `${Math.min(100, pctUsed ?? 0)}%` } }));
  if (projectedPct !== null && projectedPct !== undefined && projectedPct > (pctUsed ?? 0)) m.append(h('span', { class: 'proj', title: 'Where this month is heading', style: { left: `${Math.min(99, projectedPct)}%` } }));
  return m;
}
