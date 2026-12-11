/*
 * Writes to rows that are shown before the database has them, such as a
 * packing item ticked and unticked faster than a request can answer.
 *
 * Two things undid quick taps. Each tap was its own request, so an older one
 * could reach the database after a newer one and win. And every write's
 * realtime echo reloads the whole list, so a reload that read the row between
 * two taps put the older value back on screen until the next echo, which is
 * the tick flicking back and forth.
 *
 * So, per row: one request at a time, each sending whatever the screen shows
 * that the database does not have yet, until the two agree. And a reload may
 * not overwrite a row whose writes are still going, or settled after that
 * reload set off (it read the row before they landed). A reload that set off
 * after they settled is the truth, other people's changes included, and the
 * row is left to it.
 */

const differs = (want, have) => Object.keys(want).reduce((out, k) => {
  if (want[k] !== have[k]) out[k] = want[k];
  return out;
}, {});

export function createRowWrites() {
  // Counts settlements, so a read can tell whether it set off before or after one.
  let clock = 0;
  // id -> { want, have, send, busy, dirty, settledAt, report }
  //   want: the values shown, for the keys this has written;
  //   have: what the database is known to hold for those keys.
  const rows = new Map();

  async function pump(row) {
    row.busy = true;
    let result = { error: null };
    for (;;) {
      const out = differs(row.want, row.have);
      if (!Object.keys(out).length) break;
      row.dirty = false;
      let error = null;
      try {
        ({ error } = (await row.send(out)) || {});
      } catch (e) {
        error = e;
      }
      if (!error) Object.assign(row.have, out);
      // Changed again while that was out: send what is shown now, which also
      // carries again anything that just failed.
      if (row.dirty) continue;
      if (error) {
        row.want = { ...row.have };
        result = { error, values: { ...row.have } };
      }
      break;
    }
    row.busy = false;
    clock += 1;
    row.settledAt = clock;
    const { report } = row;
    row.report = null;
    if (report) report(result);
  }

  return {
    /**
     * Save `patch` to row `id`. `current` is the row as shown before the
     * patch, so a failure knows what to put back; `send(patch)` makes the
     * request and resolves `{ error }`.
     *
     * Resolves once this row's writes have all settled: `{ error: null }`, or
     * `{ error, values }` when the newest change could not be saved, with
     * `values` the fields as the database still holds them. A call that a
     * later one for the same row overtakes resolves `null` straight away, so
     * a failure is reported once, to the newest.
     */
    write(id, patch, current, send) {
      let row = rows.get(id);
      if (!row) {
        row = { want: {}, have: {}, busy: false, dirty: false, settledAt: 0, report: null };
        rows.set(id, row);
      }
      Object.keys(patch).forEach((k) => {
        if (!(k in row.have)) row.have[k] = current ? current[k] : undefined;
      });
      Object.assign(row.want, patch);
      row.send = send;
      row.settledAt = 0;
      if (row.report) row.report(null);
      const done = new Promise((resolve) => { row.report = resolve; });
      if (row.busy) row.dirty = true;
      else pump(row);
      return done;
    },

    /** Call as a read sets off; hand the answer to `overlay` with it. */
    readStarted() {
      return clock;
    },

    /**
     * Rows from a read that set off at `since`, with writes it may have
     * missed laid over them.
     */
    overlay(list, since) {
      const out = list.map((r) => {
        const row = r && rows.get(r.id);
        if (!row) return r;
        if (row.busy || row.settledAt === 0 || row.settledAt > since) return { ...r, ...row.want };
        rows.delete(r.id);
        return r;
      });
      // Settled rows the read no longer has, deleted since: nothing to protect.
      rows.forEach((row, id) => {
        if (!row.busy && row.settledAt !== 0 && row.settledAt <= since) rows.delete(id);
      });
      return out;
    },
  };
}
