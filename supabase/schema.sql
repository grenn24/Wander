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

-- Files attached to an activity (tickets, confirmations), stored in the private
-- activity-files bucket at <trip id>/<random name>. activity_id is not a foreign
-- key: deleting an activity keeps its files, so Undo and restoring a version
-- bring them back. The app treats the table as optional. The bucket is not in
-- this file: see migrations/20261205100000_activity_files.sql.
create table if not exists public.activity_files (
  id          uuid primary key default gen_random_uuid(),
  trip_id     uuid not null references public.trips(id) on delete cascade,
  activity_id uuid not null,
  name        text not null check (char_length(name) between 1 and 255),
  path        text not null unique,
  mime        text not null default '',
  size        bigint not null default 0,
  created_by  uuid default auth.uid() references auth.users(id) on delete set null,
  created_at  timestamptz not null default now()
);
create index if not exists activity_files_trip_idx on public.activity_files (trip_id, created_at);
create index if not exists activity_files_activity_idx on public.activity_files (activity_id);

-- What a trip actually spent, one row per receipt or payment, as paid and in
-- the trip's currency of the time, with the rate and where it came from. A
-- receipt lives in the private trip-receipts bucket at <trip id>/<random name>;
-- activity_id (not a foreign key) is the stop it was for. The app treats the
-- table as optional. The bucket is not in this file: see
-- migrations/20261206120000_trip_expenses.sql.
create table if not exists public.trip_expenses (
  id            uuid primary key default gen_random_uuid(),
  trip_id       uuid not null references public.trips(id) on delete cascade,
  label         text not null check (char_length(label) between 1 and 200),
  amount        numeric(14,2) not null check (amount >= 0),
  currency      text not null check (currency ~ '^[A-Z]{3}$'),
  amount_trip   numeric(14,2) check (amount_trip is null or amount_trip >= 0),
  trip_currency text check (trip_currency is null or trip_currency ~ '^[A-Z]{3}$'),
  rate          numeric(24,12) check (rate is null or rate > 0),
  rate_on       date,
  rate_from     text check (rate_from is null or rate_from in ('same', 'ecb', 'web', 'typed')),
  spent_on      date,
  category      text not null default 'other'
                check (category in ('sightseeing', 'food', 'transport', 'lodging', 'activity', 'shopping', 'other')),
  paid_by       uuid references auth.users(id) on delete set null,
  activity_id   uuid,
  receipt_path  text unique,
  receipt_name  text check (receipt_name is null or char_length(receipt_name) between 1 and 255),
  receipt_mime  text,
  receipt_size  bigint,
  note          text not null default '' check (char_length(note) <= 1000),
  created_by    uuid default auth.uid() references auth.users(id) on delete set null,
  created_at    timestamptz not null default now(),
  updated_at    timestamptz not null default now()
);
create index if not exists trip_expenses_trip_idx on public.trip_expenses (trip_id, spent_on, created_at);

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
-- The insert policy needs public.is_trip_member, so it is made with the other
-- row-level policies, after the functions: here, a fresh database stopped on it.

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
-- A file is added or taken away, never changed.
grant select, insert, delete on public.activity_files to authenticated;
grant select, insert, update, delete on public.trip_expenses to authenticated;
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
alter table public.activity_files enable row level security;
alter table public.trip_expenses enable row level security;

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

drop policy if exists activity_files_read on public.activity_files;
create policy activity_files_read on public.activity_files for select to authenticated
  using (public.is_trip_member(trip_id));

-- Only onto an activity of the same trip, and only as yourself.
drop policy if exists activity_files_add on public.activity_files;
create policy activity_files_add on public.activity_files for insert to authenticated
  with check (
    public.is_trip_member(trip_id)
    and created_by = auth.uid()
    and split_part(path, '/', 1) = trip_id::text
    and exists (select 1 from public.activities a
                where a.id = activity_files.activity_id and a.trip_id = activity_files.trip_id)
  );

drop policy if exists activity_files_remove on public.activity_files;
create policy activity_files_remove on public.activity_files for delete to authenticated
  using (public.is_trip_member(trip_id));

drop policy if exists trip_expenses_read on public.trip_expenses;
create policy trip_expenses_read on public.trip_expenses for select to authenticated
  using (public.is_trip_member(trip_id));

-- Only as yourself, and a receipt only from the trip's own folder.
drop policy if exists trip_expenses_add on public.trip_expenses;
create policy trip_expenses_add on public.trip_expenses for insert to authenticated
  with check (
    public.is_trip_member(trip_id)
    and created_by = auth.uid()
    and (receipt_path is null or split_part(receipt_path, '/', 1) = trip_id::text)
  );

drop policy if exists trip_expenses_change on public.trip_expenses;
create policy trip_expenses_change on public.trip_expenses for update to authenticated
  using (public.is_trip_member(trip_id))
  with check (
    public.is_trip_member(trip_id)
    and (receipt_path is null or split_part(receipt_path, '/', 1) = trip_id::text)
  );

drop policy if exists trip_expenses_remove on public.trip_expenses;
create policy trip_expenses_remove on public.trip_expenses for delete to authenticated
  using (public.is_trip_member(trip_id));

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

-- A trip can only be favourited by someone on it.
drop policy if exists favourites_insert_own on public.favourites;
create policy favourites_insert_own on public.favourites for insert to authenticated
  with check (user_id = auth.uid() and (trip_id is null or public.is_trip_member(trip_id)));

-- ---------------------------------------------------------------- realtime ---
alter table public.trips         replica identity full;
alter table public.trip_members  replica identity full;
alter table public.activities    replica identity full;
alter table public.packing_items replica identity full;
alter table public.trip_agent_messages replica identity full;
alter table public.trip_bookmark_categories replica identity full;
alter table public.trip_bookmarks replica identity full;
alter table public.activity_files replica identity full;
alter table public.trip_expenses replica identity full;

do $do$
declare t text;
begin
  foreach t in array array['trips','trip_members','activities','packing_items','trip_agent_messages',
                           'trip_bookmark_categories','trip_bookmarks','activity_files','trip_expenses'] loop
    begin
      execute format('alter publication supabase_realtime add table public.%I', t);
    exception when others then null;
    end;
  end loop;
end;
$do$;

