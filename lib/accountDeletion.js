/*
 * What deleting an account does to the trips on it, worked out before anything
 * is touched (app/api/account).
 *
 * The database deletes a person's trips with them (trips.owner_id cascades),
 * which is right for a trip only they are on and wrong for one they share: the
 * other travellers would lose it. So a shared trip is handed on first, to the
 * person who joined it earliest, and only what was the leaver's alone goes. A
 * trip they had already deleted goes too, shared or not: nobody can open it.
 */

function nameOf(member) {
  return member.display_name || (member.email || '').split('@')[0] || 'another traveller';
}

/**
 * owned:   trips this person owns  [{ id, name, deleted_at }]
 * members: other people on those trips, earliest first  [{ trip_id, user_id, display_name, email }]
 * joined:  trips of other people's this person is on  [{ id, name }]
 */
export function planDeletion({ owned = [], members = [], joined = [] }) {
  const heirs = new Map();
  for (const m of members) if (!heirs.has(m.trip_id)) heirs.set(m.trip_id, m);

  const handed = [];
  const removed = [];
  for (const trip of owned) {
    const heir = trip.deleted_at ? null : heirs.get(trip.id);
    if (heir) {
      handed.push({ id: trip.id, name: trip.name, to: heir.user_id, toName: nameOf(heir) });
    } else {
      removed.push({ id: trip.id, name: trip.name, hidden: !!trip.deleted_at });
    }
  }
  return { handed, removed, left: joined.map((t) => ({ id: t.id, name: t.name })) };
}

/** The same plan, as the confirmation shows it: names only, nothing already deleted. */
export function describePlan(plan) {
  return {
    handed: plan.handed.map((t) => ({ name: t.name, toName: t.toName })),
    removed: plan.removed.filter((t) => !t.hidden).map((t) => ({ name: t.name })),
    left: plan.left.map((t) => ({ name: t.name })),
  };
}

/** The word typed to confirm, so a slip of the finger cannot do it. */
export const CONFIRM_WORD = 'delete';
