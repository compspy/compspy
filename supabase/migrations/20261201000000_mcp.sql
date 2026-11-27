-- Read-only AI connector. Apply after the app and AI plan migrations.
begin;

create extension if not exists pgcrypto;
alter table public.plans add column if not exists mcp_access boolean not null default false;
update public.plans set mcp_access = (id in ('spy_plus', 'agency', 'ai_agency'));

create table if not exists public.mcp_clients (
  id uuid primary key default gen_random_uuid(),
  name text not null,
  redirect_uris text[] not null,
  auth_method text not null check (auth_method in ('none', 'client_secret_basic', 'client_secret_post')),
  secret_hash text,
  created_at timestamptz not null default now()
);
create table if not exists public.mcp_connections (
  id uuid primary key default gen_random_uuid(),
  account_id uuid not null references public.accounts on delete cascade,
  user_id uuid not null references auth.users on delete cascade,
  client_id uuid not null references public.mcp_clients on delete cascade,
  created_at timestamptz not null default now(),
  last_used_at timestamptz,
  revoked_at timestamptz,
  grant_version uuid not null default gen_random_uuid(),
  call_day date,
  calls integer not null default 0,
  unique (user_id, account_id, client_id)
);
create table if not exists public.mcp_auth_requests (
  id uuid primary key default gen_random_uuid(),
  client_id uuid not null references public.mcp_clients on delete cascade,
  redirect_uri text not null,
  state text,
  challenge text not null,
  expires_at timestamptz not null default now() + interval '15 minutes',
  code_hash text unique,
  account_id uuid references public.accounts on delete cascade,
  user_id uuid references auth.users on delete cascade,
  completed_at timestamptz,
  used_at timestamptz
);
create table if not exists public.mcp_tokens (
  hash text primary key,
  kind text not null check (kind in ('access', 'refresh')),
  connection_id uuid not null references public.mcp_connections on delete cascade,
  grant_version uuid not null,
  expires_at timestamptz not null,
  used_at timestamptz
);
create index if not exists mcp_tokens_connection on public.mcp_tokens (connection_id);
create index if not exists mcp_connections_account on public.mcp_connections (account_id);
create index if not exists mcp_clients_created on public.mcp_clients (created_at);
create index if not exists mcp_auth_requests_expires on public.mcp_auth_requests (expires_at);
alter table public.mcp_clients enable row level security;
alter table public.mcp_connections enable row level security;
alter table public.mcp_auth_requests enable row level security;
alter table public.mcp_tokens enable row level security;
revoke all on public.mcp_clients, public.mcp_connections, public.mcp_auth_requests, public.mcp_tokens
  from public, anon, authenticated, service_role;

-- Registration is open to anyone (the MCP spec expects it), so cap it at 200 new apps an hour to keep
-- the free database plan safe from floods. Real apps register once and reuse their client id.
create or replace function public.mcp_register(client_name text, redirects text[], method text, digest text) returns uuid
language sql security definer set search_path = public, pg_temp as $$
  insert into mcp_clients(name, redirect_uris, auth_method, secret_hash)
    select client_name, redirects, method, digest
    where (select count(*) from mcp_clients where created_at > now() - interval '1 hour') < 200
  returning id
$$;

create or replace function public.mcp_auth_client(client uuid, method text, digest text) returns boolean
language sql stable security definer set search_path = public, pg_temp as $$
  select exists(select 1 from mcp_clients where id = client and auth_method = method and secret_hash is not distinct from digest)
$$;

-- Sign-in requests are created before anyone signs in, so old ones are cleared here and open ones are capped.
create or replace function public.mcp_create_request(client uuid, redirect text, oauth_state text, pkce text) returns uuid
language plpgsql security definer set search_path = public, pg_temp as $$
declare
  new_id uuid;
begin
  delete from mcp_auth_requests where expires_at < now() - interval '1 day';
  if (select count(*) from mcp_auth_requests where expires_at > now()) >= 2000 then return null; end if;
  insert into mcp_auth_requests(client_id, redirect_uri, state, challenge)
  select id, redirect, oauth_state, pkce from mcp_clients where id = client and redirect = any(redirect_uris)
  returning id into new_id;
  return new_id;
