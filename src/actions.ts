import { AD_LABELS, AD_SOURCES, adsFor } from "./ads.js";
import type { PriceMatch } from "./compare.js";
import type { Action, AdSource, Change, CompanySnapshot } from "./types.js";

const pct = (x: number) => `${Math.round(Math.abs(x) * 100)}%`;
const quote = (s: string) => `„${s}“`;
const short = (s: string, n = 70) => {
  const t = s.replace(/\s+/g, " ").trim();
  return t.length > n ? t.slice(0, n - 1) + "…" : t;
};
const plural = (n: number, one: string, many: string) => `${n} ${n === 1 ? one : many}`;
/** "2026-11-23T08:00:00Z" -> "23.11.2026". */
const day = (iso?: string) => (iso && !Number.isNaN(Date.parse(iso)) ? new Date(iso).toLocaleDateString("bg-BG", { day: "2-digit", month: "2-digit", year: "numeric", timeZone: "Europe/Sofia" }).replace(/\s*г\.?$/, "") : "");
const on = (iso?: string) => (day(iso) ? `, проверено на ${day(iso)}` : "");

/** Where each kind of fact comes from, said in the report under the suggestion. */
const SRC = {
  site: (c: CompanySnapshot) => `сайтът на ${c.name === c.host ? c.host : `${c.name} (${c.host})`}${on(c.website.fetchedAt)}`,
  ads: (c: CompanySnapshot, source: AdSource) => {
    const label = AD_LABELS[source];
    const library = source === "meta" ? `${label.library} (публичният регистър на рекламите ${label.placement})`
      : source === "google" ? "Центърът за прозрачност на рекламите на Google"
      : source === "bing" ? "Библиотеката с реклами на Microsoft"
      : `Публичният регистър на рекламите ${label.placement}`;
    return library + on(adsFor(c, source)?.fetchedAt);
  },
  reviews: (c: CompanySnapshot) => `Google Maps${on(c.reviews?.fetchedAt)}`,
};
const MATCHED_BY_NAME = "Продуктите са сдвоени автоматично по сходство на имената. Проверете дали наистина са едни и същи, преди да промените цена.";

/**
 * Turn changes and price matches into short suggestions in Bulgarian.
 * Plain rules, no AI: cheap, predictable, and easy to tune once we see which ones customers act on.
 *
 * Each suggestion keeps three things apart, and the report shows them apart:
 *   text:       what we saw (a checked fact) and what you could do about it (a suggestion);
 *   source:     where the fact comes from and when it was checked;
 *   assumption: anything we infer but can't check (for example why a rival did something), labelled as such.
 * Never write a guess into `text` as if it were a fact.
 */
