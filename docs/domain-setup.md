# Setting up compspy.com

How to put the site on **compspy.com** with Vercel and send email from **mail.compspy.com** with Resend. The domain and its DNS stay at Hostinger. Everything here is on free plans.

| What | Where |
| --- | --- |
| Website and form backend | `https://compspy.com` on Vercel (`www.compspy.com` redirects to it) |
| Form storage | Supabase, free plan, Frankfurt (the January app can use the same project) |
| Bot check | Cloudflare Turnstile (free; works without moving DNS to Cloudflare) |
| Free-check confirmations | from `CompSpy <proverka@mail.compspy.com>` (Resend) |
| Reports | from `CompSpy <doklad@mail.compspy.com>` (Resend, sent by the daily GitHub Actions run) |
| Your own email | `hello@compspy.com`, `ross@compspy.com` in Zoho Mail's free plan |

Sending the automatic emails from `mail.compspy.com` keeps their reputation apart from your own email, so a spam complaint about a report never hurts the emails you write yourself.

Menu names are as of November 2026 and may differ a little. In Hostinger, every DNS change below is made in the same place: **hPanel**, **Domains**, **compspy.com**, **DNS / Nameservers**, **DNS records**. The **Name** field there takes the part before `compspy.com`: `@` means compspy.com itself, and `send.mail` means `send.mail.compspy.com`.

---

## Step 1. The Vercel project and automatic deploys

The project `compspy` already exists in your Vercel account (Root Directory `site`, Framework Preset Other).

Vercel can't link it to `compspy/compspy` directly: your Vercel login is tied to your personal GitHub account, and the repository belongs to the separate `compspy` GitHub account. So GitHub Actions deploys it instead (`.github/workflows/deploy-site.yml`): every change to `site/` on `main` goes live, and every pull request gets a preview link. It needs three repository secrets:

1. In Vercel, click your avatar, **Account Settings**, **Tokens**, **Create Token**. Name `compspy-github-deploy`, scope your team (Tenon), expiry 1 year. Copy it; it is shown once.
2. In GitHub, `compspy/compspy`, **Settings**, **Secrets and variables**, **Actions**, **New repository secret**, three times:

   | Name | Value |
   | --- | --- |
   | `VERCEL_TOKEN` | the token from point 1 |
   | `VERCEL_ORG_ID` | `team_GtAiMiT4jtoC0e1JQfpncUzj` |
   | `VERCEL_PROJECT_ID` | `prj_F70T4HgYOQ2MJJt2eLt3KzgqsTr4` |

3. GitHub, **Actions**, **Deploy site**, **Run workflow**. It deploys `main` to production in about a minute.

The token expires after a year; GitHub's run will fail with a clear error then, and you make a new one the same way.

## Step 2. Point compspy.com at Vercel

1. In the Vercel project, **Settings**, **Domains**, **Add Domain**, type `compspy.com`. When asked, choose the option that also adds `www.compspy.com` and **redirects it to compspy.com**.
2. Vercel shows the records it needs, marked "Invalid Configuration" until you add them. Usually:

   | Type | Name (in Hostinger) | Points to |
   | --- | --- | --- |
   | A | `@` | the IP Vercel shows, e.g. `216.198.79.1` |
   | CNAME | `www` | the address Vercel shows, e.g. `0726fe6e6cab8d19.vercel-dns-017.com` |

   **Copy the exact values from Vercel's Domains page** (click "View DNS configuration" under each domain). They are specific to the project. In Hostinger you can simply **edit** the existing `A @` and `CNAME www` records and press Save.
3. In Hostinger's DNS records, change the existing `A` record for `@` and the `CNAME` for `www` (they point at Hostinger's parked page) to the values above, or delete them and add new ones. TTL: leave the default.
4. Back in Vercel, the domains turn green within minutes to a few hours, and Vercel adds a free certificate itself.

## Step 3. Storage for the form: Supabase (10 minutes)

