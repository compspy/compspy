// The weekly reports, as they were emailed. Open one, print it or save it as PDF.
import { reportHtml, reportList } from '../api.js';
import { busy, h, toast } from '../dom.js';
import { tip } from '../guide.js';
import { t } from '../i18n.js';
import { emptyProject, fmtDate, pageHead } from './dashboard.js';

export async function reportsView({ project: p, rerender }) {
  const head = pageHead(t('nav.reports'), 'reports', rerender);
  const help = tip('reports', t('tip.reports.title'), t('tip.reports.text'));
  if (!p) return h('div', { class: 'stack-lg' }, head, emptyProject());
  const list = await reportList(p.id).catch(() => []);

  // The report is shown in a frame with no scripts allowed, so nothing inside it can run.
  const frame = h('iframe', { class: 'report-frame', title: t('reports.frame'), sandbox: 'allow-same-origin allow-modals', hidden: true });
  const tools = h('div', { class: 'row-end', hidden: true });
  let current = null;

  async function open(r, button) {
    await busy(button, async () => {
      try {
        const html = await reportHtml(r.id);
        current = { html, date: r.created_at.slice(0, 10) };
        frame.srcdoc = html;
        frame.hidden = false;
        tools.hidden = false;
        frame.scrollIntoView({ behavior: 'smooth', block: 'start' });
      } catch {
        toast(t('common.loadFailed'), 'bad');
      }
    });
  }

  tools.append(
    h('button', { type: 'button', class: 'btn ghost', onclick: () => frame.contentWindow?.print() }, t('reports.print')),
    h('button', {
      type: 'button', class: 'btn ghost',
      onclick: () => {
        if (!current) return;
        const url = URL.createObjectURL(new Blob([current.html], { type: 'text/html' }));
        const a = h('a', { href: url, download: `${p.site}-${current.date}.html` });
        document.body.append(a);
        a.click();
        a.remove();
        setTimeout(() => URL.revokeObjectURL(url), 2000);
      },
    }, t('reports.download')));

  return h('div', { class: 'stack-lg' },
    head,
    help,
    h('section', { class: 'card' },
      list.length
        ? h('ul', { class: 'site-list' }, list.map((r) => h('li', { class: 'site-row' },
            h('div', {}, h('b', {}, t('reports.week', { date: fmtDate(r.created_at, { day: 'numeric', month: 'long', year: 'numeric' }) })),
              h('small', { class: 'muted' }, t(r.changes === 1 ? 'reports.changesOne' : 'reports.changes', { n: r.changes }))),
            h('button', { type: 'button', class: 'btn ghost small', onclick: (e) => open(r, e.target) }, t('reports.open')))))
        : h('p', { class: 'muted' }, t('reports.none')),
      h('p', { class: 'small muted' }, t('reports.note'))),
    tools,
    frame);
}
