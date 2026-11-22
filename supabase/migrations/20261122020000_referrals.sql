-- Referrals: the free-check form asks who referred the business (their website, optional).
-- Reward (Spy and Spy Plus plans only): 1 month free for both sides, given once the new customer
-- pays their first invoice. Until the app does billing, that is done by hand.
-- Run once in Supabase after 20261122010000_free_check_delivery.sql. Safe to run again.

alter table public.leads add column if not exists referred_by text;
-- When the referral reward was given (set by hand for now).
alter table public.leads add column if not exists referral_rewarded_at timestamptz;

-- Same as before, and now also stores who referred them.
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

  insert into leads (kind, name, company, eik, site, rivals, referred_by, email, phone, marketing_optin, consent_version, lang,
                     confirm_token_hash, expires_at)
  values (lead->>'type', lead->>'name', lead->>'company', lead->>'eik', lead->>'site',
          coalesce(array(select jsonb_array_elements_text(lead->'rivals')), '{}'), nullif(lead->>'referrer', ''),
          lead->>'email', lead->>'phone', coalesce((lead->>'optin')::boolean, false), lead->>'consentVersion',
          coalesce(lead->>'lang', 'bg'), token_hash, now() + make_interval(secs => ttl_seconds))
  returning id into new_id;

  return jsonb_build_object('ok', true, 'id', new_id);
exception when unique_violation then
  get stacked diagnostics hit = constraint_name;
  return jsonb_build_object('ok', false,
    'reason', case when hit = 'leads_one_free_check_per_site' then 'site' else 'eik' end);
end;
$$;

