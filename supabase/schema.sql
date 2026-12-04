-- ============================================================================
-- Wander — travel itinerary planner  (schema v2: no login, share-link access)
-- Paste this whole file into Supabase → SQL Editor → Run. Safe to re-run,
-- and safe to run on top of v1.
--
-- REQUIRED afterwards: Supabase → Authentication → Sign In / Providers →
-- enable "Anonymous sign-ins". The app creates a guest session on first visit.
-- ============================================================================

create extension if not exists pgcrypto;

-- ---------------------------------------------------------------- tables ---
create table if not exists public.trips (
  id          uuid primary key default gen_random_uuid(),
  owner_id    uuid not null references auth.users(id) on delete cascade,
  name        text not null,
  destination text default '',
  start_date  date,
  end_date    date,
  currency    text not null default 'SGD',
  budget      numeric(12,2),
  notes       text default '',
  created_at  timestamptz not null default now(),
  updated_at  timestamptz not null default now()
);

create table if not exists public.trip_members (
  trip_id    uuid not null references public.trips(id) on delete cascade,
  user_id    uuid not null references auth.users(id) on delete cascade,
  email      text,
  role       text not null default 'editor',
  created_at timestamptz not null default now(),
  primary key (trip_id, user_id)
);

create table if not exists public.activities (
  id          uuid primary key default gen_random_uuid(),
  trip_id     uuid not null references public.trips(id) on delete cascade,
  day         date not null,
  start_time  time,
  end_time    time,
  title       text not null,
  category    text not null default 'sightseeing',
  location    text default '',
  lat         double precision,
  lng         double precision,
  cost        numeric(12,2) not null default 0,
  booking_ref text default '',
  notes       text default '',
  sort_order  integer not null default 0,
  created_at  timestamptz not null default now(),
  updated_at  timestamptz not null default now()
);

create table if not exists public.packing_items (
  id         uuid primary key default gen_random_uuid(),
  trip_id    uuid not null references public.trips(id) on delete cascade,
  label      text not null,
  category   text not null default 'general',
  qty        integer not null default 1,
  packed     boolean not null default false,
  sort_order integer not null default 0,
  created_at timestamptz not null default now()
);

-- The private conversation Wander uses to remember how a trip was planned and
-- what its travellers later asked it to change. Messages disappear with the
-- trip and are readable only by people who can already open that trip.
create table if not exists public.trip_agent_messages (
  id         uuid primary key default gen_random_uuid(),
  trip_id    uuid not null references public.trips(id) on delete cascade,
  user_id    uuid references auth.users(id) on delete set null,
  role       text not null check (role in ('user', 'assistant')),
  kind       text not null default 'message',
  content    text not null,
  meta       jsonb not null default '{}'::jsonb,
  created_at timestamptz not null default now()
);

-- The trip Assistant's conversations, private to the person who had them:
-- one row per conversation, its turns in `messages`. See
-- migrations/20261122090000_trip_chats.sql.
create table if not exists public.trip_chats (
  id          uuid primary key default gen_random_uuid(),
  trip_id     uuid not null references public.trips(id) on delete cascade,
  user_id     uuid not null default auth.uid() references auth.users(id) on delete cascade,
  title       text not null default '',
  messages    jsonb not null default '[]'::jsonb,
  created_at  timestamptz not null default now(),
  updated_at  timestamptz not null default now()
);

-- A trip plan while the server writes it, so it outlives a sleeping browser
-- tab: private to the person who asked, scratch that is cleared after a day.
-- See migrations/20261128090000_plan_drafts.sql.
create table if not exists public.plan_drafts (
  id          uuid primary key default gen_random_uuid(),
  user_id     uuid not null default auth.uid() references auth.users(id) on delete cascade,
  status      text not null default 'running'
              check (status in ('running', 'done', 'stopped', 'cancelled')),
  plan        jsonb not null default '{}'::jsonb,
  created_at  timestamptz not null default now(),
  updated_at  timestamptz not null default now()
);
create index if not exists plan_drafts_user_idx on public.plan_drafts (user_id, created_at);

