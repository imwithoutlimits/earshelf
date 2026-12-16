import { ApiError } from './api.js';
import { barChart, donut, hbars, lineChart, meterBar, sparkline, color } from './charts.js';
import { cap, clear, csvCell, dateShort, dateTime, download, flag, h, icon, money, num, openOverlay, pct, rel, toast } from './ui.js';

export const NAV = [
  { id: 'overview', label: 'Overview', icon: 'home' }, { id: 'users', label: 'People', icon: 'users' }, { id: 'revenue', label: 'Revenue', icon: 'money' },
  { id: 'features', label: 'Features', icon: 'bolt' }, { id: 'audience', label: 'Audience', icon: 'globe' }, { id: 'renewals', label: 'Renewals', icon: 'bell' },
  { id: 'usage', label: 'Usage & limits', icon: 'gauge' }, { id: 'journeys', label: 'Journeys', icon: 'route' }, { id: 'team', label: 'Team', icon: 'team' },
];
const APP_NAME = { earshelf: 'Earshelf', tapestry: 'Tapestry' };
let RANGE = Number(sessionStorage.getItem('wells-admin-range')) || 30;
const setRange = (n) => { RANGE = n; sessionStorage.setItem('wells-admin-range', String(n)); };

// ---------- shared pieces ----------
const head = (title, sub, ...actions) => h('div', { class: 'page-head' }, h('div', { class: 'grow' }, h('h1', {}, title), sub ? h('p', {}, sub) : null), ...actions);
const card = (title, body, ...actions) => h('section', { class: 'card' }, title || actions.length ? h('div', { class: 'card-head' }, h('h2', { class: 'grow' }, title), ...actions) : null, body);
const rangeSeg = (refresh, opts = [7, 30, 90, 365]) => h('div', { class: 'seg', role: 'group', 'aria-label': 'Time range' }, opts.map((n) => h('button', { 'aria-pressed': RANGE === n, onclick: () => { setRange(n); refresh(); } }, n === 365 ? '1 year' : `${n} days`)));
const mlabel = (m) => { const [y, mo] = m.split('-'); const t = new Date(Date.UTC(Number(y), Number(mo) - 1, 1)).toLocaleString('en-GB', { month: 'short', timeZone: 'UTC' }); return mo === '01' ? `${t} ${y.slice(2)}` : t; };
const dlabel = (day) => { const d = new Date(`${day}T00:00:00Z`); return `${d.getUTCDate()} ${d.toLocaleString('en-GB', { month: 'short', timeZone: 'UTC' })}`; };
const delta = (now, before) => { if (before === null || before === undefined) return null; if (!before) return now ? h('span', { class: 'delta up' }, 'new') : null; const p = Math.round(((now - before) / before) * 100); return h('span', { class: `delta ${p > 0 ? 'up' : p < 0 ? 'down' : 'flat'}` }, `${p > 0 ? '▲' : p < 0 ? '▼' : '–'} ${Math.abs(p)}%`); };
const kpi = ({ label, value, sub, badge, spark, hero }) => h('div', { class: `card kpi${hero ? ' hero' : ''}` }, h('span', { class: 'l' }, label), h('span', { class: 'v' }, value), h('span', { class: 's' }, badge, badge ? ' ' : '', sub), spark ? sparkline(spark) : null);
const planChip = (u) => h('span', { class: `chip ${u.plan === 'pro' ? 'acc' : u.plan === 'plus' ? 'ok' : ''}` }, u.plan === 'free' ? 'Free' : cap(u.plan));
const STATUS = { paid: ['ok', 'Paid'], trial: ['acc', 'Trial'], comped: ['warn', 'Comped'], lapsed: ['bad', 'Lapsed'], free: ['', 'Free'] };
const statusChip = (u) => { const [c, t] = STATUS[u.status] ?? ['', u.status]; return h('span', { class: `chip ${c}` }, t, u.cancelling ? ' · cancelling' : u.atRisk ? ' · payment failed' : ''); };
const countryName = (code, names) => (code ? `${flag(code)} ${names?.[code] ?? code}` : '🌐 Unknown');
const loading = (n = 4) => h('div', { class: 'grid g4' }, Array.from({ length: n }, () => h('div', { class: 'skeleton' })));
const table = (cols, rows, { onRow, empty = 'Nothing to show.' } = {}) => rows.length ? h('div', { class: 'tbl-wrap' }, h('table', {}, h('thead', {}, h('tr', {}, cols.map((c) => h('th', { scope: 'col', class: c.right ? 'right' : '' }, c.head)))), h('tbody', {}, rows.map((r) => h('tr', onRow ? { tabindex: '0', onclick: () => onRow(r), onkeydown: (e) => { if (e.key === 'Enter') onRow(r); } } : {}, cols.map((c) => h('td', { class: `${c.class ?? ''}${c.right ? ' right' : ''}` }, c.cell(r)))))))) : h('div', { class: 'empty' }, empty);
const DEVICES = { mobile: 'Phone', tablet: 'Tablet', desktop: 'Computer', other: 'Other', '': 'Unknown' };
const deviceLine = (u) => (u.device ? `${DEVICES[u.device] ?? u.device} · ${u.os || '?'} · ${u.browser || '?'}` : 'Not seen yet');

