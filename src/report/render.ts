import { AD_FIELD, AD_LABELS, AD_SOURCES } from "../ads.js";
import { AI_FIXES, topFixes } from "../collect/ai-readiness.js";
import type { CompanyFacts, PriceMatch } from "../compare.js";
import type { Action, AdSource, Branding, Change, PagePartChange, PartKind } from "../types.js";

export const DEFAULT_BRANDING: Branding = {
  name: "CompSpy",
  ink: "#0F2530",
  accent: "#F2BF3A",
  paper: "#F3F6F5",
  footer: "CompSpy следи сайтовете, цените, рекламите и отзивите на конкурентите ви.",
};

export interface ReportInput {
  branding: Branding;
  generatedAt: Date;
  self: CompanyFacts;
  rivals: CompanyFacts[];
  actions: Action[];
  changes: Change[];
  matches: PriceMatch[];
  /** Date of the previous snapshot, if there was one. */
  since?: Date;
  /** Nearby businesses of the same type, from Google Maps. */
  suggestions?: { name: string; website?: string; rating?: number; count?: number }[];
  /** A demonstration report with made-up businesses: shows a banner saying so on every page. */
  demo?: boolean;
  /** Free check: the AI part shows the scores only; what to fix is in the app (trial or paid plan). */
  aiScoreOnly?: boolean;
}

const esc = (s: unknown) =>
  String(s ?? "").replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" })[c]!);

const money = (n?: number) =>
  n === undefined ? "–" : new Intl.NumberFormat("bg-BG", {
        style: "currency",
        currency: "EUR",
        maximumFractionDigits: 2,
        // Group thousands always, so "1 528,76 €" and "10 500,00 €" look alike.
        useGrouping: "always" as unknown as boolean,
      }).format(n);

const date = (d: Date) => new Intl.DateTimeFormat("bg-BG", { day: "numeric", month: "long", year: "numeric" }).format(d);

const signedPct = (x: number) => `${x > 0 ? "+" : "−"}${Math.round(Math.abs(x) * 100)}%`;

const MAX_PARTS_IN_REPORT = 4;

const PART_TEXT: Record<PartKind, [string, string, string]> = {
  banner: ["Нов банер", "Махнат банер", "Сменен банер"],
  heading: ["Ново заглавие", "Махнато заглавие", "Променено заглавие"],
  menu: ["Нов раздел в менюто", "Махнат раздел от менюто", "Преименуван раздел в менюто"],
  text: ["Нов текст", "Махнат текст", "Променен текст"],
  button: ["Нов бутон", "Махнат бутон", "Променен бутон"],
};

/** One changed homepage part, the same words as the app (site/public/app/js/changes.js). */
export function describePart(p: PagePartChange): string {
  const [added, removed, changed] = PART_TEXT[p.k] ?? PART_TEXT.text;
  if (p.before && p.after) return `${changed}: „${esc(short(p.before, 60))}“ → <b>„${esc(short(p.after, 60))}“</b>`;
  return p.after ? `${added}: <b>„${esc(short(p.after, 120))}“</b>` : `${removed}: „${esc(short(p.before ?? "", 120))}“`;
}