end $$;

create or replace function public.my_mcp_request(request_id uuid) returns jsonb
language sql stable security definer set search_path = public, pg_temp as $$
  select jsonb_build_object('client_name', c.name, 'redirect_uri', r.redirect_uri, 'accounts', coalesce((
    select jsonb_agg(jsonb_build_object('id', a.id, 'name', a.name,
      'eligible', coalesce(account_active(a), false) and p.mcp_access) order by a.name, a.id)
    from accounts a join plans p on p.id = a.plan where a.id in (select my_account_ids())
  ), '[]'::jsonb))
  from mcp_auth_requests r join mcp_clients c on c.id = r.client_id
  where r.id = request_id and r.expires_at > now() and r.completed_at is null and auth.uid() is not null
$$;

-- A null account represents a declined request. Only this response contains the raw code.
create or replace function public.approve_mcp_request(request_id uuid, account_id uuid) returns jsonb
language plpgsql security definer set search_path = public, extensions, pg_temp as $$
declare
  req mcp_auth_requests;
  code text;
begin
  if auth.uid() is null then return null; end if;
  if account_id is not null and not exists (
    select 1 from accounts a join plans p on p.id = a.plan
    where a.id = account_id and a.id in (select my_account_ids()) and account_active(a) and p.mcp_access
  ) then return null; end if;
  if account_id is not null then
    code := translate(encode(gen_random_bytes(32), 'base64'), '+/=', '-_');
  end if;
  update mcp_auth_requests r set completed_at = now(),
    expires_at = now() + interval '5 minutes', code_hash = encode(sha256(convert_to(code, 'UTF8')), 'hex'),
    account_id = approve_mcp_request.account_id, user_id = auth.uid()
  where r.id = request_id and r.expires_at > now() and r.completed_at is null
  returning * into req;
  if not found then return null; end if;
  -- The app appends response parameters using URLSearchParams.
  return jsonb_build_object('redirect_uri', req.redirect_uri, 'state', req.state, 'code', code);
end $$;

create or replace function public.my_mcp_connections() returns jsonb
language sql stable security definer set search_path = public, pg_temp as $$
  select coalesce(jsonb_agg(jsonb_build_object('id', x.id, 'account_id', x.account_id,
    'client_name', c.name, 'account_name', a.name, 'created_at', x.created_at, 'last_used_at', x.last_used_at)
    order by x.created_at desc), '[]'::jsonb)
  from mcp_connections x join mcp_clients c on c.id = x.client_id join accounts a on a.id = x.account_id
  where x.user_id = auth.uid() and x.account_id in (select my_account_ids()) and x.revoked_at is null
$$;

create or replace function public.revoke_mcp_connection(id uuid) returns boolean
language sql security definer set search_path = public, pg_temp as $$
  with revoked as (
    update mcp_connections x set revoked_at = now()
    where x.id = revoke_mcp_connection.id and x.user_id = auth.uid()
      and x.account_id in (select my_account_ids()) and x.revoked_at is null returning x.id
  ) select exists(select 1 from revoked)
$$;

create or replace function public.mcp_issue(connection uuid, version uuid, access_hash text, refresh_hash text) returns void
language sql set search_path = public, pg_temp as $$
  insert into mcp_tokens(hash, kind, connection_id, grant_version, expires_at) values
    (access_hash, 'access', connection, version, now() + interval '1 hour'),
    (refresh_hash, 'refresh', connection, version, now() + interval '30 days')
$$;

create or replace function public.mcp_exchange(code text, client uuid, redirect text, pkce text, access_hash text, refresh_hash text)
returns boolean language plpgsql security definer set search_path = public, pg_temp as $$
declare
  req mcp_auth_requests;
  conn mcp_connections;