-- -------------------------------------------------------- version history ---
-- See migrations/20261205090000_trip_history.sql (which replaced
-- 20261204120000_itinerary_versions.sql).
-- The whole trip as it stood after each round of editing: its details, stops,
-- packing list, bookmarks and desk notes, recorded by triggers on each of
-- them. One person's edits within ten minutes are one version; what the app
-- fills in by itself and where a note sits on the desk are no change; named,
-- restored and Assistant versions take no more edits; the 100 newest unnamed
-- versions are kept. People, chats and the share link are not recorded.
-- Optional in the app.

create table if not exists public.itinerary_versions (
  id            uuid primary key default gen_random_uuid(),
  trip_id       uuid not null references public.trips(id) on delete cascade,
  -- Who made it: null for the starting point and for the server's own writes.
  author_id     uuid references auth.users(id) on delete set null,
  author_name   text,
  -- edit: people editing. restore: an earlier version brought back.
  -- start: the trip as history found it, or as it was made.
  kind          text not null default 'edit' check (kind in ('edit', 'restore', 'start')),
  -- assistant: the change came from the Assistant or the command bar.
  source        text check (source in ('assistant')),
  restored_from uuid,
  name          text check (name is null or char_length(btrim(name)) between 1 and 60),
  closed        boolean not null default false,
  -- The stops, each row as it was without trip_id and its timestamps.
  activities    jsonb not null default '[]'::jsonb,
  start_date    date,
  end_date      date,
  -- Of what a person would call the trip (trip_version_digest).
  digest        text not null,
  -- Against the version before: counts and the first few things touched.
  summary       jsonb not null default '{}'::jsonb,
  created_at    timestamptz not null default now(),
  updated_at    timestamptz not null default now()
);
-- The rest of the trip (trip_version_state). Null: not recorded.
alter table public.itinerary_versions
  add column if not exists trip       jsonb,
  add column if not exists packing    jsonb,
  add column if not exists bookmarks  jsonb,
  add column if not exists categories jsonb,
  add column if not exists desk       jsonb;
create index if not exists itinerary_versions_trip_idx
  on public.itinerary_versions (trip_id, created_at desc);

-- The machinery of the earlier file, replaced below.
drop trigger if exists trips_versions_dates on public.trips;
drop function if exists public.itinerary_versions_after_trip_dates();
drop trigger if exists activities_versions_insert on public.activities;
drop trigger if exists activities_versions_update on public.activities;
drop trigger if exists activities_versions_delete on public.activities;
drop function if exists public.itinerary_versions_after_insert();
drop function if exists public.itinerary_versions_after_update();
drop function if exists public.itinerary_versions_after_delete();
drop function if exists public.record_itinerary_version(uuid, jsonb, date, date, timestamptz);
drop function if exists public.itinerary_digest(jsonb, date, date);

-- A stop as a version keeps it.
create or replace function public.itinerary_entry(e jsonb)
returns jsonb language sql immutable as $fn$
  select e - 'trip_id' - 'created_at' - 'updated_at';
$fn$;

-- A stop as a person sees it, without what the app fills in by itself.
create or replace function public.itinerary_entry_key(e jsonb)
returns jsonb language sql immutable as $fn$
  select (e - 'trip_id' - 'created_at' - 'updated_at' - 'google_event_id' - 'lat' - 'lng'
            - 'place_id' - 'photo_ref' - 'transit_pick' - 'details')
         || jsonb_build_object('details',
              coalesce(nullif(e -> 'details', 'null'::jsonb), '{}'::jsonb) - '_arrive');
$fn$;

create or replace function public.itinerary_snapshot(p_trip uuid)
returns jsonb language sql stable security definer
set search_path = public as $fn$
  select coalesce(jsonb_agg(public.itinerary_entry(to_jsonb(a))
                  order by a.day, a.sort_order, a.id), '[]'::jsonb)
  from public.activities a where a.trip_id = p_trip;
$fn$;

/*
 * One row of a section as a version keeps it, from the row as json. Null for
 * what is not kept: a note taken off the desk stays in its table, marked
 * deleted. The trip keeps what a person sets, not who owns it, its share link
 * or whether it is archived.
 */
create or replace function public.trip_version_entry(p_section text, r jsonb)
returns jsonb language sql immutable as $fn$
  select case p_section
    when 'trip'       then r - 'id' - 'owner_id' - 'created_at' - 'updated_at' - 'share_code' - 'deleted_at'
    when 'activities' then public.itinerary_entry(r)
    when 'packing'    then r - 'trip_id'
    when 'bookmarks'  then r - 'trip_id' - 'updated_at'
    when 'categories' then r - 'trip_id'
    when 'desk'       then case when coalesce((r ->> 'deleted')::boolean, false) then null
                               else jsonb_build_object('id', r -> 'id', 'payload', r -> 'payload',
                                                       'created_at', r -> 'created_at') end
  end;
$fn$;

/*
 * The same entry as a person sees it: without what the app fills in by
 * itself, where a note sits on the desk, or when a thing was made (kept so a
 * restored item goes back to its place in its list, but no change).
 */
create or replace function public.trip_version_key(p_section text, e jsonb)
returns jsonb language sql immutable as $fn$
  select case p_section
    when 'activities' then public.itinerary_entry_key(e)
    when 'packing'    then e - 'created_at'
    when 'bookmarks'  then e - 'created_at' - 'created_by' - 'lat' - 'lng' - 'place_id' - 'photo_ref'
    when 'categories' then e - 'created_at'
    when 'desk'       then jsonb_build_object('id', e -> 'id', 'payload',
                             coalesce(e -> 'payload', '{}'::jsonb)
                               - 'x' - 'y' - 'width' - 'height' - 'rotation' - 'side')
    else e
  end;
$fn$;

-- A list section by id, each entry as a person sees it. Null when not recorded.
create or replace function public.trip_version_section_key(p_section text, p_list jsonb)
returns jsonb language sql immutable as $fn$
  select case when p_list is null or jsonb_typeof(p_list) <> 'array' then null
              else coalesce((select jsonb_agg(public.trip_version_key(p_section, e) order by e ->> 'id')
                               from jsonb_array_elements(p_list) e), '[]'::jsonb) end;
$fn$;

