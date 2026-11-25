import { describe, expect, it, vi } from "vitest";
// @ts-ignore plain JS
import { matchBot, aiHost, classify, logRow } from "../site/lib/ai-traffic.js";
// @ts-ignore plain JS
import middleware, { config } from "../site/middleware.js";
// @ts-ignore plain JS
import { inCidr, cidrsIn, verify, buildReport } from "../scripts/ai-traffic-report.mjs";

const req = (url: string, headers: Record<string, string> = {}) => new Request(url, { headers });

describe("AI traffic logging", () => {
  it("recognises crawlers by user agent, most specific first", () => {
    expect(matchBot("Mozilla/5.0; compatible; OAI-SearchBot/1.3; +https://openai.com/searchbot").token).toBe("OAI-SearchBot");
    expect(matchBot("Mozilla/5.0 AppleWebKit/537.36 (KHTML, like Gecko; compatible; ChatGPT-User/1.0; +https://openai.com/bot").purpose).toBe("user");
    expect(matchBot("Mozilla/5.0 (compatible; ClaudeBot/1.0; +claudebot@anthropic.com)").purpose).toBe("training");
    expect(matchBot("Mozilla/5.0 (compatible; Googlebot/2.1; +http://www.google.com/bot.html)").operator).toBe("Google");
    expect(matchBot("Mozilla/5.0 (Windows NT 10.0; Win64; x64) Chrome/131.0 Safari/537.36")).toBeNull();
    expect(matchBot(null)).toBeNull();
  });

  it("recognises AI assistants as referrers, including subdomains, and nothing else", () => {
    expect(aiHost("https://chatgpt.com/")).toBe("chatgpt.com");
    expect(aiHost("https://www.perplexity.ai/search?q=x")).toBe("perplexity.ai");
    expect(aiHost("chatgpt.com")).toBe("chatgpt.com");
    expect(aiHost("https://www.google.com/")).toBeNull();
    expect(aiHost("https://notchatgpt.com/")).toBeNull();
    expect(aiHost("<script>")).toBeNull();
  });

  it("logs a crawler with its IP, a referral without IP or user agent, and ordinary visitors not at all", () => {
    const c = classify(req("https://compspy.com/en/pricing/index.md", { "user-agent": "PerplexityBot/1.0", "x-real-ip": "1.2.3.4" }));
    expect(c).toMatchObject({ kind: "crawler", agent: "PerplexityBot", operator: "Perplexity", purpose: "search", path: "/en/pricing/index.md", ip: "1.2.3.4" });
    const r = classify(req("https://compspy.com/bg/?utm_source=chatgpt.com", { "user-agent": "Mozilla/5.0 Chrome", "x-real-ip": "5.6.7.8", "x-vercel-ip-country": "BG" }));
    expect(r).toEqual({ kind: "referral", agent: "ChatGPT", ref_host: "chatgpt.com", utm_source: "chatgpt.com", path: "/bg/", country: "BG" });
    expect(JSON.stringify(r)).not.toContain("5.6.7.8");
    expect(classify(req("https://compspy.com/bg/", { referer: "https://www.google.com/" }))).toBeNull();
  });

  it("middleware never changes the response, logs after it, and survives failures", async () => {
    const waitUntil = vi.fn();
    expect(middleware(req("https://compspy.com/bg/", { "user-agent": "GPTBot/1.2" }), { waitUntil })).toBeUndefined();
    expect(waitUntil).toHaveBeenCalledTimes(1);
    const none = vi.fn();
    middleware(req("https://compspy.com/bg/"), { waitUntil: none });
    expect(none).not.toHaveBeenCalled();
    expect(() => middleware({ url: "not a url", headers: new Headers() }, {})).not.toThrow();
    expect(config.matcher).not.toContain("/app/:path*");
  });

  it("writes rows only when Supabase is set up, and never throws", async () => {
    expect(await logRow({}, { kind: "crawler" })).toBe(false);
    const fetchImpl = vi.fn().mockResolvedValue(new Response(null, { status: 201 }));
    expect(await logRow({ SUPABASE_URL: "https://x.supabase.co/", SUPABASE_SECRET_KEY: "sb_secret_x" }, { kind: "crawler" }, fetchImpl)).toBe(true);
    expect(fetchImpl.mock.calls[0][0]).toBe("https://x.supabase.co/rest/v1/ai_traffic");
    const failing = vi.fn().mockRejectedValue(new Error("down"));
    expect(await logRow({ SUPABASE_URL: "https://x.supabase.co", SUPABASE_SECRET_KEY: "k" }, { kind: "crawler" }, failing)).toBe(false);
  });
});