1. Sign up at supabase.com (free, no card). **New project**: name `compspy`, region **Central EU (Frankfurt)**, plan **Free**. Let it make a strong database password and save it in your password manager.
2. When the project is ready: **SQL Editor**, **New query**. Paste all of [`supabase/migrations/20261122000000_leads.sql`](../supabase/migrations/20261122000000_leads.sql) from the repo and press **Run**. It creates the `leads` table, the two functions the form uses, and an hourly job that deletes unconfirmed requests after 48 hours. If the last part complains about `pg_cron`, turn it on under **Database**, **Extensions**, and run the file again (it is safe to run twice).
3. **Project Settings**, **Data API**: copy the **Project URL** (`https://xxxx.supabase.co`).
4. **Project Settings**, **API Keys**, **Secret keys**: create or reveal a secret key (`sb_secret_...`). It can read and change everything, so it goes only into Vercel: never into chat, the repo, or the page.
5. In Vercel, **Settings**, **Environment Variables**, Production: `SUPABASE_URL` = the Project URL, and `SUPABASE_SECRET_KEY` = the secret key (tick **Sensitive**).

6. Run [`supabase/migrations/20261122010000_free_check_delivery.sql`](../supabase/migrations/20261122010000_free_check_delivery.sql) the same way. It adds the rivals and what the automatic free check needs (Step 6).

To read requests: Supabase, **Table Editor**, `leads`. Confirmed ones have status `confirmed`; `snapshot_sent_at` shows when the free check went out, and `snapshot_error` why it didn't.

The free plan pauses a project after a week with no requests at all. A paused project wakes in a minute from the dashboard, but the form fails until then, so keep an eye on it until there is steady traffic.

## Step 4. Turnstile bot check (5 minutes)

1. Sign in to dash.cloudflare.com (free account; nothing about the domain moves there).
2. **Turnstile**, **Add widget**. Name `CompSpy form`. Hostnames: `compspy.com` (add `compspy.vercel.app` too if you want to test there). Mode: **Managed**. Create.
3. Copy the **Site key** (public, fine to share) and the **Secret key** (never share).
4. The site key goes in `site/public/index.html`, in `<meta name="turnstile-sitekey" content="...">` (set 22 Nov 2026).

## Step 5. Email sending with Resend

1. Sign up at resend.com (free, no card).
2. **Domains**, **Add Domain**, type `mail.compspy.com`, region **Ireland (eu-west-1)**.
3. Resend lists the records to add. Add each in Hostinger's DNS records, copying **Content** exactly from Resend's screen. With Hostinger's Name field they look like this:

   | Type | Name (in Hostinger) | Content | Priority |
   | --- | --- | --- | --- |
   | TXT | `resend._domainkey.mail` | a long key starting `p=MIGf...` (DKIM, unique to you) | |
   | MX | `send.mail` | `feedback-smtp.eu-west-1.amazonses.com` | 10 |
   | TXT | `send.mail` | `v=spf1 include:amazonses.com ~all` | |

   If Resend shows a Name ending in `.compspy.com`, leave that ending off in Hostinger.
4. Add one more yourself, the DMARC policy for the whole domain:

   | Type | Name (in Hostinger) | Content |
   | --- | --- | --- |
   | TXT | `_dmarc` | `v=DMARC1; p=none;` |

   `p=none` only reports and never blocks. After a month of clean sending you can change it to `p=quarantine`.
5. In Resend press **Verify DNS Records**. Usually green within minutes, at most a few hours.
6. **API Keys**, **Create API Key**, permission **Sending access**, domain `mail.compspy.com`. Copy it now; it is shown once. Never paste it into chat or the repo.

## Step 6. Switch the form and the reports on

**In Vercel** (project, **Settings**, **Environment Variables**, environment Production; tick Preview too if you want it on `*.vercel.app`):

| Name | Value | Sensitive |
| --- | --- | --- |
| `RESEND_API_KEY` | the key from Step 5 | yes |
| `TURNSTILE_SECRET` | the secret key from Step 4 | yes |
| `MAIL_FROM` | `CompSpy <proverka@mail.compspy.com>` | |
| `MAIL_REPLY_TO` | `hello@compspy.com` | |
| `NOTIFY_EMAIL` | the inbox where you want new requests | |

Together with `SUPABASE_URL` and `SUPABASE_SECRET_KEY` from Step 3. Then **Deployments**, the latest one, **Redeploy**, so it picks them up.

**In GitHub** (repository **Settings**, **Secrets and variables**, **Actions**), for the daily reports:

- Secret `RESEND_API_KEY`: the same key.
- Variables `MAIL_FROM` = `CompSpy <doklad@mail.compspy.com>` and `MAIL_REPLY_TO` = `hello@compspy.com`.

For the automatic free check (`.github/workflows/free-checks.yml`, every 15 minutes), in the same place:

- Variable `SUPABASE_URL` = the Project URL from Step 3.
- Secret `SUPABASE_SECRET_KEY` = the same secret key as in Vercel.
- Secret `NOTIFY_EMAIL` = your inbox; it hears about a free check that failed 3 times. (A secret, so it never shows in the public logs.)

To check it: GitHub, **Actions**, **Free checks**. A run with nothing waiting says `Waiting: 0` and stops. GitHub pauses scheduled workflows in a repository with no commits for 60 days; it emails you first, and one click turns it back on. The 15-minute runs also keep the free Supabase project from pausing.

### Step 6b. Faster free checks and data clean-up (recommended, free)

GitHub's free scheduler often starts the free-checks job only every 60 to 90 minutes, so the page promises "usually within 2 hours". To start it the moment a visitor confirms:

1. Make a GitHub fine-grained token (the same kind as in docs/app-setup.md step 7; you can reuse that token): resource owner `compspy`, only `compspy/compspy`, **Repository permissions, Actions: Read and write**, nothing else. Don't paste it into chat.
2. Vercel, project `compspy`, **Settings, Environment Variables**: add `GITHUB_DISPATCH_TOKEN` = the token, for Production. Redeploy.
3. To check: confirm a test request, then GitHub, **Actions**, **Free checks** should show a new "workflow_dispatch" run within a minute.

So the privacy policy's "12 months" is true, run `supabase/migrations/20261123010000_lead_retention.sql` once in Supabase (**SQL Editor**, **New query**, paste, **Run**). It wipes personal details from old free-check requests every night and keeps only the EIK and website.

## Step 7. Your own mailbox: hello@ and ross@compspy.com (Zoho Mail, free)

Zoho's free plan gives up to 5 mailboxes on your domain, in the browser and the Zoho Mail phone app, and lets you send as well as receive, so you can do outreach from `ross@compspy.com`.

1. Sign up at zoho.eu/mail (EU data centre), choose the **Forever Free** plan, and enter `compspy.com` as your domain.
2. Zoho asks you to prove you own the domain: add the **TXT** record it shows (Name `@`, Content `zoho-verification=...`) in Hostinger, then press Verify.
3. Create your mailbox (e.g. `ross@compspy.com`) and add `hello@compspy.com` as an alias or group.
4. Zoho shows the email records. In Hostinger, first **delete** any existing `MX` records for `@` (they point at Hostinger's mail servers) and any `TXT` for `@` starting `v=spf1`. Then add what Zoho shows. They look like this:

   | Type | Name (in Hostinger) | Content | Priority |
   | --- | --- | --- | --- |
   | MX | `@` | `mx.zoho.eu` | 10 |
   | MX | `@` | `mx2.zoho.eu` | 20 |
   | MX | `@` | `mx3.zoho.eu` | 50 |
   | TXT | `@` | `v=spf1 include:zohomail.eu ~all` | |
   | TXT | `zmail._domainkey` | the DKIM key Zoho gives you | |

   These are on `compspy.com` itself, so they don't touch Resend's records on `mail.compspy.com`.
5. Press Verify for each in Zoho.

Only want forwarding to an inbox you already have? Hostinger's **Emails** section can forward `hello@compspy.com`, but you can't reply as that address, so Zoho is the better fit for outreach.

## Step 8. Check it works

1. Open `https://compspy.com`, fill in the form with your own details, and send it.
2. You should get the confirmation email within a minute. Check spam the first time.
3. Press the link, then **Confirm**. `NOTIFY_EMAIL` should get the new-request email.
4. mail-tester.com gives a deliverability score for a test email; aim for 9/10 or better. Do one from Zoho too.

---

## A note on the Vercel Hobby plan

Vercel's terms limit Hobby to personal, non-commercial use, and a site that collects leads for a paid product counts as commercial. Staying on Hobby until launch is your call. Pro is $20 a month per member when you move. The site has no build step and uses standard web functions, so it can also move to Cloudflare Pages or Netlify's free plans without code changes to the page.
