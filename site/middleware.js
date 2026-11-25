// Vercel Routing Middleware: logs AI crawler visits and visits from AI assistants (see lib/ai-traffic.js).
// It never changes the response: it returns nothing, so Vercel serves the page as usual, and the log write
// runs after the response through waitUntil. Only page-like paths run it, not fonts, images or the app.
import { classify, logRow } from './lib/ai-traffic.js';

export const config = {
  matcher: ['/', '/bg/:path*', '/en/:path*', '/llms.txt', '/llms-full.txt', '/robots.txt', '/sitemap.xml', '/sample-report.html', '/privacy.html'],
};

export default function middleware(request, context) {
  try {
    const row = classify(request);
    if (row && context?.waitUntil) context.waitUntil(logRow(process.env, row));
  } catch {
    // Logging must never break a page.
  }
}
