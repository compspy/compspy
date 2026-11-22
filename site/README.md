# CompSpy website

The public landing page at compspy.com: Bulgarian first, with an English toggle. Plain HTML, CSS and JavaScript with no build step. Fonts are self-hosted, so visitors' browsers never call Google. Hosted on Vercel (Hobby plan for now).

```
site/
  public/                  what gets served
    index.html             landing page
    privacy.html           privacy policy (draft: needs company details and a lawyer's review)
    confirm.html           where the confirmation email link lands
    app.js                 language toggle, sample tabs, agency calculator, free-check form
    shared/free-check.js   form validation (EIK check digit, website, phone), also used by the backend
  api/free-check.js        Vercel Function: POST /api/free-check
  api/confirm.js           Vercel Function: POST /api/confirm
  lib/free-check-handler.js, lib/confirm-handler.js   the form backend's logic
  lib/store.js             key-value storage on Upstash Redis (free plan)
  lib/mail.js              confirmation and new-request emails (Resend, free plan)
  vercel.json              output folder, security headers, www redirect
```

## Look at it locally

```sh
cd site/public && python3 -m http.server 8000
```

Open http://localhost:8000. The form validates, then says it isn't switched on yet, because there's no backend locally. Tests for the validation and the backend run with the rest: `npm test`.

## Hosting and switching the form on

Everything, in order, is in [docs/domain-setup.md](../docs/domain-setup.md): the Vercel project (root directory `site`), compspy.com DNS at Hostinger, Upstash storage, Turnstile, Resend and its DNS records, and the settings to add.

Until storage, Turnstile and email are all set, the form answers "not switched on yet" and stores nothing.

## What happens when someone sends the form

1. The backend checks every field again (EIK check digit, a real domain, phone, required consent) and verifies Turnstile. A hidden field catches simple bots.
2. It refuses a second free check for the same company (first 9 digits of the EIK, so branches count) or the same website. The check and the write happen in one step, so two requests at once can't both get through.
3. It keeps the request for 48 hours as `unconfirmed` and emails a confirmation link (Bulgarian or English, as the visitor chose). If the email fails, nothing is kept, so they can try again.
4. The link opens `confirm.html`. Its button (not the link itself, so email scanners can't confirm for someone) calls `/api/confirm`, which marks the request `confirmed`, keeps it and the "one free check" markers for good, and emails `NOTIFY_EMAIL`.
5. Unconfirmed requests disappear on their own after 48 hours, so nobody can block another company's free check by typing its EIK.
6. Add the confirmed shop to `watch.json` with its `email`, and the daily run on GitHub Actions sends the snapshot (see the main README).

To read requests: Vercel project, Storage, the Upstash database, **Open in Upstash**, **Data Browser**, keys starting `lead:`.

## Not done yet

- Company details in the privacy policy, and a legal review.
- Unsubscribe link and list for the marketing opt-in. Only needed once marketing emails start; the choice is already stored with each request.
- Queuing the free snapshot automatically after confirmation. For now you add confirmed shops to `watch.json` by hand.
