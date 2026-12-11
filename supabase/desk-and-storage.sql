-- ============================================================================
-- What schema.sql leaves out: the planning desk's table and the five storage
-- buckets (trip covers, desk pictures, chat photos, activity files, receipts),
-- with their policies. The hosted database got these from the migrations they
-- were written in; this file gathers the latest version of each, so a new
-- database gets them too.
--
-- Run it after schema.sql: it needs public.trips, public.is_trip_member and
-- public.trip_versions_after_rows from there. Safe to re-run. A local stack
-- (`supabase start`, `supabase db reset`) loads it after schema.sql by itself:
-- see [db.seed] in config.toml.
-- ============================================================================

-- ------------------------------------------------------- planning desk ---
-- From migrations/20260913090000_shared_planning_desk.sql.
create table if not exists public.trip_desk_items (
  trip_id uuid not null references public.trips(id) on delete cascade,
  id uuid not null,
  payload jsonb not null check (jsonb_typeof(payload) = 'object'),
  deleted boolean not null default false,
  created_at timestamptz not null default now(),
  primary key (trip_id, id)
);
alter table public.trip_desk_items enable row level security;
grant select, insert, update on public.trip_desk_items to authenticated;
drop policy if exists desk_members on public.trip_desk_items;
create policy desk_members on public.trip_desk_items for all to authenticated
  using (public.is_trip_member(trip_id))
  with check (public.is_trip_member(trip_id));

-- Merge changed fields atomically: moving a note must not overwrite another
-- member's text. Tombstones prevent stale edits/imports resurrecting deletes.
create or replace function public.save_desk_item(p_trip uuid, p_id uuid, p_patch jsonb,
  p_create boolean default false, p_delete boolean default false)
returns void language plpgsql security invoker set search_path = public as $$
begin
  if not public.is_trip_member(p_trip) then
    raise insufficient_privilege using message = 'Trip membership required';
  end if;
  if p_create then
    insert into public.trip_desk_items(trip_id, id, payload) values(p_trip, p_id, p_patch)
    on conflict (trip_id, id) do update
      set payload = trip_desk_items.payload || excluded.payload, deleted = false;
  else
    update public.trip_desk_items set payload = payload || p_patch, deleted = p_delete
      where trip_id = p_trip and id = p_id and not deleted;
  end if;
end;
$$;
revoke all on function public.save_desk_item(uuid, uuid, jsonb, boolean, boolean) from public;
grant execute on function public.save_desk_item(uuid, uuid, jsonb, boolean, boolean) to authenticated;

alter table public.trip_desk_items replica identity full;
do $do$
begin
  if not exists (select 1 from pg_publication_tables
                 where pubname = 'supabase_realtime' and schemaname = 'public'
                   and tablename = 'trip_desk_items') then
    alter publication supabase_realtime add table public.trip_desk_items;
  end if;
end;
$do$;

-- A trip's history covers its notes. schema.sql adds these triggers to the
-- desk only when the table is already there, which on a new database it is
-- not until now; this is the same statement for the one table.
drop trigger if exists trip_desk_items_versions_insert on public.trip_desk_items;
create trigger trip_desk_items_versions_insert after insert on public.trip_desk_items
  referencing new table as new_rows
  for each statement execute function public.trip_versions_after_rows();
drop trigger if exists trip_desk_items_versions_update on public.trip_desk_items;
create trigger trip_desk_items_versions_update after update on public.trip_desk_items
  referencing old table as old_rows new table as new_rows
  for each statement execute function public.trip_versions_after_rows();
drop trigger if exists trip_desk_items_versions_delete on public.trip_desk_items;
create trigger trip_desk_items_versions_delete after delete on public.trip_desk_items
  referencing old table as old_rows
  for each statement execute function public.trip_versions_after_rows();

-- ---------------------------------------------------------------- buckets ---
-- Every object lives under its trip's id (chat photos: under the person's id,
-- then the trip's), and only someone on the trip can reach it.

-- Desk pictures. 6 MB, the cap after the page compresses them
-- (migrations/20260913100000_planning_picture_limit.sql). Only read and add:
-- a note's new picture is a new object, so nothing is ever overwritten.
insert into storage.buckets(id, name, public, file_size_limit, allowed_mime_types)
values ('planning-desk', 'planning-desk', false, 6291456,
  array['image/jpeg','image/png','image/webp','image/gif'])
on conflict (id) do update
  set public = excluded.public,
      file_size_limit = excluded.file_size_limit,
      allowed_mime_types = excluded.allowed_mime_types;
drop policy if exists desk_pictures_read on storage.objects;
create policy desk_pictures_read on storage.objects for select to authenticated
  using (bucket_id = 'planning-desk' and public.is_trip_member(((storage.foldername(name))[1])::uuid));
drop policy if exists desk_pictures_add on storage.objects;
create policy desk_pictures_add on storage.objects for insert to authenticated
  with check (bucket_id = 'planning-desk' and public.is_trip_member(((storage.foldername(name))[1])::uuid));

-- Trip covers (migrations/20260927090000_trip_covers.sql). Public, so a list
-- of trips draws them from plain URLs; the policies are for the rows, which a
-- member needs to see to replace or remove a cover.
insert into storage.buckets(id, name, public, file_size_limit, allowed_mime_types)
values ('trip-covers', 'trip-covers', true, 6291456,
  array['image/jpeg','image/png','image/webp'])
on conflict (id) do update
  set public = excluded.public,
      file_size_limit = excluded.file_size_limit,
      allowed_mime_types = excluded.allowed_mime_types;
