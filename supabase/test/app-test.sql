-- Checks for supabase/migrations/20261123000000_app.sql on a plain Postgres (see test/app-sql.test.ts).
-- Each check raises an error when it fails, so psql -v ON_ERROR_STOP=1 stops at the first one.
\set QUIET on
set client_min_messages = warning;

create or replace function pg_temp.expect(ok boolean, what text) returns void language plpgsql as $$
begin
  if not coalesce(ok, false) then raise exception 'FAILED: %', what; end if;
end $$;

-- Run as a signed-in user.
create or replace function pg_temp.as_user(uid uuid) returns void language plpgsql as $$
begin
  perform set_config('request.jwt.claims', json_build_object('sub', uid, 'role', 'authenticated')::text, false);
  execute 'set role authenticated';
end $$;

insert into auth.users (id, email, email_confirmed_at) values
  ('00000000-0000-0000-0000-00000000000a', 'ana@shop.bg', now()),
  ('00000000-0000-0000-0000-00000000000b', 'boris@agency.bg', now()),
  ('00000000-0000-0000-0000-00000000000c', 'eve@other.bg', null);

-- A confirmed free check with Ana's email, to be picked up by her setup.
insert into leads (kind, name, company, eik, site, rivals, email, phone, consent_version, status, confirmed_at)
values ('shop', 'Ana', 'Shop OOD', '123456789', 'shop.bg', '{rival1.bg,rival2.bg}', 'ANA@shop.bg', '+359888000000', 'v1', 'confirmed', now());

-- ---------- Ana: a business ----------
select pg_temp.as_user('00000000-0000-0000-0000-00000000000a');
select pg_temp.expect((public.my_free_check())->>'site' = 'shop.bg', 'free check is found by email');
select public.create_account('Shop OOD', 'business', 'spy', 'month', 'bg') as ana_account \gset
select pg_temp.expect((select count(*) = 1 from accounts), 'Ana sees one account');
select pg_temp.expect((select plan = 'spy' and status = 'trialing' and lead_id is not null from accounts), 'new account is a Spy trial linked to the free check');

do $$ begin
  perform public.create_account('Again', 'business', 'spy', 'month', 'bg');
  raise exception 'FAILED: second account allowed';
exception when others then
  if sqlerrm not like '%account_exists%' then raise; end if;
end $$;

-- Can't touch billing fields.
do $$ begin
  update accounts set plan = 'spy_plus';
  raise exception 'FAILED: plan changed directly';
exception when insufficient_privilege then null;
end $$;
update accounts set name = 'Shop Ltd';
select pg_temp.expect((select name = 'Shop Ltd' from accounts), 'owner renames the account');

insert into projects (account_id, site, city) values (:'ana_account', 'Shop.bg', 'Бургас');
select id as ana_project from projects \gset
select pg_temp.expect((select site = 'shop.bg' from projects), 'site is stored in lower case');

do $$ begin
  insert into projects (account_id, site) select id, 'second.bg' from accounts;
  raise exception 'FAILED: second project on Spy';
exception when others then
  if sqlerrm not like '%plan_limit_projects%' then raise; end if;
end $$;

do $$ begin
  insert into project_rivals (project_id, host) select id, 'shop.bg' from projects;
  raise exception 'FAILED: own site as rival';
exception when others then
  if sqlerrm not like '%rival_is_own_site%' then raise; end if;
end $$;

insert into project_rivals (project_id, host)
select :'ana_project', h from unnest(array['r1.bg','r2.bg','r3.bg','r4.bg','r5.bg']) h;
do $$ begin
  insert into project_rivals (project_id, host) select id, 'r6.bg' from projects;
  raise exception 'FAILED: sixth rival on Spy';
exception when others then
  if sqlerrm not like '%plan_limit_rivals%' then raise; end if;
end $$;

select pg_temp.expect(not public.valid_host('not a host') and not public.valid_host('www.shop.bg') and public.valid_host('xn--80aa.bg')
  and public.valid_host('shop.bg:8080'), 'host check');

