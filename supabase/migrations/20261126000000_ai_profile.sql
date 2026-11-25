-- CompSpy AI: each project's AI profile, the facts the business confirms about itself, which CompSpy turns into
-- llms.txt, structured data (schema) and robots.txt lines. The WooCommerce/Shopify plugins and the paste-once
-- block fetch these files from /ai/<site_key>/... (site/api/ai.js) with the business's secret-free site key.
-- Safe to run more than once.

create table if not exists public.ai_profiles (
  project_id    uuid primary key references public.projects (id) on delete cascade,
  -- Public, unguessable key in the file addresses. Knowing it only lets someone read what the business publishes anyway.
  site_key      text not null unique default (replace(gen_random_uuid()::text, '-', '') || replace(gen_random_uuid()::text, '-', '')),
  facts         jsonb not null default '{}'::jsonb check (pg_column_size(facts) < 20000),
  confirmed_at  timestamptz,
  updated_at    timestamptz not null default now()
);

alter table public.ai_profiles enable row level security;
revoke all on public.ai_profiles from anon, authenticated;
grant select on public.ai_profiles to authenticated;
drop policy if exists ai_profiles_member on public.ai_profiles;
create policy ai_profiles_member on public.ai_profiles for select to authenticated
  using (project_id in (select id from public.projects where account_id in (select public.my_account_ids())));

-- Saves the facts the business checked and confirmed. Any member of the account may do it, on any plan.
create or replace function public.save_ai_profile(project uuid, new_facts jsonb)
returns public.ai_profiles
language plpgsql security definer set search_path = public as $$
declare
  row public.ai_profiles;
begin
  if not exists (select 1 from projects where id = project and account_id in (select my_account_ids())) then
    raise exception 'not_member';
  end if;
  if jsonb_typeof(new_facts) <> 'object' or pg_column_size(new_facts) >= 20000 then
    raise exception 'bad_facts';
  end if;
  insert into ai_profiles (project_id, facts, confirmed_at, updated_at)
  values (project, new_facts, now(), now())
  on conflict (project_id) do update set facts = excluded.facts, confirmed_at = now(), updated_at = now()
  returning * into row;
  return row;
end $$;
revoke execute on function public.save_ai_profile(uuid, jsonb) from public, anon;
grant execute on function public.save_ai_profile(uuid, jsonb) to authenticated;

-- For the file endpoint only (secret key): the confirmed facts, the site and its latest products.
create or replace function public.ai_profile_by_key(key text)
returns jsonb
language sql stable security definer set search_path = public as $$
  select jsonb_build_object(
    'site', p.site,
    'facts', a.facts,
    'confirmed_at', a.confirmed_at,
    'products', coalesce((
      select jsonb_agg(x) from (
        select jsonb_build_object('name', e->>'name', 'url', e->>'url', 'price', e->'price', 'currency', e->>'currency', 'inStock', e->'inStock') as x
          from jsonb_array_elements(coalesce(s.latest #> '{website,products}', '[]'::jsonb)) e
         where e->>'name' is not null
         limit 50) t), '[]'::jsonb))
    from ai_profiles a join projects p on p.id = a.project_id left join sites s on s.host = p.site
   where a.site_key = key and a.confirmed_at is not null
$$;
revoke execute on function public.ai_profile_by_key(text) from public, anon, authenticated;
grant execute on function public.ai_profile_by_key(text) to service_role;