-- Bookmarks on the trip map: places someone on the trip wants to keep in view
-- without putting them on a day yet, optionally in one of the trip's own
-- categories, each with an emoji to mark its pins ("🍜 Ramen"). They belong to
-- the trip, like activities. A person's own places stay on the globe
-- (saved_places). The app treats both tables as optional.
-- See migrations/20261204090000_trip_bookmarks.sql.
create table if not exists public.trip_bookmark_categories (
  id          uuid primary key default gen_random_uuid(),
  trip_id     uuid not null references public.trips(id) on delete cascade,
  name        text not null check (char_length(btrim(name)) between 1 and 40),
  -- One emoji, or none. A flag or a family is several code points.
  emoji       text not null default '' check (char_length(emoji) <= 16),
  sort_order  integer not null default 0,
  created_at  timestamptz not null default now()
);
create index if not exists trip_bookmark_categories_trip_idx
  on public.trip_bookmark_categories (trip_id, sort_order, created_at);

create table if not exists public.trip_bookmarks (
  id          uuid primary key default gen_random_uuid(),
  trip_id     uuid not null references public.trips(id) on delete cascade,
  -- Deleting a category keeps its bookmarks, without one.
  category_id uuid references public.trip_bookmark_categories(id) on delete set null,
  name        text not null check (char_length(name) between 1 and 200),
  address     text not null default '',
  lat         double precision not null check (lat between -90 and 90),
  lng         double precision not null check (lng between -180 and 180),
  place_id    text,
  photo_ref   text,
  note        text not null default '' check (char_length(note) <= 2000),
  created_by  uuid default auth.uid() references auth.users(id) on delete set null,
  created_at  timestamptz not null default now(),
  updated_at  timestamptz not null default now()
);
create index if not exists trip_bookmarks_trip_idx on public.trip_bookmarks (trip_id, created_at);
-- One bookmark per place in a trip: saving it again moves it to another category.
create unique index if not exists trip_bookmarks_trip_place_idx
  on public.trip_bookmarks (trip_id, place_id) where place_id is not null;

-- ------------------------------------------------- v1 -> v2 column adds ----
alter table public.trip_members add column if not exists display_name text;
alter table public.trips        add column if not exists share_code   text;

-- Place identity, so a stop can be re-resolved and illustrated without asking
-- the geocoder again. photo_ref is a provider photo handle, not a URL: photo
-- URLs are short-lived and are built on demand by /api/places/photo.
alter table public.activities add column if not exists place_id  text;
alter table public.activities add column if not exists photo_ref text;

-- Transport is a parent type, not a leaf. A flight and a bus ride are both
-- "transport" and share almost nothing: one has a terminal, a gate and a seat,
-- the other has a stop and a departure board. The subtype says which, and the
-- fields that only that subtype has live in `details` rather than as twenty
-- mostly-null columns on every activity in the trip.
alter table public.activities add column if not exists subtype text;
alter table public.activities add column if not exists details  jsonb not null default '{}'::jsonb;
alter table public.trips      add column if not exists cover_ref text;
-- A cover of the trip's own: the path of a picture in the trip-covers bucket
-- (supabase/migrations/20260927090000_trip_covers.sql), uploaded or drawn for it.
alter table public.trips      add column if not exists cover_path text;

alter table public.trips add column if not exists timezone text;
alter table public.trips add column if not exists budget_member_ids uuid[];

-- A trip that has been deleted keeps its row and everything under it; this is
-- when. Set only by public.delete_trip() (below), and read by the policies and
-- helper functions, which treat a trip with it set as not there. There is no
-- hard delete: see the privileges section.
alter table public.trips add column if not exists deleted_at timestamptz;