// ---------- overview ----------
async function overview({ app, api, refresh }) {
  const [o, rev] = await Promise.all([api('overview', { params: { product: app, days: RANGE } }), api('revenue', { params: { product: app } })]);
  const k = o.kpis; let mode = 'day';
  const labels = o.signups.map((d) => dlabel(d.day));
  const regBox = h('div'); const drawReg = () => { clear(regBox).append(lineChart({ labels, series: [{ name: mode === 'day' ? 'New people' : 'Total people', values: o.signups.map((d) => (mode === 'day' ? d.n : d.total)) }] })); };
  const regSeg = h('div', { class: 'seg', role: 'group', 'aria-label': 'Chart type' }, [['day', 'New per day'], ['total', 'Total']].map(([m, t]) => h('button', { 'aria-pressed': m === mode, onclick: (e) => { mode = m; regSeg.querySelectorAll('button').forEach((b) => b.setAttribute('aria-pressed', String(b === e.currentTarget))); drawReg(); } }, t))); drawReg();
  const hasActive = o.active.series.some((p) => p.n !== null);
  const names = Object.fromEntries(o.countries.map((c) => [c.code, c.name]));
  const due = (await api('renewals', { params: { product: app, days: 7 } }).catch(() => null));
  return h('div', { class: 'stack' },
    head('Overview', `How ${APP_NAME[app]} is doing. Everything below is for this app only.`, rangeSeg(refresh)),
    h('div', { class: 'grid g4' },
      kpi({ hero: true, label: 'People', value: num(k.users), badge: delta(k.newUsers, k.newUsersPrev), sub: `${num(k.newUsers)} joined in ${RANGE === 365 ? 'a year' : `${RANGE} days`}`, spark: o.signups.map((d) => d.n) }),
      kpi({ hero: true, label: 'Active (30 days)', value: num(k.active.month), sub: `${num(k.active.day)} today · ${num(k.active.week)} this week` }),
      kpi({ hero: true, label: 'Paying people', value: num(k.paid), sub: `${pct(k.conversion)} of everyone${k.comped ? ` · ${k.comped} given free` : ''}` }),
      kpi({ hero: true, label: 'Monthly revenue (MRR)', value: money(k.mrr), sub: `${money(k.arr, 0)} a year · ${money(k.arpu)} each` })),
    h('div', { class: 'grid g6' },
      kpi({ label: 'Free', value: num(k.free), sub: k.lapsed ? `${k.lapsed} used to pay` : 'on the free plan' }), kpi({ label: 'In trial', value: num(k.trial), sub: 'trying Pro' }),
      kpi({ label: 'Plus', value: num(k.plus), sub: 'paying or given' }), kpi({ label: 'Pro', value: num(k.pro), sub: 'paying or given' }),
      kpi({ label: 'Money in this month', value: money(rev.money.thisMonth), sub: `${money(rev.money.lastMonth)} last month (estimate)` }),
      kpi({ label: 'Renewing in 7 days', value: num(k.renewingSoon), sub: money(k.renewingSoonValue) + ' due' })),
    (k.atRisk || k.cancelling) ? h('div', { class: 'note warn' }, [k.atRisk ? `${k.atRisk} payment${k.atRisk === 1 ? '' : 's'} failed` : null, k.cancelling ? `${k.cancelling} ${k.cancelling === 1 ? 'person is' : 'people are'} cancelling` : null].filter(Boolean).join(' · '), ' · ', h('a', { href: '#/renewals' }, 'Open Renewals')) : null,
    h('div', { class: 'grid g-main' }, card('New people', regBox, regSeg), card('Plans', donut(o.plans.map((p, i) => ({ label: p.label, value: p.n, color: ['var(--c7)', 'var(--c5)', 'var(--c2)', 'var(--c4)'][i] })), { center: num(k.users) }))),
    h('div', { class: 'grid g2' },
      card('People using the app each day', hasActive ? h('div', {}, lineChart({ labels: o.active.series.map((p) => dlabel(p.day)), series: [{ name: 'Active people', values: o.active.series.map((p) => p.n), color: 'var(--c2)' }], area: false }), o.active.since ? h('p', { class: 'xs mut' }, `Counted since ${dateShort(o.active.since)}, when tracking started.`) : null) : h('div', { class: 'empty' }, 'Counting starts once people open the app after this update. Check back tomorrow.')),
      card('Most used features', hbars(o.topFeatures.filter((f) => f.uses > 0).map((f) => ({ name: f.label, value: f.uses, share: f.share, display: num(f.uses) })), { empty: 'No feature use recorded yet.' }), h('a', { href: '#/features', class: 'sm' }, 'See all'))),
    h('div', { class: 'grid g2' },
      card('Where people are', hbars(o.countries.slice(0, 6).map((c) => ({ name: countryName(c.code, names), value: c.n, share: (c.n / Math.max(1, o.countries[0]?.n)) * 100, display: pct(c.pct) }))), h('a', { href: '#/audience', class: 'sm' }, 'More')),
      card('Devices', donut(o.devices.map((d, i) => ({ label: DEVICES[d.key === 'Unknown' ? '' : d.key] ?? d.key, value: d.n, color: color(i) })), { center: num(k.users) }))),
    due && due.counts.renewing ? card('Renewing in the next 7 days', table([{ head: 'Person', class: 'person', cell: (u) => [h('b', {}, u.name || u.email), h('span', {}, u.name ? u.email : '')] }, { head: 'Plan', cell: planChip }, { head: 'Amount', cell: (u) => money(u.amount) }, { head: 'Renews', cell: (u) => dateShort(u.renewsAt) }], due.segments.renewing.slice(0, 5)), h('a', { class: 'btn sm', href: '#/renewals' }, 'Send reminders')) : null);
}

