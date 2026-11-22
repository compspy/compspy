# CompSpy website

The public landing page: Bulgarian first, with an English toggle. Plain HTML, CSS and JavaScript with no build step. Fonts are self-hosted, so visitors' browsers never call Google.

```
site/
  public/                  what gets served
    index.html             landing page
    privacy.html           privacy policy (draft: needs company details and a lawyer's review)
    app.js                 language toggle, sample tabs, agency calculator, free-check form
    shared/free-check.js   form validation (EIK check digit, website, phone), also used by the function
    _headers               security headers for Cloudflare Pages
  functions/api/free-check.js   the form's backend (Cloudflare Pages Function)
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

All free on Cloudflare's plan. Until both steps are done the form answers "not switched on yet" and stores nothing.

1. Turnstile (bot check): Cloudflare dashboard, Turnstile, add the site. Put the **site key** (public) in `public/index.html`, in `<meta name="turnstile-sitekey" content="">`. Put the **secret key** in the Pages project, Settings, Variables and Secrets, as `TURNSTILE_SECRET` (type Secret). Never commit the secret.
2. Storage: Workers & Pages, KV, create a namespace (e.g. `compspy-leads`). In the Pages project, Settings, Bindings, add a KV binding named `LEADS` pointing to it.

What the function does: checks every field again (EIK check digit, a real domain, phone, required consent), verifies Turnstile, refuses a second free check for the same company (first 9 digits of the EIK, so branches count) or the same website, and stores the request as `lead:<id>` with status `unconfirmed`, the marketing choice, the consent text version and the date. A hidden field catches simple bots.

To read requests: Workers & Pages, KV, the namespace, or `npx wrangler kv key list --binding LEADS`.

## Not done yet

- **Confirmation email.** Needs an email sending service. Nothing is sent today, and the success message only says the request is in.
- Company details and contact email in the privacy policy, and a legal review.
- Unsubscribe handling for the marketing opt-in (comes with the email service).
