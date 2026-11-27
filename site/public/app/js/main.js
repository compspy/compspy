// The CompSpy app: start-up, the frame around every screen, and the router (#/dashboard, #/rivals, ...).
import { auth, loadConfig, saveProfile } from './api.js';
import { h, mark, mount, toast } from './dom.js';
import { getLang, onLang, setLang, t } from './i18n.js';
import { registerWorker } from './push.js';
import { aiOnly, isAgency, project, refresh, selectProject, state, trialDaysLeft, accountActive } from './state.js';
import { authView } from './views/auth.js';
import { setupView } from './views/setup.js';
import { dashboardView } from './views/dashboard.js';
import { changesView } from './views/changes.js';
import { rivalsView } from './views/rivals.js';
import { reportsView } from './views/reports.js';
import { plansView } from './views/plans.js';
import { settingsView } from './views/settings.js';
import { clientsView } from './views/clients.js';
import { aiView } from './views/ai.js';
import { connectView, pendingConnection, rememberConnection } from './views/connect.js';

const root = document.getElementById('app');

const SCREENS = {
  dashboard: dashboardView,
  changes: changesView,
  rivals: rivalsView,
  reports: reportsView,
  ai: aiView,
  clients: clientsView,
  plans: plansView,
  settings: settingsView,
};
const AUTH_SCREENS = ['login', 'signup', 'verify', 'code', 'reset', 'new-password'];

