-- Deleting an account from Settings (app/api/account).
--
-- The route runs as the service role, after checking who is asking. Before the
-- account goes, it hands each trip the person shares to the traveller who
-- joined it first: trips.owner_id moves, and that traveller's membership
-- becomes the owner's. It also reads the calendar token, to revoke it at Google.
--
-- Newer Supabase projects no longer grant new tables to the service role by
-- default, so without these the route cannot see a trip. Only what the route
-- needs, and safe to run twice.

grant select, update on public.trips to service_role;
grant select, update on public.trip_members to service_role;
grant select, insert, update, delete on public.google_tokens to service_role;
