// Agencies: one entry per client, each with its own website, rivals and weekly report.
import { addProject, deleteProject, errorCode } from '../api.js';
import { busy, h, toast } from '../dom.js';
import { tip } from '../guide.js';
import { t } from '../i18n.js';
import { go, reload } from '../main.js';
import { normalizeSite } from '/shared/free-check.js';
import { aiOnly, plan, rivalsOf, selectProject, state } from '../state.js';
import { pageHead } from './dashboard.js';

const EMAIL = /^[^\s@]+@[^\s@]+\.[^\s@]{2,}$/;

export async function clientsView({ rerender }) {
  const max = plan()?.max_projects ?? 10;
  const full = state.projects.length >= max;
  const err = h('p', { class: 'form-error', hidden: true });

  const f = h('form', {
    class: 'stack',
    onsubmit: async (e) => {
      e.preventDefault();
      err.hidden = true;
      const d = new FormData(f);
      const site = normalizeSite(d.get('site'));
      const email = String(d.get('email') ?? '').trim().toLowerCase();
      if (!site) {
        err.textContent = t('setup.badSite');
        err.hidden = false;
        return;
      }
      if (email && !EMAIL.test(email)) {
        err.textContent = t('settings.badEmail', { what: email });
        err.hidden = false;
        return;
      }
      await busy(f.querySelector('button[type=submit]'), async () => {
        try {
          const p = await addProject(state.account.id, {
            site,
            prepared_for: String(d.get('client') ?? '').trim(),
            city: String(d.get('city') ?? '').trim(),
            report_emails: email ? [email] : [],
          });
          selectProject(p.id);
          await reload();
          toast(t('clients.added'));
          go('rivals');
        } catch (ex) {
          err.textContent = t(`rivals.err.${errorCode(ex)}`, { n: max }) || t('auth.err.unknown');
          err.hidden = false;
        }
      });
    },
  },
    h('div', { class: 'grid2' },
      h('label', { class: 'field' }, h('span', {}, t('setup.clientName')), h('input', { name: 'client', required: true, maxlength: '120' })),
      h('label', { class: 'field' }, h('span', {}, t('setup.clientSite')), h('input', { name: 'site', required: true, inputmode: 'url', placeholder: 'client.bg' })),
      h('label', { class: 'field' }, h('span', {}, t('setup.city'), ' ', h('small', { class: 'muted' }, t('common.optional'))), h('input', { name: 'city', maxlength: '60' })),
      h('label', { class: 'field' }, h('span', {}, t('clients.email'), ' ', h('small', { class: 'muted' }, t('common.optional'))), h('input', { name: 'email', type: 'email' }))),
    h('p', { class: 'small muted' }, t('clients.emailHint')),
    err,
    h('div', { class: 'row-end' }, h('button', { class: 'btn', type: 'submit', disabled: full }, t('clients.add'))));

  const list = h('ul', { class: 'site-list' }, state.projects.map((p) => h('li', { class: 'site-row' },
    h('div', {}, h('b', {}, p.prepared_for || p.site), h('small', { class: 'muted' }, `${p.site} · ${t(rivalsOf(p.id).length === 1 ? 'clients.rivalsOne' : 'clients.rivals', { n: rivalsOf(p.id).length })}`)),
    h('div', { class: 'row gap' },
      h('button', { type: 'button', class: 'btn ghost small', onclick: () => { selectProject(p.id); go(aiOnly() ? 'ai' : 'dashboard'); } }, t('clients.open')),
      h('button', {
        type: 'button', class: 'btn ghost small',
        onclick: (e) => {
          const b = e.target;
          if (b.dataset.armed !== '1') {
            b.dataset.armed = '1';
            b.textContent = t('clients.confirmRemove');
            return;
          }
          busy(b, async () => {
            await deleteProject(p.id).catch(() => toast(t('auth.err.unknown'), 'bad'));
            await reload();
          });
        },
      }, t('clients.remove'))))));

  return h('div', { class: 'stack-lg' },
    pageHead(t('nav.clients'), 'clients', rerender),
    tip('clients', t('tip.clients.title'), t('tip.clients.text')),
    h('section', { class: 'card' },
      h('div', { class: 'row' }, h('h2', {}, t('clients.title')), h('span', { class: 'chip' }, t('rivals.count', { n: state.projects.length, max }))),
      state.projects.length ? list : h('p', { class: 'muted' }, t('dash.noClientText'))),
    h('section', { class: 'card' }, h('h2', {}, t('clients.add')), full ? h('p', { class: 'muted' }, t('clients.full')) : f));
}
