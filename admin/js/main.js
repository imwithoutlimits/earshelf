import './notify.js';
import { api, ApiError, demoMode } from './api.js';
import { authRedirectError, consumeRedirect, getSession, googleSignIn, hasPasswordCredential, passwordSignIn, setAccountPassword, signOut } from './auth.js';
import { clear, closeAllOverlays, h, icon, toast } from './ui.js';
import { VIEWS, NAV } from './views.js';

const root = document.getElementById('app');
const state = { app: localStorage.getItem('wells-admin-app') === 'tapestry' ? 'tapestry' : 'earshelf', me: null, badge: 0 };
window.ADMIN_APP = state.app;
const APPS = { earshelf: { name: 'Earshelf', note: 'Read it. Hear it.' }, tapestry: { name: 'Tapestry', note: 'Wells of Scripture' } };
const setApp = (a) => { state.app = a; window.ADMIN_APP = a; localStorage.setItem('wells-admin-app', a); document.documentElement.dataset.app = a; };

function screen(title, text, ...extra) {
  clear(root).append(h('div', { class: 'login' }, h('div', { class: 'card stack' }, h('h1', {}, title), h('p', { class: 'mut' }, text), ...extra)));
}
function configured() { const c = window.ADMIN_CONFIG ?? {}; return !!(c.apiUrl && c.authUrl); }

function loginScreen(initialError = '') {
  const c = window.ADMIN_CONFIG ?? {}; const err = h('p', { class: 'error sm', role: 'alert' }, initialError);
  const email = h('input', { type: 'email', autocomplete: 'username', required: true }), pw = h('input', { type: 'password', autocomplete: 'current-password', required: true });
  const btn = h('button', { class: 'btn primary', type: 'submit' }, 'Sign in');
  const form = h('form', { class: 'stack', onsubmit: async (e) => { e.preventDefault(); err.textContent = ''; btn.disabled = true; try { await passwordSignIn(email.value, pw.value); start(); } catch (x) { err.textContent = x.message; btn.disabled = false; } } },
    h('label', { class: 'field' }, h('span', {}, 'Email'), email), h('label', { class: 'field' }, h('span', {}, 'Password'), pw), err, btn);
  const google = c.google !== false ? h('button', { class: 'btn', type: 'button', onclick: async () => { err.textContent = ''; google.disabled = true; google.textContent = 'Connecting to Google…'; try { await googleSignIn(); } catch (x) { err.textContent = x instanceof Error ? x.message : 'Google sign-in could not start. Please try again.'; google.disabled = false; google.textContent = 'Continue with Google'; } } }, 'Continue with Google') : null;
  screen('Admin', 'Sign in with the account you use for the apps. Only people on the team get in.', form, google);
}

function passwordSetupScreen() {
  const password = h('input', { type: 'password', autocomplete: 'new-password', minlength: '8', required: true });
  const confirm = h('input', { type: 'password', autocomplete: 'new-password', minlength: '8', required: true });
  const error = h('p', { class: 'error sm', role: 'alert' });
  const submit = h('button', { class: 'btn primary', type: 'submit' }, 'Create password');
  const form = h('form', { class: 'stack', onsubmit: async (event) => {
    event.preventDefault();
    error.textContent = '';
    if (password.value.length < 8) { error.textContent = 'Use at least 8 characters.'; return; }
    if (password.value !== confirm.value) { error.textContent = 'The passwords do not match.'; return; }
    submit.disabled = true;
    try {
      await setAccountPassword(password.value);
      await start();
    } catch (e) {
      error.textContent = e instanceof Error ? e.message : 'Could not set the password. Please try again.';
      submit.disabled = false;
    }
  } },
    h('label', { class: 'field' }, h('span', {}, 'Create password'), password),
    h('label', { class: 'field' }, h('span', {}, 'Confirm password'), confirm),
    error, submit);
  screen('Create your password', 'Your Google account has been verified. Set a password once to enable email-and-password sign-in for this same account.', form,
    h('button', { class: 'btn ghost', type: 'button', onclick: async () => { await signOut(); location.reload(); } }, 'Sign out'));
}

function switcher(onChange) {
  const btn = h('button', { 'aria-haspopup': 'listbox', 'aria-expanded': 'false', 'aria-label': `Viewing ${APPS[state.app].name}. Switch app` }, h('span', { class: `dot ${state.app}` }, state.app === 'earshelf' ? 'e' : 't'), h('span', {}, APPS[state.app].name), icon('chev', 16));
  const wrap = h('div', { class: 'switch' }, btn);
  let menu = null;
  const close = () => { menu?.remove(); menu = null; btn.setAttribute('aria-expanded', 'false'); document.removeEventListener('click', away); };
  const away = (e) => { if (!wrap.contains(e.target)) close(); };
  btn.addEventListener('click', () => {
    if (menu) return close();
    menu = h('div', { class: 'menu', role: 'listbox', 'aria-label': 'Choose an app' }, Object.entries(APPS).map(([k, v]) => h('button', { role: 'option', 'aria-selected': k === state.app, onclick: () => { close(); if (k !== state.app) { setApp(k); onChange(); } } }, h('span', { class: `dot ${k}` }, k === 'earshelf' ? 'e' : 't'), h('span', {}, v.name, h('small', {}, v.note)))));
    wrap.append(menu); btn.setAttribute('aria-expanded', 'true'); setTimeout(() => document.addEventListener('click', away));
  });
  wrap.addEventListener('keydown', (e) => { if (e.key === 'Escape') close(); });
  return wrap;
}

