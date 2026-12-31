import { aiFailure, aiConfigured, notConfigured } from '@/lib/ai';
import { userFromRequest, notSignedIn, asUser } from '@/lib/supabaseServer';
import { commandCalendar } from '@/lib/googleCal';
import { editCalendar } from '@/lib/commandCalendar';
import { requestTiming } from '@/lib/requestTiming';
import { proposeEdits, editHistory } from '@/lib/tripEdits';
import { homeOf } from '@/lib/home';
import { deskNotes } from '@/lib/deskAsk';
import { writeDeskNotes } from '@/lib/deskEdits';
import { writePacking, writeNotes } from '@/lib/listEdits';
import { mailFor } from '@/lib/gmail';
import { MailStop, mailStopped } from '@/lib/mailTool';

/*
 * The command bar's edits. The editor itself — its schema, its rules and the
 * sanitising of what comes back — lives in lib/tripEdits.js, shared with the
 * trip Assistant, which asks it for the same thing when someone asks it to
 * change the plan.
 */

export const runtime = 'nodejs';
/*
 * Editing a whole trip is a minute of work for the model on a long itinerary.
 * Without this a host cuts the request off at its default and the reader sees
 * a failure that was really a deadline.
 */
export const maxDuration = 300;

export async function POST(req) {
  const timing = requestTiming();
  try { return timing.finish(await handleCommand(req, timing)); }
  catch (error) { return timing.finish(aiFailure(error, 'command')); }
}

async function handleCommand(req, timing) {
  if (!aiConfigured()) return notConfigured();
  const user = await timing.measure('auth', () => userFromRequest(req));
  if (!user) return notSignedIn();

  let body;
  try {
    body = await req.json();
  } catch (e) {
    return Response.json({ error: 'Malformed request.' }, { status: 400 });
  }

  const instruction = String(body.instruction || '').trim().slice(0, 2000);
  if (!instruction) return Response.json({ error: 'Nothing to do.' }, { status: 400 });

  const trip = body.trip || {};
  // Every answer so far, not just the last: a choice like "let me pick which
  // ones" only means anything alongside the question it answered.
  const answers = (Array.isArray(body.answers) ? body.answers : [body.answer])
    .filter(Boolean).map((a) => String(a).slice(0, 300)).slice(0, 6);
  const activities = (Array.isArray(body.activities) ? body.activities : []).slice(0, 80);
  // Await a fresh authenticated lookup, not a background UI hook. An empty
  // calendar and a failed lookup must never look the same to the agent.
  const calendar = await editCalendar(
    () => timing.measure('calendar', () => commandCalendar(user.id, trip)),
    instruction,
    answers,
  );
  if (calendar.error) {
    return Response.json({ error: calendar.error.message, code: calendar.error.code }, { status: calendar.error.http });
  }

  // "Add my flights (they're in my email)": their inbox, when they mention it,
  // and only before any question: an answer is the details, typed.
  const mail = answers.length ? null : mailFor(user.id, instruction, { signal: req.signal });

  try {
    const history = editHistory(body.history);
    const out = await timing.measure('ai', () => proposeEdits({
      instruction, answers, trip, activities, history, calendar,
      home: homeOf(user), userId: user.id, mail,
      // Their own date, for "tomorrow" on a trip with no time zone.
      today: String(body.today || '').slice(0, 10),
      points: body.points && typeof body.points === 'object' ? body.points : {},
    }));
    if (out.route === 'desk') {
      return Response.json(await timing.measure('desk', () => deskFor(req, body.tripId, {
        trip, instruction, answers, history,
      })));
    }
    if (out.route === 'packing' || out.route === 'notes') {
      return Response.json(await timing.measure(out.route, () => listFor(req, body.tripId, out.route, {
        instruction, answers, history,
      })));
    }
    // A question, spending, files, a mix: the Assistant's, which the bar offers to open.
    if (out.route) return Response.json({ understood: true, route: out.route, summary: out.summary, ops: [] });
    return Response.json(out);
  } catch (e) {
    if (e instanceof MailStop) return mailStopped(e);
    return aiFailure(e, 'command');
  }
}

/*
 * A request for the planning desk, which the editor handed back. The desk and
 * the stops are read here with the asker's own session, so row level security
 * decides, never a trip in the request.
 */
async function deskFor(req, tripId, { trip, instruction, answers, history }) {
  const db = asUser(req);
  if (!db || !/^[0-9a-f-]{36}$/i.test(String(tripId || ''))) {
    return { understood: true, desk: { summary: 'The planning desk could not be read.', notes: [] }, ops: [] };
  }
  const [acts, desk] = await Promise.all([
    db.from('activities').select('id, day, start_time, title, location, lat, lng, photo_ref').eq('trip_id', tripId),
    db.from('trip_desk_items').select('id, payload, deleted').eq('trip_id', tripId).eq('deleted', false)
      .order('created_at').order('id'),
  ]);
  if (acts.error || desk.error) throw acts.error || desk.error;
  const proposal = await writeDeskNotes({
    trip, activities: acts.data || [], notes: deskNotes(desk.data), instruction, answers, history,
  });
  return { understood: true, summary: proposal.summary, desk: { summary: proposal.summary, notes: proposal.notes }, ops: [] };
}

const missing = (e) => e && (e.code === 'PGRST205' || e.code === '42P01');

/*
 * A request for the packing list or the notes page, which the editor handed
 * back: written as the Assistant writes it (lib/listEdits.js), from the trip
 * as the asker's own session reads it.
 */
async function listFor(req, tripId, route, { instruction, answers, history }) {
  const db = asUser(req);
  const where = route === 'packing' ? 'The packing list' : 'The notes';
  if (!db || !/^[0-9a-f-]{36}$/i.test(String(tripId || ''))) {
    return { understood: true, route, summary: `${where} could not be read.`, ops: [] };
  }
  const [trip, acts, people, pack] = await Promise.all([
    db.from('trips').select('*').eq('id', tripId).maybeSingle(),
    db.from('activities').select('*').eq('trip_id', tripId).order('day').order('sort_order'),
    db.from('trip_members').select('user_id, display_name').eq('trip_id', tripId),
    route === 'packing'
      ? db.from('packing_items').select('id, label, category, qty, packed').eq('trip_id', tripId).order('sort_order').order('created_at')
      : Promise.resolve({ data: [] }),
  ]);
  if (trip.error || acts.error || (pack.error && !missing(pack.error))) throw trip.error || acts.error || pack.error;
  if (!trip.data) return { understood: true, route, summary: 'That trip is not available.', ops: [] };
  const shared = {
    trip: trip.data, activities: acts.data || [], members: people.data || [], instruction, answers, history,
  };
  const proposal = route === 'packing'
    ? await writePacking({ ...shared, packing: pack.data || [] })
    : await writeNotes({ ...shared, notes: trip.data.notes || '' });
  return {
    understood: true, route, summary: proposal.summary, [route]: proposal, ops: [],
  };
}
