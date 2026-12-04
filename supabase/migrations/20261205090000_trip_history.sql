-- Version history for the whole trip: its details (name, destination, dates,
-- currency, budget, time zone, budget split, notes, cover), its stops, its
-- packing list, its bookmarks and their categories, and the notes on its
-- planning desk, as they stood after each round of editing, so any earlier
-- state can be looked at and brought back.
--
-- This replaces 20261204120000_itinerary_versions.sql, which kept only the
-- stops and the dates, and includes all of it: run this file on its own, or
-- after that one. Run 20261204090000_trip_bookmarks.sql first if the database
-- does not have bookmarks yet; otherwise bookmark edits are not recorded until
-- this file is run again.
--
-- Recorded by the database itself, from triggers on every table above, so
-- every way of changing a trip is covered: the editors, quick add, the map, the
-- Assistant, the planner, a duplicate. Nothing in the app has to remember to
-- save a version.
--
-- How versions are cut:
--   * A trip's history starts when it is made, with the trip as it was made.
--   * One person's edits within ten minutes of each other (and within an hour
--     of the first) are one version, the way a document's history groups them.
--   * What the app fills in by itself (where a place is on the map, its photo,
--     where a journey arrives, the calendar's event id, a route preference) and
--     where a note sits on the desk are no change: the latest version takes it
--     in place, so it always matches the trip as it is now.
--   * A version that is named, restored, or set apart for the Assistant
--     (close_itinerary_version) takes no more edits.
--   * The 100 newest unnamed versions are kept; named ones are kept for good.
--
-- Not recorded: who is on the trip, Assistant chats, the share link, archiving
-- and deleting. Those are not the plan, and bringing an old version back must
-- never remove a person or a conversation.
--
-- Versions recorded before this file have only the stops and the dates. Their
-- other sections are null, which means "not recorded": they are left out of
-- what a version changed, and restoring one leaves those parts as they are.
--
-- The app treats the table as optional: on a database without it there is no
-- History button. Safe to run twice.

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
