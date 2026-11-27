import { connectionRequest, decideConnection, disconnectApp, myConnections } from '../api.js';
import { busy, h, toast } from '../dom.js';
import { t } from '../i18n.js';
import { accountActive, isAgency, plan } from '../state.js';
import { fmtTime } from './dashboard.js';

const ADDRESS = 'https://compspy.com/mcp';
const PENDING = 'cs-connect';
const REQUEST_ID = /^[a-f0-9]{8}-(?:[a-f0-9]{4}-){3}[a-f0-9]{12}$/i;
let pending = null;

export function rememberConnection() {
  const request = new URLSearchParams(location.hash.split('?')[1]).get('request');
  if (!REQUEST_ID.test(request ?? '')) return;
  pending = request;
  try { sessionStorage.setItem(PENDING, request); } catch {}
}

function clearConnection() {
  pending = null;
  try { sessionStorage.removeItem(PENDING); } catch {}
}

export function pendingConnection() {
  try { pending ||= sessionStorage.getItem(PENDING); } catch {}
  return pending ? `connect?request=${pending}` : null;
}

export async function connectView() {
  const request = new URLSearchParams(location.hash.split('?')[1]).get('request');
  const info = REQUEST_ID.test(request ?? '') ? await connectionRequest(request).catch(() => null) : null;
  if (!info) {
    clearConnection();
    return h('section', { class: 'card' }, h('h1', {}, t('connect.title')), h('p', {}, t('connect.expired')),
      h('a', { class: 'btn ghost', href: '#/settings' }, t('nav.settings')));
  }
  const eligible = info.accounts.filter((account) => account.eligible);
  const select = h('select', { required: true },
    eligible.map((account) => h('option', { value: account.id }, account.name)));
  const error = h('p', { class: 'form-error', role: 'alert', hidden: true });
  const allow = h('button', { type: 'submit', class: 'btn', disabled: eligible.length === 0 }, t('connect.allow'));
  const cancel = h('button', { type: 'button', class: 'btn ghost', onclick: () => decide(null) }, t('connect.cancel'));
  async function decide(accountId) {
    allow.disabled = true;
    cancel.disabled = true;
    error.hidden = true;
    try {
      const decision = await decideConnection(request, accountId);
      if (!decision) throw new Error();
      const redirect = new URL(decision.redirect_uri);
      if (decision.state !== null) redirect.searchParams.set('state', decision.state);
      redirect.searchParams.set('iss', 'https://compspy.com');
      if (decision.code) redirect.searchParams.set('code', decision.code);
      else redirect.searchParams.set('error', 'access_denied');
      clearConnection();
      history.replaceState(null, '', '#/settings');
      location.replace(redirect.href);
    } catch {
      error.textContent = t('connect.expired');
      error.hidden = false;
      allow.disabled = eligible.length === 0;
      cancel.disabled = false;
    }
  }
  return h('section', { class: 'card' },
    h('h1', {}, t('connect.title')),
    h('p', {}, t('connect.consent', { client: info.client_name })),
    h('p', { class: 'muted small' }, t('connect.returnTo', { host: new URL(info.redirect_uri).host })),
    h('form', { class: 'stack', onsubmit: (e) => { e.preventDefault(); if (select.value) decide(select.value); } },
      eligible.length > 1 ? h('label', { class: 'field' }, h('span', {}, t('connect.account')), select)
        : eligible.length === 1 ? h('p', {}, t('connect.selectedAccount', { account: eligible[0].name }))
          : h('p', {}, t('connect.locked'), ' ', h('a', { href: '#/plans' }, t('nav.plans'))),
      error, h('div', { class: 'row gap' }, allow, cancel)));
}

export async function connectionsCard(rerender) {
  // Until the connector's SQL has been run, plans have no mcp_access column: show nothing rather than a wrong lock.
  if (plan()?.mcp_access === undefined) return null;
  const enabled = plan().mcp_access && accountActive();
  const apps = await myConnections().catch(() => null);
  const copy = h('button', { class: 'btn ghost', type: 'button', onclick: async () => {
    try {
      await navigator.clipboard.writeText(ADDRESS);
      toast(t('connect.copied'));
    } catch { toast(t('connect.copyFailed'), 'bad'); }
  } }, t('connect.copy'));
  return h('section', { class: 'card stack', id: 's-connect' },
    h('h2', {}, t('connect.title')),
    h('div', { class: 'row gap' }, h('code', {}, ADDRESS), copy),
    enabled ? [
      h('p', {}, t('connect.claude')),
      h('p', {}, t('connect.chatgpt')),
    ] : [
      h('p', {}, t('connect.locked')),
      h('a', { class: 'btn', href: '#/plans' }, t('connect.upgrade', { plan: isAgency() ? 'Agency' : 'Spy Plus' })),
    ],
    h('h3', {}, t('connect.apps')),
    apps === null ? h('p', { class: 'error' }, t('common.loadFailed')) :
      apps.length === 0 ? h('p', { class: 'muted' }, t('connect.empty')) :
        h('ul', { class: 'stack', style: { listStyle: 'none', padding: '0', margin: '0' } }, apps.map((app) => h('li', {},
          h('strong', {}, app.client_name), ' · ', app.account_name,
          h('p', { class: 'muted small' }, t('connect.lastUsed', { date: app.last_used_at ? fmtTime(app.last_used_at) : t('connect.never') })),
          h('button', { class: 'btn ghost', type: 'button', onclick: (e) => busy(e.target, async () => {
            try {
              await disconnectApp(app.id);
              await rerender();
            } catch { toast(t('common.loadFailed'), 'bad'); }
          }) }, t('connect.disconnect'))))));
}