// ---------- people ----------
const U = { q: '', plan: '', status: '', country: '', device: '', sort: 'joined', dir: 'desc', page: 1 };
async function users({ app, api, me }) {
  const wrap = h('div', { class: 'stack' }); const aud = await api('audience', { params: { product: app } }).catch(() => ({ countries: [] }));
  const names = Object.fromEntries(aud.countries.map((c) => [c.code, c.name]));
  const results = h('div', { class: 'stack' }), summary = h('span', { class: 'mut sm' });
  const sel = (key, opts) => h('select', { 'aria-label': key, onchange: (e) => { U[key] = e.target.value; U.page = 1; load(); } }, opts.map(([v, t]) => h('option', { value: v, selected: U[key] === v }, t)));
  let timer; const search = h('input', { type: 'search', placeholder: 'Search name or email', 'aria-label': 'Search people', value: U.q, oninput: (e) => { clearTimeout(timer); timer = setTimeout(() => { U.q = e.target.value; U.page = 1; load(); }, 280); } });
  const th = (label, key) => h('button', { onclick: () => { U.dir = U.sort === key && U.dir === 'desc' ? 'asc' : 'desc'; U.sort = key; load(); }, 'aria-label': `Sort by ${label}` }, label, U.sort === key ? (U.dir === 'asc' ? ' ▲' : ' ▼') : '');
  async function load() {
    const r = await api('users', { params: { product: app, ...U, pageSize: 25 } }).catch((e) => { clear(results).append(h('p', { class: 'error' }, e.message)); return null; }); if (!r) return;
    summary.textContent = `${num(r.total)} ${r.total === 1 ? 'person' : 'people'}`;
    clear(results).append(
      r.rows.length ? h('div', { class: 'tbl-wrap' }, h('table', {}, h('thead', {}, h('tr', {},
        h('th', { scope: 'col' }, th('Person', 'email')), h('th', { scope: 'col' }, th('Plan', 'plan')), h('th', { scope: 'col' }, 'Status'), h('th', { scope: 'col' }, th('Country', 'country')), h('th', { scope: 'col' }, 'Device'), h('th', { scope: 'col' }, th('Joined', 'joined')), h('th', { scope: 'col' }, th('Last seen', 'lastSeen')), h('th', { scope: 'col' }, 'Renews / ends'))),
        h('tbody', {}, r.rows.map((u) => h('tr', { tabindex: '0', onclick: () => openUser(u), onkeydown: (e) => { if (e.key === 'Enter') openUser(u); } },
          h('td', { class: 'person' }, h('b', {}, u.name || u.email), h('span', {}, u.name ? u.email : (u.provider === 'google' ? 'Google sign-in' : ''))), h('td', {}, planChip(u)), h('td', {}, statusChip(u)), h('td', {}, countryName(u.country, names)), h('td', { class: 'sm' }, u.device ? `${DEVICES[u.device] ?? u.device} · ${u.os}` : '–'), h('td', {}, dateShort(u.joined)), h('td', {}, rel(u.lastSeen)), h('td', {}, u.renewsAt ? dateShort(u.renewsAt) : u.endsAt ? `ends ${dateShort(u.endsAt)}` : u.trialEndsAt ? `trial ends ${dateShort(u.trialEndsAt)}` : '–')))))) : h('div', { class: 'empty card' }, 'Nobody matches those filters.'),
      h('div', { class: 'pager' }, h('span', { class: 'mut sm' }, `Page ${r.page} of ${r.pages}`), h('button', { class: 'btn sm', disabled: r.page <= 1, onclick: () => { U.page = r.page - 1; load(); } }, 'Previous'), h('button', { class: 'btn sm', disabled: r.page >= r.pages, onclick: () => { U.page = r.page + 1; load(); } }, 'Next')));
  }
  function openUser(u) {
    openOverlay((box, close) => {
      api('user', { params: { product: app, id: u.id } }).then((d) => {
        const x = d.user; const kind = x.status === 'lapsed' ? 'win_back' : x.status === 'trial' ? 'trial_ending' : x.cancelling ? 'cancelling' : x.atRisk ? 'at_risk' : x.status === 'paid' ? 'renewal' : 'custom';
        clear(box).append(
          h('div', { class: 'row' }, h('h2', { class: 'grow' }, x.name || x.email), h('button', { class: 'btn ghost sm', 'aria-label': 'Close', onclick: close }, icon('x'))),
          h('p', { class: 'mut', style: { margin: '2px 0 10px' } }, x.name ? x.email : ''), h('div', { class: 'row' }, planChip(x), statusChip(x)),
          h('dl', { class: 'kv', style: { margin: '14px 0' } },
            ...[['Joined', `${dateShort(x.joined)} (${rel(x.joined)})`], ['Last seen', x.lastSeen ? `${dateTime(x.lastSeen)} (${rel(x.lastSeen)})` : 'Not seen yet'], ['Country', countryName(x.country, names) + (x.countrySource ? ` (from ${x.countrySource === 'network' ? 'their connection' : 'their timezone'})` : '')], ['Device', deviceLine(x)], ['Signed up with', x.provider === 'google' ? 'Google' : 'Email'],
              x.interval ? ['Billing', `${money(x.amount)} every ${x.interval}${x.monthly ? ` (${money(x.monthly)} a month)` : ''}`] : null, x.renewsAt ? ['Renews', dateShort(x.renewsAt)] : null, x.endsAt ? ['Access ends', dateShort(x.endsAt)] : null, x.trialEndsAt ? ['Trial ends', dateShort(x.trialEndsAt)] : null, x.customerId ? ['Creem customer', x.customerId] : null].filter(Boolean).flatMap(([a, b]) => [h('dt', {}, a), h('dd', {}, b)])),
          d.usage.length ? h('div', {}, h('h3', {}, 'This month'), h('dl', { class: 'kv', style: { margin: '8px 0 14px' } }, d.usage.flatMap((r) => [h('dt', {}, r.metric.replace(/_/g, ' ')), h('dd', {}, num(r.used))]))) : null,
          h('div', { class: 'row', style: { margin: '8px 0 16px' } }, h('button', { class: 'btn primary', onclick: () => composer({ app, api, kind, recipients: { userIds: [x.id], count: 1, label: x.name || x.email } }) }, icon('mail', 18), 'Send a message'), h('button', { class: 'btn', onclick: () => { navigator.clipboard?.writeText(x.email).then(() => toast('Email copied')); } }, 'Copy email')),
          h('h3', {}, 'Messages sent to them'), d.outreach.length ? h('div', { class: 'stack', style: { marginTop: '8px' } }, d.outreach.map((m) => h('div', { class: 'card sm', style: { padding: '10px 12px' } }, h('div', { class: 'row' }, h('b', { class: 'grow' }, m.subject || m.kind), h('span', { class: `chip ${m.status === 'sent' ? 'ok' : m.status === 'failed' ? 'bad' : ''}` }, m.status)), h('span', { class: 'mut xs' }, `${m.channel} · ${dateTime(m.created_at)} · by ${m.sent_by}${m.offer_code ? ` · code ${m.offer_code}` : ''}`)))) : h('p', { class: 'mut sm' }, 'Nothing sent yet.'));
      }).catch((e) => clear(box).append(h('p', { class: 'error' }, e.message), h('button', { class: 'btn', onclick: close }, 'Close')));
      box.append(h('div', { class: 'skeleton' }));
    }, { drawer: true, label: 'Person details' });
  }
  const filters = h('div', { class: 'card' }, h('div', { class: 'grid filters' }, h('label', { class: 'field' }, h('span', {}, 'Search'), search),
    h('label', { class: 'field' }, h('span', {}, 'Plan'), sel('plan', [['', 'All plans'], ['free', 'Free'], ['plus', 'Plus'], ['pro', 'Pro']])),
    h('label', { class: 'field' }, h('span', {}, 'Status'), sel('status', [['', 'Any status'], ['paid', 'Paying'], ['trial', 'In trial'], ['comped', 'Given free'], ['lapsed', 'Used to pay'], ['free', 'Free']])),
    h('label', { class: 'field' }, h('span', {}, 'Country'), sel('country', [['', 'Everywhere'], ...aud.countries.filter((c) => c.code).map((c) => [c.code, `${flag(c.code)} ${c.name} (${c.n})`]), ['unknown', 'Unknown']])),
    h('label', { class: 'field' }, h('span', {}, 'Device'), sel('device', [['', 'Any device'], ['mobile', 'Phone'], ['tablet', 'Tablet'], ['desktop', 'Computer']]))));
  wrap.append(head('People', `Everyone using ${APP_NAME[app]}.`, summary, h('button', { class: 'btn', onclick: async () => {
    const { rows } = await api('export', { params: { product: app } });
    const cols = ['email', 'name', 'plan', 'status', 'country', 'device', 'os', 'browser', 'provider', 'interval', 'monthly', 'joined', 'lastSeen', 'renewsAt'];
    download(`${app}-people-${new Date().toISOString().slice(0, 10)}.csv`, [cols.join(','), ...rows.map((r) => cols.map((c) => csvCell(['joined', 'lastSeen', 'renewsAt'].includes(c) && r[c] ? new Date(r[c]).toISOString() : r[c])).join(','))].join('\n')); toast(`${rows.length} people exported`);
  } }, icon('dl', 18), 'Export CSV')), filters, results);
  await load(); return wrap;
}

// ---------- sending a message (reminder, offer, or your own words) ----------
const KIND_LABEL = { renewal: 'Renewal reminder', trial_ending: 'Trial ending', cancelling: 'Cancelling', at_risk: 'Payment failed', win_back: 'Win-back', custom: 'Your own message' };
const VARS = ['name', 'app', 'plan', 'date', 'amount', 'code', 'percent', 'link'];