create or replace function public.trip_version_digest(p_state jsonb)
returns text language sql immutable as $fn$
  select md5(jsonb_build_object(
    'trip',       p_state -> 'trip',
    'activities', public.trip_version_section_key('activities', p_state -> 'activities'),
    'packing',    public.trip_version_section_key('packing', p_state -> 'packing'),
    'bookmarks',  public.trip_version_section_key('bookmarks', p_state -> 'bookmarks'),
    'categories', public.trip_version_section_key('categories', p_state -> 'categories'),
    'desk',       public.trip_version_section_key('desk', p_state -> 'desk'))::text);
$fn$;

/*
 * The whole trip as a version keeps it: { trip, activities, packing, desk,
 * categories, bookmarks }. The desk and bookmarks only where their tables
 * exist. Null for a trip that is not there.
 */
create or replace function public.trip_version_state(p_trip uuid)
returns jsonb language plpgsql stable security definer
set search_path = public as $fn$
declare
  v_state jsonb;
begin
  select jsonb_build_object(
           'trip', public.trip_version_entry('trip', to_jsonb(t)),
           'activities', public.itinerary_snapshot(p_trip),
           'packing', coalesce((select jsonb_agg(public.trip_version_entry('packing', to_jsonb(p))
                                                 order by p.created_at, p.id)
                                  from public.packing_items p where p.trip_id = p_trip), '[]'::jsonb))
    into v_state
    from public.trips t where t.id = p_trip;
  if v_state is null then return null; end if;
  if to_regclass('public.trip_desk_items') is not null then
    v_state := v_state || jsonb_build_object(
      'desk', coalesce((select jsonb_agg(public.trip_version_entry('desk', to_jsonb(d))
                                         order by d.created_at, d.id)
                          from public.trip_desk_items d where d.trip_id = p_trip and not d.deleted),
                       '[]'::jsonb));
  end if;
  if to_regclass('public.trip_bookmarks') is not null
     and to_regclass('public.trip_bookmark_categories') is not null then
    v_state := v_state || jsonb_build_object(
      'categories', coalesce((select jsonb_agg(public.trip_version_entry('categories', to_jsonb(c))
                                               order by c.sort_order, c.created_at, c.id)
                                from public.trip_bookmark_categories c where c.trip_id = p_trip), '[]'::jsonb),
      'bookmarks', coalesce((select jsonb_agg(public.trip_version_entry('bookmarks', to_jsonb(b))
                                              order by b.created_at, b.id)
                               from public.trip_bookmarks b where b.trip_id = p_trip), '[]'::jsonb));
  end if;
  return v_state;
end;
$fn$;

-- A version as the same kind of state. Its null sections stay null.
create or replace function public.trip_version_of(v public.itinerary_versions)
returns jsonb language sql stable as $fn$
  select jsonb_build_object('trip', v.trip, 'activities', v.activities, 'packing', v.packing,
                            'bookmarks', v.bookmarks, 'categories', v.categories, 'desk', v.desk);
$fn$;

-- What changed in the stops between two versions: counts, and the first few.
create or replace function public.itinerary_summary(p_before jsonb, p_after jsonb, p_dates boolean)
returns jsonb language sql immutable as $fn$
  with b as (select e ->> 'id' as id, e from jsonb_array_elements(coalesce(p_before, '[]'::jsonb)) e),
       a as (select e ->> 'id' as id, e from jsonb_array_elements(coalesce(p_after, '[]'::jsonb)) e),
       j as (
         select case
                  when b.id is null then 'added'
                  when a.id is null then 'removed'
                  when (a.e ->> 'day') is distinct from (b.e ->> 'day') then 'moved'
                  when public.itinerary_entry_key(a.e) <> public.itinerary_entry_key(b.e) then 'edited'
                end as change,
                coalesce(a.e ->> 'title', b.e ->> 'title') as title,
                coalesce(a.e ->> 'day', b.e ->> 'day') as day,
                coalesce(a.e ->> 'sort_order', b.e ->> 'sort_order') as ord
         from a full join b on a.id = b.id)
  select jsonb_build_object(
    'added',   count(*) filter (where change = 'added'),
    'removed', count(*) filter (where change = 'removed'),
    'moved',   count(*) filter (where change = 'moved'),
    'edited',  count(*) filter (where change = 'edited'),
    'dates',   coalesce(p_dates, false),
    'items',   coalesce((select jsonb_agg(jsonb_build_object('change', x.change, 'title', x.title))
                         from (select j2.change, j2.title from j j2 where j2.change is not null
                               order by j2.day, j2.ord::int nulls last limit 3) x), '[]'::jsonb))
  from j;
$fn$;

-- What a list's entry is called: a packing item's label, a note's first words.
create or replace function public.trip_version_title(p_section text, e jsonb)
returns text language sql immutable as $fn$
  select case p_section
    when 'packing'    then e ->> 'label'
    when 'bookmarks'  then e ->> 'name'
    when 'categories' then btrim(coalesce(e ->> 'emoji', '') || ' ' || coalesce(e ->> 'name', ''))
    when 'desk'       then left(btrim(regexp_replace(coalesce(e -> 'payload' ->> 'text', ''), '\s+', ' ', 'g')), 60)
    else e ->> 'title'
  end;
$fn$;

/*
 * What changed in one of the other lists: counts, and the first few. Packing
 * items ticked or unticked and nothing else are counted as packed or
 * unpacked. Null when nothing changed.
 */
create or replace function public.trip_list_summary(p_section text, p_before jsonb, p_after jsonb)
returns jsonb language sql immutable as $fn$
  with b as (select e ->> 'id' as id, e from jsonb_array_elements(coalesce(p_before, '[]'::jsonb)) e),
       a as (select e ->> 'id' as id, e from jsonb_array_elements(coalesce(p_after, '[]'::jsonb)) e),
       j as (
         select case
                  when b.id is null then 'added'
                  when a.id is null then 'removed'
                  when public.trip_version_key(p_section, a.e) = public.trip_version_key(p_section, b.e) then null
                  when p_section = 'packing'
                       and public.trip_version_key(p_section, a.e - 'packed')
                           = public.trip_version_key(p_section, b.e - 'packed')
                    then case when (a.e ->> 'packed')::boolean then 'packed' else 'unpacked' end
                  else 'edited'
                end as change,
                public.trip_version_title(p_section, coalesce(a.e, b.e)) as title,
                coalesce(a.e ->> 'created_at', b.e ->> 'created_at') as at
         from a full join b on a.id = b.id)
  select case when count(*) filter (where change is not null) = 0 then null else
    jsonb_strip_nulls(jsonb_build_object(
      'added',    nullif(count(*) filter (where change = 'added'), 0),
      'removed',  nullif(count(*) filter (where change = 'removed'), 0),
      'edited',   nullif(count(*) filter (where change = 'edited'), 0),
      'packed',   nullif(count(*) filter (where change = 'packed'), 0),
      'unpacked', nullif(count(*) filter (where change = 'unpacked'), 0),
      'items',    (select jsonb_agg(jsonb_build_object('change', x.change, 'title', x.title))
                     from (select j2.change, j2.title from j j2 where j2.change is not null
                           order by j2.at nulls last, j2.title limit 3) x)))
  end
  from j;