export function describeChange(c: Change): string {
  const p = c.productName ? `„${esc(c.productName)}“` : "";
  switch (c.kind) {
    case "price_down":
    case "price_up":
      return `${p}: ${money(Number(c.before))} → <b>${money(Number(c.after))}</b> (${signedPct(c.pct ?? 0)})`;
    case "sale_started":
      return `${p} е в промоция: <b>${money(Number(c.after))}</b> вместо ${money(Number(c.before))}`;
    case "sale_ended":
      return `Промоцията на ${p} приключи, цената е ${money(Number(c.after))}`;
    case "product_added":
      return `Нов продукт: ${p}${c.after !== undefined ? `, ${money(Number(c.after))}` : ""}`;
    case "product_removed":
      return `Премахнат продукт: ${p}`;
    case "out_of_stock":
      return `${p} е изчерпан`;
    case "back_in_stock":
      return `${p} отново е наличен`;
    case "promo_added":
      return `Ново послание за оферта: „${esc(c.after)}“`;
    case "promo_removed":
      return `Махнато послание за оферта: „${esc(c.before)}“`;
    case "title_changed":
      return `Ново заглавие на сайта: „${esc(c.after)}“ (беше „${esc(c.before)}“)`;
    case "description_changed":
      return `Ново описание на сайта: „${esc(c.after)}“`;
    case "homepage_changed": {
      const parts = c.parts ?? [];
      if (!parts.length) return "Началната страница е променена";
      const shown = parts.slice(0, MAX_PARTS_IN_REPORT);
      const rest = parts.length - shown.length + (c.more ?? 0);
      return `Промени на началната страница:<ul class="parts">${shown.map((p) => `<li>${describePart(p)}</li>`).join("")}${
        rest > 0 ? `<li class="muted">и още ${rest} ${rest === 1 ? "промяна" : "промени"}</li>` : ""
      }</ul>`;
    }
    case "ad_started":
      return `Нова реклама${c.source && c.source !== "meta" ? ` ${AD_LABELS[c.source].placement}` : ""}${c.after ? `: „${esc(short(String(c.after)))}“` : ""}${c.url ? ` (<a href="${esc(c.url)}">виж</a>)` : ""}`;
    case "rating_changed":
      return `Рейтинг в Google: ${Number(c.before).toFixed(1)} → <b>${Number(c.after).toFixed(1)}</b>`;
    case "reviews_added":
      return `${c.after} ${Number(c.after) === 1 ? "нов отзив" : "нови отзива"} в Google`;
    case "bad_review":
      return `Нов отзив с ${c.before} ${Number(c.before) === 1 ? "звезда" : "звезди"}${c.after ? `: „${esc(short(String(c.after)))}“` : ""}`;
    case "ad_stopped":
      return `Спряна реклама${c.source && c.source !== "meta" ? ` ${AD_LABELS[c.source].placement}` : ""}${c.before ? `: „${esc(short(String(c.before)))}“` : ""}`;
  }
}

/** Order changes so the ones that matter most come first in each rival's list. */
const WEIGHT: Record<Change["kind"], number> = {
  price_down: 10, ad_started: 9, sale_started: 9, bad_review: 9, ad_stopped: 2, rating_changed: 6, reviews_added: 3, promo_added: 8, price_up: 7, out_of_stock: 6, product_added: 5,
  title_changed: 4, description_changed: 4, sale_ended: 3, back_in_stock: 3, product_removed: 2, promo_removed: 2, homepage_changed: 1,
};

const MAX_CHANGES_PER_RIVAL = 8;

