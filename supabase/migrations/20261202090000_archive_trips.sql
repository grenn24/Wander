-- Archiving a trip puts it away on your own list.
--
-- It is a column on the person's membership, not on the trip: a shared trip is
-- finished for one traveller before it is for another, so archiving moves it
-- off your list and leaves everyone else's as it was. The trip itself, its
-- members and everything under it are untouched, and unarchiving clears it.
--
-- The existing members_update policy already lets a person change their own
-- row (user_id = auth.uid()), so no new policy or function is needed.
--
-- Additive and safe to run twice, before or after the app that reads it.

alter table public.trip_members add column if not exists archived_at timestamptz;