-- Plans: upgrade while trialing works; can't pick the agency plan as a business.
select pg_temp.expect((public.choose_plan('spy_plus', 'year'))->>'ok' = 'true', 'upgrade to Spy Plus yearly');
insert into project_rivals (project_id, host) values (:'ana_project', 'r6.bg');
select pg_temp.expect((public.choose_plan('spy', 'month'))->>'reason' = 'too_many_rivals', 'downgrade refused with 6 rivals');
select pg_temp.expect((public.choose_plan('agency', 'month'))->>'reason' = 'wrong_kind', 'business cannot pick Agency');
delete from project_rivals where host = 'r6.bg';
select pg_temp.expect((public.choose_plan('ai_agency', 'month'))->>'reason' = 'wrong_kind', 'business cannot pick CompSpy AI Agency');
select pg_temp.expect((public.choose_plan('ai_plus', 'month'))->>'ok' = 'true', 'business can switch to CompSpy AI Plus (5 rivals)');
select pg_temp.expect((public.choose_plan('ai_basic', 'month'))->>'reason' = 'too_many_rivals', 'CompSpy AI Basic allows only 3 rivals');
select pg_temp.expect((public.choose_plan('spy_plus', 'year'))->>'ok' = 'true', 'and back to Spy Plus');
select pg_temp.expect((select count(*) = 6 from plans) and (select price_month_eur = 19 and price_year_eur = 190 from plans where id = 'ai_basic')
  and (select price_month_eur = 29 from plans where id = 'ai_plus') and (select price_month_eur = 99 and white_label and for_agency from plans where id = 'ai_agency'),
  'the CompSpy AI plans and prices');

insert into push_subscriptions (endpoint, p256dh, auth) values ('https://push.example/ana', 'k', 'a');
insert into profiles (user_id) values (auth.uid()) on conflict do nothing;
update profiles set tips_seen = '{dashboard}';
reset role;

-- ---------- Boris: an agency, can't see Ana ----------
select pg_temp.as_user('00000000-0000-0000-0000-00000000000b');
select pg_temp.expect(public.my_free_check() is null, 'no free check for Boris');
select public.create_account('Agency EOOD', 'agency', 'ai_basic', 'month', 'en') as boris_account \gset
select pg_temp.expect((select plan = 'agency' from accounts), 'agency account gets the Agency plan');
select pg_temp.expect((select count(*) = 1 from accounts), 'Boris sees only his account');
select pg_temp.expect((select count(*) = 0 from projects), 'Boris sees no projects of Ana');
select pg_temp.expect((select count(*) = 0 from push_subscriptions), 'Boris sees no push subscriptions of Ana');
insert into projects (account_id, site, prepared_for) values (:'boris_account', 'client1.bg', 'Client One');
insert into projects (account_id, site) values (:'boris_account', 'client2.bg');
insert into project_rivals (project_id, host) select id, 'r1.bg' from projects where site = 'client1.bg';
do $$ begin
  insert into projects (account_id, site) select (select id from accounts), 'x.bg';
  update projects set site = 'other.bg';
  raise exception 'FAILED: site changed';
exception when insufficient_privilege then null;
end $$;
do $$ begin
  insert into projects (account_id, site) values ((select id from public.accounts where false), 'y.bg');
  raise exception 'FAILED: project without account';
exception when others then null;
end $$;
reset role;

-- Boris tries to add a project to Ana's account.
select set_config('my.ana', :'ana_account', false);
select pg_temp.as_user('00000000-0000-0000-0000-00000000000b');
do $$ begin
  insert into projects (account_id, site) values (current_setting('my.ana')::uuid, 'evil.bg');
exception when others then null;
end $$;
reset role;
select pg_temp.expect((select count(*) = 1 from projects where account_id = :'ana_account'), 'Boris could not add to Ana');

-- ---------- Unconfirmed email can't claim a lead ----------
insert into leads (kind, name, company, eik, site, rivals, email, phone, consent_version, status, confirmed_at)
values ('shop', 'Eve', 'Other', '223456789', 'other.bg', '{a.bg}', 'eve@other.bg', '+359888000001', 'v1', 'confirmed', now());
select pg_temp.as_user('00000000-0000-0000-0000-00000000000c');
select pg_temp.expect(public.my_free_check() is null, 'unconfirmed email sees no free check');
do $$ begin
  perform public.app_pending();
  raise exception 'FAILED: customer called a server function';
exception when insufficient_privilege then null;
end $$;
reset role;

-- ---------- The job (service role) ----------
set role service_role;
select pg_temp.expect((select count(*) from public.app_tracked_sites() where due) = 8, 'all 8 sites are due at first');
select pg_temp.expect((select crawls_per_day = 2 and max_products = 2000 from public.app_tracked_sites() where host = 'r1.bg'),
  'r1.bg is shared by Spy Plus and Agency and gets the most generous plan');
select pg_temp.expect(public.app_pending() >= 8, 'work is pending');

select public.app_save_site(host, '{"host":"x"}', true, null, now(), case when host = 'r1.bg' then '[{"kind":"price_down","host":"r1.bg","pct":-0.1}]'::jsonb end)
  from public.app_tracked_sites();