export function renderReport(r: ReportInput): string {
  const b = r.branding;
  const byHost = new Map<string, Change[]>();
  for (const c of r.changes) byHost.set(c.host, [...(byHost.get(c.host) ?? []), c]);

  const changesHtml = r.rivals
    .map((f) => {
      const list = (byHost.get(f.host) ?? []).sort((x, y) => WEIGHT[y.kind] - WEIGHT[x.kind]);
      if (!list.length) return "";
      const shown = list.slice(0, MAX_CHANGES_PER_RIVAL);
      const more = list.length - shown.length;
      return `<div class="rival-changes"><h3>${esc(f.name)}</h3><ul>${shown.map((c) => `<li>${describeChange(c)}</li>`).join("")}${
        more > 0 ? `<li class="muted">и още ${more} промени</li>` : ""
      }</ul></div>`;
    })
    .join("");

  const matchRows = r.matches
    .slice(0, 10)
    .map(
      (m) => `<tr><td>${esc(m.name)}</td><td class="num">${money(m.ownPrice)}</td><td>${esc(hostName(r.rivals, m.rivalHost))} <div class="rival-product">${m.rivalUrl ? `<a href="${esc(m.rivalUrl)}">${esc(m.rivalName)}</a>` : esc(m.rivalName)}</div></td><td class="num">${money(m.rivalPrice)}</td><td class="num ${m.pct > 0 ? "bad" : "good"}">${signedPct(m.pct)}</td></tr>`,
    )
    .join("");

  const factCards = r.rivals
    .map(
      (f) => `<div class="card"><h3>${esc(f.name)}</h3><div class="host">${f.name !== f.host ? esc(f.host) : ""}${f.firstSeen ? `${f.name !== f.host ? " · " : ""}първа снимка` : ""}</div>${
        !f.ok
          ? `<p class="muted">Сайтът не отговори (${esc(f.error)}).</p>`
          : `<dl>
            <dt>Продукти, които следим</dt><dd>${f.productCount || "няма открити"}</dd>
            ${f.productCount ? `<dt>Цени</dt><dd>${money(f.minPrice)} – ${money(f.maxPrice)}, типична ${money(f.medianPrice)}</dd>` : ""}
            ${f.productCount ? `<dt>В промоция</dt><dd>${f.onSaleCount} от ${f.productCount}</dd>` : ""}
            ${AD_SOURCES.map((source) => {
              const ads = adsFactsFor(f, source);
              return ads?.status === "ok" ? `<dt>Активни реклами (${AD_LABELS[source].platforms})</dt><dd>${ads.count}</dd>` : "";
            }).join("")}
            ${f.reviews?.status === "ok" && f.reviews.rating !== undefined ? `<dt>Google</dt><dd>${f.reviews.rating.toFixed(1)} ★ от ${f.reviews.count ?? 0} отзива</dd>` : ""}
          </dl>${f.promos.length ? `<div class="promos">${f.promos.slice(0, 3).map((p) => `<span>${esc(p)}</span>`).join(" ")}</div>` : ""}`
      }</div>`,
    )
    .join("");

  return `<!doctype html>
<html lang="bg">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<title>Конкурентите на ${esc(r.self.name)} · ${esc(date(r.generatedAt))}</title>
<link rel="preconnect" href="https://fonts.googleapis.com">
<link href="https://fonts.googleapis.com/css2?family=Golos+Text:wght@400;600&family=Manrope:wght@600;800&display=swap" rel="stylesheet">
<style>
:root { --ink: ${b.ink}; --accent: ${b.accent}; --paper: ${b.paper}; --muted: #5b6b72; --good: #1f7a4d; --bad: #b3261e; }
* { box-sizing: border-box; }
body { margin: 0; background: var(--paper); color: var(--ink); font: 15px/1.5 "Golos Text", system-ui, sans-serif; }
.page { max-width: 820px; margin: 0 auto; padding: 32px 16px 48px; }
header { display: flex; justify-content: space-between; align-items: center; gap: 16px; border-bottom: 3px solid var(--ink); padding-bottom: 14px; }
header img { max-height: 40px; max-width: 180px; }
.brand { font: 800 20px "Manrope", sans-serif; }
.meta { text-align: right; color: var(--muted); font-size: 13px; }
h1 { font: 800 28px/1.2 "Manrope", sans-serif; margin: 24px 0 4px; }
h2 { font: 800 18px "Manrope", sans-serif; margin: 28px 0 10px; }
h3 { font: 600 15px "Manrope", sans-serif; margin: 0 0 6px; }
.sub { color: var(--muted); margin: 0; }
ol.actions { list-style: none; padding: 0; margin: 0; counter-reset: a; }
ol.actions li { counter-increment: a; background: #fff; border-left: 5px solid var(--accent); padding: 10px 14px 10px 44px; margin-bottom: 8px; position: relative; border-radius: 4px; }
ol.actions li::before { content: counter(a); position: absolute; left: 14px; top: 10px; font: 800 15px "Manrope", sans-serif; }
.rival-changes { margin-bottom: 14px; }
.rival-changes ul { margin: 0; padding-left: 20px; }
.rival-changes ul.parts { margin: 4px 0 2px; padding-left: 18px; list-style: circle; font-size: .95em; }
table { width: 100%; border-collapse: collapse; background: #fff; font-size: 14px; }
th, td { text-align: left; padding: 7px 10px; border-bottom: 1px solid #e1e7e5; vertical-align: top; }
th { font-weight: 600; background: var(--ink); color: #fff; }
.num { text-align: right; white-space: nowrap; }
.bar { display: inline-block; width: 100%; min-width: 80px; height: 10px; background: #E3E9E8; border-radius: 5px; overflow: hidden; vertical-align: middle; }
.bar span { display: block; height: 100%; background: #8A9BA1; }
.bar.me span { background: var(--accent); }
.good { color: var(--good); } .bad { color: var(--bad); }
.cards { display: grid; grid-template-columns: repeat(auto-fill, minmax(230px, 1fr)); gap: 12px; }
.card { background: #fff; padding: 14px; border-radius: 6px; }
.host { color: var(--muted); font-size: 13px; margin-bottom: 8px; }
dl { margin: 0; display: grid; grid-template-columns: auto; gap: 0; }
dt { color: var(--muted); font-size: 12px; } dd { margin: 0 0 6px; }
.promos span { display: inline-block; background: var(--accent); color: var(--ink); font-size: 12px; padding: 2px 8px; border-radius: 10px; margin: 4px 4px 0 0; }
.muted { color: var(--muted); }
.rival-product { font-size: 12px; color: var(--muted); } .rival-product a { color: inherit; }
.table-wrap { overflow-x: auto; }
.legend-note { font-size: 13px; margin: 0 0 10px; }
ol.actions li .src { display: block; font-size: 12px; color: var(--muted); margin-top: 4px; }
ol.actions li .src a { color: inherit; }
ol.actions li .assume { display: block; font-size: 12px; margin-top: 4px; }
.assume-tag { display: inline-block; font-size: 11px; font-weight: 600; text-transform: uppercase; letter-spacing: .04em; background: #FCEFD0; color: #7A4A00; padding: 1px 6px; border-radius: 4px; }
.demo { background: var(--ink); color: #fff; font: 600 13px "Golos Text", sans-serif; text-align: center; padding: 8px 12px; border-radius: 6px; margin-bottom: 16px; }
.coverage td:first-child { white-space: nowrap; }
footer { margin-top: 36px; padding-top: 12px; border-top: 1px solid #cfd8d5; color: var(--muted); font-size: 12px; }
@media print { body { background: #fff; } .page { padding: 0; } .card, ol.actions li, table, .rival-changes { break-inside: avoid; } h2, h3 { break-after: avoid; } }
@page { size: A4; margin: 14mm; }
</style>
</head>
<body>
<div class="page">
${r.demo ? `<div class="demo">Примерен доклад · фирмите, продуктите, цените, рекламите и отзивите са измислени</div>` : ""}
<header>
  ${b.logoUrl ? `<img src="${esc(b.logoUrl)}" alt="${esc(b.name)}">` : `<div class="brand">${esc(b.name)}</div>`}
  <div class="meta">${b.preparedFor ? `Изготвен за ${esc(b.preparedFor)}<br>` : ""}${esc(date(r.generatedAt))}</div>
</header>

<h1>Какво правят конкурентите на ${esc(r.self.name)}</h1>
<p class="sub">${r.since ? `Промени от ${esc(date(r.since))} до днес` : "Първа снимка"} · следим ${r.rivals.length} ${r.rivals.length === 1 ? "конкурент" : "конкурента"}</p>

<h2>Какво да направите</h2>
<p class="muted legend-note">Всяко предложение е автоматично правило върху публични данни, без изкуствен интелект. Под него пише откъде е фактът и кога е проверен. Това, което не можем да проверим, е отбелязано като <span class="assume-tag">Предположение</span>. Решението е ваше.</p>
<ol class="actions">${r.actions.map(actionHtml).join("")}</ol>

${aiSection(r)}

${changesHtml ? `<h2>Какво се промени</h2>${changesHtml}` : ""}

${!matchRows && r.self.productCount === 0 ? `<h2>Вашите цени срещу техните</h2><p class="muted">Не успяхме да прочетем продуктите и цените от вашия сайт, затова тук няма сравнение.</p>` : ""}
${matchRows ? `<h2>Вашите цени срещу техните</h2><div class="table-wrap"><table><thead><tr><th>Продукт</th><th class="num">Вие</th><th>Конкурент</th><th class="num">Те</th><th class="num">Разлика</th></tr></thead><tbody>${matchRows}</tbody></table></div>` : ""}

${AD_SOURCES.map((source) => adsSection(r, source)).join("")}

${reviewsSection(r)}

${r.suggestions?.length ? `<h2>Може да следите и</h2><p class="muted">Наблизо в Google Maps, със същия вид дейност:</p><ul>${r.suggestions
    .map((s) => `<li>${esc(s.name)}${s.rating !== undefined ? ` · ${s.rating.toFixed(1)} ★ (${s.count ?? 0})` : ""}${s.website ? ` · ${esc(s.website)}` : ""}</li>`)
    .join("")}</ul>` : ""}

<h2>Конкурентите накратко</h2>
<div class="cards">${factCards}</div>

${coverageSection(r)}

${b.footer ? `<footer>${esc(b.footer)}</footer>` : ""}
</div>
</body>
</html>`;
}

