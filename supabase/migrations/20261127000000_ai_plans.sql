-- CompSpy AI plans and what each plan includes (Ross, 2026-11-26). All prices include VAT. Yearly = 10 x monthly.
--
--   Free (no account): the AI score only. The diagnosis, the fixes and the WordPress/OpenCart add-ons are paid
--   (or in the 14-day trial).
--   Spy €39            diagnosis, fixes, add-ons, alerts when the AI setup breaks
--   Spy Plus €89       all of that + weekly AI tracking: 5 rivals, about 20 questions a week
--   Agency €299        the same tracking for each of 10 clients, 5 rivals each
--   CompSpy AI Basic €19   AI only: 3 rivals, 10 questions a week, all fixes and add-ons
--   CompSpy AI Plus €29    AI only: 5 rivals, 25 questions a week
--   CompSpy AI Agency €99  AI only: 10 clients, 3 rivals and 10 questions each, branded PDF report
--
-- The weekly AI questions are not switched on yet (they need a paid AI account, which Ross hasn't approved):
-- ai_questions_week is the plan's allowance for when they are.
-- Safe to run more than once.

alter table public.plans add column if not exists product text not null default 'spy';
alter table public.plans add column if not exists for_agency boolean not null default false;
-- Rivals compared in the weekly AI tracking, and the questions asked each week across the 4 assistants.
alter table public.plans add column if not exists ai_rivals integer not null default 0;
alter table public.plans add column if not exists ai_questions_week integer not null default 0;
do $$ begin
  alter table public.plans add constraint plans_product check (product in ('spy', 'ai'));
exception when duplicate_object then null; end $$;

update public.plans set for_agency = true, ai_rivals = 5, ai_questions_week = 20 where id = 'agency';
update public.plans set ai_rivals = 5, ai_questions_week = 20 where id = 'spy_plus';
update public.plans set ai_rivals = 0, ai_questions_week = 0 where id = 'spy';

insert into public.plans (id, name, sort, product, for_agency, max_projects, max_rivals, max_products, crawls_per_day,
                          same_day_alerts, rival_suggestions, white_label, price_month_eur, price_year_eur, ai_rivals, ai_questions_week) values
  ('ai_basic',  'CompSpy AI Basic',  4, 'ai', false, 1,  3, 50, 1, false, false, false, 19, 190, 3, 10),
  ('ai_plus',   'CompSpy AI Plus',   5, 'ai', false, 1,  5, 50, 1, false, false, false, 29, 290, 5, 25),
  ('ai_agency', 'CompSpy AI Agency', 6, 'ai', true,  10, 3, 50, 1, false, false, true,  99, 990, 3, 10)
on conflict (id) do update set name = excluded.name, sort = excluded.sort, product = excluded.product,
  for_agency = excluded.for_agency, max_projects = excluded.max_projects, max_rivals = excluded.max_rivals,
  max_products = excluded.max_products, white_label = excluded.white_label, price_month_eur = excluded.price_month_eur,
  price_year_eur = excluded.price_year_eur, ai_rivals = excluded.ai_rivals, ai_questions_week = excluded.ai_questions_week;

-- Creating an account: an agency gets an agency plan (Agency or CompSpy AI Agency), a business never does.
create or replace function public.create_account(account_name text, account_kind text, plan_id text, period text, lang text, eik text default null)
returns uuid
language plpgsql security definer set search_path = public as $$
declare
  uid uuid := auth.uid();
  new_id uuid;
  user_email text;
  lead uuid;
  agency_plan boolean;
begin
  if uid is null then raise exception 'not_signed_in'; end if;
  if exists (select 1 from account_members where user_id = uid) then raise exception 'account_exists'; end if;
  select for_agency into agency_plan from plans where id = plan_id;
  if agency_plan is null then plan_id := case when account_kind = 'agency' then 'agency' else 'spy' end;
  elsif account_kind = 'agency' and not agency_plan then plan_id := 'agency';
  elsif account_kind = 'business' and agency_plan then plan_id := 'spy';
  end if;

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

-- Choosing a plan while trialing (before billing): an agency picks between the agency plans, a business between the others.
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
  if (acc.kind = 'agency') <> p.for_agency then return jsonb_build_object('ok', false, 'reason', 'wrong_kind'); end if;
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

-- The file endpoint (/ai/<key>/...) also learns whether the account is paid or in its trial. When it isn't, the
-- files answer "410 Gone" and the add-ons switch themselves off cleanly (they come back after payment).
create or replace function public.ai_profile_by_key(key text)
returns jsonb
language sql stable security definer set search_path = public as $$
  select jsonb_build_object(
    'site', p.site,
    'facts', a.facts,
    'confirmed_at', a.confirmed_at,
    'active', public.account_active(acc),
    'products', coalesce((
      select jsonb_agg(x) from (
        select jsonb_build_object('name', e->>'name', 'url', e->>'url', 'price', e->'price', 'currency', e->>'currency', 'inStock', e->'inStock') as x
          from jsonb_array_elements(coalesce(s.latest #> '{website,products}', '[]'::jsonb)) e
         where e->>'name' is not null
         limit 50) t), '[]'::jsonb))
    from ai_profiles a join projects p on p.id = a.project_id join accounts acc on acc.id = p.account_id
    left join sites s on s.host = p.site
   where a.site_key = key and a.confirmed_at is not null
$$;
revoke execute on function public.ai_profile_by_key(text) from public, anon, authenticated;
grant execute on function public.ai_profile_by_key(text) to service_role;
