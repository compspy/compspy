/**
 * Print a report to an A4 PDF with a browser already on the computer (Edge on Windows, Chrome elsewhere),
 * so nothing extra has to be downloaded. Set COMPSPY_BROWSER to a browser's path to override.
 */
export async function htmlToPdf(html: string, outPath: string): Promise<void> {
  const { chromium } = await import("playwright-core");
  const attempts = [
    process.env.COMPSPY_BROWSER ? { executablePath: process.env.COMPSPY_BROWSER } : undefined,
    { channel: "msedge" },
    { channel: "chrome" },
    { executablePath: "/opt/pw-browsers/chromium" },
  ].filter(Boolean) as Parameters<typeof chromium.launch>[0][];
  let lastError: unknown;
  for (const opt of attempts) {
    try {
      const browser = await chromium.launch({ ...opt, headless: true });
      try {
        const page = await browser.newPage();
        await page.setContent(html, { waitUntil: "networkidle", timeout: 30_000 });
        await page.pdf({ path: outPath, format: "A4", printBackground: true, margin: { top: "14mm", bottom: "14mm", left: "12mm", right: "12mm" } });
        return;
      } finally {
        await browser.close();
      }
    } catch (e) {
      lastError = e;
    }
  }
  throw new Error(`No browser found for PDF export (tried Edge and Chrome). Set COMPSPY_BROWSER to a Chrome or Edge path. ${(lastError as Error)?.message ?? ""}`);
}
