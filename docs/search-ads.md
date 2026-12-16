# Google and Bing ads

CompSpy tracks rivals' search ads the same way as Meta ads: new and stopped ads become changes, alerts (Spy Plus)
and report lines, and the dashboard shows how many each rival runs. Both sources are free, official and public
(EU Digital Services Act ad repositories), and cover ads shown in Bulgaria.

| | Bing (Microsoft Advertising) | Google (Search, YouTube, Shopping, Maps, Play) |
|---|---|---|
| Source | [Microsoft Ad Library API](https://learn.microsoft.com/en-us/advertising/guides/ad-library-api) | Ads Transparency Center data in BigQuery: `bigquery-public-data.google_ads_transparency_center.creative_stats` |
| Key | none | a BigQuery sandbox service account (free, no card) |
| How often | every crawl (daily) | once a week, Monday, one query for all sites |
| Ad text | yes: headline, text, shown URL | no: format (text, image, video), topic, where it ran, link to the ad |
| "Active" | shown in BG in the last 7 days | shown in BG in the last 10 days |
| Code | `src/collect/bing-ads.ts` | `src/collect/google-ads.ts`, `weeklyGoogleAds` in `src/app-worker.ts` |

## How a site is matched to its advertiser

Neither source can be searched by website, so we look for the advertiser by name: the site's own name, the first
part of its domain, or the whole domain, read the same way in Latin and Cyrillic and without ЕООД/ООД/Ltd
(`brandKey` in `src/ads.ts`). For Bing we also keep any ad that shows or links to the site's domain, which
catches ads run through an agency's account.

When a match is wrong or missing, give the advertiser IDs as a GitHub secret:

- `GOOGLE_ADS_ADVERTISERS`: `shoes.bg=AR01234567890123456789,other.bg=AR...` (the `AR...` part of the advertiser's
  link at adstransparency.google.com)
- `BING_ADS_ADVERTISERS`: `shoes.bg=123456,other.bg=...` (from adlibrary.ads.microsoft.com/advertiser/123456)

## Turning Google ads on (one time, about 10 minutes, no card)

1. Open https://console.cloud.google.com/bigquery signed in with the CompSpy Google account. Accept the terms and
   create a project when asked (for example `compspy-ads`). This is the BigQuery sandbox: 1 TB of queries a month
   free, and no billing account.
2. Go to IAM & Admin → Service accounts → Create service account. Name it `compspy-ads`. Give it one role:
   **BigQuery Job User** (enough to read Google's public data; it can see nothing else).
3. Open the new account → Keys → Add key → Create new key → JSON. A file downloads. Don't send it to anyone or
   commit it.
4. In GitHub: repository Settings → Secrets and variables → Actions → New repository secret. Name
   `GOOGLE_ADS_SERVICE_ACCOUNT`, value: the whole content of that JSON file. Then delete the downloaded file.
5. Optional test on your PC: put the same JSON on one line in `.env` as `GOOGLE_ADS_SERVICE_ACCOUNT=...` and run
   `npm run google-ads -- emag.bg ozone.bg`. It prints how many Google ads each site has in Bulgaria.

From then on, the app reads Google ads every Monday morning. If the organisation blocks key creation
("iam.disableServiceAccountKeyCreation"), the project was made under a Workspace organisation: make it under
"No organisation" instead.

## Cost guard

A BigQuery query reads whole columns of the table, whatever it filters, so each Google read is one query for all
sites. Every read does a dry run first and stops if it would read more than `GOOGLE_ADS_MAX_GB` (default 100 GB),
and BigQuery itself refuses to bill more than that (`maximumBytesBilled`). Four or five reads a month stay inside
the sandbox's free 1 TB. If the log says the cap was hit, the table has grown: raise the cap only after checking
the free allowance, or read every other week (`GOOGLE_ADS_WEEKDAY`).

## Limits to know

- Google's public data holds fewer ads than its website for some advertisers, and has no ad text.
- Bing's end dates lag 1 to 3 days. Microsoft gives no rate limits for keyless use; we make at most about 10 calls
  per site per crawl.
- Bing can be switched off with the variable `BING_ADS_ENABLED=0`, Google with `GOOGLE_ADS_ENABLED=0`.
