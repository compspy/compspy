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
| Model training | GPTBot, ClaudeBot, Google-Extended, Applebot-Extended, CCBot, meta-externalagent | Allowed (Ross decided 2026-11-25) | Public marketing pages only. Lets models learn what compspy is and costs. Opting out does not affect search or answers. |
| Everyone | `*` | Allowed | |

`/app/`, `/api/` and `/confirm.html` are closed to every group and also send `X-Robots-Tag: noindex`.
The app needs a login, so robots.txt is not what keeps customer data private.

Google: `Google-Extended` does not affect Google Search or AI Overviews; Googlebot does. Bing: `noarchive`
would remove pages from Copilot answers, so we don't use it.

## Things to check in dashboards (not in the repo)

- Vercel > Firewall: Bot protection and the "AI bots" managed rule must not block or challenge verified AI crawlers on the public pages.
- Search Console and Bing Webmaster Tools: sitemap submitted, new pages indexed, Bing "AI Performance" report.

## Measuring AI crawlers and AI visitors

Free, using what we already pay for (Vercel Pro, Supabase free plan, GitHub Actions):

1. `site/middleware.js` runs on page requests only (not fonts, images or the app). When the user agent names a
   known crawler, or the visitor came from an AI assistant (Referer or `utm_source`), it writes one row to
   `public.ai_traffic` after the response is sent. Ordinary visitors are not logged. If Supabase is down or
   the table is missing, pages are served as normal.
2. `site/public/ai-ref.js` keeps the assistant's name on internal links (`?src=chatgpt.com`) and in a hidden
   field of the free-check form, with nothing stored on the device. `/api/free-check` then writes a
   `conversion` row with only the assistant's host, no link to the lead.
3. `.github/workflows/ai-traffic.yml` (Mondays 08:30 Sofia) runs `scripts/ai-traffic-report.mjs`: crawler visits
   by agent, verified against the operators' published IP lists (OpenAI, Anthropic, Perplexity, Google,
   Microsoft), most crawled pages with their current status, Markdown and llms.txt requests, pages that don't
   answer 200, AI referrals by assistant and landing page, and free-check requests from AI. Emailed to
   NOTIFY_EMAIL and shown on the run page. Deletes rows older than 400 days.

Setup once: run `supabase/migrations/20261125000000_ai_traffic.sql` in the Supabase SQL editor. No new keys:
the site already has SUPABASE_URL and SUPABASE_SECRET_KEY on Vercel, and GitHub already has them for the free checks.

Limits: a user agent can be faked (hence the IP check). Some assistants send no Referer, so AI referrals
are a floor, not a total. A crawler visit is not a recommendation and a visit is not a customer.
Cloudflare Web Analytics keeps counting human visits as before; it can't see crawlers, which run no JavaScript.

## Weekly AI visibility check

Prompts: `docs/ai-visibility-prompts.csv` (100 buyer questions, classified by language, market, intent,
category, competitor, segment, problem, feature, branded or not, and purchase readiness).
Results: copy `docs/ai-visibility-results-template.csv`, one row per prompt, platform and run.
Score: `npm run ai:score -- results.csv`.

Same conditions every week: logged out or a clean profile, no custom instructions or memory, web search on,
the same location (Burgas, no VPN), each prompt in a new chat, record the model or mode shown. Keep
consumer apps (access=consumer) and API answers (access=api) apart. API runs on paid keys need Ross's OK.

## AI readiness score for customers (free check and reports)

Every crawl (at most once a week per site, shared across customers like the rest of the crawl) also scores how ready
a business is for ChatGPT, Gemini, Perplexity and Claude: `src/collect/ai-readiness.ts`. It costs nothing to run: about
five plain page fetches (homepage, robots.txt, llms.txt, sitemap, one product page), no AI calls. Eleven checks add up
to 100 points; a check that could not be run (no product page found, Google not checked) is left out of the score
rather than failed. Pages are judged as the server sends them, because most AI crawlers don't run JavaScript.

The report gets a "Колко ви виждат AI асистентите" section with the business's score against its rivals and its top 3
fixes, and the free check email mentions the score. The free check shows the scores only (`aiScoreOnly`): the
diagnosis, the fixes and the add-ons are paid (see "Plans and what is paid" below). It also records the shop's platform (WooCommerce, Shopify,
CloudCart, OpenCart and others) so the app can later offer the right one-click install.

