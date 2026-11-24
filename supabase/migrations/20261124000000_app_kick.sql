-- Starts the customer app's background job (.github/workflows/app.yml) on time.
-- GitHub's own schedule on the free plan often runs about once an hour instead of every 15 minutes,
-- so Supabase starts the job itself: every 15 minutes, and within a minute of someone adding rivals
-- (so a new customer sees first results quickly). Free: pg_cron + pg_net, both part of Supabase.
--
-- Needs one secret in Supabase Vault named github_dispatch_token: a GitHub fine-grained token for
-- compspy/compspy with "Actions: Read and write" only. Without it this does nothing and GitHub's own
-- schedule keeps working. Safe to run again.

create extension if not exists pg_net;

create table if not exists public.app_kicks (
  id integer primary key default 1 check (id = 1),
  at timestamptz not null default 'epoch'
);
alter table public.app_kicks enable row level security;
revoke all on public.app_kicks from anon, authenticated;
insert into public.app_kicks (id) values (1) on conflict do nothing;

-- Asks GitHub to run the job now. If it is already running, GitHub queues one more run (never more).
create or replace function public.app_kick(min_gap interval default interval '0')
returns boolean
language plpgsql security definer set search_path = public as $$
declare
  token text;
begin
  update public.app_kicks set at = now() where id = 1 and at < now() - min_gap;
  if not found then return false; end if;
  select decrypted_secret into token from vault.decrypted_secrets where name = 'github_dispatch_token' limit 1;
  if coalesce(token, '') = '' then return false; end if;
  perform net.http_post(
    url := 'https://api.github.com/repos/compspy/compspy/actions/workflows/app.yml/dispatches',
    body := '{"ref":"main"}'::jsonb,
    headers := jsonb_build_object(
      'Authorization', 'Bearer ' || token,
      'Accept', 'application/vnd.github+json',
      'X-GitHub-Api-Version', '2022-11-28',
      'User-Agent', 'compspy-supabase',
      'Content-Type', 'application/json')
  );
  return true;
end $$;
revoke execute on function public.app_kick(interval) from public, anon, authenticated;
grant execute on function public.app_kick(interval) to service_role;

-- New rivals: start the job soon (at most once a minute, however many are added).
create or replace function public.app_kick_on_rivals()
returns trigger
language plpgsql security definer set search_path = public as $$
begin
  begin
    perform public.app_kick(interval '1 minute');
  exception when others then
    -- Never let a failed kick stop someone from adding a rival.
    raise warning 'app_kick failed: %', sqlerrm;
  end;
  return null;
end $$;
revoke execute on function public.app_kick_on_rivals() from public, anon, authenticated;

drop trigger if exists app_kick_on_rivals on public.project_rivals;
create trigger app_kick_on_rivals after insert on public.project_rivals
  for each statement execute function public.app_kick_on_rivals();

select cron.schedule('app-kick', '*/15 * * * *', $$ select public.app_kick(interval '5 minutes') $$);