$fn$;

/*
 * What changed between two states, as a version's summary: the stops' counts
 * at the top level (as versions have always had them), the trip's fields by
 * name, and the other lists under their own keys, only where they changed.
 * A section either side did not record is left out.
 */
create or replace function public.trip_version_summary(p_before jsonb, p_after jsonb, p_dates boolean)
returns jsonb language plpgsql immutable as $fn$
declare
  v_sum    jsonb;
  v_fields jsonb;
  v_part   jsonb;
  s        text;
begin
  v_sum := public.itinerary_summary(p_before -> 'activities', p_after -> 'activities', p_dates);
  if jsonb_typeof(p_before -> 'trip') = 'object' and jsonb_typeof(p_after -> 'trip') = 'object' then
    select coalesce(jsonb_agg(distinct case when k in ('cover_ref', 'cover_path') then 'cover' else k end), '[]'::jsonb)
      into v_fields
      from jsonb_object_keys((p_before -> 'trip') || (p_after -> 'trip')) k
     where k not in ('start_date', 'end_date')
       and (p_before -> 'trip' -> k) is distinct from (p_after -> 'trip' -> k);
    if jsonb_array_length(v_fields) > 0 then
      v_sum := v_sum || jsonb_build_object('trip', v_fields);
      if v_fields ? 'name' then
        v_sum := v_sum || jsonb_build_object('trip_name', p_after -> 'trip' ->> 'name');
      end if;
    end if;
  end if;
  foreach s in array array['packing', 'bookmarks', 'categories', 'desk'] loop
    if jsonb_typeof(p_before -> s) = 'array' and jsonb_typeof(p_after -> s) = 'array' then
      v_part := public.trip_list_summary(s, p_before -> s, p_after -> s);
      if v_part is not null then v_sum := v_sum || jsonb_build_object(s, v_part); end if;
    end if;
  end loop;
  return v_sum;
end;
$fn$;

-- A new version of a trip, from a state. Returns its id.
create or replace function public.trip_version_add(
  p_trip uuid, p_state jsonb, p_kind text, p_closed boolean, p_summary jsonb,
  p_at timestamptz, p_author uuid default null, p_restored_from uuid default null)
returns uuid language plpgsql security definer
set search_path = public as $fn$
declare
  v_id uuid;
begin
  insert into public.itinerary_versions
    (trip_id, author_id, author_name, kind, restored_from, closed,
     trip, activities, packing, bookmarks, categories, desk, start_date, end_date,
     digest, summary, created_at, updated_at)
  values (p_trip, p_author,
          case when p_author is null then null else coalesce(
            (select nullif(m.display_name, '') from public.trip_members m
              where m.trip_id = p_trip and m.user_id = p_author),
            case when p_author = auth.uid() then public.my_display_name() end) end,
          p_kind, p_restored_from, p_closed,
          p_state -> 'trip', coalesce(p_state -> 'activities', '[]'::jsonb), p_state -> 'packing',
          p_state -> 'bookmarks', p_state -> 'categories', p_state -> 'desk',
          (p_state -> 'trip' ->> 'start_date')::date, (p_state -> 'trip' ->> 'end_date')::date,
          public.trip_version_digest(p_state), coalesce(p_summary, '{}'::jsonb), p_at, p_at)
  returning id into v_id;
  return v_id;
end;
$fn$;

-- A version made to hold a state it did not have (a merge, or catching up).
create or replace function public.trip_version_put(p_id uuid, p_state jsonb)
returns void language sql security definer
set search_path = public as $fn$
  update public.itinerary_versions
     set trip = p_state -> 'trip', activities = coalesce(p_state -> 'activities', '[]'::jsonb),
         packing = p_state -> 'packing', bookmarks = p_state -> 'bookmarks',
         categories = p_state -> 'categories', desk = p_state -> 'desk',
         start_date = (p_state -> 'trip' ->> 'start_date')::date,
         end_date = (p_state -> 'trip' ->> 'end_date')::date
   where id = p_id;
$fn$;

/*
 * Bring the trip's history up to date with the trip.
 *
 * p_section and p_before are one section of the trip just before this change,
 * passed only when the trip has no history yet (every trip gets a starting
 * point when it is made, so this is for one whose first version could not be
 * written), so the change can still be undone. Serialised per trip, so two
 * people saving at once cannot cut two versions from the same edit.
 */
create or replace function public.record_trip_version(
  p_trip uuid, p_section text default null, p_before jsonb default null,
  p_before_at timestamptz default null)
returns void language plpgsql security definer
set search_path = public as $fn$
declare
  v_uid    uuid := auth.uid();
  v_at     timestamptz := clock_timestamp();
  v_now    jsonb;
  v_was    jsonb;
  v_digest text;
  v_latest public.itinerary_versions%rowtype;
  v_prev   public.itinerary_versions%rowtype;
  v_start  date;
  v_end    date;
  v_id     uuid;
