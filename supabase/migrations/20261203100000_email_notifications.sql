-- Email notifications: the daily briefing (lib/notify, app/api/notify).
--
-- notification_settings is one row per person: whether Wander may email them,
-- when the briefing goes and what is in it, and the address they confirmed.
-- It is kept in a table rather than in user_metadata (where Home and Currency
-- live) because the scheduled send has to find everyone who is due across all
-- accounts, which a table can answer and user_metadata cannot.
--
-- notification_log is one row per email: its key (briefing + person + trip +
-- day) is claimed before the email is sent, so two runs of the schedule can
-- never both send it, and a send that failed is marked so the next run tries
-- again.
--
-- Both tables are like google_tokens: RLS on and no policies, so no user's JWT
-- can read or write them. Only the server (the service role) does, from
-- app/api/notify, after checking who is asking. That is what keeps a person
-- from marking an address confirmed that they never confirmed.
--
-- trip_members.notify is the per-trip mute: off, and that trip sends you
-- nothing. members_update already lets a person change their own row.
--
-- The scheduled send runs as the service role, which newer projects no longer
-- grant new tables to: it reads trips, members, activities and packing items.
--
-- Additive and safe to run twice, before or after the app that reads it.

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
-- Added after the table, so a database that ran this file before gets it too.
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

alter table public.trip_members add column if not exists notify boolean not null default true;

grant select, insert, update, delete on public.notification_settings to service_role;
grant select, insert, update, delete on public.notification_log to service_role;
grant select on public.activities, public.packing_items to service_role;
