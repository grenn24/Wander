-- Bookmarks on the trip map: places someone on the trip wants to keep in view
-- without putting them on a day yet, optionally sorted into the trip's own
-- categories, each with an emoji to mark its pins ("🍜 Ramen", "☕ Cafés").
--
-- They belong to the trip, like activities: everyone on it sees them, adds
-- them and moves them between categories. A person's own places, from before
-- Wander or outside a trip, stay on the globe (saved_places).
--
-- The app treats both tables as optional, so it keeps working on a database
-- that has not had this run yet: the map simply offers no bookmarks there.
-- Safe to run twice.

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

grant select, insert, update, delete
  on public.trip_bookmarks, public.trip_bookmark_categories
  to authenticated;

alter table public.trip_bookmark_categories enable row level security;
alter table public.trip_bookmarks enable row level security;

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

-- Live, like the rest of a trip: a bookmark added on one phone shows on the other.
alter table public.trip_bookmark_categories replica identity full;
alter table public.trip_bookmarks replica identity full;
do $do$
declare t text;
begin
  foreach t in array array['trip_bookmark_categories', 'trip_bookmarks'] loop
    begin
      execute format('alter publication supabase_realtime add table public.%I', t);
    exception when others then null;
    end;
  end loop;
end;
$do$;
