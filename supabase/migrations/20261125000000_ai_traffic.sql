-- AI crawler visits, visits from AI assistants and free-check requests from them (site/lib/ai-traffic.js).
-- Written by the website (Vercel middleware and /api/free-check) with the secret key; read by the weekly
-- report (.github/workflows/ai-traffic.yml). Row level security is on with no policies, so the public
-- (anon) key can neither read nor write it. Rows older than 400 days are deleted by the weekly report.
--
-- Privacy: IP addresses are kept only for crawler rows, to check them against the operators' published
-- ranges. Referral and conversion rows hold no IP, no user agent and no link to a lead.

create table if not exists public.ai_traffic (
  id        bigint generated always as identity primary key,
  at        timestamptz not null default now(),
  kind      text not null check (kind in ('crawler', 'referral', 'conversion')),
  agent     text not null check (length(agent) <= 60),
  operator  text check (length(operator) <= 40),
  purpose   text check (purpose in ('search', 'user', 'training', 'ads', 'tool', 'other')),
  path      text check (length(path) <= 300),
  ip        inet,
  ref_host  text check (length(ref_host) <= 60),
  utm_source text check (length(utm_source) <= 60),
  country   text check (length(country) <= 2),
  constraint ai_traffic_ip_only_for_crawlers check (kind = 'crawler' or ip is null)
);

create index if not exists ai_traffic_at on public.ai_traffic (at desc);

alter table public.ai_traffic enable row level security;
revoke all on public.ai_traffic from anon, authenticated;
