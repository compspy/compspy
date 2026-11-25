// Scores a week of AI visibility checks: `node scripts/ai-visibility-score.mjs results.csv [prompts.csv]`.
//
// results.csv follows docs/ai-visibility-results-template.csv: one row per prompt, per platform, per run,
// filled in by a person who asked the assistant (or by an API script, with access=api). prompts.csv defaults
// to docs/ai-visibility-prompts.csv. Prints Markdown with, per platform and split into branded and unbranded
// prompts: mention rate, recommendation rate, average position, share of voice, citation rate, price and
// feature accuracy, sentiment, the competitors named most and the most cited domains.
// It only counts what was recorded: a platform with no rows is reported as "not tested", never as zero.
import { readFileSync } from 'node:fs';

export function parseCsv(text) {
  const rows = [];
  let row = [];
  let cell = '';
  let quoted = false;
  for (let i = 0; i < text.length; i++) {
    const ch = text[i];
    if (quoted) {
      if (ch === '"' && text[i + 1] === '"') (cell += '"'), i++;
      else if (ch === '"') quoted = false;
      else cell += ch;
    } else if (ch === '"') quoted = true;
    else if (ch === ',') row.push(cell), (cell = '');
    else if (ch === '\n' || ch === '\r') {
      if (ch === '\r' && text[i + 1] === '\n') i++;
      row.push(cell), rows.push(row), (row = []), (cell = '');
    } else cell += ch;
  }
  if (cell || row.length) row.push(cell), rows.push(row);
  const [head, ...body] = rows.filter((r) => r.some((c) => c.trim()));
  return body.map((r) => Object.fromEntries(head.map((h, i) => [h.trim(), (r[i] ?? '').trim()])));
}

const yes = (v) => /^(y|yes|true|1)$/i.test(v);
const pct = (n, d) => (d ? `${Math.round((100 * n) / d)}%` : 'n/a');
const top = (items, n = 5) =>
  Object.entries(items.reduce((m, x) => ((m[x] = (m[x] || 0) + 1), m), {}))
    .sort((a, b) => b[1] - a[1])
    .slice(0, n)
    .map(([k, v]) => `${k} (${v})`)
    .join(', ') || '—';

export function score(results, prompts, platforms = ['ChatGPT', 'Claude', 'Perplexity', 'Gemini', 'Google AI Overviews', 'Google AI Mode', 'Copilot']) {
  const byId = Object.fromEntries(prompts.map((p) => [p.id, p]));
  const rows = results.filter((r) => byId[r.prompt_id] && r.platform);
  const seen = [...new Set([...platforms, ...rows.map((r) => r.platform)])];
  const lines = ['| Platform | Prompts | Runs | Mentioned | Recommended | Avg position | Share of voice | compspy cited | Price right | Features right | Sentiment (+/0/−) |', '| --- | --- | --- | --- | --- | --- | --- | --- | --- | --- | --- |'];
  const details = [];
  for (const platform of seen) {
    for (const branded of ['N', 'Y']) {
      const set = rows.filter((r) => r.platform === platform && byId[r.prompt_id].branded === branded);
      const label = `${platform} · ${branded === 'Y' ? 'branded' : 'unbranded'}`;
      if (!set.length) {
        lines.push(`| ${label} | not tested | | | | | | | | | |`);
        continue;
      }
      const mentioned = set.filter((r) => yes(r.mentioned));
      const recommended = set.filter((r) => yes(r.recommended));
      const positions = recommended.map((r) => Number(r.position)).filter((n) => n > 0);
      const competitorMentions = set.flatMap((r) => r.competitors_named.split(/[;|]/).map((c) => c.trim()).filter(Boolean));
      const priced = set.filter((r) => /^(y|yes|n|no)$/i.test(r.price_correct));
      const featured = set.filter((r) => /^(y|yes|n|no)$/i.test(r.features_correct));
      const sentiment = ['positive', 'neutral', 'negative'].map((s) => mentioned.filter((r) => r.sentiment.toLowerCase().startsWith(s.slice(0, 3))).length).join('/');
      lines.push(
        `| ${label} | ${new Set(set.map((r) => r.prompt_id)).size} | ${set.length} | ${pct(mentioned.length, set.length)} | ${pct(recommended.length, set.length)} | ${positions.length ? (positions.reduce((a, b) => a + b, 0) / positions.length).toFixed(1) : 'n/a'} | ${pct(mentioned.length, mentioned.length + competitorMentions.length)} | ${pct(set.filter((r) => yes(r.compspy_cited)).length, set.length)} | ${pct(priced.filter((r) => yes(r.price_correct)).length, priced.length)} | ${pct(featured.filter((r) => yes(r.features_correct)).length, featured.length)} | ${mentioned.length ? sentiment : 'n/a'} |`,
      );
      const domains = set.flatMap((r) => r.cited_urls.split(/[;\s|]+/).filter(Boolean)).map((u) => {
        try {
          return new URL(u).hostname.replace(/^www\./, '');
        } catch {
          return u;
        }
      });
      details.push(`- **${label}**: competitors named most: ${top(competitorMentions)}. Most cited: ${top(domains)}.`);
    }
  }
  const dates = [...new Set(rows.map((r) => r.date))].sort();
  return `# AI visibility check${dates.length ? `, ${dates[0]}${dates.length > 1 ? ` to ${dates.at(-1)}` : ''}` : ''}

Share of voice = compspy mentions / (compspy mentions + competitor mentions), across the recorded answers.
Measured answers only: these are samples from assistants that change their answers, not rankings.

${lines.join('\n')}

${details.join('\n')}
`;
}

if (import.meta.url === `file://${process.argv[1]}`) {
  const [resultsPath, promptsPath = new URL('../docs/ai-visibility-prompts.csv', import.meta.url)] = process.argv.slice(2);
  if (!resultsPath) {
    console.error('Usage: node scripts/ai-visibility-score.mjs results.csv [prompts.csv]');
    process.exit(1);
  }
  console.log(score(parseCsv(readFileSync(resultsPath, 'utf8')), parseCsv(readFileSync(promptsPath, 'utf8'))));
}