export const route = () => (location.hash.replace(/^#\/?/, '').split('?')[0] || 'dashboard');
export const go = (r) => {
  if (r === 'dashboard' && [...AUTH_SCREENS, 'connect'].includes(route())) r = pendingConnection() ?? r;
  if (route() === r) render();
  else location.hash = `#/${r}`;
};

// CompSpy AI plans track AI visibility only: no price, ad or report screens.
const AI_ONLY_SCREENS = ['ai', 'rivals', 'clients', 'plans', 'settings'];

function nav() {
  const items = [
    ...(aiOnly() ? [] : [['dashboard', t('nav.dashboard')], ['changes', t('nav.changes')]]),
    ['rivals', t('nav.rivals')],
    ...(aiOnly() ? [] : [['reports', t('nav.reports')]]),
    ['ai', t('nav.ai')],
    ...(isAgency() ? [['clients', t('nav.clients')]] : []),
    ['plans', t('nav.plans')],
    ['settings', t('nav.settings')],
  ];
  const current = route();
  return h('nav', { class: 'tabs', 'aria-label': t('nav.label') },
    items.map(([r, label]) => h('a', { href: `#/${r}`, 'aria-current': current === r ? 'page' : undefined }, label)));
}

function langSwitch() {
  return h('div', { class: 'seg', role: 'group', 'aria-label': 'Език / Language' },
    ['bg', 'en'].map((l) => h('button', {
      type: 'button', lang: l, 'aria-pressed': String(getLang() === l),
      onclick: () => {
        setLang(l);
        if (state.user) saveProfile(state.user.id, { lang: l }).catch(() => {});
      },
    }, l === 'bg' ? 'БГ' : 'EN')));
}

function projectSwitch() {
  if (state.projects.length < 2) return null;
  return h('label', { class: 'switch' },
    h('span', { class: 'sr' }, t('top.client')),
    h('select', { onchange: (e) => { selectProject(e.target.value); render(); } },
      state.projects.map((p) => h('option', { value: p.id, selected: p.id === state.projectId }, p.prepared_for || p.name || p.site))));
}

function banner() {
  if (!state.account) return null;
  if (!accountActive()) {
    return h('div', { class: 'banner bad' }, t(state.account.status === 'canceled' ? 'banner.canceled' : 'banner.ended'), ' ', h('a', { href: '#/plans' }, t('banner.upgrade')));
  }
  const days = trialDaysLeft();
  if (days !== null && days <= 5) {
    return h('div', { class: 'banner' }, t('banner.trial', { days }), ' ', h('a', { href: '#/plans' }, t('banner.seePlans')));
  }
  return null;
}

function frame(content) {
  return [
    h('header', { class: 'top' },
      h('div', { class: 'wrap row' },
        h('a', { class: 'logo', href: aiOnly() ? '#/ai' : '#/dashboard', 'aria-label': 'compspy' }, mark(28), h('span', { class: 'word' }, 'comp', h('span', {}, 'spy'))),
        h('div', { class: 'top-right' }, projectSwitch(), langSwitch())),
      h('div', { class: 'wrap' }, nav())),
    banner(),
    h('main', { class: 'wrap main', id: 'main', tabindex: '-1' }, content),
  ];
}

let rendering = 0;
export async function render() {
  const n = ++rendering;
  document.documentElement.lang = getLang();
  const r = route();

  if (!state.session) {
    if (r === 'connect') rememberConnection();
    if (r === 'new-password') return mount(root, authView('new-password'));
    return mount(root, authView(AUTH_SCREENS.includes(r) ? r : 'login'));
  }
  if (r === 'new-password') return mount(root, authView('new-password'));
  if (r === 'connect') {
    const content = h('div', { class: 'wrap main', id: 'main', tabindex: '-1' }, t('common.loading'));
    mount(root, content);
    const el = await connectView();
    if (n === rendering) mount(content, el);
    return;
  }
  if (!state.account) return mount(root, setupView());

  if (r === 'clients' && !isAgency()) return go(aiOnly() ? 'ai' : 'dashboard');
  if (aiOnly() && !AI_ONLY_SCREENS.includes(r)) return go('ai');
  const screen = SCREENS[r] ?? dashboardView;
  const content = h('div', { class: 'loading', 'aria-busy': 'true' }, t('common.loading'));
  mount(root, frame(content));
  try {
    const el = await screen({ project: project(), rerender: render });
    if (n !== rendering) return;
    content.replaceWith(el);
  } catch (e) {
    console.error(e);
    if (n === rendering) content.replaceWith(h('p', { class: 'error' }, t('common.loadFailed')));
  }
}

/** Reload everything from the database, then draw the current screen again. */
export async function reload() {
  await refresh();
  await render();
}

async function start() {
  registerWorker();
  // A plan chosen on compspy.com's price page: kept until the setup asks for one.
  const wantedPlan = new URLSearchParams(location.search).get('plan');
  if (wantedPlan && /^[a-z_]{2,20}$/.test(wantedPlan)) {
    try { localStorage.setItem('cs-plan', wantedPlan); } catch {}
  }
  const config = await loadConfig();
  if (!config) {
    mount(root, h('div', { class: 'center' }, h('div', { class: 'card narrow' }, mark(40), h('h1', {}, 'compspy'), h('p', {}, t('common.notSetUp')))));
    return;
  }
  state.session = await auth.session();
  state.user = state.session?.user ?? null;
  if (state.user) {
    try {
      await refresh();
      if (state.profile?.lang && !localStorage.getItem('cs-lang')) setLang(state.profile.lang, false);
    } catch (e) {
      console.error(e);
      toast(t('common.loadFailed'), 'bad');
    }
  }
  auth.onChange(async (event, session) => {
    const was = state.user?.id;
    state.session = session;
    state.user = session?.user ?? null;
    if (event === 'PASSWORD_RECOVERY') {
      location.hash = '#/new-password';
      return;
    }
    if (state.user?.id !== was) {
      if (state.user) await refresh().catch(() => {});
      else Object.assign(state, { account: null, projects: [], rivals: [], sites: [], profile: null });
      // Clean the sign-in code out of the address bar.
      if (location.search.includes('code=')) history.replaceState(null, '', location.pathname + location.hash);
      render();
    }
  });
  if (state.session && !location.hash && pendingConnection()) location.hash = `#/${pendingConnection()}`;
  window.addEventListener('hashchange', () => {
    render();
    document.getElementById('main')?.focus({ preventScroll: true });
    window.scrollTo(0, 0);
  });
  onLang(render);
  render();
}

start();