-- When this person put the trip away. It is on their membership, not on the
-- trip, because a shared trip is finished for one traveller before it is for
-- another: archiving moves it off your own list and leaves everyone else's
-- alone. Nothing else reads it. members_update already lets a person change
-- their own row, so archiving is a plain UPDATE.
alter table public.trip_members add column if not exists archived_at timestamptz;

-- Whether this trip sends you email (the daily briefing): your own switch,
-- in Trip settings, beside the account-wide one in Settings. members_update
-- already lets a person change their own row.
alter table public.trip_members add column if not exists notify boolean not null default true;

-- The event this activity became in someone's Google Calendar, so a second
-- sync updates what it wrote the first time instead of adding it all again.
alter table public.activities add column if not exists google_event_id text;

-- The train route chosen for the way to this activity, in Japan: the lines to
-- prefer and the activity before it they were chosen from, so a reordered day
-- leaves the choice alone. { "after": "<id>", "lines": ["Marunouchi Line"] }
alter table public.activities add column if not exists transit_pick jsonb;

-- The stop this one is inside: a shop in Ginza, a stall in a market, one
-- level deep, on the same day. No foreign key on purpose: a stop whose parent
-- is gone or on another day just stands on its own again, and undoing the
-- parent's delete (which re-inserts it with the same id) brings the group back.
alter table public.activities add column if not exists parent_id uuid;

-- ------------------------------------------------------- google calendar ---
-- A long-lived key to somebody's calendar, which is not the same kind of thing
-- as a trip and is not stored like one.
--
-- Row level security is enabled and there are deliberately NO policies: with
-- RLS on and nothing granted, a user's own JWT can neither read nor write this
-- table, and neither can anyone else's. Only the service role reaches it, from
-- route handlers on the server. The browser hands the refresh token over once,
-- at the moment Google issues it, and never sees it again.
create table if not exists public.google_tokens (
  user_id       uuid primary key references auth.users(id) on delete cascade,
  refresh_token text not null,
  access_token  text,
  expires_at    timestamptz,
  scope         text not null default '',
  updated_at    timestamptz not null default now()
);
alter table public.google_tokens enable row level security;

-- ------------------------------------------------------------ route cache ---
-- Google's answer for one way between two points, shared by everyone: when a
-- collaborator, or the same person on another device, opens a hop someone has
-- already routed, the server answers from here instead of paying Google again.
-- `key` is mode and both points (lib/routeCache.js); `answer` is what
-- /api/routes returned. Rows are read only while fresh and are overwritten
-- when asked again, and the server clears out old ones now and then.
--
-- Like google_tokens: RLS on and no policies, so no JWT can read or write it;
-- only the service role does, from app/api/routes.
create table if not exists public.route_cache (
  key         text primary key,
  answer      jsonb not null,
  fetched_at  timestamptz not null default now()
);
create index if not exists route_cache_fetched_idx on public.route_cache (fetched_at);
alter table public.route_cache enable row level security;
-- Newer projects no longer grant new tables to the service role by default.
grant select, insert, update, delete on public.route_cache to service_role;

-- ---------------------------------------------------- email notifications ---
-- One row per person: whether Wander may email them, when the daily briefing
-- goes and what is in it, and the address they confirmed (lib/notify,
-- app/api/notify). A table rather than user_metadata because the scheduled
-- send has to find everyone who is due, across all accounts.
--
-- notification_log is one row per email, claimed by its key (briefing +
-- person + trip + day) before it is sent, so two runs of the schedule can
-- never both send it; a failed send is marked and tried again on the next run.
--
-- Like google_tokens: RLS on and no policies, so no JWT reads or writes
-- either table, only the server. That is what stops a person marking an
-- address confirmed that they never confirmed.
-- See migrations/20261203100000_email_notifications.sql.
create table if not exists public.notification_settings (
  user_id         uuid primary key references auth.users(id) on delete cascade,
  enabled         boolean not null default false,
  briefing        text not null default 'morning'
                  check (briefing in ('off', 'morning', 'evening')),
  briefing_hour   smallint not null default 7 check (briefing_hour between 0 and 23),
  sections        text[] not null default array['bookings', 'weather', 'notes', 'trip_notes', 'packing'],
  timezone        text,
  email           text,
  confirmed_at    timestamptz,
  confirm_sent_at timestamptz,
  token           uuid not null default gen_random_uuid(),
  created_at      timestamptz not null default now(),
  updated_at      timestamptz not null default now()
);
create unique index if not exists notification_settings_token_idx on public.notification_settings (token);
-- The briefing's time is any time of day: briefing_hour and this minute.
alter table public.notification_settings
  add column if not exists briefing_minute smallint not null default 0
  check (briefing_minute between 0 and 59);