function composer({ app, api, kind: kind0 = 'renewal', recipients, onDone }) {
  openOverlay((box, close) => {
    const st = { kind: kind0, channel: 'email', subject: '', body: '', offerId: '', code: '', percent: '', force: false };
    let tpl = null, offers = [], emailReady = false;
    const preview = h('div', { class: 'stack' }), notice = h('div'), banner = h('div');
    const subject = h('input', { type: 'text', maxlength: 200, oninput: (e) => { st.subject = e.target.value; soon(); } });
    const body = h('textarea', { maxlength: 5000, 'aria-label': 'Message', oninput: (e) => { st.body = e.target.value; soon(); } });
    const kindSel = h('select', { 'aria-label': 'Kind of message', onchange: (e) => { st.kind = e.target.value; fill(); soon(); } }, Object.entries(KIND_LABEL).map(([v, t]) => h('option', { value: v, selected: v === st.kind }, t)));
    const offerSel = h('select', { 'aria-label': 'Discount', onchange: (e) => { st.offerId = e.target.value; const o = offers.find((x) => x.id === st.offerId); if (o) { st.code = o.code; st.percent = o.percent ?? ''; } else if (!st.offerId || st.offerId === 'none') { st.code = ''; st.percent = ''; } codeBox.style.display = st.offerId === 'other' ? 'grid' : 'none'; codeIn.value = st.code; pctIn.value = st.percent; soon(); } });
    const codeIn = h('input', { type: 'text', placeholder: 'CODE', maxlength: 32, oninput: (e) => { st.code = e.target.value.trim(); soon(); } }), pctIn = h('input', { type: 'number', min: 1, max: 100, placeholder: '15', oninput: (e) => { st.percent = e.target.value; soon(); } });
    const codeBox = h('div', { class: 'grid g2', style: { display: 'none' } }, h('label', { class: 'field' }, h('span', {}, 'Discount code'), codeIn), h('label', { class: 'field' }, h('span', {}, 'Percent off'), pctIn));
    const chBtns = h('div', { class: 'seg', role: 'group', 'aria-label': 'How to send' }, [['email', 'Email'], ['push', 'App notification']].map(([c, t]) => h('button', { 'aria-pressed': c === st.channel, onclick: (e) => { st.channel = c; chBtns.querySelectorAll('button').forEach((b) => b.setAttribute('aria-pressed', String(b === e.currentTarget))); subjectField.style.display = c === 'email' ? 'grid' : 'none'; soon(); } }, t)));
    const subjectField = h('label', { class: 'field' }, h('span', {}, 'Subject'), subject);
    const force = h('input', { type: 'checkbox', onchange: (e) => { st.force = e.target.checked; } });
    const sendBtn = h('button', { class: 'btn primary', onclick: send }, icon('send', 18), 'Send');
    const payload = () => ({ product: app, kind: st.kind, channel: st.channel, subject: st.subject || undefined, body: st.body || undefined, offer: st.code ? { code: st.code, percent: st.percent === '' ? null : Number(st.percent) } : null, ...(recipients.userIds ? { userIds: recipients.userIds } : { segment: recipients.segment, days: recipients.days }) });
    function fill() { const t = tpl?.[st.kind]; st.subject = t?.subject ?? ''; st.body = t?.body ?? ''; subject.value = st.subject; body.value = st.body; }
    let timer; const soon = () => { clearTimeout(timer); timer = setTimeout(refreshPreview, 350); };
    async function refreshPreview() {
      if (st.kind === 'custom' && (!st.subject.trim() || !st.body.trim())) { clear(preview).append(h('p', { class: 'mut sm' }, 'Write a subject and a message to see how it will look.')); return; }
      try {
        const r = await api('outreach/preview', { method: 'POST', body: payload() });
        clear(preview).append(r.example ? h('div', { class: 'stack' }, h('h3', {}, `How it will look for ${r.example.to}`), h('div', { class: 'preview' }, st.channel === 'email' ? h('b', {}, r.example.subject, '\n\n') : null, r.example.text)) : h('p', { class: 'mut sm' }, 'Nobody to send to.'),
          h('p', { class: 'sm' }, `${r.count} ${r.count === 1 ? 'person' : 'people'} will be messaged${r.willSkip ? `, ${r.willSkip} skipped because they already had this in the last 7 days (tick the box below to send anyway)` : ''}.`));
        clear(banner).append(r.ready ? '' : h('div', { class: 'note warn' }, st.channel === 'email' ? 'Email is not connected yet, so nothing will actually be sent. See Team, System, for how to turn it on.' : 'App notifications are not available for this app or not set up on the server, so nothing will be sent.'));
        sendBtn.disabled = !r.count;
      } catch (e) { clear(preview).append(h('p', { class: 'error', role: 'alert' }, e.message)); sendBtn.disabled = true; }
    }
    async function send() {
      sendBtn.disabled = true; sendBtn.textContent = 'Sending…';
      try {
        const r = await api('outreach/send', { method: 'POST', body: { ...payload(), force: st.force } });
        clear(box).append(h('h2', {}, 'Done'), r.demo ? h('div', { class: 'note warn' }, 'This is the demo, so nothing was really sent.') : null, h('div', { class: 'grid g4', style: { margin: '14px 0' } }, [['Sent', r.sent, 'ok'], ['Failed', r.failed, 'bad'], ['Skipped', r.skipped, ''], ['Not set up', r.notConfigured, 'warn']].map(([l, n, c]) => h('div', { class: 'card kpi' }, h('span', { class: 'l' }, l), h('span', { class: `v ${c}` }, String(n))))),
          r.results.filter((x) => x.error).length ? h('div', { class: 'stack sm' }, h('h3', {}, 'What went wrong'), r.results.filter((x) => x.error).slice(0, 8).map((x) => h('div', {}, h('b', {}, x.email), ' · ', x.error))) : null, h('div', { class: 'row', style: { marginTop: '14px' } }, h('button', { class: 'btn primary', onclick: () => { close(); onDone?.(); } }, 'Close')));
      } catch (e) { sendBtn.disabled = false; sendBtn.replaceChildren(icon('send', 18), 'Send'); toast(e.message); }
    }
    clear(box).append(h('div', { class: 'row' }, h('h2', { class: 'grow' }, `Message ${recipients.label}`), h('button', { class: 'btn ghost sm', 'aria-label': 'Close', onclick: close }, icon('x'))),
      h('div', { class: 'stack', style: { marginTop: '12px' } }, banner,
        h('div', { class: 'grid g2' }, h('div', { class: 'field' }, h('span', {}, 'Send by'), chBtns), h('label', { class: 'field' }, h('span', {}, 'Kind of message'), kindSel)),
        subjectField, h('label', { class: 'field' }, h('span', {}, 'Message'), body, h('div', { class: 'vars', role: 'group', 'aria-label': 'Add a detail' }, VARS.map((v) => h('button', { type: 'button', onclick: () => { body.value += `{{${v}}}`; st.body = body.value; soon(); } }, `{{${v}}}`)))),
        h('div', { class: 'grid g2' }, h('label', { class: 'field' }, h('span', {}, 'Discount to offer'), offerSel), codeBox),
        h('p', { class: 'xs mut', style: { margin: 0 } }, 'The code must already exist in Creem. The message only tells the person to use it.'),
        preview, h('label', { class: 'row sm' }, force, 'Send again even if they had this in the last 7 days'), h('div', { class: 'row', style: { justifyContent: 'flex-end' } }, h('button', { class: 'btn', onclick: close }, 'Cancel'), sendBtn)));
    sendBtn.disabled = true;
    api('templates', { params: { product: app } }).then((t) => {
      tpl = t.templates; offers = t.offers; emailReady = t.emailReady;
      clear(offerSel).append(h('option', { value: 'none' }, 'No discount'), ...offers.map((o) => h('option', { value: o.id }, `${o.code}${o.percent ? ` (${o.percent}% off)` : ''}`)), h('option', { value: 'other' }, 'Another code…'));
      if (app === 'tapestry') { const b = chBtns.querySelectorAll('button')[1]; b.disabled = true; b.title = 'Tapestry does not have app notifications yet'; }
      fill(); refreshPreview();
    }).catch((e) => toast(e.message));
  }, { label: 'Send a message' });
}

