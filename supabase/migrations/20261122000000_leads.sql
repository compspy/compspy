-- CompSpy free-check requests (the form on compspy.com).
-- Run once in Supabase: SQL Editor, New query, paste this file, Run. Safe to run again.
--
-- Only the website's server code reaches this table, with the project's secret key. RLS is on with no
-- policies and the anon and authenticated roles have no rights, so the public keys can read nothing.
-- The January app can build on it: customer_id links a lead to the customer it became, and
-- snapshot_sent_at records when the free snapshot went out.

create table if not exists public.leads (
  id                 uuid primary key default gen_random_uuid(),
  created_at         timestamptz not null default now(),
  status             text not null default 'unconfirmed' check (status in ('unconfirmed', 'confirmed')),
  -- Unconfirmed requests expire after 48 hours; confirmed ones have no expiry.
  expires_at         timestamptz,
  confirmed_at       timestamptz,
  -- SHA-256 of the emailed confirmation token. The token itself is never stored. Cleared once used.
  confirm_token_hash text unique,

  kind               text not null check (kind in ('shop', 'agency')),
  name               text not null,
  company            text not null,
  eik                text not null check (eik ~ '^[0-9]{9}([0-9]{4})?$'),
  -- First 9 digits, so a branch (13-digit EIK) counts as its company.
  eik_base           text generated always as (left(eik, 9)) stored,
  site               text not null,
  email              text not null,
  phone              text not null,
  marketing_optin    boolean not null default false,
  consent_version    text not null,
  lang               text not null default 'bg' check (lang in ('bg', 'en')),

  -- For the app.
  customer_id        uuid,
  snapshot_sent_at   timestamptz,

  -- One free check per company and per website.
  constraint leads_one_free_check_per_company unique (eik_base),
  constraint leads_one_free_check_per_site unique (site),
  constraint leads_expiry_only_while_unconfirmed check ((status = 'unconfirmed') = (expires_at is not null))
);

create index if not exists leads_expires_at on public.leads (expires_at) where expires_at is not null;

alter table public.leads enable row level security;
revoke all on public.leads from anon, authenticated;

-- Stores a new unconfirmed request. Returns {"ok":true,"id":...} or {"ok":false,"reason":"eik"|"site"}.
-- Expired unconfirmed requests for the same company or website are cleared first, so a typo'd or
-- abandoned request never blocks anyone. The unique constraints make two requests at once safe.
create or replace function public.submit_free_check(lead jsonb, token_hash text, ttl_seconds integer)
returns jsonb
language plpgsql
security definer
set search_path = public
as $$
declare
  new_id uuid;
  hit text;
begin
  delete from leads
   where status = 'unconfirmed' and expires_at <= now()
     and (eik_base = left(lead->>'eik', 9) or site = lead->>'site');

  if exists (select 1 from leads where eik_base = left(lead->>'eik', 9)) then
    return jsonb_build_object('ok', false, 'reason', 'eik');
  end if;
  if exists (select 1 from leads where site = lead->>'site') then
    return jsonb_build_object('ok', false, 'reason', 'site');
  end if;

  insert into leads (kind, name, company, eik, site, email, phone, marketing_optin, consent_version, lang,
                     confirm_token_hash, expires_at)
  values (lead->>'type', lead->>'name', lead->>'company', lead->>'eik', lead->>'site', lead->>'email',
          lead->>'phone', coalesce((lead->>'optin')::boolean, false), lead->>'consentVersion',
          coalesce(lead->>'lang', 'bg'), token_hash, now() + make_interval(secs => ttl_seconds))
  returning id into new_id;

  return jsonb_build_object('ok', true, 'id', new_id);
exception when unique_violation then
  get stacked diagnostics hit = constraint_name;
  return jsonb_build_object('ok', false,
    'reason', case when hit = 'leads_one_free_check_per_site' then 'site' else 'eik' end);
end;
$$;

-- Confirms the request with this token hash, once, if it hasn't expired. Returns the row, or nothing.
create or replace function public.confirm_free_check(token_hash text)
returns setof public.leads
language sql
security definer
set search_path = public
as $$
  update leads
     set status = 'confirmed', confirmed_at = now(), expires_at = null, confirm_token_hash = null
   where confirm_token_hash = confirm_free_check.token_hash
     and status = 'unconfirmed' and expires_at > now()
  returning *;
$$;

revoke execute on function public.submit_free_check(jsonb, text, integer) from public, anon, authenticated;
revoke execute on function public.confirm_free_check(text) from public, anon, authenticated;
grant execute on function public.submit_free_check(jsonb, text, integer) to service_role;
grant execute on function public.confirm_free_check(text) to service_role;

-- Deletes unconfirmed requests 48 hours after they were made, every hour, as the privacy policy says.
-- If this part errors, turn on pg_cron under Database, Extensions, and run the file again.
create extension if not exists pg_cron with schema pg_catalog;
select cron.schedule(
  'purge-unconfirmed-leads',
  '17 * * * *',
  $$delete from public.leads where status = 'unconfirmed' and expires_at <= now()$$
);