function shell() {
  const route = () => (location.hash.replace(/^#\/?/, '') || 'overview').split('?')[0];
  const side = h('aside', { class: 'side', 'aria-label': 'Sections' });
  const main = h('main', { class: 'main', id: 'main' }), content = h('div', { class: 'content' });
  let scrim = null;
  const closeSide = () => { side.classList.remove('open'); scrim?.remove(); scrim = null; };
  const nav = h('nav', { class: 'nav' }, NAV.map((n) => h('a', { href: `#/${n.id}`, 'data-id': n.id, onclick: closeSide }, icon(n.icon), n.label, n.id === 'renewals' && state.badge ? h('span', { class: 'badge', 'aria-label': `${state.badge} due` }, String(state.badge)) : null)));
  side.append(h('div', { class: 'b', style: { padding: '8px 12px 12px', 'font-size': '17px' } }, 'Admin'), nav, h('div', { class: 'foot' }, demoMode() ? 'Demo data. Nothing here is real.' : `${state.me.email}`, h('br'), state.me.role === 'super_admin' ? 'Super admin' : 'Admin'));
  const top = h('div', { class: 'top' },
    h('button', { class: 'btn menu-btn', 'aria-label': 'Open menu', onclick: () => { side.classList.add('open'); scrim = h('div', { class: 'scrim', onclick: closeSide }); document.body.append(scrim); } }, icon('menu')),
    switcher(() => render()), h('div', { class: 'grow' }),
    h('button', { class: 'btn ghost sm', onclick: async () => { await signOut(); location.reload(); } }, icon('out', 16), 'Sign out'));
  main.append(top, content);
  clear(root).append(h('div', { class: 'shell' }, side, main));

  async function render() {
    const id = VIEWS[route()] ? route() : 'overview';
    nav.querySelectorAll('a').forEach((a) => (a.dataset.id === id ? a.setAttribute('aria-current', 'page') : a.removeAttribute('aria-current')));
    top.querySelector('.switch')?.replaceWith(switcher(() => render()));
    document.title = `${NAV.find((n) => n.id === id).label} · ${APPS[state.app].name} admin`;
    clear(content).append(h('div', { class: 'grid g4' }, ...Array.from({ length: 4 }, () => h('div', { class: 'skeleton' }))));
    const mine = ++render.n;
    try {
      const node = await VIEWS[id]({ app: state.app, me: state.me, api, refresh: render, toast });
      if (mine === render.n) { clear(content).append(node); content.querySelector('h1')?.setAttribute('tabindex', '-1'); window.scrollTo(0, 0); }
    } catch (e) {
      if (mine !== render.n) return;
      clear(content).append(h('div', { class: 'card stack' }, h('h2', {}, 'This page could not load'), h('p', { class: 'error', role: 'alert' }, e instanceof ApiError ? e.message : 'Something went wrong.'), h('div', {}, h('button', { class: 'btn', onclick: render }, 'Try again'))));
    }
  }
  render.n = 0;
  window.addEventListener('hashchange', () => { closeAllOverlays(); render(); }); render();
  // the "due" number beside Renewals, filled in once the page is up
  api('renewals', { params: { product: state.app, days: 7 } }).then((r) => { state.badge = (r.counts.renewing ?? 0) + (r.counts.at_risk ?? 0); const a = nav.querySelector('[data-id=renewals]'); a?.querySelector('.badge')?.remove(); if (state.badge) a?.append(h('span', { class: 'badge' }, String(state.badge))); }).catch(() => {});
}

async function start() {
  document.documentElement.dataset.app = state.app;
  const redirectError = authRedirectError();
  if (consumeRedirect()) { /* signed in with Google: carry on */ }
  if (demoMode()) { state.me = { email: 'demo@example.com', role: 'super_admin' }; return shell(); }
  if (!configured()) return screen('Almost ready', 'This dashboard needs apiUrl and authUrl in admin/config.js.');
  if (!(await getSession())) return loginScreen(redirectError);
  screen('Admin', 'Checking your access…');
  try { state.me = await api('me'); } catch (e) {
    if (e instanceof ApiError && e.status === 403) return screen('Not on the team', `${(await getSession())?.user?.email ?? 'This account'} is not an admin. Ask the owner to add you on the Team page.`, h('button', { class: 'btn', onclick: async () => { await signOut(); location.reload(); } }, 'Sign out'));
    return screen('Could not connect', e.message ?? 'Something went wrong.', h('button', { class: 'btn', onclick: () => location.reload() }, 'Try again'), h('button', { class: 'btn ghost', onclick: async () => { await signOut(); location.reload(); } }, 'Sign out'));
  }
  try {
    if (!(await hasPasswordCredential())) return passwordSetupScreen();
  } catch (e) {
    return screen('Could not verify sign-in methods', e instanceof Error ? e.message : 'Please try again.', h('button', { class: 'btn', onclick: () => location.reload() }, 'Try again'), h('button', { class: 'btn ghost', onclick: async () => { await signOut(); location.reload(); } }, 'Sign out'));
  }
  shell();
}
start();