// ---------- renewals and outreach ----------
const SEG = {
  renewing: { label: 'Renewing soon', kind: 'renewal', dateHead: 'Renews', date: (u) => u.renewsAt, help: 'Paying people whose plan renews soon. A friendly heads-up before they are charged.' },
  trial_ending: { label: 'Trial ending', kind: 'trial_ending', dateHead: 'Trial ends', date: (u) => u.trialEndsAt, help: 'People whose free Pro trial is about to end. The best moment to ask them to stay.' },
  cancelling: { label: 'Cancelling', kind: 'cancelling', dateHead: 'Access ends', date: (u) => u.endsAt, help: 'People who asked to cancel. They keep access until the date shown, so there is still time to change their mind.' },
  at_risk: { label: 'Payment failed', kind: 'at_risk', dateHead: 'Was due', date: (u) => u.renewsAt, help: 'Their last payment did not go through. They keep access for a few days while it is retried.' },
  win_back: { label: 'Win back', kind: 'win_back', dateHead: 'Ended', date: (u) => u.endsAt, help: 'People whose paid plan ended in the last 90 days. A small discount can bring them back.' },
};
let RTAB = 'renewing', RDAYS = 7;
async function renewals({ app, api, me, refresh }) {
  const r = await api('renewals', { params: { product: app, days: RDAYS } });
  const tabs = h('div', { class: 'tabs', role: 'tablist' }, [...Object.entries(SEG).map(([id, s]) => [id, s.label, r.counts[id]]), ['sent', 'Sent', null], ['offers', 'Offers', null]].map(([id, label, n]) => h('button', { role: 'tab', 'aria-selected': RTAB === id, onclick: () => { RTAB = id; refresh(); } }, label, n !== null ? h('span', { class: 'chip' }, String(n)) : null)));
  let body;
  if (RTAB === 'sent') body = await sentLog({ app, api });
  else if (RTAB === 'offers') body = await offersTab({ app, api, me, refresh });
  else {
    const seg = SEG[RTAB], rows = r.segments[RTAB], picked = new Set();
    const act = h('div', { class: 'row' });
    const upd = () => { clear(act).append(h('button', { class: 'btn primary', disabled: !picked.size, onclick: () => composer({ app, api, kind: seg.kind, recipients: { userIds: [...picked], count: picked.size, label: `${picked.size} ${picked.size === 1 ? 'person' : 'people'}` }, onDone: refresh }) }, icon('mail', 18), `Message selected (${picked.size})`), h('button', { class: 'btn', disabled: !rows.length, onclick: () => composer({ app, api, kind: seg.kind, recipients: { segment: RTAB, days: RDAYS, count: Math.min(100, r.counts[RTAB]), label: `everyone in “${seg.label}” (${Math.min(100, r.counts[RTAB])})` }, onDone: refresh }) }, `Message all ${Math.min(100, r.counts[RTAB])}`)); };
    const checks = []; const all = h('input', { type: 'checkbox', 'aria-label': 'Select everyone', onchange: (e) => { rows.forEach((u, i) => { checks[i].checked = e.target.checked; e.target.checked ? picked.add(u.id) : picked.delete(u.id); }); upd(); } });
    body = h('div', { class: 'stack' }, h('div', { class: 'note' }, seg.help), (!r.emailReady && !r.pushReady) ? h('div', { class: 'note warn' }, 'Email is not connected yet, so messages cannot be sent. See Team, System, for how to turn it on. You can still preview messages.') : null,
      rows.length ? h('div', { class: 'tbl-wrap' }, h('table', {}, h('thead', {}, h('tr', {}, h('th', { class: 'cell-check' }, all), h('th', {}, 'Person'), h('th', {}, 'Plan'), h('th', {}, 'Amount'), h('th', {}, seg.dateHead), h('th', {}, 'Last message'))),
        h('tbody', {}, rows.map((u, i) => { const c = h('input', { type: 'checkbox', 'aria-label': `Select ${u.name || u.email}`, onchange: (e) => { e.target.checked ? picked.add(u.id) : picked.delete(u.id); upd(); } }); checks.push(c);
          return h('tr', {}, h('td', { class: 'cell-check' }, c), h('td', { class: 'person' }, h('b', {}, u.name || u.email), h('span', {}, u.name ? u.email : '')), h('td', {}, planChip(u)), h('td', {}, u.amount ? `${money(u.amount)}${u.interval === 'year' ? ' / year' : ''}` : '–'), h('td', {}, seg.date(u) ? `${dateShort(seg.date(u))} (${rel(seg.date(u))})` : '–'), h('td', { class: 'sm' }, u.lastContact ? `${KIND_LABEL[u.lastContact.kind] ?? u.lastContact.kind}, ${rel(u.lastContact.at)}` : 'Never')); })))) : h('div', { class: 'empty card' }, 'Nobody here right now.'), act);
    upd();
  }
  return h('div', { class: 'stack' }, head('Renewals', 'Remind people before they are charged, and win back those who left.', ['renewing', 'trial_ending', 'cancelling'].includes(RTAB) ? h('div', { class: 'seg', role: 'group', 'aria-label': 'Window' }, [7, 14, 30].map((n) => h('button', { 'aria-pressed': RDAYS === n, onclick: () => { RDAYS = n; refresh(); } }, `Next ${n} days`))) : null), tabs, body);
}
async function sentLog({ app, api }) {
  const { rows } = await api('outreach/log', { params: { product: app, limit: 100 } });
  return table([{ head: 'When', cell: (m) => dateTime(m.created_at) }, { head: 'To', cell: (m) => m.email }, { head: 'Kind', cell: (m) => KIND_LABEL[m.kind] ?? m.kind }, { head: 'How', cell: (m) => m.channel }, { head: 'Subject', cell: (m) => m.subject ?? '' }, { head: 'Code', cell: (m) => m.offer_code ?? '' },
    { head: 'Result', cell: (m) => h('span', { class: `chip ${m.status === 'sent' ? 'ok' : m.status === 'failed' ? 'bad' : m.status === 'not_configured' ? 'warn' : ''}`, title: m.error ?? '' }, m.status.replace('_', ' ')) }, { head: 'By', cell: (m) => m.sent_by }], rows, { empty: 'Nothing has been sent yet.' });
}
async function offersTab({ app, api, me, refresh }) {
  const { rows } = await api('offers', { params: { product: app } }); const sup = me.role === 'super_admin';
  const code = h('input', { type: 'text', placeholder: 'STAY15', maxlength: 32 }), pctI = h('input', { type: 'number', min: 1, max: 100, placeholder: '15' }), note = h('input', { type: 'text', placeholder: 'What it is for', maxlength: 200 }), exp = h('input', { type: 'date' }), which = h('select', {}, [['', 'Both apps'], [app, `${APP_NAME[app]} only`]].map(([v, t]) => h('option', { value: v }, t)));
  return h('div', { class: 'stack' }, h('div', { class: 'note' }, 'Create the discount code in Creem first. Save it here so you can pick it when sending a reminder, and so everyone on the team uses the same ones.'),
    sup ? card('Save a code', h('div', { class: 'grid g4' }, h('label', { class: 'field' }, h('span', {}, 'Code'), code), h('label', { class: 'field' }, h('span', {}, 'Percent off'), pctI), h('label', { class: 'field' }, h('span', {}, 'For'), which), h('label', { class: 'field' }, h('span', {}, 'Last day'), exp)), h('label', { class: 'field', style: { marginTop: '10px' } }, h('span', {}, 'Note'), note), h('div', { style: { marginTop: '12px' } }, h('button', { class: 'btn primary', onclick: async () => { try { await api('offers/save', { method: 'POST', body: { code: code.value, percent: pctI.value, product: which.value || null, note: note.value, expires_on: exp.value || null } }); toast('Saved'); refresh(); } catch (e) { toast(e.message); } } }, 'Save code'))) : null,
    table([{ head: 'Code', cell: (o) => h('b', {}, o.code) }, { head: 'Off', cell: (o) => (o.percent ? `${o.percent}%` : '–') }, { head: 'For', cell: (o) => (o.product ? APP_NAME[o.product] : 'Both apps') }, { head: 'Note', cell: (o) => o.note ?? '' }, { head: 'Last day', cell: (o) => (o.expires_on ? dateShort(o.expires_on) : '–') },
      { head: '', cell: (o) => (sup ? h('button', { class: 'btn danger sm', onclick: async () => { if (confirm(`Remove the code ${o.code} from this list? (It stays active in Creem.)`)) { await api('offers/delete', { method: 'POST', body: { id: o.id } }); refresh(); } } }, 'Remove') : '') }], rows, { empty: 'No codes saved yet.' }));
}