select pg_temp.expect((select count(*) from public.app_tracked_sites() where due) = 0, 'nothing due after crawling');
select pg_temp.expect((select count(*) = 3 and bool_and(needs_update) from public.app_projects()), 'three projects need their dashboard updated');
select pg_temp.expect((select report_due from public.app_projects() where site = 'shop.bg'), 'first report is due');
select pg_temp.expect((select not report_due from public.app_projects() where site = 'client2.bg'), 'no report without rivals');
select pg_temp.expect((select emails = '{ana@shop.bg}' and lang = 'bg' from public.app_projects() where site = 'shop.bg'), 'report goes to the owner');

select public.app_finish_project(id, '{"ok":true}', case when report_due then '<html></html>' end, 1, rivals, case when report_due then now() end, now()) from public.app_projects();
select pg_temp.expect((select count(*) = 0 from public.app_projects() where needs_update or report_due), 'nothing left to do');
select pg_temp.expect(public.app_pending() = 0, 'nothing pending');
select pg_temp.expect((select count(*) = 1 from public.app_push_targets(array['00000000-0000-0000-0000-00000000000a'::uuid])), 'push target for Ana');
reset role;

-- Customers read their own changes and reports, not the stored crawl.
select pg_temp.as_user('00000000-0000-0000-0000-00000000000a');
select pg_temp.expect((select count(*) = 1 from site_changes), 'Ana sees the change on her rival');
select pg_temp.expect((select count(*) = 1 from reports), 'Ana sees her report');
do $$ begin
  perform latest from sites;
  raise exception 'FAILED: customer read a raw crawl';
exception when insufficient_privilege then null;
end $$;
select pg_temp.expect((select count(*) = 6 from sites), 'Ana sees the status of her 6 sites');
reset role;

select pg_temp.as_user('00000000-0000-0000-0000-00000000000b');
select pg_temp.expect((select count(*) = 1 from site_changes), 'Boris sees the shared rival change too');
select pg_temp.expect((select count(*) = 1 from reports), 'Boris sees only his own report');
reset role;

-- Trial over: no more work for that account.
update accounts set trial_ends_at = now() - interval '1 minute' where id = :'ana_account';
select pg_temp.expect((select count(*) = 0 from public.app_projects() where site = 'shop.bg'), 'expired trial is not served');
select pg_temp.expect((select crawls_per_day = 1 from public.app_tracked_sites() where host = 'r1.bg'), 'r1.bg falls back to daily');

-- Rounds in Sofia time (UTC+2 in winter).
select pg_temp.expect(public.crawl_round_start(1, '2026-11-23 05:00Z') = '2026-11-23 04:00Z', 'daily round starts 06:00 Sofia');
select pg_temp.expect(public.crawl_round_start(1, '2026-11-23 03:00Z') = '2026-11-22 04:00Z', 'before 06:00 it is yesterday''s round');
select pg_temp.expect(public.crawl_round_start(2, '2026-11-23 13:00Z') = '2026-11-23 12:00Z', 'second round starts 14:00 Sofia');
select pg_temp.expect(public.crawl_round_start(2, '2026-11-23 03:00Z') = '2026-11-22 12:00Z', 'early morning belongs to yesterday afternoon');

-- Starting the background job from Supabase (20261124000000_app_kick.sql).
select pg_temp.expect(public.app_kick() = false, 'no GitHub token: nothing is sent');
insert into vault.decrypted_secrets values ('github_dispatch_token', 'ghp_test');
update app_kicks set at = 'epoch';
insert into project_rivals (project_id, host) select id, 'kick1.bg' from projects where site <> 'shop.bg' limit 1;
insert into project_rivals (project_id, host) select id, 'kick2.bg' from projects where site <> 'shop.bg' limit 1;
select pg_temp.expect((select count(*) = 1 from net.calls), 'adding rivals starts the job once a minute at most');
select pg_temp.expect((select url like '%/actions/workflows/app.yml/dispatches' and headers->>'Authorization' = 'Bearer ghp_test' from net.calls limit 1), 'it calls GitHub with the token');
select pg_temp.expect(public.app_kick(interval '5 minutes') = false, 'the 15-minute timer skips a fresh kick');
select pg_temp.expect(public.app_kick() = true, 'an explicit kick goes through');
select pg_temp.expect((select count(*) = 2 from net.calls), 'and is sent');
select pg_temp.as_user('00000000-0000-0000-0000-00000000000b');
do $$ begin
  perform public.app_kick();
  raise exception 'customers must not start the job directly';