-- The email's colours: a theme's id from lib/notify/themes.js (the app
-- falls back to paper for one it does not know).
alter table public.notification_settings
  add column if not exists email_theme text not null default 'paper'
  check (email_theme ~ '^[a-z]{1,24}$');
-- The trip's own notes joined the briefing's sections after the table did.
alter table public.notification_settings
  alter column sections set default array['bookings', 'weather', 'notes', 'trip_notes', 'packing'];
alter table public.notification_settings enable row level security;

create table if not exists public.notification_log (
  key         text primary key,
  user_id     uuid not null references auth.users(id) on delete cascade,
  trip_id     uuid references public.trips(id) on delete cascade,
  kind        text not null,
  status      text not null default 'sending' check (status in ('sending', 'sent', 'failed')),
  attempts    smallint not null default 1,
  provider_id text,
  error       text,
  created_at  timestamptz not null default now(),
  updated_at  timestamptz not null default now()
);
create index if not exists notification_log_user_idx on public.notification_log (user_id, created_at);
alter table public.notification_log enable row level security;

grant select, insert, update, delete on public.notification_settings to service_role;
grant select, insert, update, delete on public.notification_log to service_role;

-- ---------------------------------------------------------- saved places ---
-- The globe: places someone has been, from before Wander or outside it, and
-- places they want to go. They belong to a person rather than a trip, so only
-- the person who saved them can see them.
create table if not exists public.saved_places (
  id         uuid primary key default gen_random_uuid(),
  user_id    uuid not null default auth.uid() references auth.users(id) on delete cascade,
  kind       text not null check (kind in ('want', 'been')),
  name       text not null,
  label      text not null default '',
  lat        double precision not null check (lat between -90 and 90),
  lng        double precision not null check (lng between -180 and 180),
  place_id   text,
  photo_ref  text,
  guide      text,
  created_at timestamptz not null default now()
);
create index if not exists saved_places_user_idx on public.saved_places (user_id, created_at);
-- One pin per place and per guide: saving twice moves it rather than doubling it.
create unique index if not exists saved_places_user_place_idx
  on public.saved_places (user_id, place_id) where place_id is not null;
create unique index if not exists saved_places_user_guide_idx
  on public.saved_places (user_id, guide) where guide is not null;

alter table public.saved_places enable row level security;
grant select, insert, update, delete on public.saved_places to authenticated;
drop policy if exists saved_places_own on public.saved_places;
create policy saved_places_own on public.saved_places for all to authenticated
  using (user_id = auth.uid())
  with check (user_id = auth.uid());

-- ------------------------------------------------------------ favourites ---
-- Favourites: trips and guides someone wants to keep close. A trip they are
-- on, whatever its dates, or a guide by its slug. They belong to a person
-- rather than a trip — favouriting a shared trip marks it for you, not for
-- everyone on it — so only the person who made one can see it.
create table if not exists public.favourites (
  id         uuid primary key default gen_random_uuid(),
  user_id    uuid not null default auth.uid() references auth.users(id) on delete cascade,
  trip_id    uuid references public.trips(id) on delete cascade,
  guide      text,
  created_at timestamptz not null default now(),
  -- One thing per favourite: a trip or a guide, never both, never neither.
  constraint favourites_one_thing check ((trip_id is null) <> (guide is null))
);
create unique index if not exists favourites_user_trip_idx
  on public.favourites (user_id, trip_id) where trip_id is not null;
