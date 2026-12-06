'use client';
import { useState } from 'react';
import Link from 'next/link';
import {
  ArrowRight, Backpack, Check, Loader2, Pencil, Plus, Square, SquareCheck, Trash2, X,
} from 'lucide-react';
import { useTrip } from '@/components/TripProvider';
import { packingRows, packingSaves } from '@/lib/packingAsk';
import { clockText } from '@/lib/clock';
import s from './TripAsk.module.css';

// The ticks as the version history draws them.
const ICONS = {
  add: Plus, edit: Pencil, remove: Trash2, tick: SquareCheck, untick: Square,
};

/**
 * Changes to the packing list that the Assistant proposed, under the answer
 * that proposed them, and afterwards what became of them — kept with the
 * chat, so an applied change is never offered again. Nothing is saved until
 * Apply, and then against the list as it is by then (packingSaves).
 */
export default function AskPacking({ message, onMark, bare = false }) {
  const { tripId, packing, applyPacking } = useTrip();
  const p = message.packingProposal;
  const items = Array.isArray(p.items) ? p.items : [];
  const skipped = Array.isArray(p.skipped) ? p.skipped : [];
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');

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

  async function apply() {
    if (busy) return;
    setBusy(true);
    setError('');
    const saves = packingSaves(p, packing);
    const ok = await applyPacking(saves);
    setBusy(false);
    if (!ok) { setError('Couldn’t save the changes. Try again.'); return; }
    onMark(message.id, { state: 'applied', leftOut: saves.skipped, at: new Date().toISOString() });
  }

  const rows = packingRows(items);
  return (
    // `bare` in the command bar, which is a card already.
    <div className={bare ? undefined : `card ${s.changes}`}>
      <p className="small muted cmd-summary">
        <Backpack size={13} aria-hidden="true" /> Packing list{p.summary ? ` · ${clockText(p.summary)}` : ''}
      </p>
      <ul className="cmd-ops">
        {rows.map((r, i) => {
          const Icon = ICONS[r.kind] || Pencil;
          return (
            // eslint-disable-next-line react/no-array-index-key
            <li key={i} className={r.kind === 'remove' ? 'is-destructive' : ''}>
              <Icon size={14} aria-hidden="true" />
              <span>{r.text}</span>
            </li>
          );
        })}
      </ul>
      {skipped.length ? <p className="tiny dim">{`Left out: ${skipped.join('; ')}.`}</p> : null}
      {error ? <p className="err" role="alert">{error}</p> : null}
      <div className="cmd-actions">
        <span className="tiny dim">{`${items.length} change${items.length === 1 ? '' : 's'} · nothing saved yet`}</span>
        <button className="btn sm" type="button" disabled={busy} onClick={() => onMark(message.id, { state: 'discarded' })}>
          Discard
        </button>
        <button className="btn sm primary" type="button" disabled={busy} onClick={apply}>
          {busy ? <Loader2 size={14} className="spin" /> : <Check size={14} />} Apply
        </button>
      </div>
    </div>
  );
}
