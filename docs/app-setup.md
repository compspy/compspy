# Switching on the customer app

The app lives at **https://compspy.com/app/**. It is part of the website (`site/public/app/`), so Vercel deploys it with the site. Its background work runs on GitHub Actions (`.github/workflows/app.yml`). Everything here is free: Supabase free plan, Vercel Hobby, GitHub Actions on a public repository, Resend free plan.

Do these once, in order. Steps 1 to 4 switch the app on; step 5 switches on payments; step 6 (phone notifications) is optional and can wait; step 7 makes the background job run on time.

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

**Email texts** (Authentication, Emails, tab **Templates**). The app asks for the 6-digit code, because on phones a link opens the browser instead of the app. Replace each template's subject and body (the first line of each body puts the CompSpy logo on top):

*Confirm signup*. Subject: `Код за compspy: {{ .Token }}`
```html
<p style="margin:0 0 20px"><a href="https://compspy.com/"><img src="https://compspy.com/email/logo.png" width="150" height="31" alt="CompSpy" style="display:block;border:0;height:31px;width:150px"></a></p>
<p>Здравейте,</p>
<p>Вашият код за потвърждение е <b style="font-size:20px;letter-spacing:2px">{{ .Token }}</b></p>
<p>Въведете го в compspy или просто натиснете тук: <a href="{{ .ConfirmationURL }}">потвърждавам имейла си</a>.</p>
<p>Ако не сте се регистрирали в compspy, не правете нищо.</p>
<p style="color:#4B5E66">compspy · Your code: {{ .Token }}</p>
```

*Magic Link*. Subject: `Код за вход в compspy: {{ .Token }}`
```html
<p style="margin:0 0 20px"><a href="https://compspy.com/"><img src="https://compspy.com/email/logo.png" width="150" height="31" alt="CompSpy" style="display:block;border:0;height:31px;width:150px"></a></p>
<p>Здравейте,</p>
<p>Вашият код за вход е <b style="font-size:20px;letter-spacing:2px">{{ .Token }}</b></p>
<p>Или натиснете тук: <a href="{{ .ConfirmationURL }}">влизам в compspy</a>.</p>
<p>Ако не сте поискали вход, не правете нищо.</p>
<p style="color:#4B5E66">compspy · Your sign-in code: {{ .Token }}</p>
```

