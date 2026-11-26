// CompSpy AI: how ready the business's website is for ChatGPT, Gemini, Claude and Perplexity, the facts the
// business confirms once, and the ready-made files (llms.txt, structured data, robots.txt lines) to put on its site.
import { aiFileText, aiProfile, saveAiProfile } from '../api.js';
import { busy, h, toast } from '../dom.js';
import { getLang, t } from '../i18n.js';
import { accountActive } from '../state.js';
import { pageHead, emptyProject } from './dashboard.js';
import { CHECKS, LINKS, readFacts, startFacts, topFixes } from '../ai-facts.js';

/** Free: the score. Paid (or the trial): what to fix, the facts, the files and the add-ons. */
function lockedCard() {
  return h('section', { class: 'card warn stack' },
    h('h2', {}, t('ai.locked.title')),
    h('p', {}, t('ai.locked.text')),
    h('div', { class: 'row-end' }, h('a', { class: 'btn', href: '#/plans' }, t('ai.locked.cta'))));
}

function scoreCard(sum, locked = false) {
  const rows = [sum.self, ...(sum.rivals ?? [])].filter((c) => c?.ai).sort((a, b) => b.ai.score - a.ai.score);
  if (!sum.self?.ai) return h('section', { class: 'card' }, h('h2', {}, t('ai.score')), h('p', { class: 'muted' }, t('ai.noScore')));
  const fixes = topFixes(sum.self.ai);
  return h('section', { class: 'card stack' },
    h('h2', {}, t('ai.score')),
    h('p', {}, t('ai.scoreLead', { score: sum.self.ai.score })),
    h('ul', { class: 'ai-bars' }, rows.map((c) => h('li', { class: c === sum.self ? 'me' : undefined },
      h('span', {}, c === sum.self ? t('ai.you') : c.name || c.host),
      h('span', { class: 'ai-bar', 'aria-hidden': 'true' }, h('i', { style: { width: `${c.ai.score}%` } })),
      h('b', { class: 'mono' }, `${c.ai.score}/100`)))),
    locked ? null : fixes.length ? h('div', { class: 'stack' }, h('h3', {}, t('ai.fixFirst')), h('ol', { class: 'ai-fixes' }, fixes.map((id) => h('li', {}, t(`ai.fix.${id}`))))) : h('p', {}, t('ai.allGood')),
    locked ? null : h('details', {},
      h('summary', {}, t('ai.allChecks')),
      h('ul', { class: 'ai-checks' }, CHECKS.map((id) => {
        const c = sum.self.ai.checks.find((x) => x.id === id);
        const st = !c || c.ok === undefined ? 'skip' : c.ok ? 'ok' : 'bad';
        return h('li', { class: st }, h('span', { class: 'ai-dot', 'aria-hidden': 'true' }), h('span', {}, t(`ai.check.${id}`)),
          h('small', { class: 'mono muted' }, st === 'skip' ? t('ai.skipped') : `${c.points}/${c.max}`));
      }))),
    h('p', { class: 'small muted' }, t('ai.scoreNote')));
}

function field(name, label, value, attrs = {}) {
  const input = attrs.rows
    ? h('textarea', { name, rows: String(attrs.rows), maxlength: attrs.max ?? '600' }, value ?? '')
    : h('input', { name, value: value ?? '', maxlength: attrs.max ?? '200', type: attrs.type ?? 'text', inputmode: attrs.inputmode, autocomplete: 'off', placeholder: attrs.placeholder });
  return h('label', { class: 'field' }, h('span', {}, label, attrs.optional ? h('small', { class: 'muted' }, ' ', t('common.optional')) : null), input,
    attrs.hint ? h('small', { class: 'muted' }, attrs.hint) : null);
}

