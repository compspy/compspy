// In-app help: the getting-started checklist and a short tip at the top of each screen.
// What's done is mostly worked out from the account itself; the rest is kept in profiles.tips_seen / steps_done.
import { saveProfile } from './api.js';
import { h } from './dom.js';
import { t } from './i18n.js';
import { pushState } from './push.js';
import { isAgency, project, rivalsOf, state } from './state.js';

const seen = (id) => (state.profile?.tips_seen ?? []).includes(id);
const ticked = (id) => (state.profile?.steps_done ?? []).includes(id);

async function remember(field, id) {
  const list = new Set(state.profile?.[field] ?? []);
  list.add(id);
  state.profile = { ...(state.profile ?? {}), [field]: [...list] };
  try {
    state.profile = await saveProfile(state.user.id, { [field]: [...list] });
  } catch {}
}

export const markStep = (id) => (ticked(id) ? Promise.resolve() : remember('steps_done', id));

/** A short explanation of the screen, until the person closes it. The "?" button brings it back. */
export function tip(id, title, text) {
  if (seen(id) && !sessionStorage.getItem(`cs-tip-${id}`)) return null;
  const el = h('aside', { class: 'tip', 'aria-label': t('guide.tip') },
    h('div', {}, h('b', {}, title), h('p', {}, text)),
    h('button', {
      type: 'button', class: 'x', 'aria-label': t('guide.closeTip'),
      onclick: () => {
        sessionStorage.removeItem(`cs-tip-${id}`);
        el.remove();
        remember('tips_seen', id);
      },
    }, '×'));
  return el;
}

/** The "?" next to a screen's title. */
export function helpButton(id, rerender) {
  return h('button', {
    type: 'button', class: 'help', 'aria-label': t('guide.showTip'), title: t('guide.showTip'),
    onclick: () => {
      sessionStorage.setItem(`cs-tip-${id}`, '1');
      rerender();
    },
  }, '?');
}

export async function checklistSteps() {
  const p = project();
  const rivals = p ? rivalsOf(p.id) : [];
  const push = await pushState().catch(() => 'unsupported');
  const steps = [
    { id: 'site', done: !!p, href: isAgency() ? '#/clients' : '#/rivals' },
    { id: 'rivals', done: rivals.length > 0, href: '#/rivals' },
    { id: 'results', done: !!p?.summary_at, href: '#/dashboard', wait: !!p && rivals.length > 0 && !p?.summary_at },
    ...(push === 'unsupported' || push === 'not-set-up' ? [] : [{ id: 'alerts', done: push === 'on' || ticked('alerts'), href: '#/settings?alerts' }]),
    { id: 'recipients', done: (p?.report_emails?.length ?? 0) > 0 || ticked('recipients'), href: '#/settings?reports' },
    ...(isAgency() ? [{ id: 'branding', done: !!state.account?.branding?.name, href: '#/settings?branding' }] : []),
    { id: 'plan', done: ticked('plan'), href: '#/plans' },
  ];
  return steps;
}

export async function checklist() {
  if (seen('checklist')) return null;
  const steps = await checklistSteps();
  const done = steps.filter((s) => s.done).length;
  if (done === steps.length) return null;
  const el = h('section', { class: 'card checklist', 'aria-labelledby': 'cl-title' },
    h('div', { class: 'row' },
      h('h2', { id: 'cl-title' }, t('guide.title')),
      h('span', { class: 'muted small' }, t('guide.progress', { done, all: steps.length }))),
    h('div', { class: 'bar', role: 'progressbar', 'aria-valuemin': '0', 'aria-valuemax': String(steps.length), 'aria-valuenow': String(done) },
      h('i', { style: { width: `${Math.round((done / steps.length) * 100)}%` } })),
    h('ol', {}, steps.map((s) => h('li', { class: s.done ? 'done' : s.wait ? 'wait' : undefined },
      h('span', { class: 'tick', 'aria-hidden': 'true' }),
      s.done ? h('span', { class: 'sr' }, t('guide.done')) : null,
      h('div', {},
        s.done ? h('span', {}, t(`guide.${s.id}`)) : h('a', { href: s.href }, t(`guide.${s.id}`)),
        h('small', {}, t(s.wait ? 'guide.results.wait' : `guide.${s.id}.hint`)))))),
    h('button', {
      type: 'button', class: 'link small',
      onclick: () => {
        el.remove();
        remember('tips_seen', 'checklist');
      },
    }, t('guide.hide')));
  return el;
}
