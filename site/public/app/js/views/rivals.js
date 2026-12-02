// Your website and the rivals you track: add, remove, and see when each was last read.
import { addProject, addRival, errorCode, removeRival, updateProject } from '../api.js';
import { busy, h, toast } from '../dom.js';
import { tip } from '../guide.js';
import { t } from '../i18n.js';
import { reload } from '../main.js';
import { normalizeSite } from '/shared/free-check.js';
import { isAgency, plan, rivalsOf, siteStatus, state } from '../state.js';
import { fmtTime, googleAdsLink, pageHead } from './dashboard.js';

function statusLine(host) {
  const s = siteStatus(host);
  if (!s?.crawled_at) return h('small', { class: 'wait' }, t('rivals.waiting'));
  if (s.ok === false) return h('small', { class: 'bad' }, t('rivals.failed', { when: fmtTime(s.crawled_at) }));
  return h('small', { class: 'muted' }, t('rivals.read', { when: fmtTime(s.crawled_at) }));
}

function ownSiteForm() {
  const err = h('p', { class: 'form-error', hidden: true });
  const f = h('form', {
    class: 'stack',
    onsubmit: async (e) => {
      e.preventDefault();
      const d = new FormData(f);
      const site = normalizeSite(d.get('site'));
      if (!site) {
        err.textContent = t('setup.badSite');
        err.hidden = false;
        return;
      }
      await busy(f.querySelector('button'), async () => {
        try {
          await addProject(state.account.id, { site, city: String(d.get('city') ?? '').trim() });
          await reload();
        } catch (ex) {
          err.textContent = t(`rivals.err.${errorCode(ex)}`, { n: plan()?.max_projects }) || t('auth.err.unknown');
          err.hidden = false;
        }
      });
    },
  },
    h('label', { class: 'field' }, h('span', {}, t('setup.site')), h('input', { name: 'site', required: true, inputmode: 'url', placeholder: 'primer.bg' })),
    h('label', { class: 'field' }, h('span', {}, t('setup.city'), ' ', h('small', { class: 'muted' }, t('common.optional'))), h('input', { name: 'city', maxlength: '60' })),
    err,
    h('button', { class: 'btn', type: 'submit' }, t('rivals.addSite')));
  return h('section', { class: 'card' }, h('h2', {}, t('rivals.yourSite')), f);
}

