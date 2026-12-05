import { timingSafeEqual } from 'node:crypto';
import { admin } from '@/lib/supabaseServer';
import { transport, sendMail } from '@/lib/notify/mailer';
import { isConfirmed } from '@/lib/notify/settings';
import { claim, missingTable, settle } from '@/lib/notify/log';
import { composeBriefing, loadTripData, siteOrigin } from '@/lib/notify/compose';
import { hasContent } from '@/lib/notify/briefing';
import { candidateDays, isDue, zoneForDay } from '@/lib/notify/schedule';
import { itineraryEntries } from '@/lib/lodging';
import { addDays } from '@/lib/util';
import { clockOf } from '@/lib/clock';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';
export const maxDuration = 60;

/*
 * The schedule: called every quarter of an hour by the database (pg_cron and
 * pg_net, supabase/notify-cron.sql), with CRON_SECRET as a bearer token. GET
 * works too, which is what a Vercel cron would send.
 *
 * Each run finds the trips with a day near today, the travellers on them who
 * have briefings on, confirmed, and that trip neither muted nor archived, and
 * sends each one whose briefing is due now (lib/notify/schedule.js). Every
 * email is claimed in notification_log before it is sent, so overlapping runs
 * cannot both send it, and a failed one is tried again by the next run under
 * the idempotency key the claim hands back (lib/notify/log.js says which).
 *
 * Runs as the service role, which row level security does not stop: so the
 * filters RLS would have applied are applied here by hand. A deleted trip
 * (trips.deleted_at) and an archived one (trip_members.archived_at) send
 * nothing.
 */

const BUDGET_MS = 50 * 1000;

function authorised(req) {
  const secret = process.env.CRON_SECRET || '';
  // Fail closed: no secret, or a guessable one, and nothing gets in.
  if (secret.length < 16) return false;
  const got = Buffer.from(req.headers.get('authorization') || '');
  const want = Buffer.from(`Bearer ${secret}`);
  return got.length === want.length && timingSafeEqual(got, want);
}

async function run(req) {
  if (!authorised(req)) return Response.json({ error: 'Not allowed.' }, { status: 401 });
  const db = admin();
  if (!db || !transport()) return Response.json({ error: 'Email is not set up on this server.' }, { status: 503 });

  const started = Date.now();
  const at = new Date();
  const today = at.toISOString().slice(0, 10);
  const lo = addDays(today, -2);
  const hi = addDays(today, 2);
  const tally = { trips: 0, due: 0, sent: 0, failed: 0, skipped: 0 };

  const { data: trips, error: tripErr } = await db.from('trips')
    .select('id, name, destination, start_date, end_date, timezone, notes, cover_ref, cover_path')
    .is('deleted_at', null).not('start_date', 'is', null).lte('start_date', hi)
    .or(`end_date.gte.${lo},and(end_date.is.null,start_date.gte.${lo})`);
  if (tripErr) {
    if (missingTable(tripErr)) return Response.json({ ...tally, note: 'tables missing' });
    throw new Error(tripErr.message);
  }
  if (!trips.length) return Response.json(tally);

  const { data: members, error: memberErr } = await db.from('trip_members')
    .select('trip_id, user_id').in('trip_id', trips.map((t) => t.id))
    .is('archived_at', null).eq('notify', true);
  if (memberErr) {
    if (missingTable(memberErr)) return Response.json({ ...tally, note: 'tables missing' });
    throw new Error(memberErr.message);
  }
  if (!members.length) return Response.json(tally);

  const { data: rows, error: setErr } = await db.from('notification_settings')
    .select('*').in('user_id', [...new Set(members.map((m) => m.user_id))])
    .eq('enabled', true).neq('briefing', 'off').not('confirmed_at', 'is', null);
  if (setErr) {
    if (missingTable(setErr)) return Response.json({ ...tally, note: 'tables missing' });
    throw new Error(setErr.message);
  }
  const settingsOf = new Map(rows.map((r) => [r.user_id, r]));
  if (!settingsOf.size) return Response.json(tally);

  // The address each person has now: a confirmation is for one address only.
  const users = new Map();
  async function userOf(id) {
    if (!users.has(id)) {
      users.set(id, db.auth.admin.getUserById(id).then(({ data }) => (data && data.user) || null).catch(() => null));
    }
    return users.get(id);
  }

  const origin = siteOrigin(req);
  const weather = new Map();
  for (const trip of trips) {
    const people = members.filter((m) => m.trip_id === trip.id && settingsOf.has(m.user_id));
    if (!people.length) continue;
    tally.trips += 1;
    let data = null;
    for (const { user_id } of people) {
      const settings = settingsOf.get(user_id);
      for (const day of candidateDays(trip, at)) {
        if (Date.now() - started > BUDGET_MS) return Response.json({ ...tally, note: 'out of time' });
        if (!data) data = await loadTripData(db, trip.id);
        const zone = zoneForDay({ trip, entries: itineraryEntries(data.activities), day, fallback: settings.timezone });
        const when = { mode: settings.briefing, hour: settings.briefing_hour, minute: settings.briefing_minute || 0 };
        if (!isDue(when, day, zone, at)) continue;
        tally.due += 1;

        const user = await userOf(user_id);
        if (!user || !isConfirmed(settings, user)) { tally.skipped += 1; continue; }

        // Claimed before anything is fetched, so the runs after the one that
        // sent it stop here rather than composing it again.
        const key = `briefing:${user_id}:${trip.id}:${day}`;
        const owned = await claim(db, { key, user_id, trip_id: trip.id, kind: 'briefing' });
        if (!owned) { tally.skipped += 1; continue; }
        const mail = await composeBriefing({ trip, data, day, settings, origin, weather, clock: clockOf(user) });
        if (!hasContent(mail.model)) {
          await settle(db, key, { ok: false, error: 'Nothing planned and no weather: not sent.', retry: false });
          tally.skipped += 1;
          continue;
        }
        const sent = await sendMail({
          to: user.email, subject: mail.subject, html: mail.html, text: mail.text, headers: mail.headers, key: owned.idem,
        });
        await settle(db, key, sent);
        tally[sent.ok ? 'sent' : 'failed'] += 1;
      }
    }
  }
  return Response.json(tally);
}

async function handle(req) {
  try {
    return await run(req);
  } catch (e) {
    return Response.json({ error: String((e && e.message) || e).slice(0, 300) }, { status: 500 });
  }
}

export const GET = handle;
export const POST = handle;
