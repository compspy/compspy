-- CompSpy customer app: accounts, plans, tracked sites and rivals, shared crawl results, reports, push alerts.
-- Run once in Supabase after the earlier files: SQL Editor, New query, paste this file, Run. Safe to run again.
--
-- Who can do what:
--   * Signed-in customers (role "authenticated") reach only their own account's rows, through the policies below.
--     They can't change their plan, status or billing fields; only choose_plan() (before billing) and the
--     server (service_role, used by the GitHub Actions job and later the Stripe webhook) can.
--   * Crawl results are shared: each site is stored once (sites) with a log of its changes (site_changes),
--     however many customers track it. Customers can read the changes of sites they track, never the raw crawl.
--   * The public (anon) key can read the plan list and nothing else.

-- ---------- Plans ----------
-- Limits live in a table so they can be changed in Table Editor without new code.
create table if not exists public.plans (
  id                  text primary key,
  name                text not null,
  sort                integer not null default 0,
  -- Own websites (businesses: 1; agencies: one per client).
  max_projects        integer not null,
  max_rivals          integer not null,
  -- Most products read per website.
  max_products        integer not null,
  -- 1 = every morning, 2 = morning and afternoon.
  crawls_per_day      integer not null check (crawls_per_day in (1, 2)),
  same_day_alerts     boolean not null default false,
  rival_suggestions   boolean not null default false,
  white_label         boolean not null default false,
  price_month_eur     integer not null,
  price_year_eur      integer not null
);

insert into public.plans (id, name, sort, max_projects, max_rivals, max_products, crawls_per_day, same_day_alerts, rival_suggestions, white_label, price_month_eur, price_year_eur) values
  ('spy',      'Spy',      1, 1,  5,  200,  1, false, false, false, 49,  490),
  ('spy_plus', 'Spy Plus', 2, 1,  15, 2000, 2, true,  true,  false, 99,  990),
  ('agency',   'Agency',   3, 10, 5,  2000, 1, false, false, true,  299, 2990)
on conflict (id) do nothing;

alter table public.plans enable row level security;
revoke all on public.plans from anon, authenticated;
grant select on public.plans to anon, authenticated;
drop policy if exists plans_read on public.plans;
create policy plans_read on public.plans for select to anon, authenticated using (true);

-- ---------- Accounts ----------
create table if not exists public.accounts (
  id                      uuid primary key default gen_random_uuid(),
  created_at              timestamptz not null default now(),
  name                    text not null check (length(name) between 1 and 120),
  kind                    text not null check (kind in ('business', 'agency')),
  plan                    text not null default 'spy' references public.plans (id),
  billing_period          text not null default 'month' check (billing_period in ('month', 'year')),
  -- trialing until trial_ends_at; then active (paid), past_due (payment failed, still served) or canceled.
  status                  text not null default 'trialing' check (status in ('trialing', 'active', 'past_due', 'canceled')),
  trial_ends_at           timestamptz default now() + interval '14 days',
  -- For billing later (Stripe). Set only by the server.
  billing_provider        text,
  billing_customer_id     text,
  billing_subscription_id text,
  current_period_end      timestamptz,
  eik                     text check (eik is null or eik ~ '^[0-9]{9}([0-9]{4})?$'),
  -- Agencies: name, logoUrl (small data: URL), ink, accent, footer. Used on reports and their emails.
  branding                jsonb not null default '{}'::jsonb check (pg_column_size(branding) < 120000),
  -- The free check this customer came from, if any.
  lead_id                 uuid references public.leads (id) on delete set null
);

create table if not exists public.account_members (
  account_id  uuid not null references public.accounts (id) on delete cascade,
  user_id     uuid not null references auth.users (id) on delete cascade,
  role        text not null default 'owner' check (role in ('owner', 'member')),
  created_at  timestamptz not null default now(),
  primary key (account_id, user_id)
);
create index if not exists account_members_user on public.account_members (user_id);

create table if not exists public.profiles (
  user_id     uuid primary key references auth.users (id) on delete cascade,
  created_at  timestamptz not null default now(),
  lang        text not null default 'bg' check (lang in ('bg', 'en')),
  -- In-app tips the person has closed, by id.
  tips_seen   text[] not null default '{}',
  -- Getting-started steps the person ticked off by hand (the rest are worked out from their data).
  steps_done  text[] not null default '{}'
);