export async function rivalsView({ project: p, rerender }) {
  const head = pageHead(t('nav.rivals'), 'rivals', rerender);
  const help = tip('rivals', t('tip.rivals.title'), t('tip.rivals.text'));
  if (!p) {
    if (isAgency()) return h('div', { class: 'stack-lg' }, head, help, h('section', { class: 'card empty' }, h('p', {}, t('dash.noClientText')), h('a', { class: 'btn', href: '#/clients' }, t('clients.add'))));
    return h('div', { class: 'stack-lg' }, head, help, ownSiteForm());
  }
  const rivals = rivalsOf(p.id);
  const max = plan()?.max_rivals ?? 0;
  const full = rivals.length >= max;

  // The project's own site, with its city.
  const own = h('section', { class: 'card' },
    h('h2', {}, isAgency() ? t('rivals.clientSite') : t('rivals.yourSite')),
    h('div', { class: 'site-row' }, h('div', {}, h('b', {}, p.site), statusLine(p.site))),
    h('form', {
      class: 'add-row',
      onsubmit: async (e) => {
        e.preventDefault();
        const city = String(new FormData(e.target).get('city') ?? '').trim();
        await busy(e.target.querySelector('button'), async () => {
          try {
            await updateProject(p.id, { city: city || null });
            toast(t('common.saved'));
            await reload();
          } catch {
            toast(t('auth.err.unknown'), 'bad');
          }
        });
      },
    },
      h('input', { name: 'city', maxlength: '60', value: p.city ?? '', placeholder: t('setup.cityPlaceholder'), 'aria-label': t('setup.city') }),
      h('button', { class: 'btn ghost', type: 'submit' }, t('rivals.saveCity'))),
    h('p', { class: 'small muted' }, t('setup.cityHint')));

  const err = h('p', { class: 'form-error', hidden: true });
  const input = h('input', { name: 'rival', inputmode: 'url', placeholder: 'rival.bg', 'aria-label': t('setup.rivalSite'), disabled: full });
  const addForm = h('form', {
    class: 'add-row',
    onsubmit: async (e) => {
      e.preventDefault();
      err.hidden = true;
      const hosts = input.value.split(/[\s,;]+/).filter(Boolean).map((v) => [v, normalizeSite(v)]);
      const bad = hosts.find(([, host]) => !host);
      if (bad) {
        err.textContent = t('setup.badRival', { what: bad[0] });
        err.hidden = false;
        return;
      }
      await busy(addForm.querySelector('button'), async () => {
        for (const [, host] of hosts) {
          if (rivals.includes(host)) continue;
          try {
            await addRival(p.id, host);
          } catch (ex) {
            err.textContent = t(`rivals.err.${errorCode(ex)}`, { n: max }) || t('auth.err.unknown');
            err.hidden = false;
            break;
          }
        }
        if (err.hidden) toast(t('rivals.added'));
        await reload();
      });
    },
  }, input, h('button', { class: 'btn', type: 'submit', disabled: full }, t('common.add')));

  const list = h('ul', { class: 'site-list' }, rivals.map((r) => h('li', { class: 'site-row' },
    h('div', {}, h('a', { href: `https://${r}`, target: '_blank', rel: 'noopener noreferrer' }, r), statusLine(r), h('small', {}, googleAdsLink(r, t('rivals.googleAds')))),
    h('button', {
      type: 'button', class: 'btn ghost small',
      onclick: async (e) => {
        await busy(e.target, async () => {
          await removeRival(p.id, r).catch(() => toast(t('auth.err.unknown'), 'bad'));
          await reload();
        });
      },
    }, t('rivals.remove')))));

  const suggestions = (p.summary?.suggestions ?? []).map((s) => ({ ...s, host: normalizeSite(s.website) })).filter((s) => s.host && !rivals.includes(s.host) && s.host !== p.site);
  const suggest = suggestions.length
    ? h('section', { class: 'card' },
        h('h2', {}, t('dash.suggested')),
        h('p', { class: 'small muted' }, t('rivals.suggestedText')),
        h('ul', { class: 'site-list' }, suggestions.map((s) => h('li', { class: 'site-row' },
          h('div', {}, h('b', {}, s.name), h('small', { class: 'muted' }, s.host, s.rating ? ` · ★ ${Number(s.rating).toFixed(1)} (${s.count ?? 0})` : '')),
          h('button', {
            type: 'button', class: 'btn ghost small', disabled: full,
            onclick: async (e) => {
              await busy(e.target, async () => {
                try {
                  await addRival(p.id, s.host);
                  toast(t('rivals.added'));
                } catch (ex) {
                  toast(t(`rivals.err.${errorCode(ex)}`, { n: max }), 'bad');
                }
                await reload();
              });
            },
          }, t('common.add'))))))
    : null;

  return h('div', { class: 'stack-lg' },
    head,
    help,
    own,
    h('section', { class: 'card' },
      h('div', { class: 'row' }, h('h2', {}, t('rivals.title')), h('span', { class: 'chip' }, t('rivals.count', { n: rivals.length, max }))),
      rivals.length ? list : h('p', { class: 'muted' }, t('rivals.none')),
      addForm,
      err,
      full ? h('p', { class: 'small muted' }, t('rivals.full'), ' ', plan()?.id === 'spy' ? h('a', { href: '#/plans' }, t('dash.seePlus')) : null) : h('p', { class: 'small muted' }, t('rivals.hint'))),
    suggest);
}
