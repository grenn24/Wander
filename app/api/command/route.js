import { aiFailure, aiConfigured, notConfigured } from '@/lib/ai';
import { userFromRequest, notSignedIn, asUser } from '@/lib/supabaseServer';
import { commandCalendar } from '@/lib/googleCal';
import { editCalendar } from '@/lib/commandCalendar';
import { requestTiming } from '@/lib/requestTiming';
import { proposeEdits, editHistory } from '@/lib/tripEdits';
import { homeOf } from '@/lib/home';
import { deskNotes } from '@/lib/deskAsk';
import { writeDeskNotes } from '@/lib/deskEdits';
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
    }));
    if (out.desk) return Response.json(await timing.measure('desk', () => deskFor(req, body.tripId, {
      trip, instruction, answers, history,
    })));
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
