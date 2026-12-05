import { admin, userFromRequest, notSignedIn } from '@/lib/supabaseServer';
import { transport, sendMail } from '@/lib/notify/mailer';
import { DEFAULTS, cleanSettings, isConfirmed, settingsView, verifiedByGoogle } from '@/lib/notify/settings';
import { confirmEmail } from '@/lib/notify/email';
import { claim, missingTable, settle } from '@/lib/notify/log';
import { composeBriefing, dayForecast, loadTripsData, mailLinks, siteOrigin } from '@/lib/notify/compose';
import { pickPreview } from '@/lib/notify/briefing';
import { validZone } from '@/lib/notify/schedule';
import { zonedNow } from '@/lib/util';
import { clockOf } from '@/lib/clock';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

/*
 * Your email settings, from Settings → Notifications.
 *
 *   GET    where things stand: { available, enabled, briefing, ..., confirmed, pending }
 *   PATCH  change them (lib/notify/settings.js says what may change). Turning
 *          them on for an address not yet confirmed sends the confirmation
 *          email; nothing else is ever sent to an unconfirmed address.
 *   POST   { action: 'resend' }   the confirmation email again
 *          { action: 'preview', trip?, day? }  what a trip day's briefing is
 *                                 made from, and your trips to pick from
 *          { action: 'test', trip?, day? }     that briefing, sent to you now
 *
 * The table is the server's alone (RLS on, no policies), so this runs with the
 * service role after finding out who is asking, and only ever touches the
 * asker's own row and the trips they are on.
 *
 * "Not available" (no way to send, or the SQL not run on this database yet)
 * is an answer, not an error: the page then says so instead of offering a
 * switch that would do nothing.
 */

const RESEND_AFTER_MS = 2 * 60 * 1000;
const TESTS_PER_HOUR = 5;

function unavailable() {
  return Response.json({ error: 'Email notifications are not available yet.', code: 'not_available' }, { status: 503 });
}

async function context(req) {
  const user = await userFromRequest(req);
  if (!user) return { fail: notSignedIn() };
  const db = admin();
  if (!db || !transport()) return { user, off: true };
  const { data: row, error } = await db.from('notification_settings')
    .select('*').eq('user_id', user.id).maybeSingle();
  if (error) {
    if (missingTable(error)) return { user, off: true };
    throw new Error(error.message);
  }
  return { user, db, row };
}

function canResend(row, user) {
  if (!row || !row.confirm_sent_at || row.email !== user.email) return true;
  return Date.now() - Date.parse(row.confirm_sent_at) > RESEND_AFTER_MS;
}

async function sendConfirmation(req, row, user) {
  const url = `${siteOrigin(req)}/notifications?confirm=${encodeURIComponent(row.token)}`;
  const mail = confirmEmail({ confirmUrl: url, theme: row.email_theme });
  return sendMail({ to: user.email, ...mail, key: `confirm:${row.token}:${row.confirm_sent_at}` });
}

async function save(db, user, patch) {
  const { data, error } = await db.from('notification_settings')
    .upsert({ user_id: user.id, ...patch, updated_at: new Date().toISOString() }, { onConflict: 'user_id' })
    .select('*').single();
  if (error) throw new Error(error.message);
  return data;
}

export async function GET(req) {
  try {
    const ctx = await context(req);
    if (ctx.fail) return ctx.fail;
    if (ctx.off) return Response.json({ available: false });
    return Response.json({ available: true, ...settingsView(ctx.row, ctx.user) });
  } catch (e) {
    return Response.json({ error: 'Could not read your email settings.' }, { status: 500 });
  }
}

export async function PATCH(req) {
  let body;
  try { body = await req.json(); } catch { return Response.json({ error: 'Bad request.' }, { status: 400 }); }
  try {
    const ctx = await context(req);
    if (ctx.fail) return ctx.fail;
    if (ctx.off) return unavailable();
    const { db, user, row } = ctx;
    if (!user.email) return Response.json({ error: 'Your account has no email address.' }, { status: 400 });

    const patch = cleanSettings(body, { ...DEFAULTS, ...(row || {}) });
    let confirm = false;
    if (patch.enabled === true && !isConfirmed(row, user)) {
      if (verifiedByGoogle(user)) {
        Object.assign(patch, { email: user.email, confirmed_at: new Date().toISOString() });
      } else if (canResend(row, user)) {
        Object.assign(patch, { email: user.email, confirmed_at: null, confirm_sent_at: new Date().toISOString() });
        confirm = true;
      }
    }
    const saved = await save(db, user, patch);
    let error = '';
    if (confirm) {
      const sent = await sendConfirmation(req, saved, user);
      if (!sent.ok) error = 'Could not send the confirmation email. Try Send again in a minute.';
    }
    return Response.json({ available: true, ...settingsView(saved, user), ...(confirm && !error ? { sent: true } : {}), ...(error ? { error } : {}) });
  } catch (e) {
    return Response.json({ error: 'Could not save your email settings.' }, { status: 500 });
  }
}

