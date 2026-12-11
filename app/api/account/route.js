import { admin, userFromRequest, notSignedIn, serverConfigured } from '@/lib/supabaseServer';
import { connection, revoke } from '@/lib/googleCal';
import { CONFIRM_WORD, describePlan, planDeletion } from '@/lib/accountDeletion';
import { CHAT_PHOTO_BUCKET } from '@/lib/chatPhotos';
import { ACTIVITY_FILE_BUCKET } from '@/lib/activityFiles';
import { RECEIPT_BUCKET } from '@/lib/expenses';

export const runtime = 'nodejs';

/*
 * Deleting your own account, from Settings.
 *
 * GET says what would happen to your trips, so the confirmation can name them.
 * DELETE does it: shared trips are handed on first (lib/accountDeletion.js),
 * then the account goes and the database takes everything that hangs off it
 * (memberships, chats, saved places, favourites, drafts, the calendar token).
 * Last, Google is told to forget the calendar permission, and the pictures of
 * the trips that went with the account, and the photos they sent the
 * Assistant, are cleared out of storage.
 *
 * Runs with the service role, after the caller has proved who they are, and
 * only ever on the caller's own account and trips.
 */

// The buckets that keep a trip's pictures and files, one folder per trip:
// lib/tripCover.js (COVER_BUCKET), lib/sharedPlanningDesk.js,
// lib/activityFiles.js (ACTIVITY_FILE_BUCKET) and lib/expenses.js (RECEIPT_BUCKET).
const TRIP_BUCKETS = ['trip-covers', 'planning-desk', ACTIVITY_FILE_BUCKET, RECEIPT_BUCKET];

function unavailable() {
  return Response.json({
    error: 'Deleting an account is not set up on this server.',
    code: 'not_configured',
  }, { status: 503 });
}

async function plan(db, userId) {
  const { data: owned, error } = await db.from('trips')
    .select('id, name, deleted_at').eq('owner_id', userId);
  if (error) throw new Error(error.message);
  const ownedIds = owned.map((t) => t.id);

  let members = [];
  if (ownedIds.length) {
    const { data, error: err } = await db.from('trip_members')
      .select('trip_id, user_id, display_name, email, created_at')
      .in('trip_id', ownedIds).neq('user_id', userId)
      .order('created_at', { ascending: true });
    if (err) throw new Error(err.message);
    members = data;
  }

  const { data: mine, error: memberErr } = await db.from('trip_members')
    .select('trip_id').eq('user_id', userId);
  if (memberErr) throw new Error(memberErr.message);
  const own = new Set(ownedIds);
  const joinedIds = mine.map((m) => m.trip_id).filter((id) => !own.has(id));
  let joined = [];
  if (joinedIds.length) {
    const { data, error: err } = await db.from('trips')
      .select('id, name').in('id', joinedIds).is('deleted_at', null);
    if (err) throw new Error(err.message);
    joined = data;
  }

  return planDeletion({ owned, members, joined });
}

/** Give each shared trip to its heir; on any failure, give back what moved. */
async function handOn(db, userId, handed) {
  const done = [];
  for (const trip of handed) {
    const { error } = await db.from('trips').update({ owner_id: trip.to })
      .eq('id', trip.id).eq('owner_id', userId);
    const { error: roleErr } = error ? { error: null }
      : await db.from('trip_members').update({ role: 'owner' })
        .eq('trip_id', trip.id).eq('user_id', trip.to);
    if (error || roleErr) {
      if (!error) done.push(trip);
      await giveBack(db, userId, done);
      throw new Error(`Could not hand “${trip.name}” to ${trip.toName}.`);
    }
    done.push(trip);
  }
}

async function giveBack(db, userId, moved) {
  for (const trip of moved) {
    await db.from('trips').update({ owner_id: userId }).eq('id', trip.id);
    await db.from('trip_members').update({ role: 'editor' })
      .eq('trip_id', trip.id).eq('user_id', trip.to);
  }
}

async function clearPictures(db, tripId) {
  for (const bucket of TRIP_BUCKETS) {
    try {
      const { data } = await db.storage.from(bucket).list(tripId, { limit: 1000 });
      const paths = (data || []).filter((f) => f.id).map((f) => `${tripId}/${f.name}`);
      if (paths.length) await db.storage.from(bucket).remove(paths);
    } catch (e) {
      console.error(`[account] could not clear ${bucket}/${tripId}:`, e.message);
    }
  }
}

// The photos they sent the Assistant: one folder for the person, one inside
// it per trip (lib/chatPhotos.js). Their chats went with the account.
async function clearChatPhotos(db, userId) {
  const bucket = db.storage.from(CHAT_PHOTO_BUCKET);
  try {
    const { data: trips } = await bucket.list(userId, { limit: 1000 });
    for (const t of (trips || []).filter((f) => !f.id)) {
      const folder = `${userId}/${t.name}`;
      // A page at a time, until the folder is empty (bounded, in case a
      // remove quietly takes nothing).
      for (let round = 0; round < 50; round += 1) {
        const { data } = await bucket.list(folder, { limit: 1000 });
        const paths = (data || []).filter((f) => f.id).map((f) => `${folder}/${f.name}`);
        if (!paths.length) break;
        const { error } = await bucket.remove(paths);
        if (error) throw error;
      }
    }
  } catch (e) {
    console.error(`[account] could not clear ${CHAT_PHOTO_BUCKET}/${userId}:`, e.message);
  }
}

export async function GET(req) {
  if (!serverConfigured()) return unavailable();
  const user = await userFromRequest(req);
  if (!user) return notSignedIn();
  try {
    return Response.json(describePlan(await plan(admin(), user.id)));
  } catch (e) {
    console.error('[account] plan:', e.message);
    return Response.json({ error: 'Could not look up your trips. Try again.' }, { status: 500 });
  }
}

export async function DELETE(req) {
  if (!serverConfigured()) return unavailable();
  const user = await userFromRequest(req);
  if (!user) return notSignedIn();

  const body = (await req.json().catch(() => null)) || {};
  if (String(body.confirm || '').trim().toLowerCase() !== CONFIRM_WORD) {
    return Response.json({ error: `Type “${CONFIRM_WORD}” to confirm.` }, { status: 400 });
  }

  const db = admin();
  let steps;
  try {
    steps = await plan(db, user.id);
  } catch (e) {
    console.error('[account] plan:', e.message);
    return Response.json({ error: 'Could not look up your trips. Nothing was deleted.' }, { status: 500 });
  }

  // Read before the account goes: the token row goes with it.
  const held = await connection(user.id).catch(() => null);

  try {
    await handOn(db, user.id, steps.handed);
  } catch (e) {
    console.error('[account] hand on:', e.message);
    return Response.json({ error: `${e.message} Nothing was deleted.` }, { status: 500 });
  }

  const { error } = await db.auth.admin.deleteUser(user.id);
  if (error) {
    console.error('[account] delete user:', error.message);
    await giveBack(db, user.id, steps.handed);
    return Response.json({ error: 'Could not delete your account. Nothing was deleted.' }, { status: 500 });
  }

  // The account is gone; these are tidying, and a failure in them is logged
  // rather than reported to someone who can no longer sign in to see it.
  await revoke(held && held.refresh_token);
  for (const trip of steps.removed) await clearPictures(db, trip.id);
  await clearChatPhotos(db, user.id);

  return Response.json({
    deleted: true,
    handed: steps.handed.length,
    removed: steps.removed.filter((t) => !t.hidden).length,
  });
}
