# Getting new pages indexed

## Bing (and Yandex, Seznam, Naver, Yep): IndexNow, automatic

After every production deploy, `.github/workflows/deploy-site.yml` runs `scripts/indexnow.mjs`. It compares the
live `sitemap.xml` (saved just before the deploy) with the new one and sends every page that is new, removed or
has a new `<lastmod>` to `https://api.indexnow.org/indexnow`. Bing usually recrawls those pages within minutes.

- The key is `INDEXNOW_KEY` in `site/src/pages.mjs`. The build serves it at `https://compspy.com/<key>.txt`.
  It is public by design (that file is how Bing checks the pings come from us), so it is not a secret.
- Free, no account, no API key, no GitHub secret. A failed ping only shows a warning; the deploy still passes.
- Pings show in Bing Webmaster Tools > IndexNow (for the compspy.com site already verified there). Nothing to set up.
- Run it by hand: `node scripts/indexnow.mjs --dry-run` lists what it would send (every page, without `--old`).

## Google: accurate sitemap dates

Google does not use IndexNow. Its Indexing API is only for job postings and livestream pages, and its sitemap
"ping" URL was switched off in 2023. What Google does use is `<lastmod>` in the sitemap, but only when the dates
are reliably true. So:

- `npm run site:build` keeps `site/src/page-dates.json`: a hash of each page's built HTML and when it last changed.
  A rebuild that changes nothing keeps the old date; a changed page gets the build time. Commit that file too.
- The sitemap is already submitted in Search Console, and Google rereads it on its own.
- For one important new page, Search Console > URL inspection > Request indexing still helps (by hand, a few a day).
