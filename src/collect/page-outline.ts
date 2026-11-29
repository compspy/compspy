import * as cheerio from "cheerio";
import type { PageOutline, PagePart, PagePartChange, PartKind } from "../types.js";

/**
 * The homepage as a short list of the things a business owner would notice: headings, menu items,
 * banner and slider texts, buttons and short text blocks. Stored with the latest snapshot (a few KB),
 * so the next crawl can say exactly what changed, and nothing else of the page is kept.
 */

/** Most parts kept per page, and most characters per part. */
const MAX_PARTS = 160;
const MAX_LEN = 220;

/** Reviews widgets, cookie banners and similar change on their own and say nothing about the business. */
const SKIP_RE = /review|testimonial|отзив|cookie|consent|gdpr|chat-?widget|live-?chat|lovable-badge|instagram-feed|countdown|timer/i;
/** Slider, hero and banner containers. */
const BANNER_RE = /slide|slider|carousel|swiper|banner|hero|owl-|splide|glide|slick|jumbotron|masthead/i;
/** Off-canvas menus ("slide-out-widget-area") are menus, not sliders. */
const NOT_BANNER_RE = /slide-?(out|in)\b|off-?canvas/i;
const BUTTON_RE = /\bbtn\b|button|cta/i;
/** Icon-font ligatures that show up as words in the page text ("chevron_right"). */
const ICON_WORDS_RE = /\b(chevron_(left|right)|arrow_(forward|back|right|left)(_ios)?|expand_more|close|menu|search|shopping_cart)\b/g;

const MONTHS =
  "януари|февруари|март|април|май|юни|юли|август|септември|октомври|ноември|декември|" +
  "jan(uary)?|feb(ruary)?|mar(ch)?|apr(il)?|may|june?|july?|aug(ust)?|sep(tember)?|oct(ober)?|nov(ember)?|dec(ember)?";
const DATE_RES = [
  /\b\d{1,2}[./-]\d{1,2}[./-]\d{2,4}\b/g,
  /\b\d{4}-\d{2}-\d{2}(t[\d:.]+z?)?\b/g,
  new RegExp(`\\b\\d{1,2}\\s+(${MONTHS})\\.?(\\s+\\d{4})?(\\s*г\\.?)?`, "gi"),
  new RegExp(`\\b(${MONTHS})\\.?\\s+\\d{1,2}(,?\\s+\\d{4})?`, "gi"),
  /\b\d{1,2}:\d{2}(:\d{2})?\s*(ч\.?|h|am|pm)?/gi,
  /(преди|след)\s+\d+\s+\S+/gi,
  /\b\d+\s+(minutes?|hours?|days?|seconds?)\s+ago\b/gi,
];

