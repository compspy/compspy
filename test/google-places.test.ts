import { describe, expect, it } from "vitest";
import { collectReviews, forStorage, suggestRivals } from "../src/collect/google-places.js";
import { suggestActions } from "../src/actions.js";
import { diffReviews } from "../src/diff.js";
import type { CompanySnapshot, ReviewsSnapshot } from "../src/types.js";

type Call = { url: string; init: RequestInit };
function fakeFetch(routes: Record<string, unknown>, calls: Call[] = []) {
  return (async (url: string, init: RequestInit) => {
    calls.push({ url, init });
    const key = Object.keys(routes).find((k) => url.includes(k))!;
    return new Response(JSON.stringify(routes[key]), { status: key ? 200 : 404 });
  }) as unknown as typeof fetch;
}

const kafeto = { id: "P1", displayName: { text: "Кафето" }, websiteUri: "https://www.kafeto.bg/", location: { latitude: 43.2, longitude: 27.9 }, primaryType: "coffee_shop", rating: 4.6, userRatingCount: 120 };

describe("collectReviews", () => {
  it("skips without a key", async () => {
    expect((await collectReviews({ name: "x", host: "x.bg" })).status).toBe("skipped");
  });

  it("only accepts the place whose website is the shop's domain", async () => {
    const f = fakeFetch({ "places:searchText": { places: [{ ...kafeto, id: "OTHER", websiteUri: "https://other.bg" }] } });
    expect((await collectReviews({ key: "K", name: "Кафето", host: "kafeto.bg", fetch: f })).status).toBe("not_found");
  });

  it("reads rating and reviews, newest first, and hides the key in errors", async () => {
    const calls: Call[] = [];
    const f = fakeFetch({
      "places:searchText": { places: [kafeto] },
      "places/P1": { ...kafeto, googleMapsUri: "https://maps.google.com/?cid=1", reviews: [
        { name: "r/1", rating: 5, text: { text: "Чудесно кафе" }, publishTime: "2026-10-01T10:00:00Z", authorAttribution: { displayName: "Ива" } },
        { name: "r/2", rating: 1, text: { text: "Доставката закъсня с 5 дни" }, publishTime: "2026-11-20T10:00:00Z" },
      ] },
    }, calls);
    const r = await collectReviews({ key: "K", name: "Кафето", host: "kafeto.bg", city: "Варна", fetch: f });
    expect(r).toMatchObject({ status: "ok", rating: 4.6, count: 120, placeId: "P1" });
    expect(r.recent.map((x) => x.id)).toEqual(["r/2", "r/1"]);
    expect(JSON.parse(String(calls[0].init.body)).textQuery).toBe("Кафето Варна");
    expect((calls[0].init.headers as Record<string, string>)["X-Goog-Api-Key"]).toBe("K");

    const bad = await collectReviews({ key: "SECRET", name: "x", host: "x.bg", fetch: fakeFetch({ "places:searchText": { error: { message: "bad key SECRET" } } }) });
    expect(bad).toMatchObject({ status: "error", error: "bad key ***" });
  });

  it("keeps no review text or place details between runs", () => {
    const stored = forStorage({ status: "ok", fetchedAt: "", recent: [{ id: "r/1", rating: 1, text: "x", author: "y", publishedAt: "2026-11-01" }], place: { id: "P1" } } as ReviewsSnapshot);
    expect(stored!.recent).toEqual([{ id: "r/1", rating: 1, publishedAt: "2026-11-01" }]);
    expect(JSON.stringify(stored)).not.toContain("place\"");
  });
});

describe("suggestRivals", () => {
  it("returns nearby places of the same type with a website, most reviewed first, without the shop itself", async () => {
    const f = fakeFetch({ "places:searchNearby": { places: [
      kafeto,
      { id: "A", displayName: { text: "A" }, websiteUri: "https://a.bg", userRatingCount: 10 },
      { id: "B", displayName: { text: "B" }, userRatingCount: 999 },
      { id: "C", displayName: { text: "C" }, websiteUri: "https://c.bg", userRatingCount: 50 },
    ] } });
    const s = await suggestRivals({ key: "K", place: { id: "P1", name: "Кафето", website: "https://kafeto.bg", location: kafeto.location, primaryType: "coffee_shop" }, fetch: f });
    expect(s.map((p) => p.id)).toEqual(["C", "A"]);
  });
});

const co = (host: string, reviews?: Partial<ReviewsSnapshot>, role: "self" | "rival" = "rival"): CompanySnapshot => ({
  host, name: host, role,
  website: { url: "", fetchedAt: "", ok: true, headings: [], promos: [], productSource: "none", products: [] },
  reviews: reviews ? { status: "ok", fetchedAt: "", recent: [], ...reviews } : undefined,
});

describe("review changes and suggestions", () => {
  it("finds rating moves, new reviews and new bad reviews", () => {
    const before = co("r.bg", { rating: 4.5, count: 100, recent: [{ id: "1", rating: 5 }] });
    const after = co("r.bg", { rating: 4.3, count: 103, recent: [{ id: "1", rating: 5 }, { id: "2", rating: 1, text: "Грубо обслужване" }] });
    expect(diffReviews(before, after).map((c) => c.kind)).toEqual(["rating_changed", "reviews_added", "bad_review"]);
  });
  it("tells you when your rating is below the rivals'", () => {
    const text = suggestActions({
      self: co("me.bg", { rating: 4.1, count: 20 }, "self"), rivals: [co("a.bg", { rating: 4.7 }), co("b.bg", { rating: 4.5 })],
      changes: [{ kind: "bad_review", host: "a.bg", before: 1, after: "Грубо обслужване" }], matches: [], firstRun: false,
    }).map((a) => a.text).join("\n");
    expect(text).toMatch(/Рейтингът ви в Google е 4\.1, а на конкурентите средно 4\.6/);
    expect(text).toMatch(/нов лош отзив/);
  });
});

import { renderReport, DEFAULT_BRANDING } from "../src/report/render.js";
import { facts } from "../src/compare.js";

describe("report", () => {
  it("shows the Google table, rivals' complaints, attribution and suggestions", () => {
    const html = renderReport({
      branding: DEFAULT_BRANDING, generatedAt: new Date(), actions: [], changes: [], matches: [],
      self: facts(co("me.bg", { rating: 4.1, count: 20 }, "self")),
      rivals: [facts(co("a.bg", { rating: 4.7, count: 80, recent: [{ id: "1", rating: 2, text: "Бавна доставка", author: "Петър" }] }))],
      suggestions: [{ name: "Кафе Б", website: "https://b.bg", rating: 4.4, count: 33 }],
    });
    expect(html).toContain("Отзиви в Google");
    expect(html).toContain("me.bg (вие)");
    expect(html).toContain("„Бавна доставка“");
    expect(html).toContain("Отзиви и рейтинги от Google.");
    expect(html).toContain("Може да следите и");
  });
});