begin
  if current_setting('wander.itinerary_versions', true) = 'off' then return; end if;
  perform pg_advisory_xact_lock(hashtextextended('itinerary_versions:' || p_trip::text, 0));
  if not exists (select 1 from public.trips t where t.id = p_trip and t.deleted_at is null) then return; end if;

  v_now := public.trip_version_state(p_trip);
  v_digest := public.trip_version_digest(v_now);
  v_start := (v_now -> 'trip' ->> 'start_date')::date;
  v_end := (v_now -> 'trip' ->> 'end_date')::date;
  select * into v_latest from public.itinerary_versions
   where trip_id = p_trip order by created_at desc, id desc limit 1;

  -- History starts here: keep the trip as it was.
  if v_latest.id is null then
    v_was := case when p_section is null or p_before is null then v_now
                  else v_now || jsonb_build_object(p_section, p_before) end;
    v_id := public.trip_version_add(p_trip, v_was, 'start', true, '{}'::jsonb,
      least(coalesce(p_before_at, v_at), v_at - interval '1 millisecond'));
    select * into v_latest from public.itinerary_versions where id = v_id;
  end if;

  -- Nothing a person would call a change: the latest version keeps up with it.
  if v_latest.digest = v_digest then
    perform public.trip_version_put(v_latest.id, v_now);
    return;
  end if;

  -- The same person still at it: their edits so far are one version.
  if v_latest.kind = 'edit' and not v_latest.closed
     and v_latest.name is null and v_uid is not null and v_latest.author_id = v_uid
     and v_latest.updated_at > v_at - interval '10 minutes'
     and v_latest.created_at > v_at - interval '1 hour' then
    select * into v_prev from public.itinerary_versions
     where trip_id = p_trip and (created_at, id) < (v_latest.created_at, v_latest.id)
     order by created_at desc, id desc limit 1;
    -- Changed back to how it was: there is nothing left to keep.
    if v_prev.id is not null and v_prev.digest = v_digest then
      delete from public.itinerary_versions where id = v_latest.id;
      perform public.trip_version_put(v_prev.id, v_now);
      return;
    end if;
    perform public.trip_version_put(v_latest.id, v_now);
    update public.itinerary_versions
       set digest = v_digest, updated_at = v_at,
           summary = case when v_prev.id is null then '{}'::jsonb else
             public.trip_version_summary(public.trip_version_of(v_prev), v_now,
               (v_prev.start_date, v_prev.end_date) is distinct from (v_start, v_end)) end
     where id = v_latest.id;
    return;
  end if;

  perform public.trip_version_add(p_trip, v_now, 'edit', false,
    public.trip_version_summary(public.trip_version_of(v_latest), v_now,
      (v_latest.start_date, v_latest.end_date) is distinct from (v_start, v_end)),
    v_at, v_uid);

  delete from public.itinerary_versions where id in (
    select v.id from public.itinerary_versions v
     where v.trip_id = p_trip and v.name is null
     order by v.created_at desc, v.id desc offset 100);
end;
$fn$;

/*
 * The triggers. Each statement is one call per trip it touched, however many
 * rows it wrote. A failure here costs a version, never the edit: it is caught
 * and reported as a warning.
 */

-- A trip's history starts with the trip as it was made.
create or replace function public.trip_versions_after_trip_insert()
returns trigger language plpgsql security definer
set search_path = public as $fn$
begin
  if current_setting('wander.itinerary_versions', true) = 'off' then return null; end if;
  begin
    perform pg_advisory_xact_lock(hashtextextended('itinerary_versions:' || new.id::text, 0));
    if not exists (select 1 from public.itinerary_versions v where v.trip_id = new.id) then
      perform public.trip_version_add(new.id, public.trip_version_state(new.id), 'start', true,
        '{"created": true}'::jsonb, clock_timestamp(), coalesce(auth.uid(), new.owner_id));
    end if;
  exception when others then
    raise warning 'trip version not recorded for trip %: %', new.id, sqlerrm;
  end;
  return null;
end;
$fn$;

create or replace function public.trip_versions_after_trip_update()
returns trigger language plpgsql security definer
set search_path = public as $fn$
begin
  if current_setting('wander.itinerary_versions', true) = 'off' then return null; end if;
  begin
    perform public.record_trip_version(new.id, 'trip',
      public.trip_version_entry('trip', to_jsonb(old)), old.updated_at);
  exception when others then
    raise warning 'trip version not recorded for trip %: %', new.id, sqlerrm;
  end;
  return null;
end;
$fn$;

-- The lists: stops, packing, bookmarks, categories, desk notes.
create or replace function public.trip_versions_after_rows()
returns trigger language plpgsql security definer
set search_path = public as $fn$
declare
  v_sec    text := case tg_table_name
                     when 'activities' then 'activities'
                     when 'packing_items' then 'packing'
                     when 'trip_bookmarks' then 'bookmarks'
                     when 'trip_bookmark_categories' then 'categories'
                     when 'trip_desk_items' then 'desk' end;
  v_trips  uuid[];
  v_trip   uuid;
  v_before jsonb;
begin
  if current_setting('wander.itinerary_versions', true) = 'off' then return null; end if;
  if tg_op = 'INSERT' then
    select array_agg(distinct n.trip_id order by n.trip_id) into v_trips from new_rows n;
  elsif tg_op = 'UPDATE' then
    select array_agg(x.trip_id order by x.trip_id) into v_trips
      from (select n.trip_id from new_rows n union select o.trip_id from old_rows o) x;
  else
    select array_agg(distinct o.trip_id order by o.trip_id) into v_trips from old_rows o;
  end if;

  foreach v_trip in array coalesce(v_trips, '{}'::uuid[]) loop
    begin
      v_before := null;
      -- Only for a trip without history: this list as it was before the
      -- statement, from its rows now but those it wrote, and those it changed
      -- or removed as they were.
      if not exists (select 1 from public.itinerary_versions v where v.trip_id = v_trip) then
        if tg_op = 'INSERT' then
          select coalesce(jsonb_agg(e), '[]'::jsonb) into v_before
            from jsonb_array_elements(public.trip_version_state(v_trip) -> v_sec) e
           where not exists (select 1 from new_rows n where n.trip_id = v_trip and n.id::text = e ->> 'id');
        elsif tg_op = 'UPDATE' then
          select coalesce(jsonb_agg(x.e), '[]'::jsonb) into v_before
            from (select e from jsonb_array_elements(public.trip_version_state(v_trip) -> v_sec) e
                   where not exists (select 1 from new_rows n where n.trip_id = v_trip and n.id::text = e ->> 'id')
                  union all
                  select public.trip_version_entry(v_sec, to_jsonb(o)) from old_rows o where o.trip_id = v_trip) x
           where x.e is not null;
        else
          select coalesce(jsonb_agg(x.e), '[]'::jsonb) into v_before
            from (select e from jsonb_array_elements(public.trip_version_state(v_trip) -> v_sec) e
                  union all
                  select public.trip_version_entry(v_sec, to_jsonb(o)) from old_rows o where o.trip_id = v_trip) x
           where x.e is not null;
        end if;
      end if;
      perform public.record_trip_version(v_trip, case when v_before is null then null else v_sec end, v_before, null);
    exception when others then
      raise warning 'trip version not recorded for trip %: %', v_trip, sqlerrm;
    end;
  end loop;
  return null;
