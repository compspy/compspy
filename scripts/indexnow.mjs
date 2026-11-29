// Tells IndexNow search engines (Bing, Yandex, Seznam, Naver, Yep) which compspy.com pages changed in a deploy,
// so they recrawl them within minutes instead of waiting for their next sitemap read. Free, no account, no secret.
// Google does not take part in IndexNow; it reads the accurate <lastmod> dates in sitemap.xml instead.
//
// Run by .github/workflows/deploy-site.yml after each production deploy:
//   node scripts/indexnow.mjs --old <live sitemap saved before the deploy> --new site/public/sitemap.xml
// A page is sent when it is new, removed, or its <lastmod> changed. Without --old (or when the old sitemap
// can't be read) every page is sent. --dry-run prints the list and sends nothing.
import { readFileSync, existsSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { ORIGIN, INDEXNOW_KEY } from '../site/src/pages.mjs';

export const ENDPOINT = 'https://api.indexnow.org/indexnow';

/** { url: lastmod or '' } from a sitemap's XML. */
export function readSitemap(xml) {
  const out = {};
  for (const [, block] of String(xml).matchAll(/<url>([\s\S]*?)<\/url>/g)) {
    const loc = block.match(/<loc>([^<]+)<\/loc>/)?.[1]?.trim();
    if (loc) out[loc] = block.match(/<lastmod>([^<]+)<\/lastmod>/)?.[1]?.trim() ?? '';
  }
  return out;
}

/** URLs that are new, removed, or have a different lastmod. `oldMap` null = send every new URL. */
export function changedUrls(oldMap, newMap) {
  if (!oldMap || !Object.keys(oldMap).length) return Object.keys(newMap);
  const changed = Object.keys(newMap).filter((u) => !(u in oldMap) || oldMap[u] !== newMap[u] || !newMap[u]);
  const removed = Object.keys(oldMap).filter((u) => !(u in newMap));
  return [...changed, ...removed];
}

/** The JSON body IndexNow expects. Only URLs on our own host are allowed (anything else gets a 422). */
export function payload(urls, origin = ORIGIN, key = INDEXNOW_KEY) {
  const host = new URL(origin).host;
  return { host, key, keyLocation: `${origin}/${key}.txt`, urlList: urls.filter((u) => new URL(u).host === host) };
}

const RESULT = {
  200: 'accepted',
  202: 'received; the key file is still being checked',
  400: 'bad request',
  403: 'key not valid (is the key file live at the keyLocation?)',
  422: 'some URLs are not on compspy.com or do not match the key',
  429: 'too many requests; try again later',
};

export async function submit(urls, { fetchImpl = fetch, origin = ORIGIN, key = INDEXNOW_KEY } = {}) {
  const body = payload(urls, origin, key);
  if (!body.urlList.length) return { status: 0, message: 'nothing to send' };
  const res = await fetchImpl(ENDPOINT, {
    method: 'POST',
    headers: { 'content-type': 'application/json; charset=utf-8' },
    body: JSON.stringify(body),
  });
  return { status: res.status, message: RESULT[res.status] ?? 'unexpected answer', ok: res.status === 200 || res.status === 202 };
}

function arg(name) {
  const i = process.argv.indexOf(name);
  return i > 0 ? process.argv[i + 1] : undefined;
}

if (process.argv[1] === fileURLToPath(import.meta.url)) {
  if (!INDEXNOW_KEY) {
    console.log('No INDEXNOW_KEY in site/src/pages.mjs, nothing sent.');
    process.exit(0);
  }
  const oldPath = arg('--old');
  const newPath = arg('--new') ?? 'site/public/sitemap.xml';
  const oldXml = oldPath && existsSync(oldPath) ? readFileSync(oldPath, 'utf8') : '';
  const oldMap = oldXml.includes('<urlset') ? readSitemap(oldXml) : null;
  if (!oldMap) console.log('No earlier sitemap to compare with, so every page is sent.');
  const urls = changedUrls(oldMap, readSitemap(readFileSync(newPath, 'utf8')));
  console.log(urls.length ? `Changed pages (${urls.length}):\n${urls.join('\n')}` : 'No page changed in this deploy, nothing to send.');
  if (!urls.length || process.argv.includes('--dry-run')) process.exit(0);
  const r = await submit(urls);
  console.log(`IndexNow answered ${r.status}: ${r.message}`);
  if (!r.ok) process.exit(1);
}