*Reset Password*. Subject: `Код за нова парола в compspy: {{ .Token }}`
```html
<p style="margin:0 0 20px"><a href="https://compspy.com/"><img src="https://compspy.com/email/logo.png" width="150" height="31" alt="CompSpy" style="display:block;border:0;height:31px;width:150px"></a></p>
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

## 5. Payments with Stripe

Stripe charges per payment only (no monthly fee). Do it first in **test mode**, try a payment with a test card, then repeat with the live keys.

1. Create an account at https://dashboard.stripe.com/register (country Bulgaria, currency EUR). For live payments Stripe asks for the company details (MJ Finance ЕООД, EIK 209018603) and a bank account; test mode works right away.
2. In Stripe, make sure **Test mode** is on (switch at the top). Go to **Developers**, **API keys** and reveal the **Secret key** (`sk_test_...`).
3. On your computer, in the compspy folder, open `.env` in Notepad and add a line `STRIPE_SECRET_KEY=` followed by that key. Save. (`.env` never leaves your computer.)
4. In a terminal in the same folder run:
   ```
   git pull
   npm ci
   npm run stripe:setup
   ```
   It creates the six plans (Spy, Spy Plus, Agency and CompSpy AI Basic, Plus and Agency) with monthly and yearly prices, the customer portal and the webhook. At the end it prints a **webhook signing secret** (`whsec_...`) once.
5. Vercel, compspy project, **Settings**, **Environment Variables**, add (for Production and Preview):
   - `STRIPE_SECRET_KEY`: the same secret key
   - `STRIPE_WEBHOOK_SECRET`: the `whsec_...` value
   - `SUPABASE_SECRET_KEY` is already there from the form.
   Then **Redeploy**.
6. Try it: in the app go to **План**, choose a plan, and pay with card `4242 4242 4242 4242`, any future date, any CVC. Back in the app the plan shows as active within seconds.
7. When it works: switch Stripe to **live**, and repeat steps 2 to 5 with the live secret key (`sk_live_...`) and the new `whsec_...` it prints. Replace the two Vercel values.

Not switched on, to stay free: Stripe Tax (it charges per transaction). Ask your accountant how VAT should show on invoices; prices are entered as €39, €89, €299, €19, €29 and €99.

## 6. Phone and computer notifications (optional)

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

## 7. Run the background job every 15 minutes (recommended)

GitHub's free scheduler often starts the job only about once an hour. With this, Supabase starts it every 15 minutes, and within a minute when someone adds rivals, so new customers see results quickly. It's free.

1. GitHub: your profile picture, **Settings**, **Developer settings**, **Personal access tokens**, **Fine-grained tokens**, **Generate new token**.
   - Name: `compspy Supabase`
   - Expiration: the longest offered (put a reminder in your calendar to renew it)
   - Resource owner: `compspy`. Repository access: **Only select repositories**, `compspy/compspy`
   - Permissions, **Repository permissions**, **Actions**: **Read and write**. Nothing else.
   - **Generate token** and copy it (shown once). Don't paste it into chat.
2. Supabase, **SQL Editor**, **New query**. Paste this, put the token between the first pair of quotes, and press **Run**:
   ```sql
   select vault.create_secret('PASTE_TOKEN_HERE', 'github_dispatch_token');
   ```
3. Supabase, **SQL Editor**, **New query**: open `supabase/migrations/20261124000000_app_kick.sql` on GitHub, press **Raw**, copy everything, paste and **Run**.

To check: GitHub, **Actions**, **Customer app**. New runs now appear every 15 minutes, marked "workflow_dispatch". To replace an expired token: `select vault.update_secret((select id from vault.secrets where name = 'github_dispatch_token'), 'NEW_TOKEN');`

## Try it

1. Open https://compspy.com/app/ and sign up with an email you can read.
2. Enter the code from the email, then go through the four setup steps.
3. Within about 15 minutes the overview fills in, and the first report arrives by email.

To look at accounts: Supabase, **Table Editor**: `accounts` (plan and trial), `projects` (websites), `project_rivals`, `site_changes`.

## How it works

- **Plans and limits** are in the `plans` table (Spy: 5 rivals, 200 products, daily; Spy Plus: 15 rivals, 2,000 products, twice daily, same-day alerts, nearby rival suggestions; Agency: 10 clients with 5 rivals each, white label; CompSpy AI Basic, Plus and Agency: AI visibility only, 3, 5 and 3 rivals, the agency one for 10 clients with its logo). Change a number there and it applies at once. The database refuses anything over the limit.
- **Trial**: new accounts get 14 days on the plan they pick (Spy Plus is preselected for businesses), no card needed. Subscribing during the trial keeps the remaining days: the card is charged when they end. When a trial ends unpaid, tracking pauses and the app shows "Choose a plan". To keep someone going by hand: `accounts`, set `status` to `active`.
- **Shared crawls**: each website is read once per round however many customers track it (06:00 Sofia time; also 14:00 if any Spy Plus customer tracks it). Only the latest structured reading and the list of changes are kept. Sites nobody tracks are deleted after 30 days, changes after about 13 months.
- **Reports**: weekly per website, emailed as PDF (in the agency's name for agencies with a brand name set), and the last 8 kept in the app.
- **Same-day alerts** (Spy Plus): after each round, new price, stock and ad changes are emailed and pushed.
- **Payments**: choosing a plan opens Stripe Checkout (`/api/billing/checkout`); paying customers change plan, card, invoices or cancel in Stripe's portal (`/api/billing/portal`); Stripe's webhook (`/api/billing/webhook`) sets plan and status in Supabase through `set_account_plan()`. A failed payment keeps tracking on while Stripe retries; a cancelled subscription pauses it at the end of the paid period. Logic: `site/lib/billing.js`. Without `STRIPE_SECRET_KEY` in Vercel, plans can be swapped freely during the trial instead.