// ---------- revenue ----------
async function revenue({ app, api }) {
  const v = await api('revenue', { params: { product: app } }); const m = v.byMonth;
  return h('div', { class: 'stack' }, head('Revenue', 'Based on active subscriptions and payment events. Amounts are list prices, so Creem is the final word on exact figures, tax and refunds.'),
    h('div', { class: 'grid g4' }, kpi({ hero: true, label: 'Monthly revenue (MRR)', value: money(v.mrr), sub: `from ${v.payers} paying ${v.payers === 1 ? 'person' : 'people'}` }), kpi({ hero: true, label: 'Per year (ARR)', value: money(v.arr, 0), sub: 'MRR × 12' }), kpi({ hero: true, label: 'Average per payer', value: money(v.arpu), sub: 'a month' }),
      kpi({ hero: true, label: 'Money in this month', value: money(v.money.thisMonth), sub: `${v.money.payments} ${v.money.payments === 1 ? 'payment' : 'payments'} so far${v.money.refunds ? ` · ${v.money.refunds} refunds` : ''} · last month ${money(v.money.lastMonth)}` })),
    h('div', { class: 'grid g-main' }, card('Money in, by month (estimate)', barChart({ labels: m.map((x) => mlabel(x.month)), series: [{ name: 'Revenue', values: m.map((x) => x.revenue), color: 'var(--c1)' }], fmt: (n) => money(n, 0) })),
      card('Plans', table([{ head: 'Plan', cell: (g) => `${cap(g.plan)} ${g.interval === 'year' ? 'yearly' : 'monthly'}` }, { head: 'People', right: true, cell: (g) => num(g.n) }, { head: 'MRR', right: true, cell: (g) => money(g.mrr) }], v.grid), v.comped ? h('p', { class: 'xs mut' }, `${v.comped} more ${v.comped === 1 ? 'person has' : 'people have'} a plan given free, not counted here.`) : null)),
    h('div', { class: 'grid g2' }, card('New and ended subscriptions', h('div', {}, lineChart({ labels: m.map((x) => mlabel(x.month)), series: [{ name: 'New', values: m.map((x) => x.newSubs), color: 'var(--c2)' }, { name: 'Ended', values: m.map((x) => x.ended), color: 'var(--c6)' }], area: false }), h('div', { class: 'legend' }, h('span', {}, h('i', { style: { background: 'var(--c2)' } }), 'New'), h('span', {}, h('i', { style: { background: 'var(--c6)' } }), 'Ended')))),
      card('Money at risk', h('div', { class: 'stack' }, h('div', { class: 'row' }, h('span', { class: 'chip warn' }, `${v.atRisk.cancelling} cancelling`), h('span', { class: 'mut' }, `${money(v.atRisk.cancellingMrr)} a month will stop at the end of their period`)), h('div', { class: 'row' }, h('span', { class: 'chip bad' }, `${v.atRisk.pastDue} payment failed`), h('span', { class: 'mut' }, `${money(v.atRisk.pastDueMrr)} a month`)), h('a', { class: 'btn', href: '#/renewals' }, 'Open Renewals')))));
}

// ---------- features ----------
let FASC = false;
async function features({ app, api, refresh }) {
  const f = await api('features', { params: { product: app, days: RANGE } });
  const used = f.rows.filter((r) => r.uses > 0), rows = FASC ? [...f.rows].reverse() : f.rows;
  const chg = (r) => (r.change === null ? h('span', { class: 'delta up' }, 'new') : r.change === 0 && !r.uses ? h('span', { class: 'mut' }, '–') : h('span', { class: `delta ${r.change > 0 ? 'up' : r.change < 0 ? 'down' : 'flat'}` }, `${r.change > 0 ? '▲' : r.change < 0 ? '▼' : '–'} ${Math.abs(r.change)}%`));
  return h('div', { class: 'stack' }, head('Features', `What people do most in ${APP_NAME[app]}, from most used to least.`, rangeSeg(refresh)),
    h('div', { class: 'grid g3' }, kpi({ label: 'Interactions counted', value: num(f.total), sub: `in the last ${RANGE === 365 ? 'year' : `${RANGE} days`}` }), kpi({ label: 'Most used', value: used[0]?.label ?? '–', sub: used[0] ? `${num(used[0].uses)} times` : 'nothing yet' }), kpi({ label: 'Least used', value: used.at(-1)?.label ?? '–', sub: used.length ? `${num(used.at(-1).uses)} times · ${f.rows.length - used.length} not used at all` : '' })),
    card('', h('div', { class: 'stack' },
      h('div', { class: 'row' }, h('span', { class: 'mut sm grow' }, '“Used” counts how often it was used. “Created” counts things people made (notes, bookmarks, wells...) and how many people made them.'), h('div', { class: 'seg', role: 'group', 'aria-label': 'Order' }, [[false, 'Most to least'], [true, 'Least to most']].map(([v, t]) => h('button', { 'aria-pressed': FASC === v, onclick: () => { FASC = v; refresh(); } }, t)))),
      table([{ head: '#', cell: (r) => h('span', { class: 'mut' }, String(FASC ? f.rows.length - r.rank + 1 : r.rank)) }, { head: 'Feature', class: 'b', cell: (r) => h('span', {}, r.label, ' ', h('span', { class: 'chip' }, r.kind === 'created' ? 'created' : 'used')) },
        { head: 'Times', right: true, cell: (r) => h('b', {}, num(r.uses)) }, { head: '', class: 'bar', cell: (r) => h('div', { style: { width: '170px' } }, h('div', { class: 'track', style: { height: '8px', 'border-radius': '99px', background: 'var(--panel2)', overflow: 'hidden' } }, h('div', { style: { height: '100%', width: `${r.share}%`, background: 'var(--acc)', 'border-radius': '99px' } }))) },
        { head: 'People', right: true, cell: (r) => (r.people === null ? '–' : num(r.people)) }, { head: 'vs before', right: true, cell: chg }], rows))));
}

// ---------- audience ----------
async function audienceView({ app, api }) {
  const a = await api('audience', { params: { product: app } }); const names = Object.fromEntries(a.countries.map((c) => [c.code, c.name]));
  const sourced = a.countrySource.network + a.countrySource.timezone;
  return h('div', { class: 'stack' }, head('Audience', `Where ${APP_NAME[app]} people are and what they use. Based on ${num(a.total)} ${a.total === 1 ? 'person' : 'people'}.`),
    a.known.country < a.total * 0.6 ? h('div', { class: 'note warn' }, `${num(a.total - a.known.country)} people have no country yet. It fills in as people open the app after this update. For the most accurate countries, put your API behind Cloudflare (proxy on), which tells us the real country of each visit.`) : null,
    h('div', { class: 'grid g-main' },
      card('Countries', table([{ head: 'Country', cell: (c) => countryName(c.code, names) }, { head: 'People', right: true, cell: (c) => num(c.n) }, { head: 'Share', cell: (c) => h('div', { style: { width: '120px' } }, h('div', { style: { height: '8px', 'border-radius': '99px', background: 'var(--panel2)' } }, h('div', { style: { height: '100%', width: `${Math.max(2, c.pct)}%`, background: 'var(--acc)', 'border-radius': '99px' } }))) }, { head: '%', right: true, cell: (c) => pct(c.pct) }, { head: 'Paying', right: true, cell: (c) => num(c.paid) }], a.countries.slice(0, 25), { empty: 'No countries yet.' }),
        sourced ? h('p', { class: 'xs mut' }, `Country is read from the visit itself for ${a.countrySource.network} ${a.countrySource.network === 1 ? 'person' : 'people'} and from their timezone for ${a.countrySource.timezone}. A timezone shows the country they live in, not where they are right now.`) : null),
      card('Sign-up method', donut(a.providers.map((p, i) => ({ label: p.key === 'google' ? 'Google' : p.key === 'email' ? 'Email' : cap(p.key), value: p.n, color: color(i) })), { center: num(a.total) }))),
    h('div', { class: 'grid g3' }, card('Devices', donut(a.devices.map((d, i) => ({ label: DEVICES[d.key === 'Unknown' ? '' : d.key] ?? d.key, value: d.n, color: color(i) })))), card('Systems', donut(a.os.map((d, i) => ({ label: d.key, value: d.n, color: color(i) })))), card('Browsers', donut(a.browsers.map((d, i) => ({ label: d.key, value: d.n, color: color(i) }))))));
}

