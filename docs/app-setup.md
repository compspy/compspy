# Switching on the customer app

The app lives at **https://compspy.com/app/**. It is part of the website (`site/public/app/`), so Vercel deploys it with the site. Its background work runs on GitHub Actions (`.github/workflows/app.yml`). Everything here is free: Supabase free plan, Vercel Hobby, GitHub Actions on a public repository, Resend free plan.

Do these once, in order. Steps 1 to 4 are needed; step 5 (phone notifications) is optional and can wait.

## 1. Create the app's tables in Supabase

1. Open https://supabase.com/dashboard and pick the CompSpy project.
2. Left menu: **SQL Editor**, then **New query**.
3. Open `supabase/migrations/20261123000000_app.sql` on GitHub, press **Raw**, copy everything, paste it into the editor and press **Run**. It should say "Success". Running it again later is safe.

## 2. Logins (Supabase, Authentication)

**Where people are sent back to**

1. Left menu: **Authentication**, then **URL Configuration**.
2. **Site URL**: `https://compspy.com/app/`
3. **Redirect URLs**: press **Add URL** and add `https://compspy.com/app/**`. Save.

**Send login emails through Resend** (Supabase's own email only reaches you, the project owner, and only a few an hour)

1. In Resend (https://resend.com), **API Keys**, **Create API key**. Name it "Supabase logins", permission **Sending access**, domain `mail.compspy.com`. Copy the key (it is shown once). Don't paste it anywhere else.
2. Back in Supabase: **Authentication**, **Emails**, tab **SMTP Settings**, switch on **Enable custom SMTP** and fill in:
   - Sender email: `vhod@mail.compspy.com`
   - Sender name: `compspy`
   - Host: `smtp.resend.com`
   - Port: `465`
   - Username: `resend`
   - Password: the key from step 1
3. Save. On the same page, under **Rate limits** (or Authentication, Rate Limits), set "emails per hour" to `30`.

**Check that email confirmation is on**: Authentication, **Sign In / Providers**, **Email**: "Confirm email" switched on. Save.

**Email texts** (Authentication, Emails, tab **Templates**). The app asks for the 6-digit code, because on phones a link opens the browser instead of the app. Replace each template's subject and body:

*Confirm signup*. Subject: `Код за compspy: {{ .Token }}`
```html
<p>Здравейте,</p>
<p>Вашият код за потвърждение е <b style="font-size:20px;letter-spacing:2px">{{ .Token }}</b></p>
<p>Въведете го в compspy или просто натиснете тук: <a href="{{ .ConfirmationURL }}">потвърждавам имейла си</a>.</p>
<p>Ако не сте се регистрирали в compspy, не правете нищо.</p>
<p style="color:#4B5E66">compspy · Your code: {{ .Token }}</p>
```

*Magic Link*. Subject: `Код за вход в compspy: {{ .Token }}`
```html
<p>Здравейте,</p>
<p>Вашият код за вход е <b style="font-size:20px;letter-spacing:2px">{{ .Token }}</b></p>
<p>Или натиснете тук: <a href="{{ .ConfirmationURL }}">влизам в compspy</a>.</p>
<p>Ако не сте поискали вход, не правете нищо.</p>
<p style="color:#4B5E66">compspy · Your sign-in code: {{ .Token }}</p>
```

*Reset Password*. Subject: `Код за нова парола в compspy: {{ .Token }}`
```html
<p>Здравейте,</p>
<p>Кодът за нова парола е <b style="font-size:20px;letter-spacing:2px">{{ .Token }}</b></p>
<p>Или натиснете тук: <a href="{{ .ConfirmationURL }}">избирам нова парола</a>.</p>
<p>Ако не сте поискали нова парола, не правете нищо.</p>
<p style="color:#4B5E66">compspy · Your reset code: {{ .Token }}</p>
```

## 3. Give the app its public key (Vercel)

1. Supabase: **Project Settings** (gear icon), **API Keys**. Copy the **Publishable key** (starts with `sb_publishable_`). This key is meant to be public: it only reaches what the database rules allow.
2. Vercel: the compspy project, **Settings**, **Environment Variables**. Add `SUPABASE_PUBLISHABLE_KEY` with that value, for Production and Preview. (`SUPABASE_URL` is already there from the form.)
3. Deploy again so it takes effect: **Deployments**, the newest one, the "…" menu, **Redeploy**. (Or merge any change to `site/`.)

## 4. Check the background job (GitHub)

It uses what the free checks already have: variable `SUPABASE_URL`, secrets `SUPABASE_SECRET_KEY` and `RESEND_API_KEY`, variables `MAIL_FROM` and `MAIL_REPLY_TO`, and the Meta and Google keys if set. Nothing new to add.

To see it work: GitHub, **Actions**, **Customer app**, **Run workflow**. A run with nothing to do says "Due: 0" and stops in seconds.

## 5. Phone and computer notifications (optional)

Without this the app works the same, with email only.

1. On your computer, in the compspy folder (`C:\Users\green\compspy`), open a terminal and run:
   ```
   git pull
   npm ci
   npm run vapid
   ```
   It prints a public key and a private key. Don't paste them into chat.
2. Public key: add it in **Vercel** as environment variable `VAPID_PUBLIC_KEY`, and in **GitHub** (Settings, Secrets and variables, Actions, tab **Variables**) as variable `VAPID_PUBLIC_KEY`.
3. Private key: **GitHub** only, tab **Secrets**, as secret `VAPID_PRIVATE_KEY`.
4. Redeploy on Vercel (as in step 3).

## Try it

1. Open https://compspy.com/app/ and sign up with an email you can read.
2. Enter the code from the email, then go through the four setup steps.
3. Within about 15 minutes the overview fills in, and the first report arrives by email.

To look at accounts: Supabase, **Table Editor**: `accounts` (plan and trial), `projects` (websites), `project_rivals`, `site_changes`.

## How it works

- **Plans and limits** are in the `plans` table (Spy: 5 rivals, 200 products, daily; Spy Plus: 15 rivals, 2,000 products, twice daily, same-day alerts, nearby rival suggestions; Agency: 10 clients with 5 rivals each, white label). Change a number there and it applies at once. The database refuses anything over the limit.
- **Trial**: new accounts get 14 days on the plan they pick (Spy Plus is preselected for businesses). When it ends, tracking pauses and the app shows the plans with your email. To keep someone going by hand: `accounts`, set `status` to `active`.
- **Shared crawls**: each website is read once per round however many customers track it (06:00 Sofia time; also 14:00 if any Spy Plus customer tracks it). Only the latest structured reading and the list of changes are kept. Sites nobody tracks are deleted after 30 days, changes after about 13 months.
- **Reports**: weekly per website, emailed as PDF (in the agency's name for agencies with a brand name set), and the last 8 kept in the app.
- **Same-day alerts** (Spy Plus): after each round, new price, stock and ad changes are emailed and pushed.
- **Payments (later)**: plan changes go through `startCheckout()` in `site/public/app/js/api.js`. Today it just switches the plan during the trial. For Stripe: add `/api/billing/checkout` (returns a Stripe Checkout link), set `BILLING_ENABLED=1` in Vercel, and have the Stripe webhook call the database function `set_account_plan()` with the secret key.