function actionHtml(a: Action): string {
  const src = a.source ? `<span class="src">Източник: ${esc(a.source)}${a.url && /^https:\/\//.test(a.url) ? ` · <a href="${esc(a.url)}">виж</a>` : ""}</span>` : "";
  const assume = a.assumption ? `<span class="assume"><span class="assume-tag">Предположение</span> ${esc(a.assumption)}</span>` : "";
  return `<li>${esc(a.text)}${src}${assume}</li>`;
}

const SOURCE_NAME: Record<string, string> = {
  shopify: "продуктовият списък на Shopify",
  woocommerce: "продуктовият списък на WooCommerce",
  jsonld: "продуктовите страници (структурирани данни)",
};

/** What was checked for each business, and what could not be, so missing data is never silent. */
export function coverageSection(r: ReportInput): string {
  const companies = [r.self, ...r.rivals];
  const sources = AD_SOURCES.filter((source) => companies.some((f) => adsFactsFor(f, source)));
  const rows = companies
    .map((f) => {
      const site = !f.ok
        ? `не отговори (${esc(f.error ?? "грешка")})`
        : f.productCount
          ? `${f.productCount} продукта от ${esc(SOURCE_NAME[f.productSource] ?? "сайта")}`
          : "началната страница; не открихме продукти с цени";
      const ads = sources.map((source) => {
        const facts = adsFactsFor(f, source);
        const status = facts?.status === "ok" ? `проверено, ${facts.count} активни`
          : facts?.status === "error" ? "не успяхме да проверим този път"
          : "не е проверено";
        return `<td>${status}</td>`;
      }).join("");
      const rv = f.reviews;
      const reviews =
        rv?.status === "ok" ? `проверено${rv.rating !== undefined ? `, ${rv.rating.toFixed(1)} ★` : ""}`
        : rv?.status === "not_found" ? "не намерихме профил в Google Maps"
        : rv?.status === "error" ? "не успяхме да проверим този път"
        : "не е проверено";
      return `<tr><td>${esc(f.name)}${f === r.self ? " (вие)" : ""}</td><td>${site}</td>${ads}<td>${reviews}</td></tr>`;
    })
    .join("");
  return `<h2>Какво проверихме</h2><div class="table-wrap"><table class="coverage"><thead><tr><th>Фирма</th><th>Сайт</th>${sources.map((source) => `<th>Реклами в ${AD_LABELS[source].platform}</th>`).join("")}<th>Отзиви в Google</th></tr></thead><tbody>${rows}</tbody></table></div>
<p class="muted" style="font-size:13px">Данните са публични и са към датата на доклада. Спазваме robots.txt на сайтовете, затова някои страници може да липсват. Цените са на продукти, които сме открили; съвпаденията между вашите и техните продукти са автоматични, по име. ${AD_LABELS.meta.library} показва активните реклами, но не и колко струват или колко продават. Google дава до 5 последни отзива за всеки профил. „Не е проверено“ означава, че този източник още не е включен или не е наличен за тази фирма.</p>`;
}

