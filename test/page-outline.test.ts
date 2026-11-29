import { describe, expect, it } from "vitest";
import { diffOutline, normText, pageOutline, volatileParts } from "../src/collect/page-outline.js";
import { diffCompany } from "../src/diff.js";
import type { CompanySnapshot } from "../src/types.js";

// Modelled on two rival homepages seen on 29.11.2026: a kitchen maker that shows five random models on every
// load, and a furniture maker whose Google reviews widget prints today's date.
const page = (o: { hero?: string; menu?: string[]; featured?: string[]; date?: string; price?: string; extra?: string } = {}) => `<html><body>
  <header><nav class="hidden md:flex">${(o.menu ?? ["Начало", "Кухни", "Проекти", "Контакти"]).map((m) => `<a href="/${m}">${m}</a>`).join("")}</nav>
    <a class="btn btn-primary" href="/q">Направете запитване</a></header>
  <main id="main-content">
    <section id="nachalo"><div class="hero-slider"><img alt="${o.hero ?? "Модерна кухня по поръчка"}"><h2>${o.hero ?? "Модерна кухня по поръчка"}</h2></div>
      <h1>Кухни и мебели по поръчка в Бургас</h1><p>От 3D проекта до прецизния монтаж.</p></section>
    <section class="featured"><div class="grid">${(o.featured ?? ["Chicago", "Livorno", "Neapol"]).map((f) => `<div class="card"><h3>${f}</h3><a>Разгледай chevron_right</a></div>`).join("")}</div></section>
    <section id="ceni"><h3>Среден клас кухни</h3><p>Кухня Среден клас от ${o.price ?? "2 490 €"}</p></section>
    <section id="google-reviews"><p>7 отзива в Google · към ${o.date ?? "29 ноември 2026 г."}</p><blockquote>„Препоръчвам“</blockquote></section>
    <section class="info"><p>Безплатна доставка до адрес в България.</p>${o.extra ? `<p>${o.extra}</p>` : ""}<p>Обновено на ${o.date ?? "29.11.2026"}</p></section>
  </main>
  <footer><p>© Дизайн Мебел. Телефон 0899 25 35 45</p></footer>
  <script>var token = "${Math.random()}";</script>
</body></html>`;

const company = (html: string, extra: Partial<CompanySnapshot["website"]> = {}): CompanySnapshot => ({
  host: "rival.bg", name: "Rival", role: "rival",
  website: { url: "https://rival.bg/", fetchedAt: "2026-11-29T06:00:00Z", ok: true, headings: [], promos: [], productSource: "none", products: [], outline: pageOutline(html), ...extra },
});

describe("pageOutline", () => {
  it("reads menu, headings, banners, buttons and short texts, without reviews, footer or scripts", () => {
    const { parts } = pageOutline(page());
    const of = (k: string) => parts.filter((p) => p.k === k).map((p) => p.t);
    expect(of("menu")).toEqual(["Начало", "Кухни", "Проекти", "Контакти", "Направете запитване"]);
    expect(of("banner")).toContain("Модерна кухня по поръчка");
    expect(of("heading")).toContain("Кухни и мебели по поръчка в Бургас");
    expect(of("text")).toContain("Безплатна доставка до адрес в България.");
    const all = parts.map((p) => p.t).join(" | ");
    expect(all).not.toMatch(/отзива|Препоръчвам|©|token|chevron_right/);
    expect(parts.find((p) => p.t === "Chicago")?.s).toBe("section.featured");
  });

  it("does not count dates and times as text", () => {
    expect(normText("Обновено на 29.11.2026 в 14:05")).toBe(normText("Обновено на 30.11.2026 в 09:41"));
    expect(normText("към 29 ноември 2026 г.")).toBe(normText("към 1 декември 2026 г."));
  });

  it("spots sections that change between two reads seconds apart", () => {
    const a = pageOutline(page({ featured: ["Chicago", "Livorno", "Neapol"] }));
    const b = pageOutline(page({ featured: ["Sassari", "Livorno", "Puglia"] }));
    expect(volatileParts(a, b)).toEqual({ volatile: ["section.featured"], unstable: [] });
    expect(volatileParts(a, pageOutline(page()))).toEqual({ volatile: [], unstable: [] });
  });
});

