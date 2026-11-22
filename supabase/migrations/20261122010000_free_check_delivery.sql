-- Sends the free snapshot automatically: rivals from the form, and what the delivery job needs.
-- Run once in Supabase after 20261122000000_leads.sql: SQL Editor, New query, paste, Run. Safe to run again.

alter table public.leads add column if not exists rivals text[] not null default '{}';
-- Set while the delivery job (.github/workflows/free-checks.yml) is working on a request.
alter table public.leads add column if not exists snapshot_claimed_at timestamptz;
alter table public.leads add column if not exists snapshot_attempts integer not null default 0;
-- Last failure, short and without personal data. Cleared once the report is sent.
alter table public.leads add column if not exists snapshot_error text;

-- Same as before, and now also stores the rivals.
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

  insert into leads (kind, name, company, eik, site, rivals, email, phone, marketing_optin, consent_version, lang,
                     confirm_token_hash, expires_at)
  values (lead->>'type', lead->>'name', lead->>'company', lead->>'eik', lead->>'site',
          coalesce(array(select jsonb_array_elements_text(lead->'rivals')), '{}'),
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

-- How many confirmed requests still wait for their report. The job calls this first and stops at 0,
-- so a run with nothing to do takes seconds. Personal data never leaves the database here.
create or replace function public.pending_free_checks()
returns integer
language sql
stable
security definer
set search_path = public
as $$
  select count(*)::integer from leads
   where status = 'confirmed' and snapshot_sent_at is null and snapshot_attempts < 3
     and (snapshot_claimed_at is null or snapshot_claimed_at < now() - interval '45 minutes');
$$;

-- Hands the job up to max_count waiting requests and marks them as being worked on, so two runs
-- never send the same report. A claim older than 45 minutes counts as abandoned. 3 tries at most.
create or replace function public.claim_free_checks(max_count integer)
returns setof public.leads
language sql
security definer
set search_path = public
as $$
  update leads
     set snapshot_claimed_at = now(), snapshot_attempts = snapshot_attempts + 1
   where id in (
     select id from leads
      where status = 'confirmed' and snapshot_sent_at is null and snapshot_attempts < 3
        and (snapshot_claimed_at is null or snapshot_claimed_at < now() - interval '45 minutes')
      order by confirmed_at
      limit max_count
      for update skip locked)
  returning *;
$$;

-- Records the outcome of one request: sent (error null) or failed (error set; tried again on a later run).
create or replace function public.finish_free_check(lead_id uuid, error text)
returns void
language sql
security definer
set search_path = public
as $$
  update leads
     set snapshot_sent_at = case when error is null then now() end,
         snapshot_error = left(error, 300),
         snapshot_claimed_at = null
   where id = lead_id;
$$;

revoke execute on function public.pending_free_checks() from public, anon, authenticated;
revoke execute on function public.claim_free_checks(integer) from public, anon, authenticated;
revoke execute on function public.finish_free_check(uuid, text) from public, anon, authenticated;
grant execute on function public.pending_free_checks() to service_role;
grant execute on function public.claim_free_checks(integer) to service_role;
grant execute on function public.finish_free_check(uuid, text) to service_role;
