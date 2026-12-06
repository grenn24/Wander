-- What a trip actually spent: one row per receipt or payment, beside the
-- planned costs on its stops. Everyone on the trip sees, adds, changes and
-- removes them, as they do the packing list.
--
-- An amount is kept as it was paid (amount, currency) and in the trip's
-- currency of the time (amount_trip, trip_currency), with the rate used and
-- where it came from: 'same' (no conversion), 'ecb' (the app's daily rates),
-- 'web' (found by the Assistant) or 'typed' (entered by hand). amount_trip is
-- null when there was no rate; such a row is listed but not counted.
--
-- A receipt lives in the private trip-receipts bucket at <trip id>/<random
-- name>, read through a signed link (lib/expenses.js). activity_id is the stop
-- it was for, if any; not a foreign key, so deleting a stop keeps its spending.
--
-- The app treats the table as optional, so it keeps working on a database that
-- has not had this run yet: the Budget page simply shows no spending there.
-- Run this file itself, not only schema.sql: the bucket is only here.
-- Safe to run twice.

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

grant select, insert, update, delete on public.trip_expenses to authenticated;
alter table public.trip_expenses enable row level security;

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

-- Live, like the rest of a trip: a receipt logged on one phone shows on the other.
alter table public.trip_expenses replica identity full;
do $do$
begin
  execute 'alter publication supabase_realtime add table public.trip_expenses';
exception when others then null;
end;
$do$;

-- The receipts themselves: photos and PDFs, 10 MB each.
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
