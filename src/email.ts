/**
 * Emails a finished report through Resend (resend.com). Free plan: 3,000 emails a month, 100 a day, no card.
 * Needs RESEND_API_KEY and MAIL_FROM (an address on a domain verified in Resend). See README.
 */

export interface MailConfig {
  apiKey: string;
  from: string;
  replyTo?: string;
}

export interface ReportMail {
  to: string;
  host: string;
  date: string; // YYYY-MM-DD
  html: string;
  pdf?: Buffer;
  /** Agency name for white-label reports. The email then never mentions CompSpy. */
  brandName?: string;
  /** The one free check from the website form, in the language the visitor chose. */
  /** A free check: the email is in the visitor's language, with the AI readiness score when we have one. */
  freeCheck?: { lang: "bg" | "en"; aiScore?: number; aiBestRival?: number };
}

export function mailConfigFromEnv(env: NodeJS.ProcessEnv = process.env): MailConfig | undefined {
  if (!env.RESEND_API_KEY || !env.MAIL_FROM) return undefined;
  return { apiKey: env.RESEND_API_KEY, from: env.MAIL_FROM, replyTo: env.MAIL_REPLY_TO || undefined };
}

const esc = (s: string) => s.replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" })[c]!);

export function buildReportEmail(m: ReportMail) {
  const date = m.date.split("-").reverse().join(".");
  const who = m.brandName ?? "CompSpy";
  const en = m.freeCheck?.lang === "en";
  const attach = m.pdf ? (en ? "a PDF file" : "PDF файл") : en ? "an HTML file (opens in your browser)" : "HTML файл (отваря се в браузъра)";
  const ai = m.freeCheck?.aiScore;
  const best = m.freeCheck?.aiBestRival;
  let subject: string;
  let lines: string[];
  if (m.freeCheck && en) {
    subject = `Your free competitor check: ${m.host}`;
    lines = ["Hello,", `Here is your free competitor check for ${m.host}, attached as ${attach}. The report itself is in Bulgarian.`];
    if (ai !== undefined) lines.push(`New: how ready your site is for ChatGPT, Gemini and other AI assistants: ${ai}/100${best !== undefined ? ` (best rival: ${best}/100)` : ""}. What to fix, and the ready-made files and plugins, are in the CompSpy app: free for 14 days.`);
    lines.push("Questions? Just reply to this email.");
  } else if (m.freeCheck) {
    subject = `Вашата безплатна проверка на конкурентите: ${m.host}`;
    lines = ["Здравейте,", `Ето безплатната проверка на конкурентите на ${m.host}, прикачена като ${attach}.`];
    if (ai !== undefined) lines.push(`Ново: колко е готов сайтът ви за ChatGPT, Gemini и другите AI асистенти: ${ai}/100${best !== undefined ? ` (най-добрият конкурент: ${best}/100)` : ""}. Какво да поправите, готовите файлове и добавките са в приложението на CompSpy: безплатно 14 дни.`);
    lines.push("Имате въпроси? Просто отговорете на този имейл.");
  } else {
    subject = `Доклад за конкурентите: ${m.host} · ${date}`;
    lines = ["Здравейте,", `Новият доклад за конкурентите на ${m.host} е прикачен като ${attach}.`];
  }
  const text = `${lines.join("\n\n")}\n\n${who}`;
  const html = `<!doctype html><html lang="${en ? "en" : "bg"}"><body style="font-family:Segoe UI,Arial,sans-serif;color:#0F2530;background:#F3F6F5;margin:0">
<div style="max-width:520px;margin:0 auto;padding:28px 20px"><div style="background:#fff;border:1px solid #D3DDDB;border-radius:12px;padding:22px">
${lines.map((l) => `<p style="margin:0 0 12px">${esc(l).replace(esc(m.host), `<b>${esc(m.host)}</b>`)}</p>`).join("\n")}
<p style="margin:0;color:#4B5E66">${esc(who)}</p></div></div></body></html>`;
  const base = `${m.host.replace(/[^a-z0-9.-]/gi, "_")}-${m.date}`;
  const attachments = m.pdf
    ? [{ filename: `${base}.pdf`, content: m.pdf.toString("base64") }]
    : [{ filename: `${base}.html`, content: Buffer.from(m.html).toString("base64") }];
  return { subject, text, html, attachments };
}

export async function sendReportEmail(cfg: MailConfig, m: ReportMail, fetchImpl: typeof fetch = fetch): Promise<string> {
  const mail = buildReportEmail(m);
  const res = await fetchImpl("https://api.resend.com/emails", {
    method: "POST",
    headers: { authorization: `Bearer ${cfg.apiKey}`, "content-type": "application/json" },
    body: JSON.stringify({
      from: m.brandName ? cfg.from.replace(/^[^<]*</, `${m.brandName.replace(/[<>"]/g, "")} <`) : cfg.from,
      to: [m.to],
      ...(cfg.replyTo ? { reply_to: cfg.replyTo } : {}),
      ...mail,
    }),
  });
  if (!res.ok) throw new Error(`Resend ${res.status}: ${(await res.text()).slice(0, 200)}`);
  return ((await res.json()) as { id: string }).id;
}

/** A short plain email, e.g. telling Ross that a free check couldn't be sent. */
export async function sendNotice(cfg: MailConfig, to: string, subject: string, text: string, fetchImpl: typeof fetch = fetch): Promise<void> {
  const res = await fetchImpl("https://api.resend.com/emails", {
    method: "POST",
    headers: { authorization: `Bearer ${cfg.apiKey}`, "content-type": "application/json" },
    body: JSON.stringify({ from: cfg.from, to: [to], subject, text }),
  });
  if (!res.ok) throw new Error(`Resend ${res.status}: ${(await res.text()).slice(0, 200)}`);
}
