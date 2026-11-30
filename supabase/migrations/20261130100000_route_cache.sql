-- Google's routes, shared by everyone who asks for the same hop.
--
-- Every device already keeps the routes it has fetched (components/useLegs.js),
-- but each device pays for its own: a collaborator opening the same trip, or
-- the same person on their phone, asked Google again for every hop. Now
-- app/api/routes keeps Google's answer here and gives it to the next person
-- who asks for that hop, while it is fresh (lib/routeCache.js).
--
-- Only the server reads or writes it: RLS on and no policies, like
-- google_tokens. Safe to run twice.

create table if not exists public.route_cache (
  key         text primary key,
  answer      jsonb not null,
  fetched_at  timestamptz not null default now()
);

create index if not exists route_cache_fetched_idx on public.route_cache (fetched_at);

alter table public.route_cache enable row level security;

-- Newer Supabase projects no longer grant new tables to the service role by
-- default; without this the server's reads and writes come back 403 and every
-- route is asked of Google as before.
grant select, insert, update, delete on public.route_cache to service_role;
