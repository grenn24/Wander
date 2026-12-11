/*
 * Everything one Assistant answer proposes, of every kind, together.
 *
 * An answer can ask to change the stops, the planning desk, the packing list,
 * the notes page, the files on stops and the spending log at once (one call
 * of each tool). The server works them all out side by side and sends one
 * event per kind (proposalEvents); the page keeps each under a field of the
 * message (PROPOSAL_FIELDS) and shows them as one review, in this order.
 */

export const PROPOSAL_KINDS = ['trip', 'desk', 'packing', 'notes', 'files', 'spending'];

// Where the page keeps each kind on the answer (components/askThread.js).
export const PROPOSAL_FIELDS = {
  trip: 'proposal',
  desk: 'deskProposal',
  packing: 'packingProposal',
  notes: 'notesProposal',
  files: 'filesProposal',
  spending: 'spendingProposal',
};

// What each kind holds its changes in.
export const PROPOSAL_LISTS = {
  trip: 'ops', desk: 'notes', packing: 'items', notes: 'edits', files: 'items', spending: 'items',
};

const FAILED = {
  trip: 'The changes to the stops could not be worked out. Please try again.',
  desk: 'The planning desk notes could not be worked out. Please ask again.',
  packing: 'The packing list changes could not be worked out. Please ask again.',
  notes: 'The notes page changes could not be worked out. Please ask again.',
  files: 'The file changes could not be worked out. Please ask again.',
  spending: 'The spending could not be worked out. Please ask again.',
};

// Lists the trip editor can hand a change_trip instruction over to (lib/tripEdits.js `route`).
const ROUTED = new Set(['desk', 'packing', 'notes']);

/**
 * One kind that failed, as an event the page already shows: the stops as an
 * error, every other list as a card with nothing to apply and the reason as
 * its summary. One kind failing never takes the others with it.
 */
export function failedProposal(kind) {
  if (kind === 'trip') return { type: 'proposal_error', message: FAILED.trip };
  const list = PROPOSAL_LISTS[kind];
  if (!list) return null;
  return {
    type: kind, summary: FAILED[kind], [list]: [], ...(kind === 'notes' ? { base: '' } : {}),
  };
}

/**
 * The events for the page from the proposals worked out together, each a
 * `[kind, settled]` pair from Promise.allSettled, in the order asked.
 *
 * The trip editor can decide a change_trip instruction was really meant for
 * the desk, the packing list or the notes page, and write it there. When the
 * answer also called that list's own tool, the page could keep only one of
 * the two, so the direct call stands and the handed-over one is dropped.
 */
export function proposalEvents(done) {
  const asked = new Set(done.map(([kind]) => kind));
  const out = [];
  for (const [kind, r] of done) {
    if (!r) continue;
    if (r.status === 'rejected') {
      const ev = failedProposal(kind);
      if (ev) out.push(ev);
      continue;
    }
    const ev = r.value;
    if (!ev || typeof ev !== 'object') continue;
    if (kind === 'trip' && ROUTED.has(ev.type) && asked.has(ev.type)) continue;
    out.push(ev);
  }
  return out;
}

/**
 * The proposals on one answer that are still waiting on the traveller, in
 * review order: `[kind, proposal]` pairs. A proposal with nothing to apply
 * (only a summary saying why) is not waiting.
 */
export function pendingProposals(message) {
  if (!message) return [];
  return PROPOSAL_KINDS.map((kind) => [kind, message[PROPOSAL_FIELDS[kind]]])
    .filter(([kind, p]) => p && p.state !== 'applied' && p.state !== 'discarded'
      && Array.isArray(p[PROPOSAL_LISTS[kind]]) && p[PROPOSAL_LISTS[kind]].length > 0);
}

/*
 * Each change keeps a key of its own once the traveller edits the list, so
 * what was keyed by its place in the list (a desk note's new id, kept across
 * a retry so it cannot be added twice) still finds it after a row above it is
 * dropped. Before any edit, a change's key is its place.
 */
export const changeKey = (x, i) => (x && x.key) || `k${i}`;
const keyed = (list) => (Array.isArray(list) ? list : [])
  .map((x, i) => (x && typeof x === 'object' && !x.key ? { ...x, key: changeKey(x, i) } : x));

/** The same list without the change at `at`, for dropping one row of a proposal. */
export function without(list, at) {
  return keyed(list).filter((_, i) => i !== at);
}

/** The same list with the change at `at` replaced, keeping its key. */
export function replaced(list, at, next) {
  return keyed(list).map((x, i) => (i === at ? { ...next, key: changeKey(x, i) } : x));
}

/**
 * Indexes of changes already saved (files and spending keep them, so a retry
 * skips them), after the change at `at` is dropped: the ones below it move up.
 */
export function savedWithout(saved, at) {
  return (Array.isArray(saved) ? saved : []).filter((i) => i !== at).map((i) => (i > at ? i - 1 : i));
}