create unique index if not exists favourites_user_guide_idx
  on public.favourites (user_id, guide) where guide is not null;

alter table public.favourites enable row level security;
grant select, insert, delete on public.favourites to authenticated;
drop policy if exists favourites_read_own on public.favourites;
create policy favourites_read_own on public.favourites for select to authenticated
  using (user_id = auth.uid());
drop policy if exists favourites_delete_own on public.favourites;
create policy favourites_delete_own on public.favourites for delete to authenticated
  using (user_id = auth.uid());
-- A trip can only be favourited by someone on it.
drop policy if exists favourites_insert_own on public.favourites;
create policy favourites_insert_own on public.favourites for insert to authenticated
  with check (user_id = auth.uid() and (trip_id is null or public.is_trip_member(trip_id)));

-- ---------------------------------------------------------------- guides ---
-- Trips written as journals. One table is both the catalogue and the guide
-- service's work queue: a row starts as a brief ('queued'), is written and
-- reviewed ('working'), and ends 'published', 'draft' or 'rejected'.
--
-- The one table `anon` can read, and only its published rows: guides are
-- public pages. Nothing is writable except by the service role the guide
-- service runs with.
create table if not exists public.guides (
  id           uuid primary key default gen_random_uuid(),
  slug         text unique check (slug is null or slug ~ '^[a-z0-9]+(-[a-z0-9]+)*$'),
  status       text not null default 'queued'
               check (status in ('queued', 'working', 'draft', 'published', 'rejected', 'archived')),
  source       text not null default 'generated' check (source in ('editorial', 'generated')),
  brief        text not null default '',
  doc          jsonb,
  summary      jsonb,
  review       jsonb not null default '{}'::jsonb,
  version      integer not null default 0,
  attempts     integer not null default 0,
  last_error   text,
  checked_at   timestamptz,
  published_at timestamptz,
  created_at   timestamptz not null default now(),
  updated_at   timestamptz not null default now()
);
create index if not exists guides_status_idx on public.guides (status, published_at);

alter table public.guides enable row level security;
grant select on public.guides to anon, authenticated;
-- Newer Supabase projects no longer grant new tables to the service role by
-- default, and the guide service writes with it.
grant select, insert, update, delete on public.guides to service_role;
drop policy if exists guides_read_published on public.guides;
create policy guides_read_published on public.guides for select to anon, authenticated
  using (status = 'published');

create index if not exists activities_trip_day_idx on public.activities (trip_id, day);
create index if not exists packing_trip_idx        on public.packing_items (trip_id);
create index if not exists members_user_idx        on public.trip_members (user_id);
create index if not exists agent_messages_trip_idx on public.trip_agent_messages (trip_id, created_at);
create index if not exists trip_chats_user_trip_idx on public.trip_chats (user_id, trip_id, updated_at desc);

-- ------------------------------------------------------- helper functions ---
create or replace function public.gen_share_code()
returns text language sql volatile as $fn$
  select lower(substr(replace(gen_random_uuid()::text, '-', ''), 1, 12));
$fn$;

update public.trips set share_code = public.gen_share_code() where share_code is null;
alter table public.trips alter column share_code set default public.gen_share_code();
alter table public.trips alter column share_code set not null;
create unique index if not exists trips_share_code_idx on public.trips (share_code);

