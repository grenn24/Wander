-- Version history for a trip's itinerary: its stops and its dates, as they
-- stood after each round of editing, so any earlier state can be looked at
-- and brought back.
--
-- Recorded by the database itself, from triggers on activities and on the
-- trip's dates, so every way of changing a trip is covered: the editor, quick
-- add, the map, the Assistant, the planner, a duplicate. Nothing in the app has
-- to remember to save a version.
--
-- How versions are cut:
--   * One person's edits within ten minutes of each other (and within an hour
--     of the first) are one version, the way a document's history groups them.
--   * What the app fills in by itself (where a place is on the map, its photo,
--     where a journey arrives, the calendar's event id, a route preference) is
--     no change: the latest version takes it in place, so it always matches
--     the itinerary as it is now.
--   * A version that is named, restored, or set apart for the Assistant
--     (close_itinerary_version) takes no more edits.
--   * The 100 newest unnamed versions are kept; named ones are kept for good.
--
-- The app treats the table as optional: on a database without it there is no
-- Version history button. Safe to run twice.

create table if not exists public.itinerary_versions (
  id            uuid primary key default gen_random_uuid(),
  trip_id       uuid not null references public.trips(id) on delete cascade,
  -- Who made it: null for the starting point and for the server's own writes.
  author_id     uuid references auth.users(id) on delete set null,
  author_name   text,
  -- edit: people editing. restore: an earlier version brought back.
  -- start: the itinerary as history found it.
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
  -- Of what a person would call the itinerary (itinerary_entry_key).
  digest        text not null,
  -- Against the version before: counts and the first few stops touched.
  summary       jsonb not null default '{}'::jsonb,
  created_at    timestamptz not null default now(),
  updated_at    timestamptz not null default now()
);
create index if not exists itinerary_versions_trip_idx
  on public.itinerary_versions (trip_id, created_at desc);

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

create or replace function public.itinerary_digest(p_acts jsonb, p_start date, p_end date)
returns text language sql immutable as $fn$
  select md5(
    coalesce((select jsonb_agg(public.itinerary_entry_key(e) order by e ->> 'id')::text
              from jsonb_array_elements(coalesce(p_acts, '[]'::jsonb)) e), '[]')
    || '|' || coalesce(p_start::text, '') || '|' || coalesce(p_end::text, ''));
$fn$;

create or replace function public.itinerary_snapshot(p_trip uuid)
returns jsonb language sql stable security definer
set search_path = public as $fn$
  select coalesce(jsonb_agg(public.itinerary_entry(to_jsonb(a))
                  order by a.day, a.sort_order, a.id), '[]'::jsonb)
  from public.activities a where a.trip_id = p_trip;
$fn$;

-- What changed between two versions, in counts, with the first few stops touched.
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

/*
 * Bring the trip's history up to date with its itinerary.
 *
 * p_before is the itinerary just before this change, passed only when the
 * trip has no history yet, so the first change made can still be undone.
 * Serialised per trip, so two people saving at once cannot cut two versions
 * from the same edit.
 */
create or replace function public.record_itinerary_version(
  p_trip uuid,
  p_before jsonb default null,
  p_before_start date default null,
  p_before_end date default null,
  p_before_at timestamptz default null
) returns void language plpgsql security definer
set search_path = public as $fn$
declare
  v_uid    uuid := auth.uid();
  v_at     timestamptz := clock_timestamp();
  v_trip   public.trips%rowtype;
  v_now    jsonb;
  v_digest text;
  v_was    text;
  v_latest public.itinerary_versions%rowtype;
  v_prev   public.itinerary_versions%rowtype;
begin
  if current_setting('wander.itinerary_versions', true) = 'off' then return; end if;
  perform pg_advisory_xact_lock(hashtextextended('itinerary_versions:' || p_trip::text, 0));
  select * into v_trip from public.trips where id = p_trip;
  if not found or v_trip.deleted_at is not null then return; end if;

  v_now := public.itinerary_snapshot(p_trip);
  v_digest := public.itinerary_digest(v_now, v_trip.start_date, v_trip.end_date);
  select * into v_latest from public.itinerary_versions
   where trip_id = p_trip order by created_at desc, id desc limit 1;

  -- History starts here: keep the itinerary as it was, unless it was empty.
  if v_latest.id is null and p_before is not null and jsonb_array_length(p_before) > 0 then
    v_was := public.itinerary_digest(p_before, p_before_start, p_before_end);
    insert into public.itinerary_versions
      (trip_id, kind, closed, activities, start_date, end_date, digest, created_at, updated_at)
    values (p_trip, 'start', true,
            case when v_was = v_digest then v_now else p_before end,
            case when v_was = v_digest then v_trip.start_date else p_before_start end,
            case when v_was = v_digest then v_trip.end_date else p_before_end end,
            v_was,
            least(coalesce(p_before_at, v_at), v_at - interval '1 millisecond'),
            least(coalesce(p_before_at, v_at), v_at - interval '1 millisecond'))
    returning * into v_latest;
  end if;

  -- Nothing a person would call a change: the latest version keeps up with it.
  if v_latest.id is not null and v_latest.digest = v_digest then
    update public.itinerary_versions
       set activities = v_now, start_date = v_trip.start_date, end_date = v_trip.end_date
     where id = v_latest.id;
    return;
  end if;

  -- The same person still at it: their edits so far are one version.
  if v_latest.id is not null and v_latest.kind = 'edit' and not v_latest.closed
     and v_latest.name is null and v_uid is not null and v_latest.author_id = v_uid
     and v_latest.updated_at > v_at - interval '10 minutes'
     and v_latest.created_at > v_at - interval '1 hour' then
    select * into v_prev from public.itinerary_versions
     where trip_id = p_trip and (created_at, id) < (v_latest.created_at, v_latest.id)
     order by created_at desc, id desc limit 1;
    -- Changed back to how it was: there is nothing left to keep.
    if v_prev.id is not null and v_prev.digest = v_digest then
      delete from public.itinerary_versions where id = v_latest.id;
      update public.itinerary_versions
         set activities = v_now, start_date = v_trip.start_date, end_date = v_trip.end_date
       where id = v_prev.id;
      return;
    end if;
    update public.itinerary_versions
       set activities = v_now, start_date = v_trip.start_date, end_date = v_trip.end_date,
           digest = v_digest, updated_at = v_at,
           summary = public.itinerary_summary(v_prev.activities, v_now,
             v_prev.id is not null
             and (v_prev.start_date, v_prev.end_date) is distinct from (v_trip.start_date, v_trip.end_date))
     where id = v_latest.id;
    return;
  end if;

  insert into public.itinerary_versions
    (trip_id, author_id, author_name, activities, start_date, end_date, digest, summary,
     created_at, updated_at)
  values (p_trip, v_uid,
          case when v_uid is null then null else coalesce(
            (select nullif(m.display_name, '') from public.trip_members m
              where m.trip_id = p_trip and m.user_id = v_uid),
            public.my_display_name()) end,
          v_now, v_trip.start_date, v_trip.end_date, v_digest,
          public.itinerary_summary(v_latest.activities, v_now,
            v_latest.id is not null
            and (v_latest.start_date, v_latest.end_date) is distinct from (v_trip.start_date, v_trip.end_date)),
          v_at, v_at);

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
create or replace function public.itinerary_versions_after_insert()
returns trigger language plpgsql security definer
set search_path = public as $fn$
declare
  r record;
  v_before jsonb;
  v_at timestamptz;
begin
  if current_setting('wander.itinerary_versions', true) = 'off' then return null; end if;
  for r in select distinct n.trip_id from new_rows n loop
    begin
      v_before := null; v_at := null;
      if not exists (select 1 from public.itinerary_versions v where v.trip_id = r.trip_id) then
        select coalesce(jsonb_agg(public.itinerary_entry(to_jsonb(a)) order by a.day, a.sort_order, a.id), '[]'::jsonb),
               max(a.updated_at)
          into v_before, v_at
          from public.activities a
         where a.trip_id = r.trip_id and not exists (select 1 from new_rows n where n.id = a.id);
      end if;
      perform public.record_itinerary_version(r.trip_id, v_before,
        (select t.start_date from public.trips t where t.id = r.trip_id),
        (select t.end_date from public.trips t where t.id = r.trip_id), v_at);
    exception when others then
      raise warning 'itinerary version not recorded for trip %: %', r.trip_id, sqlerrm;
    end;
  end loop;
  return null;
end;
$fn$;

create or replace function public.itinerary_versions_after_update()
returns trigger language plpgsql security definer
set search_path = public as $fn$
declare
  r record;
  v_before jsonb;
  v_at timestamptz;
begin
  if current_setting('wander.itinerary_versions', true) = 'off' then return null; end if;
  for r in select n.trip_id from new_rows n union select o.trip_id from old_rows o loop
    begin
      v_before := null; v_at := null;
      if not exists (select 1 from public.itinerary_versions v where v.trip_id = r.trip_id) then
        select coalesce(jsonb_agg(x.e order by x.e ->> 'day', (x.e ->> 'sort_order')::int, x.e ->> 'id'), '[]'::jsonb),
               max(x.at)
          into v_before, v_at
          from (select public.itinerary_entry(to_jsonb(a)) as e, a.updated_at as at
                  from public.activities a
                 where a.trip_id = r.trip_id and not exists (select 1 from new_rows n where n.id = a.id)
                union all
                select public.itinerary_entry(to_jsonb(o)), o.updated_at
                  from old_rows o where o.trip_id = r.trip_id) x;
      end if;
      perform public.record_itinerary_version(r.trip_id, v_before,
        (select t.start_date from public.trips t where t.id = r.trip_id),
        (select t.end_date from public.trips t where t.id = r.trip_id), v_at);
    exception when others then
      raise warning 'itinerary version not recorded for trip %: %', r.trip_id, sqlerrm;
    end;
  end loop;
  return null;
end;
$fn$;

create or replace function public.itinerary_versions_after_delete()
returns trigger language plpgsql security definer
set search_path = public as $fn$
declare
  r record;
  v_before jsonb;
  v_at timestamptz;
begin
  if current_setting('wander.itinerary_versions', true) = 'off' then return null; end if;
  for r in select distinct o.trip_id from old_rows o loop
    begin
      v_before := null; v_at := null;
      if not exists (select 1 from public.itinerary_versions v where v.trip_id = r.trip_id) then
        select coalesce(jsonb_agg(x.e order by x.e ->> 'day', (x.e ->> 'sort_order')::int, x.e ->> 'id'), '[]'::jsonb),
               max(x.at)
          into v_before, v_at
          from (select public.itinerary_entry(to_jsonb(a)) as e, a.updated_at as at
                  from public.activities a where a.trip_id = r.trip_id
                union all
                select public.itinerary_entry(to_jsonb(o)), o.updated_at
                  from old_rows o where o.trip_id = r.trip_id) x;
      end if;
      perform public.record_itinerary_version(r.trip_id, v_before,
        (select t.start_date from public.trips t where t.id = r.trip_id),
        (select t.end_date from public.trips t where t.id = r.trip_id), v_at);
    exception when others then
      raise warning 'itinerary version not recorded for trip %: %', r.trip_id, sqlerrm;
    end;
  end loop;
  return null;
end;
$fn$;

create or replace function public.itinerary_versions_after_trip_dates()
returns trigger language plpgsql security definer
set search_path = public as $fn$
begin
  if current_setting('wander.itinerary_versions', true) = 'off' then return null; end if;
  begin
    perform public.record_itinerary_version(new.id,
      case when exists (select 1 from public.itinerary_versions v where v.trip_id = new.id)
           then null else public.itinerary_snapshot(new.id) end,
      old.start_date, old.end_date, old.updated_at);
  exception when others then
    raise warning 'itinerary version not recorded for trip %: %', new.id, sqlerrm;
  end;
  return null;
end;
$fn$;

drop trigger if exists activities_versions_insert on public.activities;
create trigger activities_versions_insert after insert on public.activities
  referencing new table as new_rows
  for each statement execute function public.itinerary_versions_after_insert();

drop trigger if exists activities_versions_update on public.activities;
create trigger activities_versions_update after update on public.activities
  referencing old table as old_rows new table as new_rows
  for each statement execute function public.itinerary_versions_after_update();

drop trigger if exists activities_versions_delete on public.activities;
create trigger activities_versions_delete after delete on public.activities
  referencing old table as old_rows
  for each statement execute function public.itinerary_versions_after_delete();

drop trigger if exists trips_versions_dates on public.trips;
create trigger trips_versions_dates after update of start_date, end_date on public.trips
  for each row
  when (old.start_date is distinct from new.start_date or old.end_date is distinct from new.end_date)
  execute function public.itinerary_versions_after_trip_dates();

/*
 * Bring an earlier version back.
 *
 * The itinerary as it is now is made a version first and closed, so a restore
 * is itself undone by restoring that one. Stops that still exist are updated
 * in place, the rest come back with their own ids (so groups come back with
 * them), and stops added since are removed. The trip's dates go back too. The
 * whole of it is one new version, "restore", that takes no edits after it.
 */
create or replace function public.restore_itinerary_version(p_version uuid)
returns jsonb language plpgsql security definer
set search_path = public as $fn$
declare
  v        public.itinerary_versions%rowtype;
  v_latest public.itinerary_versions%rowtype;
  v_trip   public.trips%rowtype;
  v_now    jsonb;
  v_at     timestamptz;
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
  select * into v_trip from public.trips where id = v.trip_id;

  if public.itinerary_digest(public.itinerary_snapshot(v.trip_id), v_trip.start_date, v_trip.end_date) = v.digest then
    return jsonb_build_object('unchanged', true);
  end if;

  -- The itinerary as it is now, kept and closed.
  perform public.record_itinerary_version(v.trip_id, public.itinerary_snapshot(v.trip_id),
    v_trip.start_date, v_trip.end_date, null);
  select * into v_latest from public.itinerary_versions
   where trip_id = v.trip_id order by created_at desc, id desc limit 1;
  update public.itinerary_versions set closed = true where id = v_latest.id;

  perform set_config('wander.itinerary_versions', 'off', true);

  delete from public.activities a
   where a.trip_id = v.trip_id
     and not exists (select 1 from jsonb_array_elements(v.activities) e where (e ->> 'id')::uuid = a.id);

  insert into public.activities as t
    (id, trip_id, day, start_time, end_time, title, category, location, lat, lng, cost,
     booking_ref, notes, sort_order, place_id, photo_ref, subtype, details, transit_pick,
     parent_id, google_event_id)
  select r.id, v.trip_id, r.day, r.start_time, r.end_time, coalesce(r.title, 'Untitled'),
         coalesce(r.category, 'sightseeing'), coalesce(r.location, ''), r.lat, r.lng,
         coalesce(r.cost, 0), coalesce(r.booking_ref, ''), coalesce(r.notes, ''),
         coalesce(r.sort_order, 0), r.place_id, r.photo_ref, r.subtype,
         coalesce(r.details, '{}'::jsonb), r.transit_pick, r.parent_id, r.google_event_id
    from jsonb_populate_recordset(null::public.activities, v.activities) r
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

  if (v_trip.start_date, v_trip.end_date) is distinct from (v.start_date, v.end_date) then
    update public.trips set start_date = v.start_date, end_date = v.end_date, updated_at = now()
     where id = v.trip_id;
  end if;

  perform set_config('wander.itinerary_versions', '', true);

  v_now := public.itinerary_snapshot(v.trip_id);
  v_at := clock_timestamp();
  insert into public.itinerary_versions
    (trip_id, author_id, author_name, kind, restored_from, closed, activities, start_date, end_date,
     digest, summary, created_at, updated_at)
  values (v.trip_id, auth.uid(),
          coalesce((select nullif(m.display_name, '') from public.trip_members m
                     where m.trip_id = v.trip_id and m.user_id = auth.uid()),
                   public.my_display_name()),
          'restore', v.id, true, v_now, v.start_date, v.end_date,
          public.itinerary_digest(v_now, v.start_date, v.end_date),
          public.itinerary_summary(v_latest.activities, v_now,
            (v_latest.start_date, v_latest.end_date) is distinct from (v.start_date, v.end_date)),
          v_at, v_at)
  returning id into v_new;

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

-- Where history starts for trips planned before it existed.
insert into public.itinerary_versions
  (trip_id, kind, closed, activities, start_date, end_date, digest, created_at, updated_at)
select t.id, 'start', true, s.acts, t.start_date, t.end_date,
       public.itinerary_digest(s.acts, t.start_date, t.end_date), s.at, s.at
  from public.trips t
  cross join lateral (
    select public.itinerary_snapshot(t.id) as acts,
           greatest(t.created_at, coalesce(
             (select max(a.updated_at) from public.activities a where a.trip_id = t.id),
             t.created_at)) as at) s
 where t.deleted_at is null
   and exists (select 1 from public.activities a where a.trip_id = t.id)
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
-- snapshot would read any trip's stops.
revoke all on function public.itinerary_snapshot(uuid) from public, anon, authenticated;
revoke all on function public.record_itinerary_version(uuid, jsonb, date, date, timestamptz)
  from public, anon, authenticated;
revoke all on function public.itinerary_versions_after_insert() from public, anon, authenticated;
revoke all on function public.itinerary_versions_after_update() from public, anon, authenticated;
revoke all on function public.itinerary_versions_after_delete() from public, anon, authenticated;
revoke all on function public.itinerary_versions_after_trip_dates() from public, anon, authenticated;
revoke all on function public.restore_itinerary_version(uuid) from public, anon;
revoke all on function public.close_itinerary_version(uuid, text, uuid) from public, anon;
grant execute on function public.restore_itinerary_version(uuid) to authenticated;
grant execute on function public.close_itinerary_version(uuid, text, uuid) to authenticated;