export function suggestActions(input: {
  self: CompanySnapshot;
  rivals: CompanySnapshot[];
  changes: Change[];
  matches: PriceMatch[];
  firstRun: boolean;
  /** Rivals with no earlier snapshot, so no changes can be shown for them yet. */
  newRivals?: string[];
}): Action[] {
  const actions: Action[] = [];
  const { rivals, changes, matches } = input;
  const nameOf = (host: string) => rivals.find((r) => r.host === host)?.name ?? host;
  const rivalSite = (host: string) => {
    const r = rivals.find((x) => x.host === host);
    return r ? SRC.site(r) : `сайтът ${host}`;
  };
  const ownNames = new Set(input.self.website.products.map((p) => p.name.toLowerCase()));

  for (const r of rivals) {
    const mine = changes.filter((c) => c.host === r.host);
    const name = nameOf(r.host);

    const cuts = mine.filter((c) => c.kind === "price_down");
    if (cuts.length) {
      const avg = cuts.reduce((s, c) => s + (c.pct ?? 0), 0) / cuts.length;
      actions.push({
        priority: 90 + Math.min(cuts.length, 9),
        text: cuts.length === 1 && cuts[0].productName
          ? `${name} намали цената на ${quote(cuts[0].productName)} с ${pct(avg)}. Проверете дали имате същия продукт и дали цената ви още е конкурентна.`
          : `${name} намали цените на ${plural(cuts.length, "продукт", "продукта")} (средно с ${pct(avg)}). Проверете дали имате същите продукти и дали цената ви още е конкурентна.`,
        source: SRC.site(r),
      });
    }

    const sales = mine.filter((c) => c.kind === "sale_started");
    const promosAdded = mine.filter((c) => c.kind === "promo_added");
    if (sales.length || promosAdded.length) {
      const what = promosAdded[0]?.after ? ` (${quote(String(promosAdded[0].after))})` : "";
      actions.push({
        priority: 85,
        text: `${name} пусна промоция${what}${sales.length ? ` на ${plural(sales.length, "продукт", "продукта")}` : ""}. Помислете за ответна оферта или подчертайте своето предимство: доставка, гаранция, обслужване.`,
        source: SRC.site(r),
      });
    }

    const oos = mine.filter((c) => c.kind === "out_of_stock");
    const oosYouHave = oos.filter((c) => c.productName && ownNames.has(c.productName.toLowerCase()));
    if (oosYouHave.length) {
      actions.push({
        priority: 80,
        text: `${name} изчерпа ${quote(oosYouHave[0].productName!)}${oosYouHave.length > 1 ? ` и още ${oosYouHave.length - 1}` : ""}, а на вашия сайт има продукт със същото име. Добър момент да го покажете в реклама или на началната страница.`,
        source: SRC.site(r),
        assumption: "Сравняваме по име на продукта. Уверете се, че вашият е наличен.",
      });
    } else if (oos.length >= 3) {
      actions.push({
        priority: 50,
        text: `${name} има ${plural(oos.length, "изчерпан продукт", "изчерпани продукта")}. Ако продавате сходни, сега е моментът да ги покажете.`,
        source: SRC.site(r),
      });
    }

    const added = mine.filter((c) => c.kind === "product_added");
    if (added.length) {
      actions.push({
        priority: 60,
        text: `${name} добави ${plural(added.length, "нов продукт", "нови продукта")}${added[0].productName ? `, например ${quote(added[0].productName)}` : ""}. Прегледайте дали запълват празнина в асортимента ви.`,
        source: SRC.site(r),
      });
    }

    for (const source of AD_SOURCES) {
      const label = AD_LABELS[source];
      const newAds = mine.filter((c) => c.kind === "ad_started" && (c.source ?? "meta") === source);
      if (newAds.length) {
        actions.push({
          priority: 87,
          text: `${name} пусна ${plural(newAds.length, "нова реклама", "нови реклами")} ${label.placement}${newAds[0].after ? `, например ${quote(short(String(newAds[0].after)))}` : ""}. Вижте какво предлагат и дали е насочено към вашите клиенти.`,
          source: SRC.ads(r, source),
          url: newAds[0].url,
        });
      }

      // An ad that has run for a month or more may be paying off for them. That is a guess, and the report says so.
      const ads = adsFor(r, source);
      const longest = ads?.status === "ok" ? ads.active.filter((a) => a.startedAt).sort((a, b) => a.startedAt!.localeCompare(b.startedAt!))[0] : undefined;
      const days = longest ? Math.floor((Date.now() - Date.parse(longest.startedAt!)) / 86_400_000) : 0;
      if (longest && days >= 30) {
        actions.push({
          priority: 65,
          text: `Рекламата на ${name}${longest.text ? ` ${quote(short(longest.text))}` : ""} върви от ${days} дни. Разгледайте я в ${label.library} и помислете какво от нея важи и за вас.`,
          source: SRC.ads(r, source),
          url: longest.libraryUrl,
          assumption: `Реклама, която върви дълго, често се изплаща, но ${label.platform} не показва нейните резултати и разходи, така че това не е сигурно.`,
        });
      }
    }

    const bad = mine.filter((c) => c.kind === "bad_review");
    if (bad.length) {
      actions.push({
        priority: 83,
        text: `${name} получи ${plural(bad.length, "нов лош отзив", "нови лоши отзива")} в Google${bad[0].after ? `: ${quote(short(String(bad[0].after)))}` : ""}. Покажете ясно това, в което сте по-добри.`,
        source: SRC.reviews(r),
        url: r.reviews?.mapsUrl,
        assumption: "Част от недоволните им клиенти може да търсят другаде. Няколко отзива не показват как се справя целият бизнес.",
      });
    }

    const ups = mine.filter((c) => c.kind === "price_up");
    if (ups.length) {
      actions.push({
        priority: 55,
        text: `${name} вдигна цените на ${plural(ups.length, "продукт", "продукта")}. Ако продавате същите продукти, можете да задържите цените си или да ги повишите леко.`,
        source: SRC.site(r),
      });
    }

    if (mine.some((c) => c.kind === "title_changed" || c.kind === "description_changed")) {
      actions.push({
        priority: 40,
        text: `${name} смени заглавието или описанието на сайта си. Вижте дали не се насочва към нови клиенти или ново послание.`,
        source: SRC.site(r),
      });
    }
  }

  for (const source of AD_SOURCES) {
    const selfAds = adsFor(input.self, source);
    const advertisers = rivals.filter((r) => {
      const ads = adsFor(r, source);
      return ads?.status === "ok" && ads.active.length > 0;
    });
    if (selfAds?.status === "ok" && selfAds.active.length === 0 && advertisers.length) {
      actions.push({
        priority: 70,
        text: `${advertisers.map((r) => r.name).join(" и ")} ${advertisers.length === 1 ? "върти" : "въртят"} реклами ${AD_LABELS[source].placement}, а за вас не открихме активни. Помислете дали малък рекламен бюджет няма да ви държи пред същите клиенти.`,
        source: SRC.ads(advertisers[0], source),
        assumption: source === "meta"
          ? "Търсим рекламите по името и сайта ви. Ако страницата ви във Facebook е с друго име, може да не сме ги открили."
          : "Търсим рекламите по името и сайта на бизнеса ви. Ако рекламодателят е вписан с друго име, може да не сме ги открили.",
      });
    }
  }

  // Google rating: yours against the rivals'.
  const own = input.self.reviews;
  const rated = rivals.filter((r) => r.reviews?.status === "ok" && r.reviews.rating !== undefined);
  if (own?.status === "ok" && own.rating !== undefined && rated.length) {
    const avg = rated.reduce((s, r) => s + r.reviews!.rating!, 0) / rated.length;
    const best = [...rated].sort((a, b) => b.reviews!.rating! - a.reviews!.rating!)[0];
    if (own.rating < avg - 0.1) {
      actions.push({
        priority: 75,
        text: `Рейтингът ви в Google е ${own.rating.toFixed(1)}, а на конкурентите средно ${avg.toFixed(1)} (${best.name}: ${best.reviews!.rating!.toFixed(1)}). Помолете доволните си клиенти за отзив и отговаряйте на всеки отзив, особено на лошите.`,
        source: SRC.reviews(input.self),
      });
    } else if (own.rating > avg + 0.1) {
      actions.push({
        priority: 42,
        text: `Рейтингът ви в Google (${own.rating.toFixed(1)}) е по-висок от средния за конкурентите (${avg.toFixed(1)}). Покажете го на сайта и в рекламите си.`,
        source: SRC.reviews(input.self),
      });
    }
  }

  const pricier = matches.filter((m) => m.pct >= 0.1);
  if (pricier.length) {
    const top = pricier[0];
    actions.push({
      priority: 88,
      text: `При ${plural(pricier.length, "сходен продукт", "сходни продукта")} сте с над 10% по-скъпи. Най-голяма е разликата при ${quote(top.name)}: ${pct(top.pct)} над ${nameOf(top.rivalHost)}. Преценете дали цената е оправдана и дали го казвате ясно на клиента.`,
      source: `вашият сайт и ${rivalSite(top.rivalHost)}`,
      url: top.rivalUrl,
      assumption: MATCHED_BY_NAME,
    });
  }
  const cheaper = matches.filter((m) => m.pct <= -0.1);
  if (cheaper.length) {
    actions.push({
      priority: 45,
      text: `При ${plural(cheaper.length, "сходен продукт", "сходни продукта")} сте с над 10% по-евтини. Покажете това в рекламите си или помислете за малко по-висока цена.`,
      source: `вашият сайт и ${rivalSite(cheaper[0].rivalHost)}`,
      assumption: MATCHED_BY_NAME,
    });
  }

  if (input.firstRun) {
    actions.push({
      priority: 10,
      text: "Това е първата снимка на конкурентите ви. Следващата ще покаже какво са променили междувременно.",
    });
  } else if (!changes.length && !input.newRivals?.length) {
    actions.push({ priority: 10, text: "Конкурентите не са променили нищо видимо от последната проверка." });
  }

  return actions.sort((a, b) => b.priority - a.priority);
}
