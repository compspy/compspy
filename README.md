# CompSpy

Competitor snapshots for Bulgarian online shops and agencies. Give it your site and a few rivals, and it writes a one-page report in Bulgarian: what changed on their sites and prices, how your prices compare, and what to do about it.

## Website

The landing page lives in `site/` (static, hosted on Vercel; setup in [docs/domain-setup.md](docs/domain-setup.md)). See [site/README.md](site/README.md).

## Customer app

The app at compspy.com/app/ (sign-up, setup, dashboard, rivals, changes, reports, plans, agency clients and branding, getting-started checklist, in-app tips, Bulgarian and English). It is an installable web app with push notices, built as plain JavaScript in `site/public/app/` on Supabase (logins and data). Its background job is `src/app-worker.ts`, run every 15 minutes by `.github/workflows/app.yml`. Switching it on, step by step: [docs/app-setup.md](docs/app-setup.md). The database rules are tested in CI on a real Postgres (`supabase/test/app-test.sql`).

## Run it

Needs Node 20 or newer.

```sh
npm ci   # installs exactly the locked versions and leaves package-lock.json alone
npm run snapshot -- yourshop.bg --rivals rival1.bg,rival2.bg
```

The report lands in `reports/`. Add `--pdf` for an A4 PDF too (it uses Edge or Chrome already on the computer). Snapshots are saved in `data/snapshots/<site>/`, and the next run compares against the last one, so run it again in a few days to see changes.

Agency (white-label) version: pass a branding file.

```sh
npm run snapshot -- clientshop.bg --rivals rival1.bg,rival2.bg --brand examples/agency-brand.json
```

## Many reports at once, and daily runs

Put every report in `watch.json` (see `watch.example.json`) and run `npm run run-all`. Sites are stored once and shared: a rival tracked by several customers is crawled once a day (reused for 20 hours), Google reviews are refreshed weekly, and each customer's report shows the changes since their own last report.

Storage keeps only what's needed: the latest crawl of each site and a log of changes (`data/sites/<site>/`), plus each customer's last report time (`data/customers/`).

`.github/workflows/snapshots.yml` runs `watch.json` every morning at 07:00 Sofia time on GitHub Actions (about 2-5 minutes a day, inside the free allowance). Add `META_ACCESS_TOKEN` and `GOOGLE_PLACES_API_KEY` as repository secrets to include ads and reviews. Reports are attached to each run for download.

## Emailing reports (Resend)

Optional, free (3,000 emails a month, 100 a day, no card). Needs a domain verified in Resend; for compspy.com the steps and DNS records are in [docs/domain-setup.md](docs/domain-setup.md).

Put `RESEND_API_KEY` and `MAIL_FROM` in `.env` (or as GitHub secret and variable for the daily run). Then:

```sh
npm run snapshot -- yourshop.bg --rivals rival1.bg --pdf --email owner@yourshop.bg
```

In `watch.json`, give a job an `"email"` and the daily run sends it its report. The PDF is attached when `--pdf` worked, otherwise the HTML file. For a job with an agency `brand`, the sender name and the text use the agency's name instead of CompSpy (the address is still yours, so for full white-label send it to the agency, who forwards it). Without the key the report is still saved and the run only warns.

## Facebook and Instagram ads (Meta Ad Library)

Optional, free. Without it the report simply leaves ads out.