function factsForm(p, facts, saved, onSaved) {
  const err = h('p', { class: 'form-error', hidden: true });
  const L = facts.links ?? {};
  const form = h('form', {
    class: 'stack',
    onsubmit: async (e) => {
      e.preventDefault();
      err.hidden = true;
      const f = readFacts(new FormData(form));
      if (!f.name || !f.summary) {
        err.textContent = t('ai.err.required');
        err.hidden = false;
        return;
      }
      await busy(form.querySelector('button[type=submit]'), async () => {
        try {
          const row = await saveAiProfile(p.id, f);
          toast(t('ai.saved'));
          onSaved(row);
        } catch {
          err.textContent = t('auth.err.unknown');
          err.hidden = false;
        }
      });
    },
  },
  h('p', { class: 'muted' }, saved ? t('ai.factsSaved') : t('ai.factsLead')),
  h('label', { class: 'field' }, h('span', {}, t('ai.f.lang')),
    h('select', { name: 'lang' }, ['bg', 'en'].map((l) => h('option', { value: l, selected: (facts.lang ?? getLang()) === l }, l === 'bg' ? 'Български' : 'English')))),
  field('name', t('ai.f.name'), facts.name, { max: '120' }),
  field('summary', t('ai.f.summary'), facts.summary, { rows: 3, max: '600', hint: t('ai.f.summaryHint') }),
  field('categories', t('ai.f.categories'), (facts.categories ?? []).join(', '), { max: '600', hint: t('ai.f.categoriesHint') }),
  field('delivery', t('ai.f.delivery'), facts.delivery, { rows: 2, max: '400', placeholder: t('ai.f.deliveryPh') }),
  field('returns', t('ai.f.returns'), facts.returns, { rows: 2, max: '400', placeholder: t('ai.f.returnsPh') }),
  field('payment', t('ai.f.payment'), facts.payment, { max: '300', optional: true, placeholder: t('ai.f.paymentPh') }),
  h('div', { class: 'grid-2' },
    field('phone', t('ai.f.phone'), facts.phone, { max: '40', type: 'tel', optional: true }),
    field('email', t('ai.f.email'), facts.email, { max: '120', type: 'email', optional: true })),
  field('address', t('ai.f.address'), facts.address, { max: '200', optional: true }),
  h('div', { class: 'grid-2' },
    field('hours', t('ai.f.hours'), facts.hours, { max: '200', optional: true }),
    field('company', t('ai.f.company'), facts.company, { max: '160', optional: true })),
  h('fieldset', { class: 'stack' }, h('legend', {}, t('ai.f.pages')),
    LINKS.map((k) => field(`link_${k}`, t(`ai.page.${k}`), L[k], { type: 'url', max: '500', optional: true, placeholder: `https://${p.site}/...` }))),
  field('socials', t('ai.f.socials'), (facts.socials ?? []).join('\n'), { rows: 3, max: '1200', optional: true, hint: t('ai.f.socialsHint') }),
  err,
  h('div', { class: 'row-end' }, h('button', { class: 'btn', type: 'submit' }, t('ai.confirm'))));
  return form;
}

async function copy(text, button) {
  try {
    await navigator.clipboard.writeText(text);
    const old = button.textContent;
    button.textContent = t('ai.copied');
    setTimeout(() => (button.textContent = old), 1800);
  } catch {
    toast(t('ai.copyFailed'), 'bad');
  }
}

function download(name, text) {
  const url = URL.createObjectURL(new Blob([text], { type: 'text/plain;charset=utf-8' }));
  const a = h('a', { href: url, download: name });
  document.body.append(a);
  a.click();
  a.remove();
  setTimeout(() => URL.revokeObjectURL(url), 2000);
}

const PLATFORM_HINT = { woocommerce: 'wordpress', wordpress: 'wordpress', shopify: 'shopify', opencart: 'opencart' };

/**
 * The shortest install for this business: one step (the <head> code and the llms.txt file). The robots.txt lines
 * only when the weekly check found AI crawlers blocked.
 */