-- ---------- Tracked websites ----------
create or replace function public.valid_host(h text) returns boolean language sql immutable as $$
  select h is not null and length(h) <= 253
     and h ~ '^[a-z0-9]([a-z0-9-]*[a-z0-9])?(\.[a-z0-9]([a-z0-9-]*[a-z0-9])?)+(:[0-9]{1,5})?$'
     and h !~ '^www\.'
$$;

create or replace function public.valid_emails(e text[]) returns boolean language sql immutable as $$
  select coalesce(array_length(e, 1), 0) <= 5
     and not exists (select 1 from unnest(e) x where x !~ '^[^@\s]+@[^@\s]+\.[^@\s]+$' or length(x) > 254)
$$;

-- One of the customer's own websites (an agency has one per client).
create table if not exists public.projects (
  id               uuid primary key default gen_random_uuid(),
  account_id       uuid not null references public.accounts (id) on delete cascade,
  created_at       timestamptz not null default now(),
  site             text not null check (public.valid_host(site)),
  name             text check (name is null or length(name) <= 120),
  -- Helps find the business on Google Maps.
  city             text check (city is null or length(city) <= 60),
  -- Agencies: the client's name, shown on the report.
  prepared_for     text check (prepared_for is null or length(prepared_for) <= 120),
  -- Who gets the weekly report. Empty means the account owner.
  report_emails    text[] not null default '{}' check (public.valid_emails(report_emails)),
  -- Set by the server.
  last_report_at   timestamptz,
  reported_rivals  text[] not null default '{}',
  last_alert_at    timestamptz,
  -- What the dashboard shows: facts, price matches, suggested actions, rival suggestions.
  summary          jsonb,
  summary_at       timestamptz,
  unique (account_id, site)
);

create table if not exists public.project_rivals (
  project_id  uuid not null references public.projects (id) on delete cascade,
  host        text not null check (public.valid_host(host)),
  added_at    timestamptz not null default now(),
  primary key (project_id, host)
);
create index if not exists project_rivals_host on public.project_rivals (host);

-- ---------- Shared crawl results ----------
-- One row per website, whoever tracks it. latest is the last crawl in structured form (products, prices,
-- promos, ads, review IDs and stars; no page copies, no review texts), needed to find the next changes.
create table if not exists public.sites (
  host        text primary key,
  first_seen  timestamptz not null default now(),
  crawled_at  timestamptz,
  ok          boolean,
  error       text,
  latest      jsonb
);

create table if not exists public.site_changes (
  id    bigint generated always as identity primary key,
  host  text not null,
  at    timestamptz not null,
  kind  text not null,
  data  jsonb not null
);
create index if not exists site_changes_host_at on public.site_changes (host, at desc);

-- The last few reports of each project, as sent.
create table if not exists public.reports (
  id          uuid primary key default gen_random_uuid(),
  project_id  uuid not null references public.projects (id) on delete cascade,
  created_at  timestamptz not null default now(),
  changes     integer not null default 0,
  html        text not null
);
create index if not exists reports_project on public.reports (project_id, created_at desc);

-- ---------- Push alerts ----------
create table if not exists public.push_subscriptions (
  id          uuid primary key default gen_random_uuid(),
  user_id     uuid not null default auth.uid() references auth.users (id) on delete cascade,
  created_at  timestamptz not null default now(),
  endpoint    text not null unique check (endpoint ~ '^https://' and length(endpoint) < 1000),
  p256dh      text not null check (length(p256dh) < 200),
  auth        text not null check (length(auth) < 100)
);

-- ---------- Helpers for the policies ----------
create or replace function public.my_account_ids() returns setof uuid
language sql stable security definer set search_path = public as $$
  select account_id from account_members where user_id = auth.uid()
$$;

create or replace function public.my_owned_account_ids() returns setof uuid
language sql stable security definer set search_path = public as $$
  select account_id from account_members where user_id = auth.uid() and role = 'owner'
$$;

-- Every website the signed-in person's accounts track, as their own or as a rival.
create or replace function public.my_hosts() returns setof text
language sql stable security definer set search_path = public as $$
  select p.site from projects p where p.account_id in (select my_account_ids())
  union
  select r.host from project_rivals r join projects p on p.id = r.project_id where p.account_id in (select my_account_ids())
$$;

create or replace function public.account_active(a public.accounts) returns boolean language sql stable as $$
  select a.status in ('active', 'past_due') or (a.status = 'trialing' and a.trial_ends_at > now())
$$;

