// Plans and limits. Payments aren't switched on yet: during the trial, picking a plan just changes the limits.
import { errorCode, getConfig, openPortal, startCheckout } from '../api.js';
import { busy, h, toast } from '../dom.js';
import { markStep, tip } from '../guide.js';
import { getLang, t } from '../i18n.js';
import { reload } from '../main.js';
import { accountActive, isOwner, plansForKind, state, trialDaysLeft } from '../state.js';
import { fmtDate, pageHead } from './dashboard.js';

const FEATURES = {
  spy: ['rivals', 'products', 'daily', 'adsReviews', 'weekly', 'pdf', 'aiFixes', 'aiAlerts'],
  spy_plus: ['rivals', 'products', 'twice', 'alerts', 'byProduct', 'suggest', 'pdf', 'aiFixes', 'aiAlerts', 'aiTrack', 'connect'],
  agency: ['clients', 'rivals', 'whiteLabel', 'weeklyEach', 'shared', 'pdf', 'aiFixes', 'aiTrackEach', 'connect'],
  ai_basic: ['aiOnly', 'aiFixes', 'aiAlerts', 'aiTrack'],
  ai_plus: ['aiOnly', 'aiFixes', 'aiAlerts', 'aiTrack'],
  ai_agency: ['clients', 'aiOnly', 'aiFixes', 'aiTrackEach', 'aiPdf', 'connect'],
};
const RECOMMENDED = new Set(['spy_plus', 'ai_plus']);

/** The plans in two groups: CompSpy (rivals, prices, ads and AI) and CompSpy AI (AI only). */
export function planGroups(plans, card) {
  const groups = ['spy', 'ai'].map((g) => [g, plans.filter((p) => (p.product ?? 'spy') === g)]).filter(([, list]) => list.length);
  return groups.map(([g, list]) => h('div', { class: 'stack' },
    groups.length > 1 ? h('h2', {}, t(`plans.group.${g}`)) : null,
    h('div', { class: 'plans' }, list.map(card))));
}

const eur = (n) => `€${Number(n).toLocaleString('en-US')}`;

/** One plan, used here and in the setup. */
export function planCard(p, period, { selected = false, current = false, action = null } = {}) {
  const price = period === 'year' ? p.price_year_eur : p.price_month_eur;
  const vars = { rivals: p.max_rivals, products: p.max_products.toLocaleString(getLang() === 'en' ? 'en-GB' : 'bg-BG'), clients: p.max_projects, aiRivals: p.ai_rivals ?? 5, questions: p.ai_questions_week ?? 20 };
  return h('div', { class: `plan ${p.id} ${selected ? 'featured' : ''}` },
    RECOMMENDED.has(p.id) ? h('span', { class: 'pop' }, t('plans.recommended')) : null,
    h('h3', {}, p.name),
    h('div', { class: 'amount' }, eur(price), h('small', { class: 'per' }, period === 'year' ? t('plans.perYear') : t('plans.perMonth'))),
    h('ul', { class: 'checks' }, (FEATURES[p.id] ?? []).map((f) => h('li', {}, t(`plans.f.${f}`, vars)))),
    current ? h('p', { class: 'chip current' }, t('plans.current')) : null,
    action ? h('button', { type: 'button', class: selected ? 'btn' : 'btn ghost', onclick: (e) => action.run(e.target) }, action.label) : null);
}

let period = null;

export async function plansView({ rerender }) {
  markStep('plan');
  const a = state.account;
  period ??= a.billing_period;
  const days = trialDaysLeft();
  const owner = isOwner();
  const kindPlans = plansForKind(a.kind);

  let status;
  if (a.status === 'trialing' && accountActive()) status = t('plans.trial', { days, date: fmtDate(a.trial_ends_at, { day: 'numeric', month: 'long' }) });
  else if (a.status === 'trialing') status = t('plans.trialEnded');
  else if (a.status === 'active') status = t('plans.active', { date: a.current_period_end ? fmtDate(a.current_period_end, { day: 'numeric', month: 'long', year: 'numeric' }) : '–' });
  else if (a.status === 'past_due') status = t('plans.pastDue');
  else status = t('plans.canceled');

  const billing = !!getConfig()?.billing;
  // Paying customers change plan, card or invoices in Stripe's portal, so they never get two subscriptions.
  const paying = billing && !!a.billing_subscription_id && a.status !== 'canceled';
  if (location.hash.includes('?paid')) {
    history.replaceState(null, '', '#/plans');
    toast(t('plans.thanks'));
    // Stripe tells us a few seconds after the payment; look again shortly.
    setTimeout(() => reload(), 4000);
  }

  const choose = (p) => async (button) => {
    await busy(button, async () => {
      try {
        const r = await startCheckout(p.id, period);
        if (r?.redirected) return;
        if (r?.ok) {
          toast(t('plans.changed', { plan: p.name }));
          await reload();
        } else {
          toast(t(`plans.err.${r?.reason ?? 'unknown'}`, { n: r?.limit }), 'bad');
        }
      } catch (ex) {
        toast(t(`plans.err.${ex?.message}`) || t(`plans.err.${errorCode(ex)}`) || t('auth.err.unknown'), 'bad');
      }
    });
  };

  const portal = async (e) => {
    await busy(e.target, async () => {
      try {
        await openPortal();
      } catch {
        toast(t('auth.err.unknown'), 'bad');
      }
    });
  };

  // Without payments switched on, plans can only be swapped during an active trial.
  const canSwitch = owner && !paying && (billing || (a.status === 'trialing' && accountActive()));
  const label = !billing ? 'plans.switch' : accountActive() && a.status === 'trialing' ? 'plans.subscribeTrial' : 'plans.upgrade';

  return h('div', { class: 'stack-lg' },
    pageHead(t('nav.plans'), 'plans', rerender),
    tip('plans', t('tip.plans.title'), t('tip.plans.text')),
    h('section', { class: `card ${accountActive() ? '' : 'warn'}` },
      h('p', {}, status),
      !accountActive() && billing ? h('p', {}, t('plans.upgradeText')) : null,
      !billing && a.status === 'trialing' ? h('p', { class: 'small muted' }, t('plans.noPaymentYet')) : null,
      billing && a.status === 'trialing' && accountActive() ? h('p', { class: 'small muted' }, t('plans.trialCarries')) : null,
      paying && owner ? h('div', { class: 'row-end' }, h('button', { type: 'button', class: 'btn', onclick: portal }, t('plans.manage'))) : null),
    h('div', { class: 'seg billing', role: 'group', 'aria-label': t('plans.billing') },
      ['month', 'year'].map((p) => h('button', { type: 'button', 'aria-pressed': String(period === p), onclick: () => { period = p; rerender(); } },
        t(`plans.${p}`), p === 'year' ? h('span', { class: 'save' }, t('plans.save')) : null))),
    ...planGroups(kindPlans, (p) => {
      const current = p.id === a.plan && period === a.billing_period && (paying || (!billing && a.status === 'trialing'));
      return planCard(p, period, {
        selected: p.id === a.plan,
        current,
        action: current || !canSwitch ? null : { label: t(label), run: choose(p) },
      });
    }),
    billing ? h('p', { class: 'small muted' }, t('plans.vatNote')) : null,
    a.kind === 'agency'
      ? h('p', { class: 'small muted' }, t('plans.custom'), ' ', h('a', { href: 'mailto:hello@compspy.com' }, 'hello@compspy.com'))
      : null,
    !owner ? h('p', { class: 'small muted' }, t('plans.ownerOnly')) : null);
}