function reviewsSection(r: ReportInput): string {
  const all = [r.self, ...r.rivals].filter((f) => f.reviews?.status === "ok");
  if (!all.length) return "";
  const rows = all
    .map((f) => {
      const rv = f.reviews!;
      return `<tr><td>${esc(f.name)}${f === r.self ? " (вие)" : ""}</td><td class="num">${rv.rating?.toFixed(1) ?? "–"} ★</td><td class="num">${rv.count ?? 0}</td></tr>`;
    })
    .join("");
  // Latest bad reviews of rivals: what their customers complain about.
  const bad = r.rivals
    .flatMap((f) => (f.reviews?.status === "ok" ? f.reviews.recent.filter((x) => x.rating <= 3 && x.text).map((x) => ({ f, x })) : []))
    .slice(0, 4);
  return `<h2>Отзиви в Google</h2><div class="table-wrap"><table><thead><tr><th>Фирма</th><th class="num">Рейтинг</th><th class="num">Отзиви</th></tr></thead><tbody>${rows}</tbody></table></div>${
    bad.length
      ? `<h3 style="margin-top:14px">От какво се оплакват клиентите им</h3><ul>${bad
          .map(({ f, x }) => `<li>${esc(f.name)}, ${x.rating} ★: „${esc(short(x.text!, 160))}“<span class="muted"> · ${esc(x.author ?? "")}${x.publishedAt ? `, ${esc(x.publishedAt)}` : ""}</span></li>`)
          .join("")}</ul>`
      : ""
  }<p class="muted">Отзиви и рейтинги от Google.</p>`;
}