-- ---------- Row level security ----------
alter table public.accounts enable row level security;
alter table public.account_members enable row level security;
alter table public.profiles enable row level security;
alter table public.projects enable row level security;
alter table public.project_rivals enable row level security;
alter table public.sites enable row level security;
alter table public.site_changes enable row level security;
alter table public.reports enable row level security;
alter table public.push_subscriptions enable row level security;

revoke all on public.accounts, public.account_members, public.profiles, public.projects, public.project_rivals,
  public.sites, public.site_changes, public.reports, public.push_subscriptions from anon, authenticated;

grant select on public.accounts to authenticated;
grant update (name, branding, eik) on public.accounts to authenticated;
drop policy if exists accounts_read on public.accounts;
create policy accounts_read on public.accounts for select to authenticated using (id in (select public.my_account_ids()));
drop policy if exists accounts_owner_update on public.accounts;
create policy accounts_owner_update on public.accounts for update to authenticated
  using (id in (select public.my_owned_account_ids())) with check (id in (select public.my_owned_account_ids()));

grant select on public.account_members to authenticated;
drop policy if exists members_read on public.account_members;
create policy members_read on public.account_members for select to authenticated using (account_id in (select public.my_account_ids()));

grant select, insert on public.profiles to authenticated;
grant update (lang, tips_seen, steps_done) on public.profiles to authenticated;
drop policy if exists profiles_own on public.profiles;
create policy profiles_own on public.profiles for all to authenticated using (user_id = auth.uid()) with check (user_id = auth.uid());

grant select, delete on public.projects to authenticated;
grant insert (account_id, site, name, city, prepared_for, report_emails) on public.projects to authenticated;
grant update (name, city, prepared_for, report_emails) on public.projects to authenticated;
drop policy if exists projects_member on public.projects;
create policy projects_member on public.projects for all to authenticated
  using (account_id in (select public.my_account_ids())) with check (account_id in (select public.my_account_ids()));

grant select, delete on public.project_rivals to authenticated;
grant insert (project_id, host) on public.project_rivals to authenticated;
drop policy if exists rivals_member on public.project_rivals;
create policy rivals_member on public.project_rivals for all to authenticated
  using (project_id in (select id from public.projects where account_id in (select public.my_account_ids())))
  with check (project_id in (select id from public.projects where account_id in (select public.my_account_ids())));

-- Customers see whether and when a tracked site was read, never the stored crawl itself.
grant select (host, first_seen, crawled_at, ok, error) on public.sites to authenticated;
drop policy if exists sites_tracked on public.sites;
create policy sites_tracked on public.sites for select to authenticated using (host in (select public.my_hosts()));

grant select on public.site_changes to authenticated;
drop policy if exists changes_tracked on public.site_changes;
create policy changes_tracked on public.site_changes for select to authenticated using (host in (select public.my_hosts()));

grant select on public.reports to authenticated;
drop policy if exists reports_member on public.reports;
create policy reports_member on public.reports for select to authenticated
  using (project_id in (select id from public.projects where account_id in (select public.my_account_ids())));

grant select, delete on public.push_subscriptions to authenticated;
grant insert (endpoint, p256dh, auth) on public.push_subscriptions to authenticated;
drop policy if exists push_own on public.push_subscriptions;
create policy push_own on public.push_subscriptions for all to authenticated using (user_id = auth.uid()) with check (user_id = auth.uid());

-- ---------- Plan limits, checked by the database ----------
create or replace function public.check_project_limit() returns trigger
language plpgsql security definer set search_path = public as $$
declare
  acc accounts;
  lim integer;
  n integer;
begin
  -- Lock the account so two inserts at once can't both slip under the limit.
  select * into acc from accounts where id = new.account_id for update;
  select max_projects into lim from plans where id = acc.plan;
  select count(*) into n from projects where account_id = new.account_id;
  if n >= lim then
    raise exception 'plan_limit_projects' using hint = lim::text;
  end if;
  new.site := lower(new.site);
  return new;
end;
$$;
drop trigger if exists projects_limit on public.projects;
create trigger projects_limit before insert on public.projects for each row execute function public.check_project_limit();

create or replace function public.check_rival_limit() returns trigger
language plpgsql security definer set search_path = public as $$
declare
  proj projects;
  lim integer;
  n integer;
begin
  select * into proj from projects where id = new.project_id for update;
  new.host := lower(new.host);
  if new.host = proj.site then
    raise exception 'rival_is_own_site';
  end if;
  select p.max_rivals into lim from accounts a join plans p on p.id = a.plan where a.id = proj.account_id;
  select count(*) into n from project_rivals where project_id = new.project_id;
  if n >= lim then
    raise exception 'plan_limit_rivals' using hint = lim::text;
  end if;
  return new;