-- SECURITY DEFINER so they bypass RLS; this is what stops policy recursion
-- between trips <-> trip_members.
--
-- A deleted trip has no members and no owner. These two are what the policies
-- on every table that hangs off a trip ask, so this is the one place that
-- closes activities, packing, the agent's messages, the planning desk,
-- favourites and the cover and desk-picture buckets behind a deleted trip.
create or replace function public.is_trip_member(p_trip uuid)
returns boolean language sql security definer stable
set search_path = public as $fn$
  select exists (
    select 1
    from public.trip_members m
    join public.trips t on t.id = m.trip_id
    where m.trip_id = p_trip and m.user_id = auth.uid() and t.deleted_at is null
  );
$fn$;

create or replace function public.is_trip_owner(p_trip uuid)
returns boolean language sql security definer stable
set search_path = public as $fn$
  select exists (
    select 1 from public.trips t
    where t.id = p_trip and t.owner_id = auth.uid() and t.deleted_at is null
  );
$fn$;

create or replace function public.my_display_name()
returns text language sql security definer stable
set search_path = public as $fn$
  -- Their own answer, then whatever the provider supplied (Google sends
  -- full_name), then the address itself. Everyone has an account now, so there
  -- is always something better than a placeholder.
  select coalesce(
    nullif(u.raw_user_meta_data ->> 'display_name', ''),
    nullif(u.raw_user_meta_data ->> 'full_name', ''),
    nullif(u.raw_user_meta_data ->> 'name', ''),
    nullif(split_part(u.email, '@', 1), ''),
    'Traveller'
  )
  from auth.users u where u.id = auth.uid();
$fn$;

-- Creating a trip auto-enrols the creator as owner-member.
create or replace function public.add_owner_as_member()
returns trigger language plpgsql security definer
set search_path = public as $fn$
begin
  insert into public.trip_members (trip_id, user_id, display_name, email, role)
  values (new.id, new.owner_id,
          (select coalesce(
             nullif(u.raw_user_meta_data ->> 'display_name', ''),
             nullif(u.raw_user_meta_data ->> 'full_name', ''),
             nullif(u.raw_user_meta_data ->> 'name', ''),
             nullif(split_part(u.email, '@', 1), ''),
             'Traveller')
           from auth.users u where u.id = new.owner_id),
          (select u.email from auth.users u where u.id = new.owner_id),
          'owner')
  on conflict (trip_id, user_id) do nothing;
  return new;
end;
$fn$;

drop trigger if exists trips_add_owner on public.trips;
create trigger trips_add_owner
  after insert on public.trips
  for each row execute function public.add_owner_as_member();

-- Anyone holding a trip's share code becomes an editor on it. This runs as its
-- owner, so the policies do not hold it back: it has to leave a deleted trip
-- alone itself, or an old link would enrol someone in a trip they cannot open.
create or replace function public.join_trip_by_code(p_code text)
returns uuid language plpgsql security definer
set search_path = public as $fn$
declare
  v_trip uuid;
begin
  if auth.uid() is null then
    raise exception 'Not signed in.';
  end if;

  select t.id into v_trip from public.trips t
  where t.share_code = lower(trim(p_code)) and t.deleted_at is null;

  if v_trip is null then
    raise exception 'That share link is not valid.';
  end if;

  -- Email too: everyone has an account now, so a member list can say who
  -- someone actually is rather than showing a name with nothing behind it.
  insert into public.trip_members (trip_id, user_id, display_name, email, role)
  values (v_trip, auth.uid(), public.my_display_name(),
          (select u.email from auth.users u where u.id = auth.uid()), 'editor')
  on conflict (trip_id, user_id) do nothing;

  return v_trip;
end;
$fn$;

-- The only way to delete a trip, and it only hides it: sets deleted_at. A plain
-- UPDATE cannot do this, because a row that has stopped being visible fails the
-- SELECT policy that is checked against an updated row — the rule that hides
-- deleted trips would also forbid deleting one. A function that runs as its
-- owner can set the column, so it checks for itself that the caller owns the
-- trip. A trip that is already deleted, or was never there, is refused the same
-- way as one that belongs to somebody else.
create or replace function public.delete_trip(p_trip uuid)
returns void language plpgsql security definer
set search_path = public as $fn$
begin
  if auth.uid() is null then
    raise exception 'Not signed in.';
  end if;

  update public.trips
     set deleted_at = now(), updated_at = now()
   where id = p_trip and owner_id = auth.uid() and deleted_at is null;

  if not found then
    raise exception 'Only the owner can delete a trip.' using errcode = '42501';
  end if;