describe("AI traffic weekly report", () => {
  it("matches IPv4 and IPv6 ranges", () => {
    expect(inCidr("20.171.206.5", "20.171.206.0/24")).toBe(true);
    expect(inCidr("20.171.207.5", "20.171.206.0/24")).toBe(false);
    expect(inCidr("2001:4860:4801:10::1", "2001:4860:4801:10::/64")).toBe(true);
    expect(inCidr("2001:4860:4801:11::1", "2001:4860:4801:10::/64")).toBe(false);
    expect(inCidr("1.2.3.4", "2001:4860::/32")).toBe(false);
  });

  it("finds ranges in any published JSON shape", () => {
    expect(cidrsIn({ prefixes: [{ ipv4Prefix: "1.2.3.0/24" }, { ipv6Prefix: "2001:db8::/32" }], creationTime: "x" })).toEqual(["1.2.3.0/24", "2001:db8::/32"]);
  });

  it("counts verified and unverified crawlers separately and makes no claims beyond the data", () => {
    const ranges = { OpenAI: ["20.171.206.0/24"] };
    const rows = [
      { kind: "crawler", agent: "GPTBot", operator: "OpenAI", purpose: "training", path: "/llms.txt", ip: "20.171.206.9" },
      { kind: "crawler", agent: "GPTBot", operator: "OpenAI", purpose: "training", path: "/bg/", ip: "9.9.9.9" },
      { kind: "crawler", agent: "ClaudeBot", operator: "Anthropic", purpose: "training", path: "/old/", ip: "1.1.1.1" },
      { kind: "referral", agent: "ChatGPT", path: "/bg/" },
      { kind: "conversion", agent: "ChatGPT" },
    ];
    expect(verify(rows[0], ranges)).toBe("verified");
    expect(verify(rows[2], ranges)).toBe("unverified");
    const md = buildReport(rows, { ranges, statuses: { "/llms.txt": 200, "/bg/": 200, "/old/": 404 }, days: 7, since: "2026-11-18T00:00:00Z" });
    expect(md).toContain("| GPTBot | OpenAI | training | 2 | 1 | 1 |");
    expect(md).toContain("| /old/ | 404 |");
    expect(md).toContain("Visits from AI assistants: 1. Free-check requests from AI assistants: 1.");
    expect(md).toContain("A crawler visit is not a recommendation");
  });
});

describe("AI visibility scoring", async () => {
  // @ts-ignore plain JS
  const { parseCsv, score } = await import("../scripts/ai-visibility-score.mjs");
  const { readFileSync } = await import("node:fs");
  const prompts = parseCsv(readFileSync(new URL("../docs/ai-visibility-prompts.csv", import.meta.url), "utf8"));

  it("has 100 classified prompts, branded and unbranded, in Bulgarian and English", () => {
    expect(prompts).toHaveLength(100);
    expect(new Set(prompts.map((p: { id: string }) => p.id)).size).toBe(100);
    expect(prompts.filter((p: { branded: string }) => p.branded === "Y").length).toBeGreaterThanOrEqual(15);
    expect(prompts.filter((p: { language: string }) => p.language === "bg").length).toBeGreaterThanOrEqual(50);
    for (const p of prompts) for (const k of ["language", "market", "prompt", "intent", "category", "readiness"]) expect(p[k], `${p.id} ${k}`).toBeTruthy();
  });

  it("scores recorded answers and says 'not tested' for platforms without data", () => {
    const results = parseCsv(`date,platform,prompt_id,run,mentioned,recommended,position,competitors_named,cited_urls,compspy_cited,price_correct,features_correct,sentiment
2026-12-01,ChatGPT,P001,1,Y,Y,2,"Prisync;Price2Spy",https://compspy.com/bg/ https://www.g2.com/x,Y,Y,N,positive
2026-12-01,ChatGPT,P002,1,N,N,,Prisync,,N,n/a,n/a,
`);
    const md = score(results, prompts, ["ChatGPT", "Claude"]);
    expect(md).toContain("| ChatGPT · unbranded | 2 | 2 | 50% | 50% | 2.0 | 25% | 50% | 100% | 0% | 1/0/0 |");
    expect(md).toContain("| Claude · unbranded | not tested |");
    expect(md).toContain("Prisync (2)");
    expect(md).toContain("compspy.com (1)");
  });
});
