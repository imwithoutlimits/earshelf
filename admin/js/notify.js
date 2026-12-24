import { accessToken } from './auth.js';
import { askText, toast } from './ui.js';
const API = (window.ADMIN_CONFIG && window.ADMIN_CONFIG.authUrl) || 'https://earshelf-api.buildingsaasapps.workers.dev';
// A floating button on the dashboard that sends an announcement to everyone's bell in both apps.
const btn = document.createElement('button');
btn.type = 'button'; btn.textContent = 'Notify users'; btn.className = 'btn';
btn.style.cssText = 'position:fixed;right:16px;bottom:16px;z-index:50';
btn.onclick = async () => {
  const app = window.ADMIN_APP === 'tapestry' ? 'tapestry' : 'earshelf', name = app === 'tapestry' ? 'Tapestry' : 'Earshelf';
  const title = (await askText(`${name} notification title`))?.trim(); if (!title) return;
  const body = (await askText(`Message to all ${name} users`))?.trim(); if (!body) return;
  const res = await fetch(`${API}/v1/social/notices`, { method: 'POST', headers: { 'content-type': 'application/json', authorization: `Bearer ${await accessToken()}` }, body: JSON.stringify({ app, title, body }) }).catch(() => null);
  toast(res?.ok ? `Sent to ${name} users` : 'Could not send it');
};
document.body.append(btn);