end;
$fn$;

grant execute on function public.join_trip_by_code(text) to authenticated, anon;
grant execute on function public.my_display_name() to authenticated, anon;
revoke all on function public.delete_trip(uuid) from public;
grant execute on function public.delete_trip(uuid) to authenticated;

-- v1 invite machinery is no longer used.
drop function if exists public.claim_my_invites();
drop table if exists public.trip_invites cascade;

-- -------------------------------------------------------------- privileges ---
-- Grants and RLS are two separate gates: a policy can only permit what the
-- role has also been granted, so without these every request comes back 403
-- "permission denied" no matter how permissive the policies are. Newer
-- Supabase versions stopped handing new public tables to anon/authenticated by
-- default, so grant explicitly rather than relying on default privileges.
--
-- Only `authenticated` needs them: that is the role every policy below is
-- written for, and since sign-in became mandatory it is the only role any
-- request to these tables can arrive with. `anon` — a visitor with no session
-- at all — deliberately gets nothing, which is what makes leaving anonymous
-- sign-ins switched off on the project a real boundary rather than a setting.
grant usage on schema public to anon, authenticated;
grant select, insert, update, delete
  on public.trip_members, public.activities, public.packing_items,
     public.trip_bookmarks, public.trip_bookmark_categories
  to authenticated;
-- A trip is never deleted for good: public.delete_trip() hides it. Not granted,
-- and revoked for a database that was given the grant before this was written
-- (and from anon, for one whose default privileges hand it out). The trips_delete
-- policy is gone as well, so there are two locks, not one.
grant select, insert, update on public.trips to authenticated;
revoke delete on public.trips from anon, authenticated;
grant select, insert on public.trip_agent_messages to authenticated;
-- A chat is one person's own; deleting it means deleting it.
grant select, insert, update, delete on public.trip_chats to authenticated;
grant select, insert, update, delete on public.plan_drafts to authenticated;
-- The server's own reach (the service role), granted outright because newer
-- projects no longer hand it new tables. Deleting an account (app/api/account)
-- hands the person's shared trips on first and revokes their calendar token;
-- the calendar routes keep that token. See
-- migrations/20261203090000_account_deletion_grants.sql.
grant select, update on public.trips to service_role;
grant select, update on public.trip_members to service_role;
grant select, insert, update, delete on public.google_tokens to service_role;
-- The scheduled email (app/api/notify/tick) reads each trip's day and what is
-- still to pack. See migrations/20261203100000_email_notifications.sql.
grant select on public.activities, public.packing_items to service_role;

-- --------------------------------------------------------------- row-level ---
alter table public.trips         enable row level security;
alter table public.trip_members  enable row level security;
alter table public.activities    enable row level security;
alter table public.packing_items enable row level security;
alter table public.trip_agent_messages enable row level security;
alter table public.trip_chats enable row level security;
alter table public.plan_drafts enable row level security;
alter table public.trip_bookmark_categories enable row level security;
alter table public.trip_bookmarks enable row level security;

-- Deleted trips are invisible, and cannot be changed by a plain UPDATE either:
-- the WITH CHECK is what stops a member deleting a trip by setting deleted_at
-- themselves, and what stops anyone bringing one back that way.
drop policy if exists trips_select on public.trips;
create policy trips_select on public.trips for select to authenticated
  using (deleted_at is null and (owner_id = auth.uid() or public.is_trip_member(id)));

drop policy if exists trips_insert on public.trips;
create policy trips_insert on public.trips for insert to authenticated
  with check (owner_id = auth.uid());

