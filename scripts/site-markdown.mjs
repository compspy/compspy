// Turns a built page's <main> into plain Markdown, for /<path>/index.md and /llms-full.txt.
// The Markdown says the same as the page (same text, same language): it is a lighter copy for AI tools and
// readers, not different content for bots. Interactive bits (calculator, form, tabs) are left out.
import * as cheerio from 'cheerio';

const SKIP = 'script, style, svg, form, button, input, .calc, .seg, .skip, .hp, .sample-flag, .tabs, .bars, .legend';

const clean = (s) => s.replace(/\s+/g, ' ').trim();

export function htmlToMarkdown(html, origin) {
  const $ = cheerio.load(html);
  const main = $('main');
  main.find(SKIP).remove();
  const absUrl = (href) => (href.startsWith('/') ? origin + href : href);

  const inline = (el) => {
    let out = '';
    $(el).contents().each((_, node) => {
      if (node.type === 'text') out += node.data;
      else if (node.type === 'tag') {
        const tag = node.tagName.toLowerCase();
        const text = inline(node);
        if (tag === 'a') {
          const href = $(node).attr('href') || '';
          out += href && !href.startsWith('#') ? `[${clean(text)}](${absUrl(href)})` : text;
        } else if (tag === 'strong' || tag === 'b') out += clean(text) ? `**${clean(text)}**` : '';
        else if (tag === 's') out += clean(text) ? `~~${clean(text)}~~` : '';
        else if (tag === 'br') out += ' ';
        else out += ` ${text} `;
      }
    });
    return out;
  };
  const line = (el) => clean(inline(el)).replace(/\s+([.,;:!?])/g, '$1');

  const blocks = [];
  const walk = (el) => {
    $(el).children().each((_, node) => {
      const tag = node.tagName.toLowerCase();
      const $n = $(node);
      if (/^h[1-6]$/.test(tag)) {
        const t = line(node);
        if (t) blocks.push(`${'#'.repeat(Number(tag[1]))} ${t}`);
      } else if (tag === 'p') {
        const t = line(node);
        if (t && !$n.hasClass('eyebrow')) blocks.push(t);
      } else if (tag === 'ul' || tag === 'ol') {
        const items = $n.children('li').map((i, li) => `${tag === 'ol' ? `${i + 1}.` : '-'} ${line(li)}`).get().filter((x) => x.length > 2);
        if (items.length) blocks.push(items.join('\n'));
      } else if (tag === 'table') {
        const rows = $n.find('tr').map((_, tr) => [$(tr).children('th,td').map((__, c) => line(c).replace(/\|/g, '\\|')).get()]).get();
        if (!rows.length) return;
        const width = Math.max(...rows.map((r) => r.length));
        const pad = (r) => [...r, ...Array(width - r.length).fill('')];
        const head = $n.find('thead tr').length ? pad(rows.shift()) : Array(width).fill('');
        blocks.push([`| ${head.join(' | ')} |`, `|${' --- |'.repeat(width)}`, ...rows.map((r) => `| ${pad(r).join(' | ')} |`)].join('\n'));
      } else if (tag === 'details') {
        const q = line($n.children('summary')[0]);
        $n.children('summary').remove();
        blocks.push(`### ${q}\n\n${line(node)}`);
      } else if (tag === 'nav' && $n.hasClass('crumbs')) {
        // Breadcrumb: leave out, the page title says where we are.
      } else if ($n.hasClass('amount')) {
        const t = line(node);
        if (t) blocks.push(`**${t}**`);
      } else if ($n.hasClass('diff')) {
        const t = line(node);
        if (t) blocks.push(`- ${t}`);
      } else if (tag === 'header' && $n.closest('.report').length) {
        const t = line(node);
        if (t) blocks.push(`**${t}**`);
      } else walk(node);
    });
  };
  walk(main);
  return blocks.join('\n\n').replace(/\n{3,}/g, '\n\n') + '\n';
}
