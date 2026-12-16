import { describe, expect, it, vi } from "vitest";
import { buildReportEmail, mailConfigFromEnv, sendReportEmail } from "../src/email.js";

describe("report email", () => {
  it("needs both the key and the sender", () => {
    expect(mailConfigFromEnv({ RESEND_API_KEY: "k" })).toBeUndefined();
    expect(mailConfigFromEnv({ RESEND_API_KEY: "k", MAIL_FROM: "CompSpy <d@compspy.bg>" })).toEqual({ apiKey: "k", from: "CompSpy <d@compspy.bg>", replyTo: undefined });
  });

  it("attaches the PDF when there is one, otherwise the HTML", () => {
    const withPdf = buildReportEmail({ to: "a@b.bg", host: "shop.bg", date: "2026-11-23", html: "<p>r</p>", pdf: Buffer.from("%PDF") });
    expect(withPdf.subject).toBe("Доклад за конкурентите: shop.bg · 23.11.2026");
    expect(withPdf.attachments).toEqual([{ filename: "shop.bg-2026-11-23.pdf", content: Buffer.from("%PDF").toString("base64") }]);
    const htmlOnly = buildReportEmail({ to: "a@b.bg", host: "shop.bg", date: "2026-11-23", html: "<p>r</p>" });
    expect(htmlOnly.attachments[0].filename).toBe("shop.bg-2026-11-23.html");
    expect(htmlOnly.text).toContain("CompSpy");
  });

  it("free check: mentions the AI score and the best rival's when we have them", () => {
    const bg = buildReportEmail({ to: "a@b.bg", host: "shop.bg", date: "2026-11-23", html: "", freeCheck: { lang: "bg", aiScore: 41, aiBestRival: 68 } });
    expect(bg.text).toContain("41/100 (най-добрият конкурент: 68/100)");
    const en = buildReportEmail({ to: "a@b.bg", host: "shop.bg", date: "2026-11-23", html: "", freeCheck: { lang: "en", aiScore: 41 } });
    expect(en.text).toContain("AI assistants: 41/100. What to fix, and the ready-made files and plugins, are in the CompSpy app");
    expect(bg.text).not.toContain("първите 3 поправки");
    const none = buildReportEmail({ to: "a@b.bg", host: "shop.bg", date: "2026-11-23", html: "", freeCheck: { lang: "bg" } });
    expect(none.text).not.toContain("AI");
  });

  it("shows the CompSpy logo, but not in white-label agency emails", () => {
    const own = buildReportEmail({ to: "a@b.bg", host: "shop.bg", date: "2026-11-23", html: "" });
    expect(own.html).toContain('<img src="https://compspy.com/email/logo.png"');
    expect(own.html).toContain('alt="CompSpy"');
    const agency = buildReportEmail({ to: "a@b.bg", host: "shop.bg", date: "2026-11-23", html: "", brandName: "Acme Digital" });
    expect(agency.html).not.toContain("logo.png");
    expect(agency.html).not.toContain("CompSpy");
    expect(agency.html).toContain("Acme Digital");
  });

  it("white-label: the agency name replaces CompSpy in the sender and the text", async () => {
    const fetchImpl = vi.fn(async (_url: string, _init: RequestInit) => new Response(JSON.stringify({ id: "m1" })));
    const id = await sendReportEmail(
      { apiKey: "k", from: "CompSpy <doklad@compspy.bg>" },
      { to: "client@shop.bg", host: "shop.bg", date: "2026-11-23", html: "<p>r</p>", brandName: "Агенция Морско" },
      fetchImpl as unknown as typeof fetch,
    );
    expect(id).toBe("m1");
    const body = JSON.parse(fetchImpl.mock.calls[0][1].body as string);
    expect(body.from).toBe("Агенция Морско <doklad@compspy.bg>");
    expect(body.text).not.toContain("CompSpy");
    expect(body.to).toEqual(["client@shop.bg"]);
  });

  it("reports a Resend error", async () => {
    const fetchImpl = vi.fn(async () => new Response("domain not verified", { status: 403 }));
    await expect(
      sendReportEmail({ apiKey: "k", from: "x@y.bg" }, { to: "a@b.bg", host: "s.bg", date: "2026-11-23", html: "" }, fetchImpl as unknown as typeof fetch),
    ).rejects.toThrow("Resend 403");
  });
});