end;
$$;
drop trigger if exists rivals_limit on public.project_rivals;
create trigger rivals_limit before insert on public.project_rivals for each row execute function public.check_rival_limit();

-- ---------- What the app calls ----------
-- Creates the signed-in person's account (one each for now) and makes them its owner.
create or replace function public.create_account(account_name text, account_kind text, plan_id text, period text, lang text, eik text default null)
returns uuid
language plpgsql security definer set search_path = public as $$
declare
  uid uuid := auth.uid();
  new_id uuid;
  user_email text;
  lead uuid;
begin
  if uid is null then raise exception 'not_signed_in'; end if;
  if exists (select 1 from account_members where user_id = uid) then raise exception 'account_exists'; end if;
  if account_kind = 'agency' and plan_id <> 'agency' then plan_id := 'agency'; end if;
  if account_kind = 'business' and plan_id = 'agency' then plan_id := 'spy'; end if;

  select email into user_email from auth.users where id = uid and email_confirmed_at is not null;
  select id into lead from leads where status = 'confirmed' and lower(email) = lower(user_email) and customer_id is null
   order by confirmed_at desc limit 1;

  insert into accounts (name, kind, plan, billing_period, eik, lead_id)
  values (account_name, account_kind, plan_id, coalesce(period, 'month'), nullif(eik, ''), lead)
  returning id into new_id;
  insert into account_members (account_id, user_id, role) values (new_id, uid, 'owner');
  insert into profiles (user_id, lang) values (uid, coalesce(lang, 'bg'))
    on conflict (user_id) do update set lang = excluded.lang;
  if lead is not null then update leads set customer_id = new_id where id = lead; end if;
  return new_id;
end;
$$;

-- The free check this person asked for on the website (same confirmed email), to fill in the setup.
create or replace function public.my_free_check()
returns jsonb
language sql stable security definer set search_path = public as $$
  select jsonb_build_object('kind', l.kind, 'company', l.company, 'eik', l.eik, 'site', l.site, 'rivals', to_jsonb(l.rivals), 'lang', l.lang)
    from leads l join auth.users u on lower(u.email) = lower(l.email) and u.email_confirmed_at is not null
   where u.id = auth.uid() and l.status = 'confirmed'
   order by l.confirmed_at desc limit 1
$$;

-- Choosing a plan before billing exists: allowed while trialing. Refuses a plan the current setup doesn't fit in.
-- When payments arrive, the app sends people to checkout instead, and the billing webhook calls set_account_plan().
create or replace function public.choose_plan(plan_id text, period text)
returns jsonb
language plpgsql security definer set search_path = public as $$
declare
  acc accounts;
  p plans;
  too_many_projects boolean;
  too_many_rivals boolean;
begin
  select * into acc from accounts where id in (select my_owned_account_ids()) limit 1 for update;
  if acc.id is null then raise exception 'not_owner'; end if;
  select * into p from plans where id = plan_id;
  if p.id is null or period not in ('month', 'year') then raise exception 'bad_plan'; end if;
  if (acc.kind = 'agency') <> (plan_id = 'agency') then return jsonb_build_object('ok', false, 'reason', 'wrong_kind'); end if;
  if acc.status <> 'trialing' then return jsonb_build_object('ok', false, 'reason', 'billing'); end if;
  select count(*) > p.max_projects into too_many_projects from projects where account_id = acc.id;
  select exists (select 1 from project_rivals r join projects j on j.id = r.project_id where j.account_id = acc.id
                  group by r.project_id having count(*) > p.max_rivals) into too_many_rivals;
  if too_many_projects then return jsonb_build_object('ok', false, 'reason', 'too_many_projects', 'limit', p.max_projects); end if;
  if too_many_rivals then return jsonb_build_object('ok', false, 'reason', 'too_many_rivals', 'limit', p.max_rivals); end if;
  update accounts set plan = plan_id, billing_period = period where id = acc.id;
  return jsonb_build_object('ok', true);
end;
$$;

-- Deletes the person's account, everything in it, and their login. Members who don't own it just leave.
create or replace function public.delete_my_account()
returns void
language plpgsql security definer set search_path = public as $$
declare uid uuid := auth.uid();
begin
  if uid is null then raise exception 'not_signed_in'; end if;
  delete from accounts where id in (select account_id from account_members where user_id = uid and role = 'owner');
  delete from auth.users where id = uid;
