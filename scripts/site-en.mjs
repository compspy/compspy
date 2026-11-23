// Builds site/public/en/index.html, the English page at compspy.com/en/, from the Bulgarian site/public/index.html.
// Both pages hold both languages (the БГ/EN switch works without reloading). This copy only starts in English
// and tells search engines it is the English page. Run `npm run site:en` after editing index.html;
// a test fails when the two are out of step.
import { readFileSync, writeFileSync, mkdirSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

const pub = join(dirname(fileURLToPath(import.meta.url)), '..', 'site', 'public');

/** [Bulgarian page text, English page text]. Each must appear exactly once in index.html. */
export const SWAPS = [
  ['<html lang="bg" data-lang="bg">', '<html lang="en" data-lang="en">'],
  [
    '<title>Следене на цените и рекламите на конкурентите | compspy</title>',
    '<title>Track competitors’ prices and ads | compspy</title>',
  ],
  [
    '<meta name="description" content="compspy следи цените, наличността, рекламите в Meta и отзивите в Google на конкурентите ви и ви казва кога нещо се промени. Безплатна проверка. От €49 на месец.">',
    '<meta name="description" content="compspy tracks your competitors’ prices, stock, Meta ads and Google reviews and tells you when something changes. Free check. From €49 a month.">',
  ],
  ['<link rel="canonical" href="https://compspy.com/">', '<link rel="canonical" href="https://compspy.com/en/">'],
  ['<meta property="og:url" content="https://compspy.com/">', '<meta property="og:url" content="https://compspy.com/en/">'],
  [
    '<meta property="og:title" content="Не губете продажби, реагирайте навреме. | compspy">',
    '<meta property="og:title" content="Don’t lose sales, react in time. | compspy">',
  ],
  [
    '<meta property="og:description" content="Цените, рекламите в Meta и отзивите в Google на конкурентите ви, с предложения какво да направите. За онлайн бизнеси и агенции в България.">',
    '<meta property="og:description" content="Your competitors’ prices, Meta ads and Google reviews, with suggestions on what to do. For online businesses and agencies in Bulgaria.">',
  ],
  ['<meta property="og:image" content="https://compspy.com/og-bg.png">', '<meta property="og:image" content="https://compspy.com/og-en.png">'],
  [
    '<meta property="og:image:alt" content="compspy: следене на конкурентите">',
    '<meta property="og:image:alt" content="compspy: competitor tracking">',
  ],
  ['<meta property="og:locale" content="bg_BG">', '<meta property="og:locale" content="en_GB">'],
  ['<meta property="og:locale:alternate" content="en_GB">', '<meta property="og:locale:alternate" content="bg_BG">'],
  [
    '"description": "Следи цените, наличността, рекламите в Meta и отзивите в Google на конкурентите и сигнализира при промени.",',
    '"description": "Tracks competitors’ prices, stock, Meta ads and Google reviews and alerts you to changes.",',
  ],
  ['<button type="button" data-lang="bg" aria-pressed="true" lang="bg">', '<button type="button" data-lang="bg" aria-pressed="false" lang="bg">'],
  ['<button type="button" data-lang="en" aria-pressed="false" lang="en">', '<button type="button" data-lang="en" aria-pressed="true" lang="en">'],
];

export function buildEnglish(bg) {
  let html = bg;
  for (const [from, to] of SWAPS) {
    const n = html.split(from).length - 1;
    if (n !== 1) throw new Error(`Expected once in index.html (found ${n}): ${from.slice(0, 80)}`);
    html = html.replace(from, () => to);
  }
  return html.replace('<!doctype html>', '<!doctype html>\n<!-- Built from index.html by scripts/site-en.mjs. Edit index.html, then run npm run site:en. -->');
}

if (process.argv[1] === fileURLToPath(import.meta.url)) {
  const out = join(pub, 'en', 'index.html');
  mkdirSync(dirname(out), { recursive: true });
  writeFileSync(out, buildEnglish(readFileSync(join(pub, 'index.html'), 'utf8')));
  console.log('Wrote site/public/en/index.html');
}