1. Confirm your identity at https://www.facebook.com/ID (the Ad Library API requires it; it can take a few days). Pick "Running ads about social issues, elections or politics": it is the only confirmation the API accepts, even though we only read commercial ads.
2. Open https://www.facebook.com/ads/library/api and finish any step still shown there.
3. Copy `.env.example` to `.env`. Fill in `META_APP_ID` and `META_APP_SECRET` from developers.facebook.com, your app, App settings, Basic. `.env` stays on your computer and is ignored by git.
4. Open the Graph API Explorer (https://developers.facebook.com/tools/explorer), choose your app, and press "Generate Access Token". No extra permissions are needed. Copy it; don't paste it anywhere else.
5. Run `npm run meta-token -- --github` and paste the token when asked (it stays hidden). It is swapped for a 60-day token, saved to `.env`, and, with `--github` and the `gh` tool signed in, saved as the repo secret `META_ACCESS_TOKEN` for the daily runs. Without `gh`, paste `META_ACCESS_TOKEN` from `.env` into the repo's Settings, Secrets and variables, Actions.
6. Check it: `npm run meta-check` prints the expiry date.

Renewal: Meta tokens can't renew themselves without a person signing in, so `.github/workflows/meta-token-check.yml` asks Meta every Monday when the token expires. From 10 days before, it emails a reminder through Resend (to the `META_ALERT_EMAIL` variable, or `MAIL_REPLY_TO`) and the run fails, which GitHub also emails about. Renew with steps 4 and 5.

The engine searches the Ad Library by each shop's brand name and keeps only ads whose page name or link matches the shop. If it picks the wrong page, give the page ID (from the page's Ad Library link, `view_all_page_id=...`): `--fb rival.bg=1234567890`.

It lists every active ad shown in Bulgaria (all ads in the EU are public under the Digital Services Act), the newest first, and on later runs which ads started or stopped. Reports link to the public Ad Library page of each ad.

## Google reviews and nearby rivals (Google Places)

Optional. Google Cloud asks for a card on a billing account, but a few snapshots a day stay inside the free monthly allowance. Set a budget alert anyway.

1. In Google Cloud Console, create a project, link a billing account and add a budget alert (Billing, Budgets & alerts).
2. Enable "Places API (New)".
3. Create an API key (APIs & Services, Credentials), restrict it to Places API (New), and put it in `.env` as `GOOGLE_PLACES_API_KEY`.

For each shop the engine searches Google Maps by name (add `--city Бургас` to help) and only accepts a place whose website is the shop's own domain, so it never reports someone else's reviews. It shows the rating, the number of reviews, and rivals' latest complaints (1-3 stars), and on later runs new bad reviews and rating changes. Review texts appear only in the report; between runs only review IDs and star ratings are kept.

For shops with a Maps listing it also suggests nearby businesses of the same type. Run without `--rivals` and it tracks the top three automatically.

## How it collects data

The engine is a plain command-line job, so long crawls never run inside a serverless function. It can run on any computer, on a schedule in GitHub Actions, or later on a small server.

For each site it reads the homepage (title, description, headings, offer messages such as "-20%" or "безплатна доставка") and then the product list, using the cheapest source that works:

1. Shopify stores: the public `/products.json` feed, one request.
2. WooCommerce stores: the public Store API, one request.
3. Anything else: product data from the sitemap's product pages (schema.org JSON-LD, or Open Graph price tags), at most 40 pages per site, three at a time, respecting `robots.txt`.

Suggested actions come from plain rules in `src/actions.ts`, with no AI cost. Each report has both plain facts and suggestions, so we can see which ones customers use.

## Layout

| Path | What it does |
| --- | --- |
| `src/collect/website.ts` | Fetches a site and its products |
| `src/diff.ts` | Compares a run with the previous one |
| `src/compare.ts` | Matches your products with rivals' and sums up each rival |
| `src/actions.ts` | Turns changes into suggestions in Bulgarian |
| `src/report/render.ts` | One-page HTML report, with agency branding |
| `src/store.ts` | Saves snapshots as JSON (a database comes with the app) |
| `src/engine.ts`, `src/cli.ts` | Run everything from the command line |

## Coming next

- Google reviews and rating, and rival suggestions from Google Maps for local businesses (needs a Google Places API key).
- PDF export, scheduled runs, and the self-serve app.

## CompSpy AI connector

Businesses on eligible plans can connect Claude or ChatGPT to read their saved CompSpy data. See the [setup and testing guide](docs/mcp-connector.md).

## Tests

```sh
npm run typecheck
npm test
```
