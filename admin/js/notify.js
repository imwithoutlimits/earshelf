// Full-page announcements to everyone's bell. Adds itself to the menu.
import { accessToken } from './auth.js';
import { NAV, VIEWS } from './views.js';
import { askConfirm, h, toast } from './ui.js';

const API = window.ADMIN_CONFIG?.authUrl || 'https://earshelf-api.buildingsaasapps.workers.dev';
const draft = { earshelf: { title: '', body: '' }, tapestry: { title: '', body: '' } };

async function notifications({ app }) {
  const d = draft[app], name = app === 'tapestry' ? 'WellsGem' : 'Earshelf';
  const title = h('input', { type: 'text', maxlength: 120, value: d.title, oninput: (e) => { d.title = e.target.value; } });
  const body = h('textarea', { maxlength: 20000, rows: 18, style: { width: '100%', 'box-sizing': 'border-box', 'min-height': '50vh', resize: 'vertical', 'line-height': '1.6' }, oninput: (e) => { d.body = e.target.value; } });
  body.value = d.body;
  const send = h('button', { class: 'btn primary', type: 'button', onclick: async () => {
    if (!d.title.trim() || !d.body.trim()) return toast('Add a title and a message');
    if (!(await askConfirm(`Send this to all ${name} users?`))) return;
    send.disabled = true;
    const res = await fetch(`${API}/v1/social/notices`, { method: 'POST', headers: { 'content-type': 'application/json', authorization: `Bearer ${await accessToken()}` }, body: JSON.stringify({ app, title: d.title.trim(), body: d.body.trim() }) }).catch(() => null);
    send.disabled = false;
    if (!res?.ok) return toast('Could not send it');
    d.title = d.body = title.value = body.value = '';
    toast(`Sent to ${name} users`);
  } }, 'Send notification');
  return h('div', { class: 'stack' },
    h('div', { class: 'page-head' }, h('div', { class: 'grow' }, h('h1', {}, 'Notifications'), h('p', {}, `Write to everyone using ${name}. It appears under their bell.`))),
    h('div', { class: 'card stack' }, h('label', { class: 'field' }, h('span', {}, 'Title'), title), h('label', { class: 'field' }, h('span', {}, 'Message'), body), send));
}

const renewals = NAV.findIndex((n) => n.id === 'renewals');
NAV[renewals].icon = 'mail';
NAV.splice(renewals + 1, 0, { id: 'notifications', label: 'Notifications', icon: 'bell' });
VIEWS.notifications = notifications;