end;
$fn$;

drop trigger if exists trips_versions_insert on public.trips;
create trigger trips_versions_insert after insert on public.trips
  for each row execute function public.trip_versions_after_trip_insert();

-- Only what a person sets: not the time it was saved, its owner, its share
-- link, or whether it is archived.
drop trigger if exists trips_versions_update on public.trips;
create trigger trips_versions_update after update on public.trips
  for each row
  when (public.trip_version_entry('trip', to_jsonb(old)) is distinct from public.trip_version_entry('trip', to_jsonb(new)))
  execute function public.trip_versions_after_trip_update();

do $do$
declare
  t text;
begin
  foreach t in array array['activities', 'packing_items', 'trip_desk_items',
                           'trip_bookmark_categories', 'trip_bookmarks'] loop
    if to_regclass('public.' || t) is null then continue; end if;
    execute format('drop trigger if exists %I on public.%I', t || '_versions_insert', t);
    execute format('create trigger %I after insert on public.%I referencing new table as new_rows '
                   'for each statement execute function public.trip_versions_after_rows()',
                   t || '_versions_insert', t);
    execute format('drop trigger if exists %I on public.%I', t || '_versions_update', t);
    execute format('create trigger %I after update on public.%I referencing old table as old_rows new table as new_rows '
                   'for each statement execute function public.trip_versions_after_rows()',
                   t || '_versions_update', t);
    execute format('drop trigger if exists %I on public.%I', t || '_versions_delete', t);
    execute format('create trigger %I after delete on public.%I referencing old table as old_rows '
                   'for each statement execute function public.trip_versions_after_rows()',
                   t || '_versions_delete', t);
  end loop;
end;
$do$;

/*
 * Bring an earlier version back.
 *
 * The trip as it is now is made a version first and closed, so a restore is
 * itself undone by restoring that one. Every section the version recorded goes
 * back: rows that still exist are updated in place, the rest come back with
 * their own ids, and rows added since are removed (notes on the desk are
 * marked deleted, as the desk does itself). A section it did not record is
 * left as it is. A cover photo that has since been deleted cannot come back,
 * so the cover stays as it is then. The whole of it is one new version,
 * "restore", that takes no edits after it.
 */
create or replace function public.restore_itinerary_version(p_version uuid)
returns jsonb language plpgsql security definer
set search_path = public as $fn$
declare
  v        public.itinerary_versions%rowtype;
  v_latest public.itinerary_versions%rowtype;
  v_now    jsonb;
  v_target jsonb;
  v_after  jsonb;
  v_marks  boolean := to_regclass('public.trip_bookmarks') is not null
                      and to_regclass('public.trip_bookmark_categories') is not null;
  v_desk   boolean := to_regclass('public.trip_desk_items') is not null;
  v_new    uuid;