drop policy if exists trips_update on public.trips;
create policy trips_update on public.trips for update to authenticated
  using (deleted_at is null and (owner_id = auth.uid() or public.is_trip_member(id)))
  with check (deleted_at is null and (owner_id = auth.uid() or public.is_trip_member(id)));

-- There is no policy that lets anyone delete a trip. This drops the one a
-- database built before soft delete still has.
drop policy if exists trips_delete on public.trips;

drop policy if exists members_select on public.trip_members;
create policy members_select on public.trip_members for select to authenticated
  using (user_id = auth.uid() or public.is_trip_member(trip_id));

drop policy if exists members_insert on public.trip_members;
create policy members_insert on public.trip_members for insert to authenticated
  with check (public.is_trip_owner(trip_id));

drop policy if exists members_update on public.trip_members;
create policy members_update on public.trip_members for update to authenticated
  using (user_id = auth.uid())
  with check (user_id = auth.uid());

drop policy if exists members_delete on public.trip_members;
create policy members_delete on public.trip_members for delete to authenticated
  using (public.is_trip_owner(trip_id) or user_id = auth.uid());

drop policy if exists activities_all on public.activities;
create policy activities_all on public.activities for all to authenticated
  using (public.is_trip_member(trip_id))
  with check (public.is_trip_member(trip_id));

drop policy if exists packing_all on public.packing_items;
create policy packing_all on public.packing_items for all to authenticated
  using (public.is_trip_member(trip_id))
  with check (public.is_trip_member(trip_id));

drop policy if exists bookmark_categories_all on public.trip_bookmark_categories;
create policy bookmark_categories_all on public.trip_bookmark_categories for all to authenticated
  using (public.is_trip_member(trip_id))
  with check (public.is_trip_member(trip_id));

-- A bookmark's category must be one of its own trip's.
drop policy if exists bookmarks_all on public.trip_bookmarks;
create policy bookmarks_all on public.trip_bookmarks for all to authenticated
  using (public.is_trip_member(trip_id))
  with check (
    public.is_trip_member(trip_id)
    and (category_id is null or exists (
      select 1 from public.trip_bookmark_categories c
      where c.id = category_id and c.trip_id = trip_bookmarks.trip_id))
  );

drop policy if exists agent_messages_select on public.trip_agent_messages;
create policy agent_messages_select on public.trip_agent_messages for select to authenticated
  using (public.is_trip_member(trip_id));

drop policy if exists agent_messages_insert on public.trip_agent_messages;
create policy agent_messages_insert on public.trip_agent_messages for insert to authenticated
  with check (public.is_trip_member(trip_id) and user_id = auth.uid());

-- Only the person who asked, and only while they are still on the trip.
drop policy if exists trip_chats_own on public.trip_chats;
create policy trip_chats_own on public.trip_chats for all to authenticated
  using (user_id = auth.uid() and public.is_trip_member(trip_id))
  with check (user_id = auth.uid() and public.is_trip_member(trip_id));

drop policy if exists plan_drafts_own on public.plan_drafts;
create policy plan_drafts_own on public.plan_drafts for all to authenticated
  using (user_id = auth.uid())
  with check (user_id = auth.uid());

-- ---------------------------------------------------------------- realtime ---
alter table public.trips         replica identity full;
alter table public.trip_members  replica identity full;
alter table public.activities    replica identity full;
alter table public.packing_items replica identity full;
alter table public.trip_agent_messages replica identity full;
alter table public.trip_bookmark_categories replica identity full;
alter table public.trip_bookmarks replica identity full;

do $do$
declare t text;
begin
  foreach t in array array['trips','trip_members','activities','packing_items','trip_agent_messages',
                           'trip_bookmark_categories','trip_bookmarks'] loop
    begin
      execute format('alter publication supabase_realtime add table public.%I', t);
    exception when others then null;
    end;
  end loop;
end;
$do$;