export async function installCard(p, row, ai) {
  const v = row.confirmed_at ?? row.updated_at ?? '';
  const card = h('section', { class: 'card stack' }, h('h2', {}, t('ai.install')), h('p', { class: 'muted', 'aria-busy': 'true' }, t('common.loading')));
  const [llms, snippet, robots] = await Promise.all(['llms.txt', 'snippet.html', 'robots.txt'].map((f) => aiFileText(row.site_key, f, v).catch(() => null)));
  if (!llms || !snippet || !robots) {
    card.replaceChildren(h('h2', {}, t('ai.install')), h('p', { class: 'error' }, t('common.loadFailed')));
    return card;
  }
  const hint = PLATFORM_HINT[ai?.platform] ?? 'other';
  const blocked = ai?.checks?.find((c) => c.id === 'crawlers')?.ok === false;
  const step = (n, title, text, body, ...buttons) => h('div', { class: 'ai-step stack' },
    h('h3', {}, n ? `${n}. ${title}` : title), h('p', {}, text), body, h('div', { class: 'row gap' }, buttons));
  const pre = (txt) => h('pre', { class: 'ai-code', tabindex: '0' }, txt);
  const btn = (label, fn) => h('button', { type: 'button', class: 'btn ghost small', onclick: (e) => fn(e.currentTarget) }, label);
  // One step: the code in the <head> and the llms.txt file go in together (a <head> block can't create a file at
  // the site root, and that's the only place AI tools look for llms.txt). robots.txt only when bots are blocked.
  const steps = blocked ? 2 : 1;
  const manual = [
    h('div', { class: 'ai-step stack' },
      h('h3', {}, steps > 1 ? `1. ${t('ai.step.mainTitle')}` : t('ai.step.mainTitle')),
      h('p', {}, h('b', {}, 'a) '), t(`ai.step.schema.${hint === 'opencart' ? 'other' : hint}`)), pre(snippet),
      h('div', { class: 'row gap' }, btn(t('ai.copy'), (b) => copy(snippet, b))),
      h('p', {}, h('b', {}, 'b) '), t('ai.step.llms', { site: p.site })), pre(llms),
      h('div', { class: 'row gap' }, btn(t('ai.download'), () => download('llms.txt', llms)), btn(t('ai.copy'), (b) => copy(llms, b)))),
    ...(blocked ? [step(2, 'robots.txt', t('ai.step.robots'), pre(robots), btn(t('ai.copy'), (b) => copy(robots, b)))] : []),
  ];
  // WordPress and OpenCart: our plugin/extension, with the site key already inside, does everything and keeps it
  // up to date. `px` picks the texts: ai.wp.* or ai.oc.*.
  const pluginCard = (px, platform) => h('div', { class: 'ai-step stack' },
    h('h3', {}, t(`${px}.title`)),
    h('p', {}, t(`${px}.text`)),
    h('div', { class: 'row gap' }, h('a', {
      class: 'btn',
      href: `/api/ai-plugin?key=${encodeURIComponent(row.site_key)}${platform ? `&platform=${platform}` : ''}`,
      download: platform === 'opencart' ? 'compspy-ai.ocmod.zip' : 'compspy-ai.zip',
    }, t(`${px}.download`))),
    h('p', { class: 'small muted' }, t(`${px}.note`)),
    // Before anything is downloaded: exactly what it will add, and what it never touches.
    h('details', {}, h('summary', {}, t('ai.preview.title')),
      h('div', { class: 'stack', style: { marginTop: '10px' } },
        h('p', { class: 'small' }, t('ai.preview.safe')),
        h('p', { class: 'small' }, h('b', {}, '1. '), t('ai.preview.schema')), pre(snippet),
        h('p', { class: 'small' }, h('b', {}, '2. '), t('ai.preview.llms')), pre(llms))));
  // The add-ons never change robots.txt. When the weekly check found AI crawlers blocked, the business decides.
  const robotsStep = blocked ? [step(null, 'robots.txt', t('ai.step.robotsPlugin'), pre(robots), btn(t('ai.copy'), (b) => copy(robots, b)))] : [];
  const plugin = pluginCard('ai.wp');
  if (hint === 'wordpress' || hint === 'opencart') {
    const px = hint === 'opencart' ? 'ai.oc' : 'ai.wp';
    card.replaceChildren(
      h('h2', {}, t('ai.install')),
      h('p', {}, t(`${px}.lead`)),
      hint === 'opencart' ? pluginCard(px, 'opencart') : plugin,
      ...robotsStep,
      h('details', { class: 'ai-step' }, h('summary', {}, t(`${px}.manual`)), h('div', { class: 'stack', style: { marginTop: '10px' } }, manual)));
    return card;
  }
  card.replaceChildren(
    h('h2', {}, t('ai.install')),
    h('p', {}, t(steps === 1 ? 'ai.installLead1' : 'ai.installLead2')),
    h('p', { class: 'small muted' }, t(`ai.platform.${hint}`)),
    ...manual,
    h('p', { class: 'small muted' }, t('ai.installNote')),
    ...(hint === 'other' ? [h('details', { class: 'ai-step' }, h('summary', {}, t('ai.wp.other')), h('div', { class: 'stack', style: { marginTop: '10px' } }, plugin, pluginCard('ai.oc', 'opencart')))] : []));
  return card;
}

export async function aiView({ project: p, rerender }) {
  const head = pageHead(t('nav.ai'), null, rerender);
  if (!p) return h('div', { class: 'stack-lg' }, head, emptyProject());
  const sum = p.summary ?? {};
  // Trial ended or plan cancelled: the score stays visible, everything else waits for a plan.
  if (!accountActive()) return h('div', { class: 'stack-lg' }, head, h('p', { class: 'muted' }, t('ai.lead')), scoreCard(sum, true), lockedCard());
  let row = await aiProfile(p.id).catch(() => null);
  const ai = sum.self?.ai;
  const facts = startFacts(row?.facts, ai?.found, getLang());

  const installSlot = h('div');
  const showInstall = async () => {
    if (!row?.confirmed_at) return installSlot.replaceChildren();
    installSlot.replaceChildren(await installCard(p, row, ai));
  };
  const formCard = h('section', { class: 'card stack' }, h('h2', {}, t('ai.facts')),
    factsForm(p, facts, Boolean(row?.confirmed_at), async (saved) => {
      row = saved;
      await showInstall();
      installSlot.scrollIntoView({ behavior: 'smooth', block: 'start' });
    }));
  await showInstall();
  return h('div', { class: 'stack-lg' }, head, h('p', { class: 'muted' }, t('ai.lead')), scoreCard(sum), formCard, installSlot);
}
