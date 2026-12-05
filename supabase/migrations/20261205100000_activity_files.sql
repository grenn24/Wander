-- Files attached to an activity: the e-ticket, the booking confirmation, a
-- photo of the voucher. They belong to the trip, like the activity itself:
-- everyone on it sees them, adds them and takes them away.
--
-- The file lives in a private bucket at <trip id>/<random name>, read through
-- a signed link (lib/activityFiles.js); the row keeps its own name, type and
-- size, and which activity it is on.
--
-- activity_id is not a foreign key, on purpose: deleting an activity keeps its
-- files, so Undo (which puts the same activity back) and restoring a version
-- bring them back with it. A file can only be added to an activity that exists.
--
-- The app treats the table as optional, so it keeps working on a database that
-- has not had this run yet: the editor simply offers no files there.
-- Run this file itself, not only schema.sql: the bucket is only here.
-- Safe to run twice.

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

grant select, insert, delete on public.activity_files to authenticated;
alter table public.activity_files enable row level security;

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

-- Live, like the rest of a trip: a file added on one phone shows on the other.
alter table public.activity_files replica identity full;
do $do$
begin
  execute 'alter publication supabase_realtime add table public.activity_files';
exception when others then null;
end;
$do$;

-- The files themselves. 20 MB each; the types a booking or a ticket comes in.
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