// ---------- usage and limits ----------
const METRIC = { ai_requests: 'AI requests', server_tts_minutes: 'Natural voice minutes (Plus and Pro)', kokoro_preview_minutes: 'Natural voice minutes (Free)', audio_exports: 'Audio exports' };
const LEVEL = { ok: ['ok', 'Fine'], warn: ['warn', 'Getting close'], danger: ['bad', 'Near the limit'], none: ['', 'No limit set'] };
async function usage({ app, api, me, refresh }) {
  const u = await api('usage', { params: { product: app } }); const sup = me.role === 'super_admin';
  const meterCard = (m) => { const [c, t] = LEVEL[m.level]; const projPct = m.limit && m.projected !== null ? (m.projected / m.limit) * 100 : null;
    return h('div', { class: 'card stack' }, h('div', { class: 'row' }, h('h2', { class: 'grow' }, m.label), h('span', { class: `chip ${c}` }, t)),
      h('div', { class: 'row', style: { alignItems: 'baseline' } }, h('span', { style: { 'font-size': '26px', 'font-weight': '800' } }, num(m.used)), h('span', { class: 'mut' }, m.limit ? `of ${num(m.limit)} ${m.unit}` : m.unit)),
      m.limit ? meterBar(m.pct, m.level, projPct) : null, m.limit && m.projected !== null ? h('p', { class: `sm ${projPct >= 100 ? 'error' : 'mut'}`, style: { margin: 0 } }, projPct >= 100 ? `At this pace the month ends at about ${num(m.projected)} ${m.unit}, over the limit.` : `At this pace the month ends at about ${num(m.projected)} ${m.unit}.`) : null, h('p', { class: 'xs mut', style: { margin: 0 } }, m.note)); };
  const setLimit = (key, label, unit) => { const i = h('input', { type: 'number', min: 0, placeholder: 'No limit', value: u.limits[key] ?? '', 'aria-label': label, disabled: !sup }); return h('div', { class: 'limit-row' }, h('label', {}, h('span', { class: 'sm b' }, label), h('span', { class: 'xs mut' }, ` (${unit})`), i), sup ? h('button', { class: 'btn sm', onclick: async () => { try { await api('settings', { method: 'POST', body: { key, value: i.value } }); toast('Saved'); refresh(); } catch (e) { toast(e.message); } } }, 'Save') : null); };
  return h('div', { class: 'stack' }, head('Usage & limits', `How much of your allowances ${APP_NAME[app]} has used this month (${dateShort(u.month.start)} to ${dateShort(u.month.end)}, ${u.month.daysLeft} days left). The database and storage are shared by both apps.`),
    h('div', { class: 'grid g3' }, u.meters.map(meterCard)), h('h3', {}, 'Shared by both apps'), h('div', { class: 'grid g2' }, u.system.map(meterCard)),
    h('div', { class: 'grid g2' }, card('Biggest users this month', u.top.length ? h('div', { class: 'stack' }, u.top.map((t) => h('div', {}, h('h3', {}, METRIC[t.metric] ?? t.label), table([{ head: 'Person', cell: (p) => p.email || p.id }, { head: 'Used', right: true, cell: (p) => num(p.used) }], t.people)))) : h('div', { class: 'empty' }, 'No usage recorded this month yet.')),
      card('Set your limits', h('div', { class: 'stack' }, h('p', { class: 'sm mut', style: { margin: 0 } }, sup ? 'Tell the dashboard what you can afford. It warns you early, using the pace so far this month. Leave empty for no limit.' : 'Only a super admin can change these.'),
        setLimit('limit_ai_requests', 'AI requests a month', 'requests'), setLimit('limit_tts_minutes', 'Natural voice a month', 'minutes'), setLimit('limit_db_mb', 'Database size', 'MB'), setLimit('limit_storage_mb', 'File storage', 'MB')))));
}

// ---------- team ----------
const ACTIONS = { 'team.add': 'added', 'team.remove': 'removed', 'setting.change': 'changed a limit', 'offer.save': 'saved a discount code', 'offer.delete': 'removed a discount code', 'outreach.send': 'sent messages' };
async function team({ api, me, refresh }) {
  const [t, who] = await Promise.all([api('team'), api('me')]); const sup = me.role === 'super_admin';
  const em = h('input', { type: 'email', placeholder: 'name@example.com', 'aria-label': 'Email of the new teammate' }), role = h('select', { 'aria-label': 'Role' }, [['admin', 'Admin (can look and send)'], ['super_admin', 'Super admin (can also manage the team)']].map(([v, tt]) => h('option', { value: v }, tt)));
  const detail = (a) => { const d = a.detail ?? {}; return a.action === 'team.add' || a.action === 'team.remove' ? d.email : a.action === 'setting.change' ? `${d.key} = ${d.value ?? 'no limit'}` : a.action === 'outreach.send' ? `${d.sent} sent, ${d.failed} failed, ${d.skipped} skipped (${d.kind}, ${d.channel})` : d.code ?? ''; };
  return h('div', { class: 'stack' }, head('Team', 'Who can use this dashboard. Everyone on the team can see all activity and send reminders. Only super admins can manage the team, limits and discount codes.'),
    card('People on the team', table([{ head: 'Email', class: 'b', cell: (m) => m.email }, { head: 'Role', cell: (m) => h('span', { class: `chip ${m.role === 'super_admin' ? 'acc' : ''}` }, m.role === 'super_admin' ? 'Super admin' : 'Admin') }, { head: 'Added by', cell: (m) => (m.fixed ? 'Server settings' : m.added_by ?? '') }, { head: 'Since', cell: (m) => (m.created_at ? dateShort(m.created_at) : '') },
      { head: '', cell: (m) => (sup && !m.fixed && m.email !== me.email ? h('button', { class: 'btn danger sm', onclick: async () => { if (confirm(`Remove ${m.email} from the team?`)) { try { await api('team/remove', { method: 'POST', body: { email: m.email } }); refresh(); } catch (e) { toast(e.message); } } } }, 'Remove') : '') }], t.members)),
    sup ? card('Add someone', h('div', { class: 'stack' }, h('p', { class: 'sm mut', style: { margin: 0 } }, 'They sign in at this address with the same email they use for the apps (Google or password). Their email must be confirmed.'), h('div', { class: 'grid g3' }, h('label', { class: 'field' }, h('span', {}, 'Email'), em), h('label', { class: 'field' }, h('span', {}, 'Role'), role), h('div', { class: 'field' }, h('span', {}, ' '), h('button', { class: 'btn primary', onclick: async () => { try { await api('team/add', { method: 'POST', body: { email: em.value, role: role.value } }); toast('Added'); refresh(); } catch (e) { toast(e.message); } } }, 'Add to team'))))) : null,
    card('Sending messages', h('div', { class: 'stack sm' }, h('div', { class: 'row' }, h('span', { class: `chip ${who.email_provider.ready ? 'ok' : 'warn'}` }, who.email_provider.ready ? 'Email is connected' : 'Email is not connected'), who.email_provider.ready ? h('span', { class: 'mut' }, `Sending through ${who.email_provider.provider}${who.email_provider.from ? ` as ${who.email_provider.from}` : ''}`) : h('span', { class: 'mut' }, 'Reminders can be previewed but not sent.')),
      h('div', { class: 'row' }, h('span', { class: `chip ${who.push_ready ? 'ok' : 'warn'}` }, who.push_ready ? 'App notifications are set up' : 'App notifications are not set up'), h('span', { class: 'mut' }, 'Earshelf only, for people who turned reminders on.')),
      !who.email_provider.ready ? h('div', { class: 'note' }, 'To turn email on, set EMAIL_PROVIDER=resend, RESEND_API_KEY and EMAIL_FROM on the server (Coolify), then redeploy. The guide has the exact steps.') : null)),
    card('Recent activity', t.audit.length ? table([{ head: 'When', cell: (a) => dateTime(a.created_at) }, { head: 'Who', cell: (a) => a.actor }, { head: 'What', cell: (a) => ACTIONS[a.action] ?? a.action }, { head: 'Details', cell: detail }], t.audit) : h('div', { class: 'empty' }, 'Nothing yet.')));
}

