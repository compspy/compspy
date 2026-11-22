# CompSpy

Competitor snapshots for Bulgarian online shops and agencies. Give it your site and a few rivals, and it writes a one-page report in Bulgarian: what changed on their sites and prices, how your prices compare, and what to do about it.

## Run it

Needs Node 20 or newer.

```sh
npm install
npm run snapshot -- yourshop.bg --rivals rival1.bg,rival2.bg
```

The report lands in `reports/`. Snapshots are saved in `data/snapshots/<site>/`, and the next run compares against the last one, so run it again in a few days to see changes.

Agency (white-label) version: pass a branding file.

```sh
npm run snapshot -- clientshop.bg --rivals rival1.bg,rival2.bg --brand examples/agency-brand.json
```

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

- Meta Ad Library: rivals' live ads (needs a free Meta developer app).
- Google reviews and rating, and rival suggestions from Google Maps for local businesses (needs a Google Places API key).
- PDF export, scheduled runs, and the self-serve app.

## Tests

```sh
npm run typecheck
npm test
```