begin
  if auth.uid() is null then
    raise exception 'Not signed in.' using errcode = '42501';
  end if;
  select * into v from public.itinerary_versions where id = p_version;
  if not found or not public.is_trip_member(v.trip_id) then
    raise exception 'That version is not available.' using errcode = '42501';
  end if;
  perform pg_advisory_xact_lock(hashtextextended('itinerary_versions:' || v.trip_id::text, 0));

  -- The trip as it will be: as it is now, with what the version recorded.
  v_now := public.trip_version_state(v.trip_id);
  v_target := v_now
    || jsonb_build_object('trip', (v_now -> 'trip') || coalesce(v.trip,
         jsonb_build_object('start_date', v.start_date, 'end_date', v.end_date)))
    || jsonb_build_object('activities', v.activities);
  if v.packing is not null then v_target := v_target || jsonb_build_object('packing', v.packing); end if;
  if v_desk and v.desk is not null then v_target := v_target || jsonb_build_object('desk', v.desk); end if;
  if v_marks and v.bookmarks is not null and v.categories is not null then
    v_target := v_target || jsonb_build_object('bookmarks', v.bookmarks, 'categories', v.categories);
  end if;
  if (v_target -> 'trip' ->> 'cover_path') is not null
     and (v_target -> 'trip' ->> 'cover_path') is distinct from (v_now -> 'trip' ->> 'cover_path')
     and not exists (select 1 from storage.objects o
                      where o.bucket_id = 'trip-covers' and o.name = v_target -> 'trip' ->> 'cover_path') then
    v_target := v_target || jsonb_build_object('trip', (v_target -> 'trip') || jsonb_build_object(
      'cover_path', v_now -> 'trip' -> 'cover_path', 'cover_ref', v_now -> 'trip' -> 'cover_ref'));
  end if;

  if public.trip_version_digest(v_target) = public.trip_version_digest(v_now) then
    return jsonb_build_object('unchanged', true);
  end if;

  -- The trip as it is now, kept and closed.
  perform public.record_trip_version(v.trip_id);
  select * into v_latest from public.itinerary_versions
   where trip_id = v.trip_id order by created_at desc, id desc limit 1;
  update public.itinerary_versions set closed = true where id = v_latest.id;

  perform set_config('wander.itinerary_versions', 'off', true);

  -- The trip's own fields.
  update public.trips t set
    name = coalesce(s.name, t.name), destination = s.destination,
    start_date = s.start_date, end_date = s.end_date,
    currency = coalesce(s.currency, t.currency), budget = s.budget, notes = s.notes,
    timezone = s.timezone, budget_member_ids = s.budget_member_ids,
    cover_ref = s.cover_ref, cover_path = s.cover_path, updated_at = now()
  from jsonb_populate_record(null::public.trips, v_target -> 'trip') s
  where t.id = v.trip_id
    and public.trip_version_entry('trip', to_jsonb(t)) is distinct from v_target -> 'trip';

  -- Stops.
  delete from public.activities a
   where a.trip_id = v.trip_id
     and not exists (select 1 from jsonb_array_elements(v_target -> 'activities') e
                      where (e ->> 'id')::uuid = a.id);

  insert into public.activities as t
    (id, trip_id, day, start_time, end_time, title, category, location, lat, lng, cost,
     booking_ref, notes, sort_order, place_id, photo_ref, subtype, details, transit_pick,
     parent_id, google_event_id)
  select r.id, v.trip_id, r.day, r.start_time, r.end_time, coalesce(r.title, 'Untitled'),
         coalesce(r.category, 'sightseeing'), coalesce(r.location, ''), r.lat, r.lng,
         coalesce(r.cost, 0), coalesce(r.booking_ref, ''), coalesce(r.notes, ''),
         coalesce(r.sort_order, 0), r.place_id, r.photo_ref, r.subtype,
         coalesce(r.details, '{}'::jsonb), r.transit_pick, r.parent_id, r.google_event_id
    from jsonb_populate_recordset(null::public.activities, v_target -> 'activities') r
   where r.id is not null and r.day is not null
  on conflict (id) do update set
    day = excluded.day, start_time = excluded.start_time, end_time = excluded.end_time,
    title = excluded.title, category = excluded.category, location = excluded.location,
    lat = excluded.lat, lng = excluded.lng, cost = excluded.cost,
    booking_ref = excluded.booking_ref, notes = excluded.notes, sort_order = excluded.sort_order,
    place_id = excluded.place_id, photo_ref = excluded.photo_ref, subtype = excluded.subtype,
    details = excluded.details, transit_pick = excluded.transit_pick, parent_id = excluded.parent_id,
    updated_at = now()
  where t.trip_id = excluded.trip_id
    and (t.day, t.start_time, t.end_time, t.title, t.category, t.location, t.lat, t.lng, t.cost,
         t.booking_ref, t.notes, t.sort_order, t.place_id, t.photo_ref, t.subtype, t.details,
         t.transit_pick, t.parent_id)
        is distinct from
        (excluded.day, excluded.start_time, excluded.end_time, excluded.title, excluded.category,
         excluded.location, excluded.lat, excluded.lng, excluded.cost, excluded.booking_ref,
         excluded.notes, excluded.sort_order, excluded.place_id, excluded.photo_ref,
         excluded.subtype, excluded.details, excluded.transit_pick, excluded.parent_id);

  -- Packing.
  delete from public.packing_items p
   where p.trip_id = v.trip_id
     and not exists (select 1 from jsonb_array_elements(v_target -> 'packing') e
                      where (e ->> 'id')::uuid = p.id);

  insert into public.packing_items as t (id, trip_id, label, category, qty, packed, sort_order, created_at)
  select r.id, v.trip_id, coalesce(r.label, ''), coalesce(r.category, 'general'), coalesce(r.qty, 1),
         coalesce(r.packed, false), coalesce(r.sort_order, 0), coalesce(r.created_at, now())
    from jsonb_populate_recordset(null::public.packing_items, v_target -> 'packing') r
   where r.id is not null
  on conflict (id) do update set
    label = excluded.label, category = excluded.category, qty = excluded.qty,
    packed = excluded.packed, sort_order = excluded.sort_order
  where t.trip_id = excluded.trip_id
    and (t.label, t.category, t.qty, t.packed, t.sort_order)
        is distinct from (excluded.label, excluded.category, excluded.qty, excluded.packed, excluded.sort_order);

  -- Bookmarks. Those added since go first, so a place bookmarked again under a
  -- new id makes way for the old one; categories come back before the
  -- bookmarks in them, and go after.
  if v_marks then
    delete from public.trip_bookmarks b
     where b.trip_id = v.trip_id
       and not exists (select 1 from jsonb_array_elements(v_target -> 'bookmarks') e
                        where (e ->> 'id')::uuid = b.id);

    insert into public.trip_bookmark_categories as t (id, trip_id, name, emoji, sort_order, created_at)
    select r.id, v.trip_id, r.name, coalesce(r.emoji, ''), coalesce(r.sort_order, 0), coalesce(r.created_at, now())
      from jsonb_populate_recordset(null::public.trip_bookmark_categories, v_target -> 'categories') r
     where r.id is not null and r.name is not null
    on conflict (id) do update set
      name = excluded.name, emoji = excluded.emoji, sort_order = excluded.sort_order
    where t.trip_id = excluded.trip_id
      and (t.name, t.emoji, t.sort_order) is distinct from (excluded.name, excluded.emoji, excluded.sort_order);

    insert into public.trip_bookmarks as t
      (id, trip_id, category_id, name, address, lat, lng, place_id, photo_ref, note, created_by, created_at, updated_at)
    select r.id, v.trip_id, r.category_id, r.name, coalesce(r.address, ''), r.lat, r.lng, r.place_id,
           r.photo_ref, coalesce(r.note, ''),
           (select u.id from auth.users u where u.id = r.created_by),
           coalesce(r.created_at, now()), now()
      from jsonb_populate_recordset(null::public.trip_bookmarks, v_target -> 'bookmarks') r
     where r.id is not null and r.name is not null and r.lat is not null and r.lng is not null
    on conflict (id) do update set
      category_id = excluded.category_id, name = excluded.name, address = excluded.address,
      lat = excluded.lat, lng = excluded.lng, place_id = excluded.place_id,
      photo_ref = excluded.photo_ref, note = excluded.note, updated_at = now()
    where t.trip_id = excluded.trip_id
      and (t.category_id, t.name, t.address, t.lat, t.lng, t.place_id, t.photo_ref, t.note)
          is distinct from
          (excluded.category_id, excluded.name, excluded.address, excluded.lat, excluded.lng,
           excluded.place_id, excluded.photo_ref, excluded.note);

    delete from public.trip_bookmark_categories c
     where c.trip_id = v.trip_id
       and not exists (select 1 from jsonb_array_elements(v_target -> 'categories') e
                        where (e ->> 'id')::uuid = c.id);
  end if;

  -- Notes on the desk: taken off as the desk does it, and put back.
  if v_desk then
    update public.trip_desk_items d set deleted = true
     where d.trip_id = v.trip_id and not d.deleted
       and not exists (select 1 from jsonb_array_elements(v_target -> 'desk') e
                        where (e ->> 'id')::uuid = d.id);

    insert into public.trip_desk_items as t (trip_id, id, payload, deleted, created_at)
    select v.trip_id, (e ->> 'id')::uuid, e -> 'payload', false,
           coalesce((e ->> 'created_at')::timestamptz, now())
      from jsonb_array_elements(v_target -> 'desk') e
     where e ->> 'id' is not null and jsonb_typeof(e -> 'payload') = 'object'
    on conflict (trip_id, id) do update set payload = excluded.payload, deleted = false
    where t.deleted or t.payload is distinct from excluded.payload;
  end if;

  perform set_config('wander.itinerary_versions', '', true);

  v_after := public.trip_version_state(v.trip_id);
  v_new := public.trip_version_add(v.trip_id, v_after, 'restore', true,
    public.trip_version_summary(public.trip_version_of(v_latest), v_after,
      (v_latest.start_date, v_latest.end_date)
        is distinct from ((v_after -> 'trip' ->> 'start_date')::date, (v_after -> 'trip' ->> 'end_date')::date)),
    clock_timestamp(), auth.uid(), v.id);

  delete from public.itinerary_versions where id in (
    select x.id from public.itinerary_versions x
     where x.trip_id = v.trip_id and x.name is null
     order by x.created_at desc, x.id desc offset 100);

  return jsonb_build_object('id', v_new, 'previous', v_latest.id);
