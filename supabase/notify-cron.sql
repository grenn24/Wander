-- The schedule for email notifications: every quarter of an hour the database
-- calls the app's /api/notify/tick (app/api/notify/tick/route.js), which sends
-- whichever daily briefings are due.
--
-- Vercel's own cron cannot do this on the Hobby plan (once a day, give or take
-- an hour), so the database keeps the clock instead: pg_cron runs the job and
-- pg_net makes the call.
--
-- Run by hand in the hosted project's SQL editor, once, after:
--   1. Database → Extensions: enable pg_cron and pg_net.
--   2. Vercel: CRON_SECRET set to a long random string, and redeployed.
--   3. The same secret kept in Vault, so it is not written into the job. Run
--      this once with the real value in place of the placeholder:
--        select vault.create_secret('PASTE_THE_CRON_SECRET_HERE', 'notify_cron_secret');
--      (To change it later: vault.update_secret, with the id from
--      vault.secrets where name = 'notify_cron_secret'.)
--
-- Not part of schema.sql on purpose: re-running the schema on the local stack
-- must never schedule calls to production. Safe to run again: scheduling a
-- job under a name that exists replaces it. To stop it:
--   select cron.unschedule('wander-notify');
--
-- If the site moves to its own domain, change the url below and run it again.

select cron.schedule(
  'wander-notify',
  '*/15 * * * *',
  $job$
  select net.http_post(
    url := 'https://wander-travel-itinerary-planner.vercel.app/api/notify/tick',
    headers := jsonb_build_object(
      'Content-Type', 'application/json',
      'Authorization', 'Bearer ' || (
        select decrypted_secret from vault.decrypted_secrets where name = 'notify_cron_secret'
      )
    ),
    body := '{}'::jsonb,
    timeout_milliseconds := 60000
  );
  $job$
);