## Plans and what is paid (Ross, 2026-11-26)

Free, without an account: the AI score only (in the free check). Every paid plan and the 14-day trial: the full
check, what to fix first, the confirmed facts, the ready-made files, the WordPress and OpenCart add-ons, and an
alert when the business's own AI setup breaks (a check among crawlers, llms.txt, Organization or Product schema that
passed last week and fails now; `brokenSetup()` in `src/app-worker.ts`). All prices include VAT, yearly = 10 months.

| Plan | Month | Year | What |
|---|---|---|---|
| Spy | €39 | €390 | competitors + AI fixes, add-ons, setup alerts |
| Spy Plus | €89 | €890 | + weekly AI tracking: 5 rivals, about 20 questions |
| Agency | €299 | €2,990 | the same tracking for each of 10 clients, 5 rivals each |
| CompSpy AI Basic (`ai_basic`) | €19 | €190 | AI only: 3 rivals, 10 questions a week, all fixes and add-ons |
| CompSpy AI Plus (`ai_plus`) | €29 | €290 | AI only: 5 rivals, 25 questions a week |
| CompSpy AI Agency (`ai_agency`) | €99 | €990 | AI only: 10 clients, 3 rivals and 10 questions each, branded PDF |

The limits live in the `plans` table (`supabase/migrations/20261127000000_ai_plans.sql`: `product`, `for_agency`,
`ai_rivals`, `ai_questions_week`). CompSpy AI accounts see only the AI, rivals, clients, plans and settings screens,
and get no weekly price report or rival alerts. The weekly AI questions are **not switched on**: they need a paid AI
account, which Ross hasn't approved; the plans say "coming soon".

How it is enforced: the app hides the diagnosis and the files once the trial has ended or the plan is cancelled; the
file endpoint (`/ai/<key>/...`) answers **410 Gone** for such an account (`active` from `ai_profile_by_key`), which
switches the WordPress and OpenCart add-ons off cleanly (they remove their own llms.txt and add nothing). After
payment they start again by themselves on their next daily check (WordPress comes back in preview first).

## AI profile and ready-made files (CompSpy AI, part 2)

In the app, the "AI видимост" screen (`#/ai`, `site/public/app/js/views/ai.js`) shows the business's AI score
against its rivals, the 11 checks and the top 3 fixes. Below it the business confirms the facts about itself once:
the form starts from what the weekly check found on its homepage (`AiReadiness.found`: name, description,
phones, emails, delivery/returns/about/contact/terms links, social profiles).

Confirming saves them with `save_ai_profile` (`supabase/migrations/20261126000000_ai_profile.sql`). Each business
gets a public, unguessable 64-character site key. Its files are served at `https://compspy.com/ai/<key>/<file>`
(`site/api/ai.js`, logic in `site/lib/ai-handler.js` and `site/lib/ai-files.js`):

- `llms.txt`: summary, key facts, pages and up to 50 products with prices from the latest crawl
- `schema.json` and `snippet.html`: OnlineStore (or OnlineBusiness when no products) + WebSite JSON-LD
- `robots.txt`: the lines that let the AI assistants' crawlers in

The app shows the shortest install: one step, the `<head>` code plus the llms.txt file (a `<head>` block can't create
a file at the site root, which is the only place llms.txt is looked for). The robots.txt lines only when the weekly
check found AI crawlers blocked. The WordPress plugin and Shopify app will make it one install with no copying: they
add the code, serve /llms.txt and keep both up to date.

Only confirmed facts are published. The files are cached at the edge for an hour, so the WordPress plugin and
Shopify app (next) can fetch them daily for free. The app asks with a version parameter, so it always sees the
latest save. No AI calls, no new services, €0.

**Setup (once):** run `supabase/migrations/20261126000000_ai_profile.sql` in Supabase > SQL Editor. Vercel already
has `SUPABASE_URL` and the secret key; nothing else to add.

## WordPress plugin (CompSpy AI, part 3)

