-- Free check: the EIK becomes optional, and cheap limits replace it as the main guard against misuse.
-- Run once in Supabase BEFORE merging the site change that makes EIK optional: SQL Editor, New query,
-- paste this file, Run. Safe to run again. The current site keeps working after it runs.
--
-- Limits, all checked and written in one step:
--   - one free check per website (as before), and per company when the EIK is given (as before);
--   - one free check per email address every 30 days (email_key: the same inbox written differently counts once);
--   - at most 3 requests a day from one IP address (ip_hash: a salted SHA-256, never the address itself).

alter table public.leads alter column eik drop not null;
alter table public.leads drop constraint if exists leads_eik_check;
alter table public.leads add constraint leads_eik_check check (eik is null or eik ~ '^[0-9]{9}([0-9]{4})?$');
-- eik_base is left(eik, 9): null when there is no EIK, and the unique constraint allows many nulls.

alter table public.leads add column if not exists email_key text;
alter table public.leads add column if not exists ip_hash text;
create index if not exists leads_email_key on public.leads (email_key, created_at);
create index if not exists leads_ip_hash on public.leads (ip_hash, created_at);

create or replace function public.submit_free_check(lead jsonb, token_hash text, ttl_seconds integer)
returns jsonb
language plpgsql
security definer
set search_path = public
as $$
declare
  new_id uuid;
  hit text;
  eik_in text := nullif(lead->>'eik', '');
begin
  delete from leads
   where status = 'unconfirmed' and expires_at <= now()
     and ((eik_in is not null and eik_base = left(eik_in, 9)) or site = lead->>'site'
          or email_key = lead->>'emailKey');

  if eik_in is not null and exists (select 1 from leads where eik_base = left(eik_in, 9)) then
    return jsonb_build_object('ok', false, 'reason', 'eik');
  end if;
  if exists (select 1 from leads where site = lead->>'site') then
    return jsonb_build_object('ok', false, 'reason', 'site');
  end if;
  if nullif(lead->>'emailKey', '') is not null and exists (
       select 1 from leads where email_key = lead->>'emailKey' and created_at > now() - interval '30 days') then
    return jsonb_build_object('ok', false, 'reason', 'email');
  end if;
  if nullif(lead->>'ipHash', '') is not null and (
       select count(*) from leads where ip_hash = lead->>'ipHash' and created_at > now() - interval '1 day') >= 3 then
    return jsonb_build_object('ok', false, 'reason', 'limit');
  end if;

  insert into leads (kind, name, company, eik, site, rivals, referred_by, email, phone, marketing_optin, consent_version, lang,
                     confirm_token_hash, expires_at, email_key, ip_hash)
  values (lead->>'type', lead->>'name', lead->>'company', eik_in, lead->>'site',
          coalesce(array(select jsonb_array_elements_text(lead->'rivals')), '{}'), nullif(lead->>'referrer', ''),
          lead->>'email', lead->>'phone', coalesce((lead->>'optin')::boolean, false), lead->>'consentVersion',
          coalesce(lead->>'lang', 'bg'), token_hash, now() + make_interval(secs => ttl_seconds),
          nullif(lead->>'emailKey', ''), nullif(lead->>'ipHash', ''))
  returning id into new_id;

  return jsonb_build_object('ok', true, 'id', new_id);
exception when unique_violation then
  get stacked diagnostics hit = constraint_name;
  return jsonb_build_object('ok', false,
    'reason', case when hit = 'leads_one_free_check_per_site' then 'site' else 'eik' end);
end;
$$;

-- Same retention as before (12 months), now also clearing the email and IP fingerprints.
create or replace function public.purge_old_leads()
returns integer
language plpgsql
security definer
set search_path = public
as $$
declare
  n integer;
begin
  update leads
     set name = '', company = '', email = '', phone = '', rivals = '{}', referred_by = null,
         snapshot_error = null, marketing_optin = false, email_key = null, ip_hash = null
   where status = 'confirmed'
     and customer_id is null
     and email <> ''
     and coalesce(snapshot_sent_at, confirmed_at, created_at) < now() - interval '12 months';
  get diagnostics n = row_count;
  return n;
end;
$$;

revoke execute on function public.purge_old_leads() from public, anon, authenticated;
grant execute on function public.purge_old_leads() to service_role;