begin
  update mcp_auth_requests r set used_at = now() where r.code_hash = code and r.client_id = client
    and r.redirect_uri = redirect and r.challenge = pkce and r.used_at is null and r.expires_at > now()
    and exists (select 1 from account_members m where m.account_id = r.account_id and m.user_id = r.user_id)
    and exists (select 1 from accounts a join plans p on p.id = a.plan
      where a.id = r.account_id and account_active(a) and p.mcp_access)
    returning * into req;
  if not found then return false; end if;
  insert into mcp_connections(user_id, account_id, client_id) values (req.user_id, req.account_id, client)
  on conflict (user_id, account_id, client_id) do update set
    revoked_at = null, grant_version = gen_random_uuid()
  returning * into conn;
  delete from mcp_tokens where connection_id = conn.id;
  perform mcp_issue(conn.id, conn.grant_version, access_hash, refresh_hash);
  return true;
end $$;

create or replace function public.mcp_refresh(token text, client uuid, access_hash text, refresh_hash text) returns boolean
language plpgsql security definer set search_path = public, pg_temp as $$
declare
  conn mcp_connections;
  old mcp_tokens;
begin
  -- Lock the connection before reading token state; refresh, revoke and reauthorization serialize here.
  select c.* into conn from mcp_connections c join mcp_tokens t on t.connection_id = c.id
    where t.hash = token and t.kind = 'refresh' and c.client_id = client for update of c;
  if not found or conn.revoked_at is not null then return false; end if;
  select * into old from mcp_tokens where hash = token and grant_version = conn.grant_version;
  if not found then return false; end if;
  if old.used_at is not null then
    update mcp_connections set revoked_at = now() where id = conn.id;
    return false;
  end if;
  if old.expires_at <= now() or not exists (
    select 1 from account_members m where m.user_id = conn.user_id and m.account_id = conn.account_id
  ) then return false; end if;
  update mcp_tokens set used_at = now() where hash = token;
  -- Expired tokens are no longer needed (an expired refresh token can't be replayed), so only live rows are kept.
  delete from mcp_tokens where connection_id = conn.id and expires_at <= now();
  perform mcp_issue(conn.id, conn.grant_version, access_hash, refresh_hash);
  return true;
end $$;

create or replace function public.mcp_revoke(token text, client uuid) returns void
language sql security definer set search_path = public, pg_temp as $$
  update mcp_connections c set revoked_at = now() from mcp_tokens t
  where t.hash = token and t.connection_id = c.id and t.grant_version = c.grant_version
    and c.client_id = client and c.revoked_at is null
$$;

create or replace function public.mcp_resolve(token text) returns jsonb
language sql stable security definer set search_path = public, pg_temp as $$
  select jsonb_build_object('account_id', a.id, 'user_id', c.user_id, 'plan', a.plan,
    'active', coalesce(account_active(a), false), 'mcp_access', p.mcp_access, 'lang', coalesce(u.lang, 'bg'))
  from mcp_tokens t join mcp_connections c on c.id = t.connection_id and c.grant_version = t.grant_version
  join accounts a on a.id = c.account_id join plans p on p.id = a.plan
  join account_members m on m.account_id = a.id and m.user_id = c.user_id
  left join profiles u on u.user_id = c.user_id
  where t.hash = token and t.kind = 'access' and t.expires_at > now() and c.revoked_at is null
$$;

-- All tool reads start from the access token. Scope shared snapshots and changes to
-- the selected project's own host and explicit rivals, just as my_hosts() does.
create or replace function public.mcp_read(token text, tool text, args jsonb) returns jsonb
language plpgsql security definer set search_path = public, pg_temp as $$
declare
  access jsonb;
  connection uuid;
  account uuid;
  p projects;
  today date := (now() at time zone 'UTC')::date;
  start_at integer := coalesce((args->>'offset')::integer, 0);
  page_size integer := least(200, greatest(1, coalesce((args->>'limit')::integer, 25)));
  hosts text[];
  rivals text[];
  rival text := args->>'rival';
  since_at timestamptz := coalesce((args->>'since')::timestamptz, now() - interval '7 days');
  result jsonb;
  summary jsonb;
  section text := args->>'section';
begin
  select c.id into connection from mcp_tokens t join mcp_connections c on c.id = t.connection_id
    where t.hash = token and t.kind = 'access' and t.expires_at > now() for update of c;
  if not found then return '{"error":"unauthorized"}'; end if;
  access := mcp_resolve(token);
  if access is null then return '{"error":"unauthorized"}'; end if;
  if not ((access->>'active')::boolean and (access->>'mcp_access')::boolean) then
    return jsonb_build_object('error', 'plan', 'lang', access->>'lang');
  end if;
  update mcp_connections set last_used_at = now(), call_day = today,
    calls = case when call_day = today then calls + 1 else 1 end
    where id = connection and (call_day is distinct from today or calls < 2000);
  if not found then return '{"error":"quota"}'; end if;

  account := (access->>'account_id')::uuid;
  if tool = 'list_projects' then
    select coalesce(jsonb_agg(item order by site, id), '[]') into result from (
      select p0.site, p0.id, jsonb_build_object('id', p0.id, 'site', p0.site, 'name', p0.name,
        'prepared_for', p0.prepared_for, 'plan', access->>'plan', 'last_report_at', p0.last_report_at,
        'rivals', array(select r.host from project_rivals r where r.project_id = p0.id order by r.host)) item
      from projects p0 where p0.account_id = account order by p0.site, p0.id offset start_at limit (page_size + 1)
    ) page;
    return jsonb_build_object('items', result);
  end if;

  select * into p from projects where id = (args->>'project_id')::uuid and account_id = account;
  if not found then return '{"error":"not_found"}'; end if;
  rivals := array(select r.host from project_rivals r where r.project_id = p.id order by r.host);
  hosts := array_prepend(p.site, rivals);
  if rival is not null and not (rival = any(case when tool = 'get_rival_changes' then hosts else rivals end)) then
    return '{"error":"not_found"}';
  end if;

  case tool
  when 'get_overview' then
    summary := p.summary;
    if summary is not null then
      summary := (summary - 'suggestions') || jsonb_build_object('rivals', coalesce((
        select jsonb_agg(item order by position) from
          jsonb_array_elements(coalesce(summary->'rivals', '[]')) with ordinality e(item, position)
        where item->>'host' = any(rivals)
      ), '[]'), 'matches', coalesce((
        select jsonb_agg(item order by position) from
          jsonb_array_elements(coalesce(summary->'matches', '[]')) with ordinality e(item, position)
        where item->>'rivalHost' = any(rivals)
      ), '[]'));
    end if;
    if section is null then
      return jsonb_build_object('summary_at', p.summary_at, 'summary', summary);
    elsif jsonb_typeof(summary->section) = 'array' then
      select coalesce(jsonb_agg(item order by position), '[]') into result from (
        select item, position from jsonb_array_elements(summary->section) with ordinality e(item, position)
        order by position offset start_at limit (page_size + 1)
      ) page;
      return jsonb_build_object('summary_at', p.summary_at, 'section', section, 'items', result);
    end if;
    return jsonb_build_object('summary_at', p.summary_at, 'section', section, 'value', summary->section);
  when 'get_price_comparison' then
    select coalesce(jsonb_agg(item order by position), '[]') into result from (
      select item, position from jsonb_array_elements(coalesce(p.summary->'matches', '[]')) with ordinality m(item, position)
      where item->>'rivalHost' = any(rivals)
      order by position offset start_at limit (page_size + 1)
    ) page;
    return jsonb_build_object('items', result, 'summary_at', p.summary_at);
  when 'get_rival_products' then
    select coalesce(jsonb_agg(item order by position), '[]') into result from (
      select entry as item, position from sites s cross join lateral
        jsonb_array_elements(coalesce(s.latest #> '{website,products}', '[]')) with ordinality e(entry, position)
      where s.host = rival and strpos(lower(e.entry->>'name'), lower(coalesce(args->>'search', ''))) > 0
      order by position offset start_at limit (page_size + 1)
    ) page;
    return jsonb_build_object('items', result, 'host', rival);
  when 'get_ai_visibility' then
    return jsonb_build_object('confirmed_at', (select a.confirmed_at from ai_profiles a where a.project_id = p.id),
      'score', coalesce(p.summary #> '{self,ai,score}', s.latest #> '{ai,score}'),
      'observed_checks', coalesce(p.summary #> '{self,ai,checks}', s.latest #> '{ai,checks}'),
      'generated_files', case when exists (select 1 from ai_profiles a where a.project_id = p.id and a.confirmed_at is not null)
        then jsonb_build_array('llms.txt', 'schema.json', 'snippet.html', 'robots.txt') else '[]'::jsonb end)
      from (select 1) x left join sites s on s.host = p.site;
  when 'get_latest_report' then
    return (select jsonb_build_object('created_at', r.created_at, 'html', r.html)
      from reports r where r.project_id = p.id order by r.created_at desc, r.id desc limit 1);
  else
    if tool = 'get_rival_ads' then
      hosts := rivals;
    elsif tool not in ('get_rival_changes', 'get_reviews') then
      return '{"error":"unknown_tool"}';
    end if;
    select coalesce(jsonb_agg(item order by at desc, id desc), '[]') into result from (
      select c.at, c.id, jsonb_build_object('host', c.host, 'at', c.at, 'kind', c.kind, 'data',
        case when c.kind = 'bad_review' then c.data - 'after' else c.data end) item
      from site_changes c
      where (tool <> 'get_rival_ads' or (args->>'feed') is distinct from 'active') and c.host = any(hosts) and (rival is null or c.host = rival) and c.at >= since_at
        and case tool
          when 'get_reviews' then c.kind in ('rating_changed', 'bad_review')
          when 'get_rival_ads' then c.kind in ('ad_started', 'ad_stopped')
          else not (args ? 'kinds') or (args->'kinds') ? c.kind
        end
      order by c.at desc, c.id desc offset start_at limit (page_size + 1)
    ) page;
    if tool = 'get_reviews' then
      return jsonb_build_object('items', result, 'ratings', coalesce((
        select jsonb_agg(jsonb_build_object('host', h.host, 'rating', s.latest #> '{reviews,rating}',
          'count', s.latest #> '{reviews,count}') order by h.host)
        from unnest(hosts) as h(host) left join sites s on s.host = h.host
      ), '[]'));
    end if;
    if tool = 'get_rival_ads' then
      return jsonb_build_object('items', result, 'active_ads', coalesce((
        select jsonb_agg(item order by host, position) from (
          select s.host, a.position, a.entry || jsonb_build_object('host', s.host) item
          from sites s cross join lateral
            jsonb_array_elements(coalesce(s.latest #> '{ads,active}', '[]')) with ordinality a(entry, position)
          where (args->>'feed') is distinct from 'changes' and s.host = any(hosts) and (rival is null or s.host = rival)
          order by s.host, a.position offset start_at limit (page_size + 1)
        ) page
      ), '[]'));
    end if;
    return jsonb_build_object('items', result);
  end case;
end $$;

revoke execute on function public.my_mcp_request(uuid), public.approve_mcp_request(uuid, uuid),
  public.my_mcp_connections(), public.revoke_mcp_connection(uuid) from public, anon, service_role;
grant execute on function public.my_mcp_request(uuid), public.approve_mcp_request(uuid, uuid),
  public.my_mcp_connections(), public.revoke_mcp_connection(uuid) to authenticated;

revoke execute on function public.mcp_issue(uuid, uuid, text, text) from public, anon, authenticated, service_role;
revoke execute on function public.mcp_register(text, text[], text, text), public.mcp_auth_client(uuid, text, text),
  public.mcp_create_request(uuid, text, text, text),
  public.mcp_exchange(text, uuid, text, text, text, text), public.mcp_refresh(text, uuid, text, text),
  public.mcp_revoke(text, uuid), public.mcp_resolve(text), public.mcp_read(text, text, jsonb)
  from public, anon, authenticated;
grant execute on function public.mcp_register(text, text[], text, text), public.mcp_auth_client(uuid, text, text),
  public.mcp_create_request(uuid, text, text, text),
  public.mcp_exchange(text, uuid, text, text, text, text), public.mcp_refresh(text, uuid, text, text),
  public.mcp_revoke(text, uuid), public.mcp_resolve(text), public.mcp_read(text, text, jsonb) to service_role;
commit;
