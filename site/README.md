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
  lib/store.js             form storage on Supabase (free plan); table in supabase/migrations/
  lib/mail.js              confirmation and new-request emails (Resend, free plan)
  vercel.json              output folder, security headers, www redirect
```

## Look at it locally

```sh
cd site/public && python3 -m http.server 8000
```

Open http://localhost:8000. The form validates, then says it isn't switched on yet, because there's no backend locally. Tests for the validation and the backend run with the rest: `npm test`.

## Hosting and switching the form on

Everything, in order, is in [docs/domain-setup.md](../docs/domain-setup.md): the Vercel project (root directory `site`), compspy.com DNS at Hostinger, Supabase storage, Turnstile, Resend and its DNS records, and the settings to add.

Until storage, Turnstile and email are all set, the form answers "not switched on yet" and stores nothing.

## What happens when someone sends the form

1. The backend checks every field again (EIK check digit, a real domain, phone, required consent) and verifies Turnstile. A hidden field catches simple bots.
2. It refuses a second free check for the same company (first 9 digits of the EIK, so branches count) or the same website. The database checks and writes in one step (unique constraints on the `leads` table), so two requests at once can't both get through.
3. It keeps the request for 48 hours as `unconfirmed` and emails a confirmation link (Bulgarian or English, as the visitor chose). Only a hash of the link's token is stored. If the email fails, nothing is kept, so they can try again.
4. The link opens `confirm.html`. Its button (not the link itself, so email scanners can't confirm for someone) calls `/api/confirm`, which marks the request `confirmed` and keeps it for good (so the company stays used), and emails `NOTIFY_EMAIL`.
5. Unconfirmed requests are deleted after 48 hours (an hourly job in Supabase, and again whenever the same company or site tries again), so nobody can block another company's free check by typing its EIK.
6. Within 15 minutes `.github/workflows/free-checks.yml` picks it up, runs the snapshot for the site and the 1 to 3 rivals from the form, emails the PDF from `doklad@mail.compspy.com` and sets `snapshot_sent_at` (`src/free-checks.ts`). A failure is retried twice; after that `NOTIFY_EMAIL` is told.

To read requests: Supabase, **Table Editor**, `leads`.

## Not done yet

- Company details in the privacy policy, and a legal review.
- Unsubscribe link and list for the marketing opt-in. Only needed once marketing emails start; the choice is already stored with each request.

## English page and search engines
- The English page at `/en/` is built from `public/index.html` by `scripts/site-en.mjs`. After editing `index.html`, run `npm run site:en` and commit both files; a test fails if they differ.
- Each page loads files from the site root (`/styles.css`, not `styles.css`), so the copy in `/en/` finds them.
- `public/sitemap.xml` lists both language pages; `public/og-bg.png` and `og-en.png` are the link previews; structured data is in the `<head>` of `index.html`.
