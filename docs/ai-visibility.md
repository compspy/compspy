# AI assistants and search: how compspy.com is set up

Last reviewed: 2026-11-25. The full audit, scores, prompt dataset and roadmap are in the project's AI visibility doc.

## One source of truth

`site/src/facts.mjs` holds what compspy is, does and costs: plans and prices, live and planned features,
data sources, company details. `npm run site:build` uses it for:

- the JSON-LD on every page (Organization, WebSite, WebPage, SoftwareApplication with monthly and yearly Offers, Article, BreadcrumbList, FAQPage),
- `/llms.txt` and `/llms-full.txt`,
- a Markdown copy of every public page at `<page>/index.md`, linked from the page with `<link rel="alternate" type="text/markdown">`.

When a price or feature changes: edit `facts.mjs` and the page templates, run `npm run site:build`, run `npm test`.
`test/site-seo.test.ts` fails if llms.txt, the JSON-LD and the visible pricing pages disagree, if a planned
feature is listed as live, or if a Markdown copy says anything the page doesn't.

## Rules we keep

- Bots and people get the same content. The Markdown copies are made from the built HTML.
- No hidden text, no instructions aimed at AI assistants, no AI-only offers.
- No reviews, ratings, customer counts or awards in structured data until they are real and visible.
- Planned features are marked as planned (Google reviews, nearby rivals from Google Maps, card payments).
- Competitor facts on the comparison page carry a date and a source link. Recheck them monthly.

## Crawler decisions (robots.txt)

| Kind | User agents | Decision | Why |
|---|---|---|---|
| Search and AI search | Googlebot, Bingbot, Applebot, DuckDuckBot, YandexBot, OAI-SearchBot, Claude-SearchBot, PerplexityBot, DuckAssistBot | Allowed | They show and link our pages in answers. |
| User-initiated fetches | ChatGPT-User, Claude-User, Perplexity-User, MistralAI-User | Allowed | A person asked about us. Some don't read robots.txt at all. |
| Model training | GPTBot, ClaudeBot, Google-Extended, Applebot-Extended, CCBot, meta-externalagent | Allowed (Ross to confirm) | Public marketing pages only. Lets models learn what compspy is and costs. Opting out does not affect search or answers. |
| Everyone | `*` | Allowed | |

`/app/`, `/api/` and `/confirm.html` are closed to every group and also send `X-Robots-Tag: noindex`.
The app needs a login, so robots.txt is not what keeps customer data private.

Google: `Google-Extended` does not affect Google Search or AI Overviews; Googlebot does. Bing: `noarchive`
would remove pages from Copilot answers, so we don't use it.

## Things to check in dashboards (not in the repo)

- Vercel > Firewall: Bot protection and the "AI bots" managed rule must not block or challenge verified AI crawlers on the public pages.
- Search Console and Bing Webmaster Tools: sitemap submitted, new pages indexed, Bing "AI Performance" report.