drop policy if exists trip_covers_read on storage.objects;
create policy trip_covers_read on storage.objects for select to authenticated
  using (bucket_id = 'trip-covers' and public.is_trip_member(((storage.foldername(name))[1])::uuid));
drop policy if exists trip_covers_add on storage.objects;
create policy trip_covers_add on storage.objects for insert to authenticated
  with check (bucket_id = 'trip-covers' and public.is_trip_member(((storage.foldername(name))[1])::uuid));
drop policy if exists trip_covers_replace on storage.objects;
create policy trip_covers_replace on storage.objects for update to authenticated
  using (bucket_id = 'trip-covers' and public.is_trip_member(((storage.foldername(name))[1])::uuid))
  with check (bucket_id = 'trip-covers' and public.is_trip_member(((storage.foldername(name))[1])::uuid));
drop policy if exists trip_covers_remove on storage.objects;
create policy trip_covers_remove on storage.objects for delete to authenticated
  using (bucket_id = 'trip-covers' and public.is_trip_member(((storage.foldername(name))[1])::uuid));

-- Photos sent to the trip Assistant (migrations/20261204100000_chat_photos.sql),
-- at <user id>/<trip id>/<random name>: only that person, while on the trip.
insert into storage.buckets(id, name, public, file_size_limit, allowed_mime_types)
values ('chat-photos', 'chat-photos', false, 26214400,
  array['image/jpeg','image/png','image/webp','image/gif'])
on conflict (id) do update
  set public = excluded.public,
      file_size_limit = excluded.file_size_limit,
      allowed_mime_types = excluded.allowed_mime_types;
drop policy if exists chat_photos_read on storage.objects;
create policy chat_photos_read on storage.objects for select to authenticated
  using (bucket_id = 'chat-photos'
    and (storage.foldername(name))[1] = auth.uid()::text
    and public.is_trip_member(((storage.foldername(name))[2])::uuid));
drop policy if exists chat_photos_add on storage.objects;
create policy chat_photos_add on storage.objects for insert to authenticated
  with check (bucket_id = 'chat-photos'
    and (storage.foldername(name))[1] = auth.uid()::text
    and public.is_trip_member(((storage.foldername(name))[2])::uuid));
drop policy if exists chat_photos_remove on storage.objects;
create policy chat_photos_remove on storage.objects for delete to authenticated
  using (bucket_id = 'chat-photos'
    and (storage.foldername(name))[1] = auth.uid()::text
    and public.is_trip_member(((storage.foldername(name))[2])::uuid));

-- Files attached to an activity (migrations/20261205100000_activity_files.sql).
-- 20 MB each; the types a booking or a ticket comes in.
insert into storage.buckets(id, name, public, file_size_limit, allowed_mime_types)
values ('activity-files', 'activity-files', false, 20971520,
  array['application/pdf',
        'image/jpeg','image/png','image/webp','image/gif','image/heic','image/heif',
        'text/plain','text/csv','text/calendar',
        'application/msword',
        'application/vnd.openxmlformats-officedocument.wordprocessingml.document',
        'application/vnd.ms-excel',
        'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
        'application/vnd.apple.pkpass',
        'message/rfc822','application/vnd.ms-outlook'])
on conflict (id) do update
  set public = excluded.public,
      file_size_limit = excluded.file_size_limit,
      allowed_mime_types = excluded.allowed_mime_types;
drop policy if exists activity_files_object_read on storage.objects;
create policy activity_files_object_read on storage.objects for select to authenticated
  using (bucket_id = 'activity-files'
    and public.is_trip_member(((storage.foldername(name))[1])::uuid));
drop policy if exists activity_files_object_add on storage.objects;
create policy activity_files_object_add on storage.objects for insert to authenticated
  with check (bucket_id = 'activity-files'
    and public.is_trip_member(((storage.foldername(name))[1])::uuid));
drop policy if exists activity_files_object_remove on storage.objects;
create policy activity_files_object_remove on storage.objects for delete to authenticated
  using (bucket_id = 'activity-files'
    and public.is_trip_member(((storage.foldername(name))[1])::uuid));

-- Receipts, photos and PDFs, 10 MB each (migrations/20261206120000_trip_expenses.sql).
insert into storage.buckets(id, name, public, file_size_limit, allowed_mime_types)
values ('trip-receipts', 'trip-receipts', false, 10485760,
  array['application/pdf', 'image/jpeg', 'image/png', 'image/webp', 'image/gif', 'image/heic', 'image/heif'])
on conflict (id) do update
  set public = excluded.public,
      file_size_limit = excluded.file_size_limit,
      allowed_mime_types = excluded.allowed_mime_types;
drop policy if exists trip_receipts_object_read on storage.objects;
create policy trip_receipts_object_read on storage.objects for select to authenticated
  using (bucket_id = 'trip-receipts'
    and public.is_trip_member(((storage.foldername(name))[1])::uuid));
drop policy if exists trip_receipts_object_add on storage.objects;
create policy trip_receipts_object_add on storage.objects for insert to authenticated
  with check (bucket_id = 'trip-receipts'
    and public.is_trip_member(((storage.foldername(name))[1])::uuid));
drop policy if exists trip_receipts_object_remove on storage.objects;
create policy trip_receipts_object_remove on storage.objects for delete to authenticated
  using (bucket_id = 'trip-receipts'
    and public.is_trip_member(((storage.foldername(name))[1])::uuid));