/** How ready each site is for ChatGPT, Gemini, Perplexity and Claude, and the business's own top 3 fixes. */
export function aiSection(r: ReportInput): string {
  const all = [r.self, ...r.rivals].filter((f) => f.ai);
  if (!r.self.ai || all.length === 0) return "";
  const best = Math.max(...all.map((f) => f.ai!.score));
  const rows = [...all]
    .sort((a, b) => b.ai!.score - a.ai!.score)
    .map((f) => {
      const s = f.ai!.score;
      return `<tr><td>${esc(f.name)}${f === r.self ? " (вие)" : ""}</td><td class="num"><b>${s}</b>/100</td><td><span class="bar${f === r.self ? " me" : ""}"><span style="width:${s}%"></span></span></td></tr>`;
    })
    .join("");
  const fixes = topFixes(r.self.ai);
  const ahead = all.filter((f) => f !== r.self && f.ai!.score > r.self.ai!.score).length;
  const lead =
    ahead === 0
      ? `Вашият сайт е най-добре подготвен за AI асистентите от проверените: <b>${r.self.ai.score}/100</b>.`
      : `Вашият сайт: <b>${r.self.ai.score}/100</b>. ${ahead === 1 ? "Един конкурент е" : `${ahead} конкурента са`} по-добре подготвени, най-добрият е с ${best}/100.`;
  return `<h2>Колко ви виждат AI асистентите</h2>
<p>${lead} Резултатът показва колко лесно ChatGPT, Gemini, Perplexity и Claude могат да прочетат сайта ви, да проверят фактите и да го препоръчат.</p>
<div class="table-wrap"><table class="ai"><thead><tr><th>Фирма</th><th class="num">AI готовност</th><th></th></tr></thead><tbody>${rows}</tbody></table></div>
${r.aiScoreOnly ? `<p><b>Какво точно да поправите</b> (подробна проверка, готовите файлове и добавките за WordPress и OpenCart) виждате в приложението на CompSpy: безплатно 14 дни, после с всеки платен план. <a href="https://compspy.com/app/">compspy.com/app</a></p>` : fixes.length ? `<h3 style="margin-top:14px">Поправете първо това</h3><ol class="actions">${fixes.map((c) => `<li>${esc(AI_FIXES[c.id].bg)}</li>`).join("")}</ol>` : `<p>Не открихме нищо важно за поправяне.</p>`}
<p class="muted" style="font-size:13px">Проверка на публичния сайт, без изкуствен интелект: достъп за AI роботите, текст без JavaScript, структурирани данни, llms.txt, sitemap, контакти, доставка и връщане, профил в Google. Повечето AI роботи не изпълняват JavaScript, затова гледаме страницата така, както я изпраща сървърът. Проверката не показва дали AI асистентите вече ви препоръчват.</p>`;
}

const adsFactsFor = (f: CompanyFacts, source: AdSource) => f[AD_FIELD[source]];

function adsSection(r: ReportInput, source: AdSource): string {
  const checked = r.rivals.flatMap((f) => {
    const ads = adsFactsFor(f, source);
    return ads?.status === "ok" ? [{ name: f.name, ...ads }] : [];
  });
  if (!checked.length) return "";
  const linkText = source === "meta" ? "виж в Ad Library" : source === "google" ? "виж в Google" : source === "bing" ? "виж в Microsoft" : "виж в публичния регистър";
  const blocks = checked
    .filter((f) => f.count)
    .map(
      (f) => `<div class="rival-changes"><h3>${esc(f.name)} · ${f.count} ${f.count === 1 ? "активна реклама" : "активни реклами"}</h3><ul>${f.latest
        .map(
          (a) =>
            `<li>${a.text ? `„${esc(short(a.text, 140))}“` : esc(a.title ?? "Реклама без текст")}<span class="muted"> · от ${esc(a.startedAt ?? "?")} · <a href="${esc(a.libraryUrl)}">${linkText}</a></span></li>`,
        )
        .join("")}</ul></div>`,
    )
    .join("");
  const quiet = checked.filter((f) => !f.count).map((f) => esc(f.name));
  return `<h2>Реклами ${AD_LABELS[source].placement}</h2>${blocks}${quiet.length ? `<p class="muted">Без активни реклами в момента: ${quiet.join(", ")}.</p>` : ""}`;
}

function short(s: string, n = 90): string {
  const t = s.replace(/\s+/g, " ").trim();
  return t.length > n ? t.slice(0, n - 1) + "…" : t;
}

function hostName(rivals: CompanyFacts[], host: string): string {
  return rivals.find((r) => r.host === host)?.name ?? host;
}