/** Text as compared between crawls: dates, times and "3 hours ago" don't count as a change. */
export function normText(t: string): string {
  let s = t.toLowerCase().replace(ICON_WORDS_RE, " ");
  for (const re of DATE_RES) s = s.replace(re, " ");
  return s.replace(/[„“”"'«»]/g, "").replace(/\s+/g, " ").trim();
}

const clean = (s: string) => s.replace(ICON_WORDS_RE, " ").replace(/\s+/g, " ").trim();
const cut = (s: string) => (s.length > MAX_LEN ? s.slice(0, MAX_LEN - 1).trimEnd() + "…" : s);

type El = Parameters<cheerio.CheerioAPI>[0];

/** Text with a space between child elements, so "Нова" + "колекция" don't run together. */
function spaced($: cheerio.CheerioAPI, el: El): string {
  return $(el)
    .contents()
    .map((_, c) => (c.type === "text" ? c.data : c.type === "tag" && c.name === "br" ? " " : spaced($, c)))
    .get()
    .join(" ");
}

/**
 * Which part of the page an element sits in, e.g. "#hero" or "section.featured": its nearest ancestor with an id,
 * or the nearest <section>/<header>/<nav>/<aside>/<article>. Used to spot blocks that rotate on their own.
 */
function sectionOf($: cheerio.CheerioAPI, el: El): string {
  for (const a of $(el).parentsUntil("body").toArray()) {
    if (a.type !== "tag") continue;
    const id = a.attribs.id;
    if (id && !/\d{3,}/.test(id)) return `#${id}`;
    if (/^(section|header|nav|aside|article)$/.test(a.name)) {
      const cls = (a.attribs.class ?? "").split(/\s+/).find((c) => c && !/\d{3,}/.test(c));
      return cls ? `${a.name}.${cls}` : a.name;
    }
  }
  return "body";
}

function attrs(el: El): string {
  const a = (el as { attribs?: Record<string, string> }).attribs;
  return a ? `${a.class ?? ""} ${a.id ?? ""}` : "";
}

/** Read the homepage's outline. `html` is the raw page. */
export function pageOutline(html: string): PageOutline {
  const $ = cheerio.load(html);
  $("script, style, noscript, svg, template, iframe, form, select, footer, time, [hidden], [aria-hidden='true']").remove();
  $("*").each((_, el) => {
    if (SKIP_RE.test(attrs(el))) $(el).remove();
  });

  const parts: PagePart[] = [];
  const seen = new Set<string>();
  const add = (k: PartKind, raw: string, el: El) => {
    const t = clean(raw);
    const n = normText(t);
    // Bare numbers, single letters and very long blocks are not something to report.
    if (n.length < 2 || !/\p{L}{2}/u.test(n) || t.length > 600) return;
    const key = `${k}|${n}`;
    if (seen.has(key)) return;
    seen.add(key);
    parts.push({ k, t: cut(t), s: sectionOf($, el) });
  };

  // Ancestors below <body>: some themes put "menu" or "banner" in the body's own classes.
  const up = (el: El) => $(el).parentsUntil("body").toArray();
  const inBanner = (el: El) => up(el).some((a) => BANNER_RE.test(attrs(a)) && !NOT_BANNER_RE.test(attrs(a)));
  const inMenu = (el: El) => up(el).some((a) => a.type === "tag" && (/^(nav|header)$/.test(a.name) || /menu/i.test(attrs(a))));

  // Menu: links in the header and navigation, the shop's sections.
  $("a").each((_, el) => {
    if (!inMenu(el)) return;
    const t = clean(spaced($, el));
    if (t.length <= 40) add("menu", t, el);
  });

  $("h1, h2, h3, h4").each((_, el) => {
    if (inMenu(el)) return;
    add(inBanner(el) ? "banner" : "heading", spaced($, el), el);
  });

  // Banner and slider images often carry their message only in the alt text.
  $("img[alt]").each((_, el) => {
    if (inBanner(el)) add("banner", $(el).attr("alt") ?? "", el);
  });

  $("p, li, dd, td, blockquote, figcaption, summary").each((_, el) => {
    if (inMenu(el)) return;
    // Only the innermost block, so a list item and the paragraph inside it don't both count.
    if ($(el).find("p, li, dd, blockquote").length) return;
    const t = spaced($, el);
    if (clean(t).length < 3) return;
    add(inBanner(el) ? "banner" : "text", t, el);
  });

  $("a, button").each((_, el) => {
    if (inMenu(el) || $(el).closest("p, li, dd, td, h1, h2, h3, h4").length) return;
    const t = clean(spaced($, el));
    if (!t || t.length > 60) return;
    if (inBanner(el)) add("banner", t, el);
    else if ((el as { name?: string }).name === "button" || BUTTON_RE.test(attrs(el))) add("button", t, el);
  });

  return { parts: parts.slice(0, MAX_PARTS) };
}

/**
 * What differs between two reads of the page taken seconds apart: random "featured" products, rotating
 * sliders and the like. Whole sections when they are small enough, otherwise just the texts that moved.
 * Both are ignored from then on.
 */
export function volatileParts(a: PageOutline, b: PageOutline): Pick<PageOutline, "volatile" | "unstable"> {
  const key = (p: PagePart) => `${p.k}|${normText(p.t)}`;
  const inA = new Set(a.parts.map(key));
  const inB = new Set(b.parts.map(key));
  const moved = [...a.parts.filter((p) => !inB.has(key(p))), ...b.parts.filter((p) => !inA.has(key(p)))];
  const size = new Map<string, number>();
  for (const p of a.parts) size.set(p.s, (size.get(p.s) ?? 0) + 1);
  const volatile = new Set<string>();
  const unstable = new Set<string>();
  for (const p of moved) {
    // A wrapper holding most of the page is not one rotating block: only its moving texts are.
    if ((size.get(p.s) ?? 0) <= Math.max(12, a.parts.length * 0.3)) volatile.add(p.s);
    else unstable.add(normText(p.t));
  }
  return { volatile: [...volatile], unstable: [...unstable] };
}

/** Keep the sections seen rotating before, so a slider that happened to show the same slide twice still counts as rotating. */
export function mergeVolatile(...lists: (string[] | undefined)[]): string[] {
  return [...new Set(lists.flatMap((l) => l ?? []))].slice(0, 30);
}

export function mergeUnstable(...lists: (string[] | undefined)[]): string[] {
  return [...new Set(lists.flatMap((l) => l ?? []))].slice(0, 120);
}

const words = (s: string) => new Set(normText(s).replace(/[^\p{L}\p{N}\s]/gu, " ").split(/\s+/).filter((w) => w.length > 1));
const digitless = (s: string) => normText(s).replace(/[\d\s.,%€$лвbgneur-]+/gi, " ").trim();

function similar(a: string, b: string): boolean {
  if (digitless(a) && digitless(a) === digitless(b)) return true;
  const A = words(a);
  const B = words(b);
  if (!A.size || !B.size) return false;
  let both = 0;
  for (const w of A) if (B.has(w)) both++;
  return both / Math.min(A.size, B.size) >= 0.6 && both / Math.max(A.size, B.size) >= 0.4;
}

/** Most parts listed in one change; the rest is only counted. */
export const MAX_PART_CHANGES = 40;

/**
 * What is new, gone or reworded on the homepage. Parts in sections seen rotating are left out, as are
 * texts the caller already reports another way (the page title, offer messages).
 */
export function diffOutline(
  prev: PageOutline,
  curr: PageOutline,
  opts: { volatile?: string[]; unstable?: string[]; skipTexts?: string[] } = {},
): { parts: PagePartChange[]; more: number } {
  const volatile = new Set(opts.volatile ?? []);
  const skip = new Set([...(opts.skipTexts ?? []).map(normText), ...(opts.unstable ?? [])]);
  const key = (p: PagePart) => `${p.k}|${normText(p.t)}`;
  const keep = (p: PagePart) => !volatile.has(p.s) && !skip.has(normText(p.t));
  const before = new Set(prev.parts.map(key));
  const after = new Set(curr.parts.map(key));
  // Text that only moved to another kind of block (e.g. a heading became a banner) is not new.
  const textBefore = new Set(prev.parts.map((p) => normText(p.t)));
  const textAfter = new Set(curr.parts.map((p) => normText(p.t)));
  const removed = prev.parts.filter((p) => !after.has(key(p)) && !textAfter.has(normText(p.t)) && keep(p));
  const added = curr.parts.filter((p) => !before.has(key(p)) && !textBefore.has(normText(p.t)) && keep(p));

  const out: PagePartChange[] = [];
  const used = new Set<PagePart>();
  for (const r of removed) {
    const match = added.find((a) => !used.has(a) && a.k === r.k && similar(r.t, a.t));
    if (match) {
      used.add(match);
      out.push({ k: r.k, before: r.t, after: match.t });
    }
  }
  // A slider or banner that now shows one different message: one banner swapped for another.
  const pairedBefore = new Set(out.map((c) => c.before));
  for (const r of removed.filter((x) => x.k === "banner" && !pairedBefore.has(x.t))) {
    const sameSlot = (x: PagePart) => x.k === "banner" && x.s === r.s;
    const left = removed.filter((x) => sameSlot(x) && !pairedBefore.has(x.t));
    const fresh = added.filter((x) => sameSlot(x) && !used.has(x));
    if (left.length === 1 && fresh.length === 1) {
      used.add(fresh[0]);
      pairedBefore.add(r.t);
      out.push({ k: "banner", before: r.t, after: fresh[0].t });
    }
  }
  const paired = new Set(out.map((c) => c.before));
  for (const a of added) if (!used.has(a)) out.push({ k: a.k, after: a.t });
  for (const r of removed) if (!paired.has(r.t)) out.push({ k: r.k, before: r.t });

  out.sort((x, y) => PART_WEIGHT[y.k] - PART_WEIGHT[x.k]);
  return { parts: out.slice(0, MAX_PART_CHANGES), more: Math.max(0, out.length - MAX_PART_CHANGES) };
}

/** Which kinds of change matter most, for ordering and for the one-line summary. */
export const PART_WEIGHT: Record<PartKind, number> = { banner: 5, heading: 4, menu: 3, text: 2, button: 1 };
