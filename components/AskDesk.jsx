'use client';
import { useRef, useState } from 'react';
import Link from 'next/link';
import {
  ArrowRight, Check, Loader2, Pencil, Plus, StickyNote, Trash2, X,
} from 'lucide-react';
import { useApp } from '@/components/AppProvider';
import { useTrip } from '@/components/TripProvider';
import PlacePhoto from '@/components/PlacePhoto';
import { describeDeskNote, deskNotes, deskSaves } from '@/lib/deskAsk';
import { sharedDesk } from '@/lib/sharedPlanningDesk';
import { fmtDayTiny } from '@/lib/util';
import s from './TripAsk.module.css';

const ICONS = { add: Plus, edit: Pencil, remove: Trash2 };

/**
 * Notes for the planning desk that the Assistant proposed, under the answer
 * that proposed them: what each does, the photograph found for it, and Apply.
 *
 * Nothing is saved until Apply, which reads the desk as it is then — a note
 * someone deleted meanwhile is skipped, never brought back — and saves the
 * way the desk saves its own (lib/sharedPlanningDesk.js), so the desk beside
 * the itinerary updates for everyone at once.
 */
export default function AskDesk({ message, days = [], onMark }) {
  const { supabase } = useApp();
  const { tripId } = useTrip();
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  // New notes keep their ids across a retry, so a second try cannot add them twice.
  const ids = useRef([]);
  const p = message.deskProposal;
  const notes = Array.isArray(p.notes) ? p.notes : [];

  if (!notes.length) {
    return <p className={`small muted ${s.changesNote}`}>{p.summary || 'Nothing on the planning desk needed changing for that.'}</p>;
  }

  if (p.state === 'applied') {
    const n = Number(p.done) || 0, gone = Number(p.skipped) || 0;
    return (
      <div className={`${s.changesNote} ${s.changesDone}`} role="status">
        <Check size={15} aria-hidden="true" />
        <span>
          {n ? `Saved to the planning desk${n > 1 ? `: ${n} changes` : ''}.` : 'Nothing saved.'}
          {gone ? ` ${gone === 1 ? 'The note was' : `${gone} notes were`} already gone from the desk, so left alone.` : ''}
        </span>
        <Link className={s.changesLink} href={`/trips/${tripId}/itinerary`}>
          Itinerary <ArrowRight size={13} aria-hidden="true" />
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
    if (!supabase) return;
    setBusy(true); setError('');
    try {
      const { data, error: failed } = await supabase.from('trip_desk_items').select('id, payload, deleted')
        .eq('trip_id', tripId).eq('deleted', false).order('created_at').order('id');
      if (failed) throw failed;
      let k = 0;
      const { changes, skipped } = deskSaves(p, deskNotes(data), () => {
        ids.current[k] = ids.current[k] || crypto.randomUUID();
        return ids.current[k++];
      });
      const remote = sharedDesk(supabase, tripId);
      for (const change of changes) await remote.save(change); // eslint-disable-line no-await-in-loop
      onMark(message.id, { state: 'applied', done: changes.length, skipped, at: new Date().toISOString() });
    } catch {
      setError('Could not save to the planning desk. Check your connection and try again.');
    } finally { setBusy(false); }
  }

  const missing = notes.filter((n) => n.photoMissing).map((n) => n.photoMissing);
  return (
    <div className={`card ${s.changes}`}>
      <p className="small muted cmd-summary"><StickyNote size={13} aria-hidden="true" /> Planning desk{p.summary ? ` · ${p.summary}` : ''}</p>
      <ul className="cmd-ops">
        {notes.map((n, i) => {
          const Icon = ICONS[n.action] || Pencil;
          const day = n.action === 'add' ? n.day : n.day !== undefined ? n.day : null;
          return (
            <li key={`${n.action}-${i}`} className={n.action === 'remove' ? 'is-destructive' : ''}>
              {n.photo ? <PlacePhoto photoRef={n.photo.ref} size={36} rounded={6} alt={n.photo.place} /> : <Icon size={14} />}
              <span>
                {describeDeskNote(n, days)}
                {n.photo ? <span className="tiny dim">{` · photo of ${n.photo.place}${n.photo.author ? `, by ${n.photo.author}` : ''}`}</span> : null}
              </span>
              {day ? <span className="cmd-day">{fmtDayTiny(day)}</span> : null}
            </li>
          );
        })}
      </ul>
      {missing.length ? <p className="tiny dim">{`No photo found for ${missing.join(', ')}.`}</p> : null}
      {error ? <p className="err" role="alert">{error}</p> : null}
      <div className="cmd-actions">
        <span className="tiny dim">
          {notes.length} change{notes.length === 1 ? '' : 's'} · nothing saved yet
        </span>
        <button className="btn sm" type="button" disabled={busy}
          onClick={() => onMark(message.id, { state: 'discarded' })}>
          Discard
        </button>
        <button className="btn sm primary" type="button" disabled={busy} onClick={apply}>
          {busy ? <Loader2 size={14} className="spin" /> : <Check size={14} />} Apply
        </button>
      </div>
    </div>
  );
}
