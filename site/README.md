# CompSpy website

The public landing page: Bulgarian first, with an English toggle. Plain HTML, CSS and JavaScript with no build step. Fonts are self-hosted, so visitors' browsers never call Google.

```
site/
  public/                  what gets served
    index.html             landing page
    privacy.html           privacy policy (draft: needs company details and a lawyer's review)
    confirm.html           where the confirmation email link lands
    app.js                 language toggle, sample tabs, agency calculator, free-check form
    shared/free-check.js   form validation (EIK check digit, website, phone), also used by the function
    _headers               security headers for Cloudflare Pages
  functions/api/free-check.js   the form's backend (Cloudflare Pages Function)
  functions/api/confirm.js      confirms a request from the email link
  lib/mail.js                   confirmation and new-request emails (Resend)
```

## Look at it locally

```sh
cd site/public && python3 -m http.server 8000
```

Open http://localhost:8000. The form validates, then says it isn't switched on yet, because there's no backend locally. Tests for the validation and the function run with the rest: `npm test`.

## Hosting (free)

Cloudflare Pages, free plan. It serves the page and runs `functions/` on the same site, so the form needs no other server.

1. Cloudflare dashboard, Workers & Pages, Create, Pages, connect this GitHub repo.
2. Build settings: framework preset None, build command empty, build output directory `public`, root directory `site`.
3. It deploys to a free `*.pages.dev` address. Adding a real domain is a separate step.

GitHub Pages would also work for the page alone, but the form would stay switched off there.

## Switching the form on

For compspy.com, follow [docs/domain-setup.md](../docs/domain-setup.md): it covers Hostinger, Cloudflare, Resend DNS records and these settings in order. The steps below are the generic version.

All on free plans. Until every step is done the form answers "not switched on yet" and stores nothing.

**0. A domain (needed first, the only thing that costs money).** Email can only go out from a domain you own and have verified, and the site will want one anyway. A `.bg` costs roughly €20-30 a year, a `.com` roughly €10-15. Easiest is to buy it at Cloudflare Registrar (at cost) or move its DNS to Cloudflare, so the Pages site and the email records live in one place. Without a domain, Resend only lets you send test emails to your own Resend login address.

1. **Turnstile (bot check):** Cloudflare dashboard, Turnstile, add the site. Put the **site key** (public) in `public/index.html`, in `<meta name="turnstile-sitekey" content="">`. Put the **secret key** in the Pages project, Settings, Variables and Secrets, as `TURNSTILE_SECRET` (type Secret).
2. **Storage:** Workers & Pages, KV, create a namespace (e.g. `compspy-leads`). In the Pages project, Settings, Bindings, add a KV binding named `LEADS` pointing to it.
3. **Email (Resend, free: 3,000 emails a month, 100 a day, no card):**
   1. Sign up at resend.com.
   2. Domains, Add Domain. Use `mail.compspy.com` (keeps your main domain's email reputation separate) and choose the **EU (Ireland)** region.
   3. Resend shows the DNS records to add. Copy them exactly from that screen into your DNS (Cloudflare: DNS, Records; Resend can also add them for you if the domain is on Cloudflare). They are:
      - **DKIM:** a TXT record named `resend._domainkey` (on your subdomain) with a long public key.
      - **SPF:** a TXT record on `send.` plus your subdomain, value like `v=spf1 include:amazonses.com ~all`.
      - **Bounces:** an MX record on the same `send.` name pointing to Resend's feedback server.
      - **DMARC (recommended, add yourself):** a TXT record named `_dmarc` on your main domain, value `v=DMARC1; p=none;` to start.
   4. Press Verify. It usually takes minutes, up to a few hours.
   5. API Keys, Create API Key with "Sending access" only. In the Pages project add it as secret `RESEND_API_KEY`.
   6. In the Pages project add variables `MAIL_FROM` (`CompSpy <proverka@mail.compspy.com>`), and optionally `MAIL_REPLY_TO` (where replies go) and `NOTIFY_EMAIL` (you get an email for each confirmed request).
   7. For emailed reports, add the same `RESEND_API_KEY` as a GitHub repository secret and `MAIL_FROM` (and optional `MAIL_REPLY_TO`) as repository variables (Settings, Secrets and variables, Actions).

Never commit any of the secrets.

### What happens when someone sends the form

1. The function checks every field again (EIK check digit, a real domain, phone, required consent), verifies Turnstile and refuses a second free check for the same company (first 9 digits of the EIK, so branches count) or the same website. A hidden field catches simple bots.
2. It keeps the request for 48 hours as `unconfirmed` and emails a confirmation link (Bulgarian or English, as the visitor chose). If the email fails, nothing is kept, so they can try again.
3. The link opens `confirm.html`. Its button (not the link itself, so email scanners can't confirm for someone) calls `/api/confirm`, which marks the request `confirmed`, keeps it and the "one free check" markers for good, and emails `NOTIFY_EMAIL`.
4. Unconfirmed requests disappear on their own after 48 hours, so nobody can block another company's free check by typing its EIK.
5. Add the confirmed shop to `watch.json` with its `email`, and the daily run sends the snapshot (see the main README).

To read requests: Workers & Pages, KV, the namespace, or `npx wrangler kv key list --binding LEADS`.

## Not done yet

- Company details and contact email in the privacy policy, and a legal review.
- Unsubscribe link and list for the marketing opt-in. Only needed once marketing emails start; the choice is already stored with each request.
- Queuing the free snapshot automatically after confirmation. For now you add confirmed shops to `watch.json` by hand.
