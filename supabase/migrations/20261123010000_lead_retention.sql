-- Keeps the free-check requests as long as the privacy policy says, and no longer.
-- Run once in Supabase after the earlier files: SQL Editor, New query, paste this file, Run. Safe to run again.
--
-- The policy (site/public/privacy.html) says: unconfirmed requests are deleted after 48 hours (done by
-- 20261122000000_leads.sql), and confirmed requests from people who don't become customers are kept
-- for 12 months after the check. After that the personal details are wiped and only the EIK and the
-- website stay, so the same company or site can't get a second free check.
-- The phone number is optional on the form from 2026-11-23, so it may be empty.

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
         snapshot_error = null, marketing_optin = false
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

-- Every night at 03:41 UTC.
select cron.schedule('purge-old-leads', '41 3 * * *', $$select public.purge_old_leads()$$);
