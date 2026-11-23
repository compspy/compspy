import { readdirSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
// @ts-ignore plain JS module shared with the browser
import { STR } from "../site/public/app/js/i18n.js";
// @ts-ignore plain JS module shared with the browser
import { describeChange, money } from "../site/public/app/js/changes.js";

const dir = "site/public/app/js";
const files = [...readdirSync(dir).filter((f) => f.endsWith(".js") && f !== "i18n.js").map((f) => join(dir, f)), ...readdirSync(join(dir, "views")).map((f) => join(dir, "views", f))];

describe("app texts", () => {
  it("has the same keys in Bulgarian and English", () => {
    expect(Object.keys(STR.en).sort()).toEqual(Object.keys(STR.bg).sort());
  });

  it("has every fixed key the screens use", () => {
    const missing: string[] = [];
    for (const f of files) {
      for (const m of readFileSync(f, "utf8").matchAll(/\bt\('([a-zA-Z0-9_.]+)'/g)) if (!(m[1] in STR.bg)) missing.push(`${f}: ${m[1]}`);
    }
    expect(missing).toEqual([]);
  });

  it("has the texts picked at run time", () => {
    const need = [
      ...["site", "rivals", "results", "alerts", "recipients", "branding", "plan"].flatMap((s) => [`guide.${s}`, `guide.${s}.hint`]),
      ...["prices", "stock", "ads", "reviews", "site"].map((g) => `changes.${g}`),
      ...["rivals", "products", "daily", "twice", "adsReviews", "weekly", "alerts", "byProduct", "suggest", "pdf", "clients", "whiteLabel", "weeklyEach", "shared"].map((f) => `plans.f.${f}`),
      "plans.month", "plans.year", "setup.step1", "setup.step4", "setup.kind.business", "setup.kind.agency.hint",
      "rivals.err.plan_limit_rivals", "rivals.err.rival_is_own_site", "plans.err.too_many_rivals", "plans.err.wrong_kind",
    ];
    expect(need.filter((k) => !(k in STR.bg))).toEqual([]);
  });
});

describe("change wording", () => {
  it("describes price cuts in both languages", () => {
    const c = { kind: "price_down", productName: "Колело", before: 549, after: 499, pct: -0.09 };
    expect(describeChange(c, "bg")).toBe(`„Колело“: ${money(549, "bg")} → ${money(499, "bg")} (−9%)`);
    expect(describeChange(c, "en")).toContain("“Колело”");
    expect(describeChange({ kind: "reviews_added", after: 1 }, "en")).toBe("1 new Google review");
  });
});
