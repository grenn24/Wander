'use client';
import { useState } from 'react';
import Link from 'next/link';
import {
  ArrowRight, Backpack, Check, Loader2, Pencil, Plus, Square, SquareCheck, Trash2, X,
} from 'lucide-react';
import { useTrip } from '@/components/TripProvider';
import { useReviewSection } from '@/components/reviewSection';
import { RowActions } from '@/components/ReviewRow';
import { packingGroups, packingSaves } from '@/lib/packingAsk';
import { clockText } from '@/lib/clock';
import s from './TripAsk.module.css';
import st from './AskReview.module.css';

// The ticks as the version history draws them.
const ICONS = {
  add: Plus, edit: Pencil, remove: Trash2, tick: SquareCheck, untick: Square,
};

/**
 * Changes to the packing list that the Assistant proposed, under the answer
 * that proposed them, and afterwards what became of them — kept with the
 * chat, so an applied change is never offered again. Nothing is saved until
 * Apply, and then against the list as it is by then (packingSaves).
 *
 * In the Assistant's review (AskReview) its Apply is the review's, and each
 * row can be fixed first: the items a group adds, by name and number, or a
 * row left out.
 */
export default function AskPacking({ message, onMark, bare = false }) {
  const { tripId, packing, applyPacking } = useTrip();
  const p = message.packingProposal;
  const items = Array.isArray(p.items) ? p.items : [];
  const skipped = Array.isArray(p.skipped) ? p.skipped : [];
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const [review, applyWith] = useReviewSection('packing');
  // The added group open for editing: its row, and the items as edited so far.
  const [editing, setEditing] = useState(null);

  if (!items.length) {
    return (
      <p className={`small muted ${s.changesNote}`}>
        {clockText(p.summary) || 'Nothing on the packing list needed changing.'}
        {skipped.length ? ` ${skipped.join('; ')}.` : ''}
      </p>
    );
  }

  if (p.state === 'applied') {
    const gone = Number(p.leftOut) || 0;
    const done = Math.max(0, items.length - gone);
    return (
      <div className={`${s.changesNote} ${s.changesDone}`} role="status">
        <Check size={15} aria-hidden="true" />
        <span>
          {done ? `Saved to the packing list${done > 1 ? `: ${done} changes` : ''}.` : 'Nothing saved.'}
          {gone ? ` ${gone} already done or gone, so left alone.` : ''}
        </span>
        <Link className={s.changesLink} href={`/trips/${tripId}/packing`}>
          Packing <ArrowRight size={13} aria-hidden="true" />
        </Link>
      </div>
    );
  }

  if (p.state === 'discarded') {
    return (
      <p className={`small muted ${s.changesNote} ${s.changesDone} ${s.changesOff}`}>
        <X size={15} aria-hidden="true" />
        <span>Discarded. Nothing was changed.</span>
      </p>
    );
  }

  // Resolves true once saved, false when it could not be (and says so).
  async function apply() {
    if (busy) return false;
    setBusy(true);
    setError('');
    setEditing(null);
    const saves = packingSaves(p, packing);
    const ok = await applyPacking(saves);
    setBusy(false);
    if (!ok) { setError('Couldn’t save the changes. Try again.'); return false; }
    onMark(message.id, { state: 'applied', leftOut: saves.skipped, at: new Date().toISOString() });
    return true;
  }
  applyWith(apply);

  // Kept with the chat at once; leaving out the last change discards it.
  const keep = (next) => {
    setEditing(null);
    onMark(message.id, next.length ? { items: next, edited: true } : { state: 'discarded' });
  };
  const dropAll = (at) => keep(items.filter((_, i) => !at.includes(i)));
  // A group's items as edited: renamed, renumbered, or left out (or left with no name).
  function saveGroup() {
    const by = new Map(editing.items.map((x) => [x.i, x]));
    keep(items.map((it, i) => {
      if (!by.has(i)) return it;
      const x = by.get(i);
      const label = x.label.trim();
      return label && !x.gone ? { ...it, label, qty: Math.max(1, Math.min(99, Math.round(Number(x.qty) || 1))) } : null;
    }).filter(Boolean));
  }
  const setItem = (i, patch) => setEditing((was) => ({
    ...was, items: was.items.map((x) => (x.i === i ? { ...x, ...patch } : x)),
  }));

  const rows = packingGroups(items);
  return (
    // `bare` in the command bar, which is a card already, and in the review.
    <div className={bare || review ? undefined : `card ${s.changes}`}>
      <p className="small muted cmd-summary">
        <Backpack size={13} aria-hidden="true" /> Packing list
        {p.summary && !p.edited ? ` · ${clockText(p.summary)}` : ''}
      </p>
      <ul className="cmd-ops">
        {rows.map((r, i) => {
          const Icon = ICONS[r.kind] || Pencil;
          const open = editing && editing.row === i;
          return (
            // eslint-disable-next-line react/no-array-index-key
            <li key={i} className={`${r.kind === 'remove' ? 'is-destructive' : ''}${open ? ` ${st.editing}` : ''}`}>
              <Icon size={14} aria-hidden="true" />
              {open ? (
                <div className={st.items}>
                  {editing.items.filter((x) => !x.gone).map((x) => (
                    <div key={x.i} className={st.item}>
                      <input className={`input ${st.label}`} value={x.label} aria-label="Item"
                        onChange={(e) => setItem(x.i, { label: e.target.value })} />
                      <input className={`input ${st.qty}`} type="number" min="1" max="99" value={x.qty}
                        aria-label={`How many ${x.label}`} onChange={(e) => setItem(x.i, { qty: e.target.value })} />
                      <RowActions label={x.label || 'this item'} onDrop={() => setItem(x.i, { gone: true })} />
                    </div>
                  ))}
                  <div className={st.editActs}>
                    <button className="btn sm" type="button" onClick={() => setEditing(null)}>Cancel</button>
                    <button className="btn sm primary" type="button" onClick={saveGroup}>Done</button>
                  </div>
                </div>
              ) : <span>{r.text}</span>}
              {review && !open ? (
                <RowActions label={r.text} disabled={busy || review.busy}
                  onEdit={r.kind === 'add' ? () => setEditing({
                    row: i, items: r.at.map((at) => ({ i: at, label: items[at].label, qty: items[at].qty || 1 })),
                  }) : null}
                  onDrop={() => dropAll(r.at)} />
              ) : null}
            </li>
          );
        })}
      </ul>
      {skipped.length ? <p className="tiny dim">{`Left out: ${skipped.join('; ')}.`}</p> : null}
      {error ? <p className="err" role="alert">{error}</p> : null}
      {/* In the review, its one Apply and Discard are the review's. */}
      {review ? null : (
        <div className="cmd-actions">
          <span className="tiny dim">{`${items.length} change${items.length === 1 ? '' : 's'} · nothing saved yet`}</span>
          <button className="btn sm" type="button" disabled={busy} onClick={() => onMark(message.id, { state: 'discarded' })}>
            Discard
          </button>
          <button className="btn sm primary" type="button" disabled={busy} onClick={apply}>
            {busy ? <Loader2 size={14} className="spin" /> : <Check size={14} />} Apply
          </button>
        </div>
      )}
    </div>
  );
}