end;
$$;

revoke execute on function public.create_account(text, text, text, text, text, text) from public, anon;
revoke execute on function public.my_free_check() from public, anon;
revoke execute on function public.choose_plan(text, text) from public, anon;
revoke execute on function public.delete_my_account() from public, anon;
grant execute on function public.create_account(text, text, text, text, text, text) to authenticated;
grant execute on function public.my_free_check() to authenticated;
grant execute on function public.choose_plan(text, text) to authenticated;
grant execute on function public.delete_my_account() to authenticated;

-- ---------- What the server calls (service_role only) ----------
-- Billing hook: the payment provider's webhook sets the plan and status here.
create or replace function public.set_account_plan(account uuid, plan_id text, period text, new_status text,
                                                   period_end timestamptz, provider text, customer_ref text, subscription_ref text)
returns void
language sql security definer set search_path = public as $$
  update accounts
     set plan = plan_id, billing_period = period, status = new_status, current_period_end = period_end,
         billing_provider = provider, billing_customer_id = customer_ref, billing_subscription_id = subscription_ref
   where id = account;
$$;

-- When the current crawl round started, Sofia time: 06:00 daily, plus 14:00 for twice a day.
create or replace function public.crawl_round_start(per_day integer, at timestamptz default now())
returns timestamptz
language sql stable as $$
  with l as (select (at at time zone 'Europe/Sofia') as t)
  select (case
    when per_day >= 2 and t::time >= time '14:00' then date_trunc('day', t) + interval '14 hours'
    when t::time >= time '06:00' then date_trunc('day', t) + interval '6 hours'
    when per_day >= 2 then date_trunc('day', t) - interval '10 hours'
    else date_trunc('day', t) - interval '18 hours'
  end) at time zone 'Europe/Sofia' from l
$$;

-- Every website that active customers track, with the most generous plan among them, and whether it's due.
create or replace function public.app_tracked_sites()
returns table (host text, crawls_per_day integer, max_products integer, due boolean)
language sql stable security definer set search_path = public as $$
  with t as (
    select p.site as host, a.plan from projects p join accounts a on a.id = p.account_id where public.account_active(a)
    union all
    select r.host, a.plan from project_rivals r join projects p on p.id = r.project_id join accounts a on a.id = p.account_id
     where public.account_active(a)
  ), g as (
    select t.host, max(pl.crawls_per_day) as crawls_per_day, max(pl.max_products) as max_products
      from t join plans pl on pl.id = t.plan group by t.host
  )
  select g.host, g.crawls_per_day, g.max_products,
         (s.crawled_at is null or s.crawled_at < public.crawl_round_start(g.crawls_per_day)) as due
    from g left join sites s on s.host = g.host
$$;

-- Projects of active accounts with everything the job needs. needs_update: a site it tracks was read since
-- its dashboard was last refreshed. report_due: a week since the last report, or none yet.
create or replace function public.app_projects()
returns table (
  id uuid, account_id uuid, site text, name text, city text, prepared_for text, emails text[], created_at timestamptz,
  last_report_at timestamptz, reported_rivals text[], last_alert_at timestamptz, summary_at timestamptz,
  rivals text[], plan text, same_day_alerts boolean, rival_suggestions boolean, white_label boolean, branding jsonb,
  kind text, lang text, member_ids uuid[], needs_update boolean, report_due boolean)
language sql stable security definer set search_path = public as $$
  select p.id, p.account_id, p.site, p.name, p.city, p.prepared_for,
         case when cardinality(p.report_emails) > 0 then p.report_emails
              else array(select u.email from account_members m join auth.users u on u.id = m.user_id
                          where m.account_id = a.id and m.role = 'owner' and u.email is not null) end,
         p.created_at, p.last_report_at, p.reported_rivals, p.last_alert_at, p.summary_at,
         array(select r.host from project_rivals r where r.project_id = p.id order by r.added_at),
         a.plan, pl.same_day_alerts, pl.rival_suggestions, pl.white_label, a.branding, a.kind,
         coalesce((select pr.lang from account_members m join profiles pr on pr.user_id = m.user_id
                    where m.account_id = a.id and m.role = 'owner' limit 1), 'bg'),
         array(select m.user_id from account_members m where m.account_id = a.id),
         exists (select 1 from sites s where s.crawled_at > coalesce(p.summary_at, '-infinity'::timestamptz)
                  and (s.host = p.site or s.host in (select r.host from project_rivals r where r.project_id = p.id))),
         (p.last_report_at is null or p.last_report_at < now() - interval '6 days 18 hours')
           and exists (select 1 from project_rivals r where r.project_id = p.id)
    from projects p join accounts a on a.id = p.account_id join plans pl on pl.id = a.plan
   where public.account_active(a)
