# Setting up compspy.com

How to put the site on **compspy.com** and send email from **mail.compspy.com**. Everything here is free apart from the domain itself.

The plan:

| What | Where |
| --- | --- |
| Website | `https://compspy.com` (and `www.compspy.com` redirects to it), on Cloudflare Pages |
| Free-check confirmations | from `CompSpy <proverka@mail.compspy.com>` |
| Reports | from `CompSpy <doklad@mail.compspy.com>` |
| Replies and contact | `hello@compspy.com`, forwarded to your own inbox by Cloudflare Email Routing |

Sending from `mail.compspy.com` instead of `compspy.com` keeps the automatic emails' reputation apart from your own email, so a spam complaint about a report never hurts the emails you write yourself.

The domain stays registered at Hostinger, and you keep paying for it there. Only the DNS (the list of records that says where the site and email live) moves to Cloudflare. That is free, and it is what lets Cloudflare Pages serve `compspy.com` itself, not only `www`.

Menu names below are as of November 2026 and may differ a little.

---

## Step 1. Add compspy.com to Cloudflare (10 minutes, then a wait)

1. Log in to dash.cloudflare.com (create a free account if needed).
2. Click **Add a domain** (or **Onboard a domain**). Type `compspy.com`. Keep **Quick scan for DNS records** on. Continue.
3. Choose the **Free** plan.
4. Cloudflare shows the records it found at Hostinger. **Delete** any `A`, `AAAA` or `CNAME` records for `compspy.com` and `www`. Those point at Hostinger's "parked domain" page and would get in the way of the site. Keep everything else for now.
5. Cloudflare shows **two nameservers**, something like `ada.ns.cloudflare.com` and `bob.ns.cloudflare.com`. Keep this tab open.

## Step 2. Point Hostinger at Cloudflare (2 minutes)

1. Log in to hPanel at hostinger.com.
2. Go to **Domains**, then click **compspy.com** (or **Manage** next to it).
3. In the left menu open **DNS / Nameservers**.
4. Click **Change nameservers**. Choose **Change nameservers** (not "Use Hostinger nameservers").
5. Delete what's there and type Cloudflare's two nameservers from Step 1, one per box. Save.
6. If Hostinger shows **DNSSEC** as enabled for the domain, turn it off. You can switch it on again later from Cloudflare.

Back in Cloudflare, click **Check nameservers**. It usually goes active within an hour, sometimes up to 24 hours. Cloudflare emails you when it does. Steps 3 to 5 need it active.

## Step 3. Put the site on Cloudflare Pages

If the Pages project doesn't exist yet:

1. Cloudflare dashboard, **Workers & Pages**, **Create**, **Pages**, **Connect to Git**. Pick the `compspy/compspy` repository.
2. Project name `compspy`. Production branch `main`. Framework preset **None**. Build command: leave empty. Build output directory: `public`. Root directory (advanced): `site`.
3. **Save and Deploy**. It gets a free address, `compspy.pages.dev`.

Then connect the domain:

4. In the Pages project open **Custom domains**, **Set up a custom domain**, type `compspy.com`, **Continue**, **Activate domain**. Cloudflare adds the DNS record itself.
5. Do the same for `www.compspy.com`.
6. To send `www` to the main address: Cloudflare dashboard, `compspy.com`, **Rules**, **Redirect Rules**, **Create rule**, use the template **Redirect from WWW to root**, deploy.

Within a few minutes `https://compspy.com` shows the site with a free certificate. The form says "not switched on yet" until Steps 4 and 6 are done.

## Step 4. Email: let Resend send from mail.compspy.com

1. Sign up at resend.com (free, no card).
2. **Domains**, **Add Domain**. Type `mail.compspy.com`. Region: **Ireland (eu-west-1)**. Add.
3. Resend lists the records to add. Because the DNS is now at Cloudflare, the easiest path is the **Auto configure** (or "Sign in to Cloudflare") button: approve it and Resend adds the records itself. Skip to point 6.
4. If you prefer to add them by hand: Cloudflare, `compspy.com`, **DNS**, **Records**, **Add record**, once per row. Copy **Name** and **Content** exactly from Resend's screen. They will look like this:

   | Type | Name | Content | Priority |
   | --- | --- | --- | --- |
   | TXT | `resend._domainkey.mail` | a long key starting `p=MIGf...` (DKIM, unique to you) | |
   | MX | `send.mail` | `feedback-smtp.eu-west-1.amazonses.com` | 10 |
   | TXT | `send.mail` | `v=spf1 include:amazonses.com ~all` | |

   Leave TTL on Auto. If Cloudflare shows a proxy (orange cloud) switch, it must be off (DNS only).
