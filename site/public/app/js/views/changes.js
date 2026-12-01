// Every change found on the rivals' sites, newest first, with filters.
import { changes as loadChanges } from '../api.js';
import { GROUPS, groupOf } from '../changes.js';
import { h } from '../dom.js';
import { tip } from '../guide.js';
import { getLang, t } from '../i18n.js';
import { rivalsOf } from '../state.js';
import { changeRow, emptyProject, fmtDate, pageHead } from './dashboard.js';

const filters = { group: 'all', host: 'all', days: 30 };
/** The change an alert linked to (#/changes?open=<id>), if any. */
const openParam = () => new URLSearchParams(location.hash.split('?')[1] ?? '').get('open');

export async function changesView({ project: p, rerender }) {
  const head = pageHead(t('nav.changes'), 'changes', rerender);
  const help = tip('changes', t('tip.changes.title'), t('tip.changes.text'));
  if (!p) return h('div', { class: 'stack-lg' }, head, emptyProject());
  const rivals = rivalsOf(p.id);
  const openId = openParam();
  // Coming from an alert: show everything so the linked change is in the list.
  // The link is used once, so changing a filter afterwards doesn't jump back to it.
  if (openId) {
    Object.assign(filters, { group: 'all', host: 'all', days: Math.max(filters.days, 30) });
    history.replaceState(null, '', '#/changes');
  }
  if (!filters.host || (filters.host !== 'all' && !rivals.includes(filters.host))) filters.host = 'all';
  const since = new Date(Date.now() - filters.days * 86_400_000).toISOString();
  const chatgptTracked = p.summary?.rivals?.some((r) => r.chatgptAds);
  const rows = await loadChanges(filters.host === 'all' ? rivals : [filters.host], since, 500, chatgptTracked).catch(() => []);
  const shown = rows.filter((c) => filters.group === 'all' || groupOf(c.kind) === filters.group);

  const chip = (key, value, label) => h('button', {
    type: 'button', class: 'chip-btn', 'aria-pressed': String(filters[key] === value),
    onclick: () => { filters[key] = value; rerender(); },
  }, label);

  // Group by day.
  const days = new Map();
  for (const c of shown) {
    const d = c.at.slice(0, 10);
    if (!days.has(d)) days.set(d, []);
    days.get(d).push(c);
  }
  const lang = getLang();

  return h('div', { class: 'stack-lg' },
    head,
    help,
    h('div', { class: 'filters' },
      h('div', { class: 'chips-row', role: 'group', 'aria-label': t('changes.type') },
        chip('group', 'all', t('changes.all')),
        Object.keys(GROUPS).map((g) => chip('group', g, t(`changes.${g}`)))),
      h('div', { class: 'row gap' },
        h('label', { class: 'inline' }, h('span', {}, t('changes.rival')),
          h('select', { onchange: (e) => { filters.host = e.target.value; rerender(); } },
            h('option', { value: 'all' }, t('changes.allRivals')),
            rivals.map((r) => h('option', { value: r, selected: filters.host === r }, r)))),
        h('label', { class: 'inline' }, h('span', {}, t('changes.period')),
          h('select', { onchange: (e) => { filters.days = Number(e.target.value); rerender(); } },
            [7, 30, 90].map((d) => h('option', { value: d, selected: filters.days === d }, t('changes.days', { n: d }))))))),
    shown.length
      ? [...days].map(([d, list]) => h('section', { class: 'card' },
          h('h2', { class: 'day' }, fmtDate(d, { weekday: 'long', day: 'numeric', month: 'long' })),
          h('ul', { class: 'changes' }, list.map((c) => changeRow(c, lang, openId)))))
      : h('section', { class: 'card empty' }, h('p', {}, rivals.length ? t('changes.none') : t('dash.noRivalsText'))));
}
