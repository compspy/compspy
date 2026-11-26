// First sign-in: a short setup in four steps. Business or agency, the website, the plan for the trial, rivals.
// Anything from the person's free check on compspy.com is filled in for them.
import { addProject, addRival, createAccount, errorCode, myFreeCheck } from '../api.js';
import { busy, h, mark, toast } from '../dom.js';
import { getLang, t } from '../i18n.js';
import { reload } from '../main.js';
import { isValidEik, normalizeSite } from '/shared/free-check.js';
import { agencyPlan, plansForKind, refresh, state } from '../state.js';
import { planCard, planGroups } from './plans.js';

export function setupView() {
  const s = { step: 1, kind: 'business', name: '', eik: '', site: '', city: '', clientName: '', plan: 'spy_plus', period: 'month', rivals: [], prefilled: false };
  // The plan picked on compspy.com (/app/?plan=ai_basic), remembered through sign-up.
  let wanted = null;
  try { wanted = state.plans.find((p) => p.id === localStorage.getItem('cs-plan')) ?? null; } catch {}
  if (wanted) Object.assign(s, { plan: wanted.id, kind: agencyPlan(wanted) ? 'agency' : 'business' });
  const box = h('div', { class: 'card setup' });
  const root = h('div', { class: 'center' }, box);

  myFreeCheck()
    .then((fc) => {
      if (!fc || s.step !== 1 || s.name) return;
      Object.assign(s, {
        kind: fc.kind === 'agency' ? 'agency' : 'business',
        name: fc.company ?? '',
        eik: fc.eik ?? '',
        site: fc.site ?? '',
        rivals: Array.isArray(fc.rivals) ? fc.rivals : [],
        plan: wanted && agencyPlan(wanted) === (fc.kind === 'agency') ? wanted.id : fc.kind === 'agency' ? 'agency' : 'spy_plus',
        prefilled: true,
      });
      draw();
    })
    .catch(() => {});

  const maxRivals = () => state.plans.find((p) => p.id === s.plan)?.max_rivals ?? 5;

  function steps() {
    return h('ol', { class: 'steps', 'aria-label': t('setup.progress') },
      [1, 2, 3, 4].map((n) => h('li', { 'aria-current': n === s.step ? 'step' : undefined, class: n < s.step ? 'done' : undefined }, t(`setup.step${n}`))));
  }

  function nav(onNext, nextLabel = t('common.next')) {
    const next = h('button', { class: 'btn', type: 'submit' }, nextLabel);
    return h('div', { class: 'row-end' },
      s.step > 1 ? h('button', { class: 'btn ghost', type: 'button', onclick: () => { s.step--; draw(); } }, t('common.back')) : null,
      next);
  }

  function step1() {
    const err = h('p', { class: 'form-error', hidden: true });
    const f = h('form', {
      class: 'stack',
      onsubmit: (e) => {
        e.preventDefault();
        const d = new FormData(f);
        s.kind = d.get('kind') === 'agency' ? 'agency' : 'business';
        s.name = String(d.get('name') ?? '').trim();
        s.eik = String(d.get('eik') ?? '').replace(/\s+/g, '');
        if (s.eik && !isValidEik(s.eik)) {
          err.textContent = t('setup.badEik');
          err.hidden = false;
          return;
        }
        if (s.kind === 'agency' && !agencyPlan(state.plans.find((p) => p.id === s.plan))) s.plan = 'agency';
        else if (s.kind !== 'agency' && agencyPlan(state.plans.find((p) => p.id === s.plan))) s.plan = 'spy_plus';
        s.step = 2;
        draw();
      },
    },
      s.prefilled ? h('p', { class: 'note' }, t('setup.prefilled')) : null,
      h('fieldset', { class: 'choice' },
        h('legend', {}, t('setup.who')),
        ['business', 'agency'].map((k) => h('label', { class: 'option' },
          h('input', { type: 'radio', name: 'kind', value: k, checked: s.kind === k }),
          h('span', {}, h('b', {}, t(`setup.kind.${k}`)), h('small', {}, t(`setup.kind.${k}.hint`)))))),
      h('label', { class: 'field' }, h('span', {}, t('setup.company')), h('input', { name: 'name', required: true, maxlength: '120', value: s.name, autocomplete: 'organization' })),
      h('label', { class: 'field' }, h('span', {}, t('setup.eik'), ' ', h('small', { class: 'muted' }, t('common.optional'))), h('input', { name: 'eik', inputmode: 'numeric', maxlength: '13', value: s.eik })),
      err,
      nav());
    return f;
  }

  function step2() {
    const err = h('p', { class: 'form-error', hidden: true });
    const agency = s.kind === 'agency';
    const f = h('form', {
      class: 'stack',
      onsubmit: (e) => {
        e.preventDefault();
        const d = new FormData(f);
        const site = normalizeSite(d.get('site'));
        if (!site) {
          err.textContent = t('setup.badSite');
          err.hidden = false;
          return;
        }
        s.site = site;
        s.city = String(d.get('city') ?? '').trim();
        s.clientName = String(d.get('client') ?? '').trim();
        s.rivals = s.rivals.filter((r) => r !== site);
        s.step = 3;
        draw();
      },
    },
      h('p', { class: 'lead' }, t(agency ? 'setup.siteLeadAgency' : 'setup.siteLead')),
      agency ? h('label', { class: 'field' }, h('span', {}, t('setup.clientName')), h('input', { name: 'client', required: true, maxlength: '120', value: s.clientName })) : null,
      h('label', { class: 'field' }, h('span', {}, t(agency ? 'setup.clientSite' : 'setup.site')), h('input', { name: 'site', required: true, inputmode: 'url', placeholder: 'primer.bg', value: s.site })),
      h('label', { class: 'field' }, h('span', {}, t('setup.city'), ' ', h('small', { class: 'muted' }, t('common.optional'))), h('input', { name: 'city', maxlength: '60', placeholder: t('setup.cityPlaceholder'), value: s.city })),
      h('p', { class: 'small muted' }, t('setup.cityHint')),
      err,
      nav());
    return f;
  }

  function step3() {
    const choices = plansForKind(s.kind);
    const f = h('form', {
      class: 'stack',
      onsubmit: (e) => {
        e.preventDefault();
        s.step = 4;
        draw();
      },
    },
      h('p', { class: 'lead' }, t('setup.planLead')),
      h('div', { class: 'seg billing', role: 'group', 'aria-label': t('plans.billing') },
        ['month', 'year'].map((p) => h('button', { type: 'button', 'aria-pressed': String(s.period === p), onclick: () => { s.period = p; draw(); } }, t(`plans.${p}`)))),
      ...planGroups(choices, (p) => planCard(p, s.period, {
        selected: p.id === s.plan,
        action: p.id === s.plan ? null : { label: t('setup.pick'), run: () => { s.plan = p.id; s.rivals = s.rivals.slice(0, maxRivals()); draw(); } },
      })),
      h('p', { class: 'small muted' }, t('setup.noCard')),
      nav());
    return f;
  }

  function step4() {
    const err = h('p', { class: 'form-error', hidden: true });
    const list = h('ul', { class: 'chips' });
    const input = h('input', { name: 'rival', inputmode: 'url', placeholder: 'rival.bg', 'aria-label': t('setup.rivalSite') });
    const count = h('p', { class: 'small muted' });
    const drawList = () => {
      list.replaceChildren(...s.rivals.map((r) => h('li', {}, r, h('button', { type: 'button', class: 'x', 'aria-label': t('common.remove', { what: r }), onclick: () => { s.rivals = s.rivals.filter((x) => x !== r); drawList(); } }, '×'))));
      count.textContent = t('setup.rivalCount', { n: s.rivals.length, max: maxRivals() });
    };
    const addOne = () => {
      err.hidden = true;
      const parts = input.value.split(/[\s,;]+/).filter(Boolean);
      for (const part of parts) {
        const host = normalizeSite(part);
        if (!host) {
          err.textContent = t('setup.badRival', { what: part });
          err.hidden = false;
          return;
        }
        if (host === s.site) {
          err.textContent = t('rivals.err.rival_is_own_site');
          err.hidden = false;
          return;
        }
        if (s.rivals.includes(host)) continue;
        if (s.rivals.length >= maxRivals()) {
          err.textContent = t('rivals.err.plan_limit_rivals', { n: maxRivals() });
          err.hidden = false;
          return;
        }
        s.rivals.push(host);
      }
      input.value = '';
      drawList();
    };
    drawList();
    const finish = h('button', { class: 'btn', type: 'submit' }, t('setup.finish'));
    const f = h('form', {
      class: 'stack',
      onsubmit: async (e) => {
        e.preventDefault();
        if (input.value.trim()) addOne();
        if (!err.hidden) return;
        await busy(finish, async () => {
          try {
            await createAccount({ name: s.name, kind: s.kind, plan: s.plan, period: s.period, lang: getLang(), eik: s.eik });
            try { localStorage.removeItem('cs-plan'); } catch {}
            await refresh(); // now there's an account
            const p = await addProject(state.account.id, { site: s.site, city: s.city, prepared_for: s.kind === 'agency' ? s.clientName : null });
            for (const r of s.rivals) await addRival(p.id, r).catch(() => {});
            sessionStorage.setItem('cs-just-set-up', '1');
            await reload();
            toast(t('setup.done'));
          } catch (ex) {
            const code = errorCode(ex);
            err.textContent = t(`setup.err.${code}`) || t('auth.err.unknown');
            err.hidden = false;
            if (code === 'account_exists') await reload();
          }
        });
      },
    },
      h('p', { class: 'lead' }, t('setup.rivalsLead')),
      h('div', { class: 'add-row' }, input, h('button', { class: 'btn ghost', type: 'button', onclick: addOne }, t('common.add'))),
      list,
      count,
      h('p', { class: 'small muted' }, t('setup.rivalsHint')),
      err,
      h('div', { class: 'row-end' }, h('button', { class: 'btn ghost', type: 'button', onclick: () => { s.step--; draw(); } }, t('common.back')), finish));
    input.addEventListener('keydown', (e) => {
      if (e.key === 'Enter') {
        e.preventDefault();
        addOne();
      }
    });
    return f;
  }

  function draw() {
    box.replaceChildren(
      h('div', { class: 'auth-top' }, h('span', { class: 'logo' }, mark(28), h('span', { class: 'word' }, 'comp', h('span', {}, 'spy')))),
      h('h1', {}, t('setup.title')),
      steps(),
      [step1, step2, step3, step4][s.step - 1](),
    );
    box.querySelector('input:not([type=radio]), button[type=submit]')?.focus?.();
  }

  draw();
  return root;
}