`wordpress/compspy-ai/` is the WordPress/WooCommerce plugin (WordPress 5.3+, PHP 7.0+). The app's AI screen offers a
personal download (`/api/ai-plugin?key=<site_key>`, `site/lib/ai-plugin.js`): the plugin as a .zip with the business's
site key inside (`site-key.php`). The plugin:

- prints the business facts as JSON-LD in every page's `<head>` (re-encoded in PHP, so only data comes out)
- serves `/llms.txt`
- downloads the latest files from `https://compspy.com/ai/<key>/` once a day (WP-Cron), keeps the last good copy if
  that fails, and shows its status and a preview under Settings > CompSpy AI

## OpenCart extension (CompSpy AI, part 4)

`opencart/compspy-ai/` is an OCMOD extension for OpenCart 3.0 and 2.x (PHP 5.6+). The app offers it as
`/api/ai-plugin?key=<site_key>&platform=opencart` (`compspy-ai.ocmod.zip`, key inside
`upload/system/library/compspy_ai_key.php`). Install: Extensions > Installer > Upload, then Extensions >
Modifications > Refresh.

- `install.xml` adds one guarded call before `return $this->load->view('common/header', $data);` in the header
  controller and prints `{{ compspy_ai }}` before `</head>` in every theme's `common/header.twig` (or `.tpl` on 2.x).
- `system/library/compspy_ai.php` refreshes at most once a day, after a page has been sent (3-second timeout): JSON-LD
  for the head and `llms.txt` in the store root. The state is kept in `system/storage/cache/compspy_ai.json`.
  Uninstalling in the Installer removes the files.
- OpenCart 4 has no OCMOD; those stores use the code + file route for now.

## Safety rules for both add-ons (version 1.1.0)

Ross asked for them to be impossible to break a site with. What they do, and what is tested:

| Rule | WordPress plugin | OpenCart extension |
|---|---|---|
| robots.txt is never changed | no robots filter at all | never written (1.0.0's marked block is removed, nothing else) |
| No second set of company facts | skipped when Yoast, Rank Math, AIOSEO, SEOPress, The SEO Framework, Slim SEO, Squirrly, WPSSO or a schema plugin is active (admin can tick "add anyway") | not detected (OpenCart has no common SEO plugin to check for) |
| An existing llms.txt always wins | served only on a WordPress 404 at `/llms.txt`, never over a real file or another plugin's | written only when there is none, or when it is the one it wrote (checked by hash) |
| Preview before anything goes live | starts in preview: nothing on the site until the admin presses Go live | preview in the app before downloading |
| Errors can't break the site | every hook inside a guard; an error switches the plugin off and shows the admin why | the header call and the library are guarded; a missing or broken library prints nothing |
| A slow CompSpy can't slow the site | WP-Cron, in the background | runs after the page; under mod_php one visit a day can wait up to 3 s |
| Uninstall leaves the site as it was | deletes all options and the cron job; it never wrote files | Installer removes the files; `llms.txt` stays (OpenCart has no uninstall hook) |
| Off switch from CompSpy | `AI_PLUGINS_OFF=1` on Vercel: every file answers 410, the plugin stops and drops its copy | the same: prints nothing and removes its `llms.txt` |

The off switch takes effect within a day (the add-ons check daily; the edge cache holds files for up to an hour).

**Tests.** `npm test` runs both add-ons against stand-ins (`test/wordpress/plugin-test.php`,
`test/opencart/extension-test.php`). The real-install tests run in Docker and are not part of `npm test`:

- `bash test/wordpress/docker/run.sh`: WordPress latest (PHP 8.2) with WooCommerce 10.3, Yoast SEO, Rank Math, All in
  One SEO, WP Super Cache and LiteSpeed Cache, plus WordPress 5.3 on PHP 7.2, against a fake compspy.com.
- `bash test/opencart/docker/run.sh`: OpenCart 3.0.4.1 on PHP 7.4, installed through Extensions > Installer like a
  business would, then uninstalled.

After changing either add-on, run `npm run wp:build` (copies them into `site/lib/wp-plugin-files.js` for the download
function; a test fails while they differ). Listing the plugin in the WordPress.org directory is a later, optional
step (free; needs a wordpress.org account).