5. Add one more record yourself, the DMARC policy for the whole domain:

   | Type | Name | Content |
   | --- | --- | --- |
   | TXT | `_dmarc` | `v=DMARC1; p=none;` |

   `p=none` only reports and never blocks. After a month of clean sending you can change it to `p=quarantine`.
6. In Resend, press **Verify DNS Records**. It's usually green within minutes, at most a few hours.
7. **API Keys**, **Create API Key**, permission **Sending access**, domain `mail.compspy.com`. Copy the key now; it is shown once. Never paste it into chat or the repo.

## Step 5. Receive email at hello@compspy.com (free)

1. Cloudflare, `compspy.com`, **Email**, **Email Routing**, **Get started**.
2. Create the address `hello` and set the destination to your own inbox. Confirm the email Cloudflare sends there.
3. Let Cloudflare add its MX and TXT records when it asks. If records from Hostinger's email service came over in Step 1 (MX records pointing at `hostinger.com`, or a TXT record starting `v=spf1 include:_spf.mail.hostinger.com`), delete them unless you bought Hostinger Email.
4. Add more addresses the same way if you want them, e.g. `ross@compspy.com`.

This only receives. Replying as `hello@compspy.com` needs a mailbox (for example Hostinger Email or Zoho Mail's free plan), which would replace Email Routing. That can wait.

## Step 6. Switch the form and the reports on

**In Cloudflare Pages** (project `compspy`, **Settings**, **Variables and Secrets**, for Production):

| Name | Type | Value |
| --- | --- | --- |
| `RESEND_API_KEY` | Secret | the key from Step 4 |
| `MAIL_FROM` | Text | `CompSpy <proverka@mail.compspy.com>` |
| `MAIL_REPLY_TO` | Text | `hello@compspy.com` |
| `NOTIFY_EMAIL` | Text | your own inbox |
| `TURNSTILE_SECRET` | Secret | from Turnstile (see `site/README.md`) |

And under **Settings**, **Bindings**, add the KV namespace as `LEADS` (see `site/README.md`). When adding the Turnstile site, enter `compspy.com` as its domain.

**In GitHub** (repository **Settings**, **Secrets and variables**, **Actions**), for the daily reports:

- Secret `RESEND_API_KEY`: the same key.
- Variables `MAIL_FROM` = `CompSpy <doklad@mail.compspy.com>` and `MAIL_REPLY_TO` = `hello@compspy.com`.

Then redeploy the Pages project (**Deployments**, the latest one, **Retry deployment**) so it picks up the settings.

## Step 7. Check it works

1. Open `https://compspy.com`, fill in the form with your own details, and send it.
2. You should get the confirmation email within a minute. Check spam the first time.
3. Press the link, then **Confirm**. `NOTIFY_EMAIL` should get the new-request email.
4. At mail-tester.com you can send a test and get a deliverability score; aim for 9/10 or better.

---

## If you'd rather keep DNS at Hostinger

Possible, but `compspy.com` itself can't point at Cloudflare Pages, only `www` can.

- Site: in hPanel, **DNS / Nameservers**, **DNS records**, add `CNAME`, name `www`, target `compspy.pages.dev`. Then add `www.compspy.com` as a custom domain in Pages. Send `compspy.com` to `https://www.compspy.com` with Hostinger's **Redirects** page.
- Email: add the same four records from Step 4 in hPanel's DNS records. Hostinger's **Name** field takes the part before `compspy.com`, the same as in the table: `resend._domainkey.mail`, `send.mail` (MX, priority 10), `send.mail` (TXT) and `_dmarc`.
- Receiving at `hello@compspy.com` then needs Hostinger Email instead of Cloudflare Email Routing.