end;
$fn$;

/*
 * End the version being written, so the next edit starts a new one. The
 * Assistant calls it before applying a change and again after, naming the
 * source: that version is then the Assistant's change and nothing else. It is
 * labelled only if it is new since p_since and the caller's own.
 */
create or replace function public.close_itinerary_version(
  p_trip uuid, p_source text default null, p_since uuid default null)
returns uuid language plpgsql security definer
set search_path = public as $fn$
declare
  v public.itinerary_versions%rowtype;
begin
  if not public.is_trip_member(p_trip) then
    raise exception 'That trip is not available.' using errcode = '42501';
  end if;
  perform pg_advisory_xact_lock(hashtextextended('itinerary_versions:' || p_trip::text, 0));
  select * into v from public.itinerary_versions
   where trip_id = p_trip order by created_at desc, id desc limit 1;
  if v.id is null then return null; end if;
  update public.itinerary_versions
     set closed = true,
         source = case when p_source = 'assistant' and v.id is distinct from p_since
                        and v.kind = 'edit' and v.author_id = auth.uid()
                       then 'assistant' else source end
   where id = v.id;
  return v.id;
end;
$fn$;

-- Catching up. The latest version of each trip is the trip as it is now, so it
-- takes the sections it did not record, and a digest of the whole trip.
do $do$
declare
  r record;
  v_state jsonb;
begin
  for r in
    select distinct on (v.trip_id) v.*
      from public.itinerary_versions v
      join public.trips t on t.id = v.trip_id and t.deleted_at is null
     order by v.trip_id, v.created_at desc, v.id desc
  loop
    v_state := public.trip_version_state(r.trip_id);
    v_state := v_state || jsonb_build_object('activities', r.activities);
    if r.trip is not null then v_state := v_state || jsonb_build_object('trip', r.trip); end if;
    if r.packing is not null then v_state := v_state || jsonb_build_object('packing', r.packing); end if;
    if r.desk is not null then v_state := v_state || jsonb_build_object('desk', r.desk); end if;
    if r.bookmarks is not null then v_state := v_state || jsonb_build_object('bookmarks', r.bookmarks); end if;
    if r.categories is not null then v_state := v_state || jsonb_build_object('categories', r.categories); end if;
    perform public.trip_version_put(r.id, v_state);
    update public.itinerary_versions set digest = public.trip_version_digest(v_state) where id = r.id;
  end loop;
end;
$do$;

-- Where history starts for every other trip: as it is now.
insert into public.itinerary_versions
  (trip_id, kind, closed, trip, activities, packing, bookmarks, categories, desk,
   start_date, end_date, digest, created_at, updated_at)
select t.id, 'start', true, s.st -> 'trip', s.st -> 'activities', s.st -> 'packing',
       s.st -> 'bookmarks', s.st -> 'categories', s.st -> 'desk',
       t.start_date, t.end_date, public.trip_version_digest(s.st), s.at, s.at
  from public.trips t
  cross join lateral (
    select public.trip_version_state(t.id) as st,
           greatest(t.created_at, t.updated_at, coalesce(
             (select max(a.updated_at) from public.activities a where a.trip_id = t.id),
             t.created_at)) as at) s
 where t.deleted_at is null
   and not exists (select 1 from public.itinerary_versions v where v.trip_id = t.id);

-- Read by anyone on the trip; the only thing they can change is a version's name.
alter table public.itinerary_versions enable row level security;
revoke all on public.itinerary_versions from anon, authenticated;
grant select on public.itinerary_versions to authenticated;
grant update (name) on public.itinerary_versions to authenticated;

drop policy if exists itinerary_versions_select on public.itinerary_versions;
create policy itinerary_versions_select on public.itinerary_versions for select to authenticated
  using (public.is_trip_member(trip_id));

drop policy if exists itinerary_versions_name on public.itinerary_versions;
create policy itinerary_versions_name on public.itinerary_versions for update to authenticated
  using (public.is_trip_member(trip_id))
  with check (public.is_trip_member(trip_id));

-- The machinery runs as its owner and is not for calling from outside: the
-- snapshots would read any trip, the writers would write any trip's history.
revoke all on function public.itinerary_snapshot(uuid) from public, anon, authenticated;
revoke all on function public.trip_version_state(uuid) from public, anon, authenticated;
revoke all on function public.trip_version_add(uuid, jsonb, text, boolean, jsonb, timestamptz, uuid, uuid)
  from public, anon, authenticated;
revoke all on function public.trip_version_put(uuid, jsonb) from public, anon, authenticated;
revoke all on function public.record_trip_version(uuid, text, jsonb, timestamptz) from public, anon, authenticated;
revoke all on function public.trip_versions_after_trip_insert() from public, anon, authenticated;
revoke all on function public.trip_versions_after_trip_update() from public, anon, authenticated;
revoke all on function public.trip_versions_after_rows() from public, anon, authenticated;
revoke all on function public.restore_itinerary_version(uuid) from public, anon;
revoke all on function public.close_itinerary_version(uuid, text, uuid) from public, anon;
grant execute on function public.restore_itinerary_version(uuid) to authenticated;
grant execute on function public.close_itinerary_version(uuid, text, uuid) to authenticated;