/** The person's trips that are still on their list, for a preview. */
async function myTrips(db, userId) {
  const { data, error } = await db.from('trip_members')
    .select('trip_id, trips!inner(id, name, destination, start_date, end_date, timezone, notes, cover_ref, cover_path, deleted_at)')
    .eq('user_id', userId).is('archived_at', null).is('trips.deleted_at', null);
  if (error) throw new Error(error.message);
  return (data || []).map((m) => m.trips).filter(Boolean);
}

export async function POST(req) {
  let body;
  try { body = await req.json(); } catch { return Response.json({ error: 'Bad request.' }, { status: 400 }); }
  try {
    const ctx = await context(req);
    if (ctx.fail) return ctx.fail;
    if (ctx.off) return unavailable();
    const { db, user, row } = ctx;
    const action = body && body.action;

    if (action === 'resend') {
      if (isConfirmed(row, user)) return Response.json({ available: true, ...settingsView(row, user) });
      if (!row || !row.enabled) return Response.json({ error: 'Turn email notifications on first.' }, { status: 400 });
      if (!canResend(row, user)) {
        return Response.json({ error: 'Just sent. Give it a couple of minutes before asking again.' }, { status: 429 });
      }
      const saved = await save(db, user, { email: user.email, confirmed_at: null, confirm_sent_at: new Date().toISOString() });
      const sent = await sendConfirmation(req, saved, user);
      if (!sent.ok) return Response.json({ error: 'Could not send the confirmation email. Try again in a minute.' }, { status: 502 });
      return Response.json({ available: true, ...settingsView(saved, user), sent: true });
    }

    if (action !== 'preview' && action !== 'test') return Response.json({ error: 'Bad request.' }, { status: 400 });

    // The trip and day picked above the preview, when they are yours; else
    // the day with the most in it of all your trips (lib/notify/briefing.js
    // pickPreview), so ticking Bookings, Notes or Packing shows what it does.
    const zone = validZone(body.timezone) || validZone(row && row.timezone) || 'UTC';
    const today = zonedNow(zone).date;
    const trips = (await myTrips(db, user.id)).filter((t) => t.start_date)
      .sort((a, b) => (a.start_date < b.start_date ? -1 : a.start_date > b.start_date ? 1 : 0));
    const want = { trip: body.trip, day: typeof body.day === 'string' ? body.day : '' };
    const asked = trips.find((t) => String(t.id) === String(want.trip));
    const all = await loadTripsData(db, (asked ? [asked] : trips).map((t) => t.id));
    const pick = pickPreview(trips, all, today, want);
    if (!pick) return Response.json({ error: 'Add a trip with dates first, and there will be a day to show.' }, { status: 404 });
    const data = all.get(pick.trip.id);

    // The preview is what the email is made from, not the email: the page
    // renders it (lib/notify/render.js) on every change, so ticking a box or
    // picking a theme shows at once. The forecast comes either way, for when
    // Weather is ticked. These are the asker's own trip's stops, which they
    // can read anyway, and the links are the ones their emails carry, so each
    // one in the preview goes where it would (Stop these emails included: that
    // page asks before it does anything).
    if (action === 'preview') {
      const { deleted_at: _gone, ...trip } = pick.trip;
      return Response.json({
        trip, day: pick.day, data,
        // What the trip picker lists: each dated trip of yours, soonest first.
        trips: trips.map(({ id, name, start_date, end_date }) => ({ id, name, start_date, end_date })),
        forecast: await dayForecast(data, pick.day),
        links: mailLinks(siteOrigin(req), trip.id, (row && row.token) || 'preview'),
      });
    }

    const settings = { ...DEFAULTS, ...(row || {}), token: (row && row.token) || 'preview' };
    const mail = await composeBriefing({
      trip: pick.trip, data, day: pick.day, settings, origin: siteOrigin(req), clock: clockOf(user),
    });

    if (!isConfirmed(row, user)) {
      return Response.json({ error: 'Confirm your address first, from the email Wander sent you.' }, { status: 409 });
    }
    const since = new Date(Date.now() - 60 * 60 * 1000).toISOString();
    const { count } = await db.from('notification_log').select('key', { count: 'exact', head: true })
      .eq('user_id', user.id).eq('kind', 'test').gte('created_at', since);
    if ((count || 0) >= TESTS_PER_HOUR) {
      return Response.json({ error: 'That is enough test emails for an hour.' }, { status: 429 });
    }
    const key = `test:${user.id}:${Date.now()}`;
    const owned = await claim(db, { key, user_id: user.id, trip_id: pick.trip.id, kind: 'test' });
    const sent = await sendMail({
      to: user.email, subject: mail.subject, html: mail.html, text: mail.text, headers: mail.headers,
      key: (owned && owned.idem) || key,
    });
    await settle(db, key, sent);
    if (!sent.ok) return Response.json({ error: 'Could not send it. Try again in a minute.' }, { status: 502 });
    return Response.json({ sent: true, to: user.email, trip: pick.trip.name, day: pick.day });
  } catch (e) {
    return Response.json({ error: 'Something went wrong. Try again.' }, { status: 500 });
  }
}