exception when insufficient_privilege then null;
end $$;
reset role;

-- CompSpy AI profiles (20261126000000_ai_profile.sql).
select pg_temp.as_user('00000000-0000-0000-0000-00000000000a');
select (public.save_ai_profile(:'ana_project', '{"name": "Shop", "summary": "Bikes"}'::jsonb)).site_key as ana_key \gset
select pg_temp.expect(:'ana_key' ~ '^[a-f0-9]{64}$', 'a business gets a 64-character site key');
select pg_temp.expect((select facts->>'name' = 'Shop' and confirmed_at is not null from ai_profiles), 'members see their confirmed facts');
select pg_temp.expect((public.save_ai_profile(:'ana_project', '{"name": "Shop 2"}'::jsonb)).site_key = :'ana_key', 'saving again keeps the same key');
do $$ begin
  perform public.save_ai_profile((select id from projects limit 1), '[1]'::jsonb);
  raise exception 'facts must be an object';
exception when raise_exception then if sqlerrm <> 'bad_facts' then raise; end if;
end $$;
do $$ begin
  perform public.ai_profile_by_key('x');
  raise exception 'customers must not read profiles by key';
exception when insufficient_privilege then null;
end $$;
reset role;
select pg_temp.as_user('00000000-0000-0000-0000-00000000000b');
select pg_temp.expect((select count(*) = 0 from ai_profiles), 'other accounts see no AI profile');
do $$ begin
  perform public.save_ai_profile((select id from projects where site = 'shop.bg'), '{}'::jsonb);
  raise exception 'other accounts must not save';
exception when raise_exception then if sqlerrm <> 'not_member' then raise; end if;
end $$;
reset role;
select pg_temp.expect((public.ai_profile_by_key(:'ana_key'))->>'site' = 'shop.bg', 'the file endpoint finds the business by key');
select pg_temp.expect((public.ai_profile_by_key(:'ana_key'))->'facts'->>'name' = 'Shop 2', 'with its latest facts');
select pg_temp.expect(public.ai_profile_by_key(repeat('0', 64)) is null, 'an unknown key finds nothing');
select pg_temp.expect((public.ai_profile_by_key(:'ana_key'))->>'active' = 'false', 'a trial that ended is not active: the add-on gets 410');
update accounts set trial_ends_at = now() + interval '3 days' where id = :'ana_account';
select pg_temp.expect((public.ai_profile_by_key(:'ana_key'))->>'active' = 'true', 'an account in its trial is active');
update accounts set status = 'canceled' where id = :'ana_account';
select pg_temp.expect((public.ai_profile_by_key(:'ana_key'))->>'active' = 'false', 'a cancelled plan is not active');
update accounts set status = 'active' where id = :'ana_account';
select pg_temp.expect((public.ai_profile_by_key(:'ana_key'))->>'active' = 'true', 'after payment it is active again');

-- Deleting an account removes everything in it and the login.
select pg_temp.as_user('00000000-0000-0000-0000-00000000000a');
select public.delete_my_account();
reset role;
select pg_temp.expect((select count(*) = 0 from projects where account_id = :'ana_account'), 'projects deleted');
select pg_temp.expect((select count(*) = 0 from auth.users where email = 'ana@shop.bg'), 'login deleted');
select pg_temp.expect((select count(*) = 0 from push_subscriptions), 'push subscriptions deleted');

-- Old free-check requests lose their personal details after 12 months (20261123010000_lead_retention.sql).
insert into leads (kind, name, company, eik, site, rivals, email, phone, consent_version, status, confirmed_at, created_at)
  values ('shop', 'Old Lead', 'Old Co', '111111110', 'old-lead.bg', '{a.bg}', 'old@lead.bg', '', 'v', 'confirmed', now() - interval '13 months', now() - interval '13 months'),
         ('shop', 'New Lead', 'New Co', '222222220', 'new-lead.bg', '{a.bg}', 'new@lead.bg', '', 'v', 'confirmed', now() - interval '2 months', now() - interval '2 months');
select pg_temp.expect(public.purge_old_leads() >= 1, 'old requests are wiped');
select pg_temp.expect((select name = '' and email = '' and eik = '111111110' and site = 'old-lead.bg' from leads where site = 'old-lead.bg'), 'only EIK and site stay');
select pg_temp.expect((select email = 'new@lead.bg' from leads where site = 'new-lead.bg'), 'recent requests are kept');
select pg_temp.expect(public.purge_old_leads() = 0, 'running again changes nothing');

\echo ALL APP SQL CHECKS PASSED