// ---------- journeys (Tapestry): the human editorial path ----------
// Drafts from the package and the store, each with its content checks. Edit → save → approve. Nothing is
// auto-published: "Approve & release" records this account as the reviewer and refuses while checks fail.
async function journeys({ app, api, refresh }) {
  if (app !== 'tapestry') return h('div', { class: 'stack' }, head('Journeys', 'Journeys are part of Tapestry.'), card('Switch apps', h('p', { class: 'mut' }, 'Choose Tapestry in the app switcher at the top to review and release Scripture journeys.')));
  const r = await api('tapestry/journeys');
  const chip = { package: ['', 'Package draft'], draft: ['warn', 'Draft'], review: ['acc', 'In review'], published: ['ok', 'Published'], retired: ['bad', 'Retired'] };
  const editJourney = (j) => openOverlay((box, close) => {
    const title = h('input', { value: j.title, 'aria-label': 'Journey title' });
    const desc = h('textarea', { rows: 2, 'aria-label': 'Short description' }, j.shortDescription);
    const daysWrap = h('div', { class: 'stack' });
    const dayFields = (d) => {
      const titleInput = h('input', { value: d.title, 'aria-label': `Day ${d.dayNumber} title` });
      const refs = h('textarea', { rows: 2, 'aria-label': `Day ${d.dayNumber} passages, one reference per line` }, d.passageRefs.join('\n'));
      const prompts = h('textarea', { rows: 2, 'aria-label': `Day ${d.dayNumber} reflection prompts, one per line` }, d.reflectionPrompts.join('\n'));
      const prayer = h('textarea', { rows: 1, 'aria-label': `Day ${d.dayNumber} prayer prompt` }, d.prayerPrompt ?? '');
      const memo = h('input', { value: d.memorizationRef ?? '', 'aria-label': `Day ${d.dayNumber} memorization verse` });
      const minutes = h('input', { type: 'number', min: '1', max: '30', value: String(d.estimatedMinutes), 'aria-label': `Day ${d.dayNumber} minutes` });
      daysWrap.append(h('details', { class: 'stack', style: { borderTop: '1px solid var(--border)', paddingTop: '8px' } }, h('summary', { class: 'b' }, `Day ${d.dayNumber}: ${d.title}`),
        h('label', { class: 'field' }, h('span', {}, 'Day title'), titleInput),
        h('label', { class: 'field' }, h('span', {}, 'Passages (one reference per line, e.g. JHN.14.27)'), refs),
        h('label', { class: 'field' }, h('span', {}, 'Reflection prompts (one per line)'), prompts),
        h('label', { class: 'field' }, h('span', {}, 'Prayer prompt'), prayer),
        h('div', { class: 'grid g2' }, h('label', { class: 'field' }, h('span', {}, 'Memorization verse (optional)'), memo), h('label', { class: 'field' }, h('span', {}, 'Minutes'), minutes))));
      return { dayNumber: d.dayNumber, titleInput, refs, prompts, prayer, memo, minutes };
    };
    const collected = j.days.map(dayFields);
    const err = h('p', { class: 'error', role: 'alert' });
    const readBack = () => ({
      id: j.id,
      title: title.value,
      shortDescription: desc.value,
      days: collected.map((f) => ({
        dayNumber: f.dayNumber,
        title: f.titleInput.value.trim(),
        passageRefs: f.refs.value.split('\n').map((x) => x.trim()).filter(Boolean),
        reflectionPrompts: f.prompts.value.split('\n').map((x) => x.trim()).filter(Boolean),
        prayerPrompt: f.prayer.value.trim() || undefined,
        memorizationRef: f.memo.value.trim() || undefined,
        estimatedMinutes: Math.max(1, Math.min(30, Number(f.minutes.value) || 6)),
      })),
    });
    const save = async () => {
      err.textContent = '';
      try { await api('tapestry/journeys', { method: 'POST', body: { edit: readBack() } }); toast('Draft saved'); close(); refresh(); }
      catch (e) { err.textContent = e.message; }
    };
    clear(box).append(h('div', { class: 'stack' }, h('h2', {}, `Edit “${j.title}”`),
      h('p', { class: 'sm mut', style: { margin: 0 } }, 'Passages must be real references (checked when you save). Changing the days bumps the content version, so anyone part-way through keeps the version they started.'),
      h('label', { class: 'field' }, h('span', {}, 'Title'), title), h('label', { class: 'field' }, h('span', {}, 'Short description'), desc),
      h('div', { class: 'stack' }, h('div', { class: 'b' }, 'Days'), daysWrap),
      err, h('div', { class: 'row', style: { justifyContent: 'flex-end' } }, h('button', { class: 'btn', onclick: close }, 'Cancel'), h('button', { class: 'btn primary', onclick: save }, 'Save draft'))));
  });
  const act = (j, path, word) => async () => { try { await api(`tapestry/journeys/${path}`, { method: 'POST', body: { id: j.id } }); toast(word); refresh(); } catch (e) { toast(e.message); } };
  return h('div', { class: 'stack' },
    head('Journeys', 'Tapestry only. Edit a draft journey, then approve it: only approved journeys are visible to people. Approving records you as the reviewer and refuses while any content check fails.'),
    r.journeys.map((j) => card(`${j.title} · ${j.durationDays} days · v${j.contentVersion}`,
      h('div', { class: 'stack sm' },
        h('div', { class: 'row' }, h('span', { class: `chip ${(chip[j.storeStatus] ?? chip.package)[0]}` }, (chip[j.storeStatus] ?? chip.package)[1]), j.reviewedBy ? h('span', { class: 'mut' }, `Reviewed by ${j.reviewedBy}`) : null),
        h('p', { class: 'mut', style: { margin: 0 } }, j.shortDescription),
        j.problems.length ? h('div', { class: 'note warn' }, h('b', {}, 'Content checks: '), j.problems.join('; ')) : h('div', { class: 'note' }, 'All content checks pass.'),
        h('div', { class: 'row' },
          h('button', { class: 'btn sm', onclick: () => editJourney(j) }, 'Edit draft'),
          j.storeStatus !== 'published' ? h('button', { class: 'btn primary sm', onclick: act(j, 'publish', 'Approved and released') }, 'Approve & release') : null,
          j.storeStatus !== 'retired' ? h('button', { class: 'btn danger sm', onclick: act(j, 'retire', 'Retired') }, 'Retire') : null)))));
}

export const VIEWS = { overview, users, revenue, features, audience: audienceView, renewals, usage, journeys, team };