describe("homepage changes", () => {
  it("reports nothing when only dates, tokens, reviews or rotating products changed", () => {
    const prev = company(page());
    const curr = company(page({ date: "30 ноември 2026 г.", featured: ["Sassari", "Padua", "Puglia"] }));
    curr.website.outline!.volatile = ["section.featured"];
    expect(diffCompany(prev, curr)).toEqual([]);
  });

  it("keeps a section known as rotating even when the second read happened to match", () => {
    const prev = company(page());
    prev.website.outline!.volatile = ["section.featured"];
    const curr = company(page({ featured: ["Sassari", "Padua", "Puglia"] }));
    expect(diffCompany(prev, curr)).toEqual([]);
    expect(curr.website.outline!.volatile).toEqual(["section.featured"]);
  });

  it("inside a page-wide wrapper, ignores only the texts that moved, not the whole page", () => {
    const wrap = (items: string[], extra = "") => `<body><div id="ajax-content-wrap">${items.map((i) => `<h3>${i}</h3>`).join("")}${
      Array.from({ length: 20 }, (_, i) => `<p>Постоянен текст ${String.fromCharCode(1072 + i)}</p>`).join("")}${extra}</div></body>`;
    const v = volatileParts(pageOutline(wrap(["Chicago", "Neapol"])), pageOutline(wrap(["Sassari", "Neapol"])));
    expect(v).toEqual({ volatile: [], unstable: ["chicago", "sassari"] });
    const prev = company(wrap(["Chicago", "Neapol"]));
    prev.website.outline!.unstable = v.unstable;
    const curr = company(wrap(["Sassari", "Neapol"], "<p>Нова услуга: монтаж за 7 дни</p>"));
    expect(diffCompany(prev, curr)[0].parts).toEqual([{ k: "text", after: "Нова услуга: монтаж за 7 дни" }]);
  });

  it("says what changed: new banner, menu item, reworded price and new text", () => {
    const prev = company(page());
    const curr = company(page({ hero: "Черен петък: -30% на всички кухни", menu: ["Начало", "Кухни", "Проекти", "Black Friday", "Контакти"], price: "2 190 €", extra: "Монтаж за 10 работни дни." }));
    const [c] = diffCompany(prev, curr);
    expect(c.kind).toBe("homepage_changed");
    expect(c.parts).toEqual([
      { k: "banner", before: "Модерна кухня по поръчка", after: "Черен петък: -30% на всички кухни" },
      { k: "menu", after: "Black Friday" },
      { k: "text", before: "Кухня Среден клас от 2 490 €", after: "Кухня Среден клас от 2 190 €" },
      { k: "text", after: "Монтаж за 10 работни дни." },
    ]);
  });

  it("does not repeat a change already reported as an offer message", () => {
    const prev = company(page());
    const curr = company(page({ extra: "Безплатна доставка над 500 € до неделя" }), { promos: ["Безплатна доставка над 500 € до неделя"] });
    const kinds = diffCompany(prev, curr).map((c) => c.kind);
    expect(kinds).toEqual(["promo_added"]);
  });

  it("sets a baseline when the older snapshot has no outline", () => {
    const prev = company(page());
    delete prev.website.outline;
    prev.website.textHash = "a";
    const curr = company(page({ hero: "Нов банер" }), { textHash: "b" });
    expect(diffCompany(prev, curr)).toEqual([]);
  });

  it("lists removed parts and caps long lists", () => {
    const many = Array.from({ length: 60 }, (_, i) => `Уникален текст номер ${String.fromCharCode(1040 + (i % 30))}${i}`);
    const a = pageOutline(`<body>${many.map((t) => `<p>${t}</p>`).join("")}</body>`);
    const b = pageOutline("<body><p>Само един нов текст тук</p></body>");
    const r = diffOutline(a, b);
    expect(r.parts.length).toBe(40);
    expect(r.more).toBe(21);
  });
});

describe("homepage change wording", async () => {
  const { describeChange } = await import("../site/public/app/js/changes.js");
  const { describeChange: reportLine } = await import("../src/report/render.js");
  const c = { kind: "homepage_changed" as const, host: "morato.bg", parts: [
    { k: "banner" as const, before: "Модерна кухня", after: "Черен петък: -30% на всички кухни" },
    { k: "menu" as const, after: "Black Friday" },
  ] };

  it("leads with the most important part and counts the rest", () => {
    expect(describeChange(c, "bg")).toBe("Сменен банер: „Черен петък: -30% на всички кухни“ и още 1 промяна");
    expect(describeChange(c, "en")).toBe("Banner changed: “Черен петък: -30% на всички кухни” and 1 more change");
    expect(describeChange({ kind: "homepage_changed" }, "bg")).toBe("Началната страница е променена");
  });

  it("lists the parts in the weekly report, escaped", () => {
    const html = reportLine({ ...c, parts: [...c.parts, { k: "text", after: "<b>x</b> нов текст" }] });
    expect(html).toContain("<li>Нов раздел в менюто: <b>„Black Friday“</b></li>");
    expect(html).toContain("&lt;b&gt;x&lt;/b&gt;");
  });
});