$$;

-- How much work is waiting. The job calls this first and stops at 0, so idle runs take seconds.
create or replace function public.app_pending()
returns integer
language sql stable security definer set search_path = public as $$
  select (select count(*) from public.app_tracked_sites() where due)::integer
       + (select count(*) from public.app_projects() where needs_update or (report_due and summary_at is not null))::integer
$$;

-- Saves one crawl: the latest state and the changes found, in one step.
create or replace function public.app_save_site(site_host text, crawl jsonb, crawl_ok boolean, crawl_error text, at timestamptz, changes jsonb)
returns void
language plpgsql security definer set search_path = public as $$
begin
  insert into sites (host, crawled_at, ok, error, latest)
  values (site_host, at, crawl_ok, left(crawl_error, 300), crawl)
  on conflict (host) do update set crawled_at = excluded.crawled_at, ok = excluded.ok, error = excluded.error, latest = excluded.latest;
  insert into site_changes (host, at, kind, data)
  select site_host, at, c->>'kind', c from jsonb_array_elements(coalesce(changes, '[]'::jsonb)) c;
end;
$$;

-- Saves a project's refreshed dashboard, and its report when one was sent (keeping the last 8).
create or replace function public.app_finish_project(project uuid, new_summary jsonb, report_html text, report_changes integer,
                                                     report_rivals text[], report_at timestamptz, alert_at timestamptz)
returns void
language plpgsql security definer set search_path = public as $$
begin
  update projects
     set summary = coalesce(new_summary, summary), summary_at = case when new_summary is null then summary_at else now() end,
         last_report_at = coalesce(report_at, last_report_at),
         reported_rivals = coalesce(report_rivals, reported_rivals),
         last_alert_at = coalesce(alert_at, last_alert_at)
   where id = project;
  if report_html is not null then
    insert into reports (project_id, changes, html) values (project, coalesce(report_changes, 0), report_html);
    delete from reports where project_id = project and id not in
      (select id from reports where project_id = project order by created_at desc limit 8);
  end if;
end;
$$;

create or replace function public.app_push_targets(users uuid[])
returns table (user_id uuid, endpoint text, p256dh text, auth text, lang text)
language sql stable security definer set search_path = public as $$
  select s.user_id, s.endpoint, s.p256dh, s.auth, coalesce(p.lang, 'bg')
    from push_subscriptions s left join profiles p on p.user_id = s.user_id
   where s.user_id = any(users)
$$;

create or replace function public.app_drop_push(gone_endpoint text)
returns void
language sql security definer set search_path = public as $$
  delete from push_subscriptions where endpoint = gone_endpoint;
$$;

do $$
declare f text;
begin
  foreach f in array array[
    'public.set_account_plan(uuid, text, text, text, timestamptz, text, text, text)',
    'public.app_tracked_sites()', 'public.app_projects()', 'public.app_pending()',
    'public.app_save_site(text, jsonb, boolean, text, timestamptz, jsonb)',
    'public.app_finish_project(uuid, jsonb, text, integer, text[], timestamptz, timestamptz)',
    'public.app_push_targets(uuid[])', 'public.app_drop_push(text)'
  ] loop
    execute format('revoke execute on function %s from public, anon, authenticated', f);
    execute format('grant execute on function %s to service_role', f);
  end loop;
end $$;
revoke execute on function public.my_account_ids(), public.my_owned_account_ids(), public.my_hosts() from public, anon;
grant execute on function public.my_account_ids(), public.my_owned_account_ids(), public.my_hosts() to authenticated;

-- ---------- Housekeeping ----------
-- Changes older than about 13 months go, and sites nobody has tracked for 30 days are deleted.
select cron.schedule(
  'app-housekeeping',
  '41 3 * * *',
  $$
  delete from public.site_changes where at < now() - interval '400 days';
  delete from public.sites s where s.crawled_at < now() - interval '30 days'
     and not exists (select 1 from public.projects p where p.site = s.host)
     and not exists (select 1 from public.project_rivals r where r.host = s.host);
  delete from public.site_changes c where not exists (select 1 from public.sites s where s.host = c.host)
     and c.at < now() - interval '30 days';
  $$
);
