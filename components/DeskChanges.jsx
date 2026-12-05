'use client';
import { useRef, useState } from 'react';
import {
  Check, Loader2, Pencil, Plus, StickyNote, Trash2,
} from 'lucide-react';
import { useApp } from '@/components/AppProvider';
import { useTrip } from '@/components/TripProvider';
import PlacePhoto from '@/components/PlacePhoto';
import { describeDeskNote, deskNotes, deskSaves } from '@/lib/deskAsk';
import { sharedDesk, warmDesk } from '@/lib/sharedPlanningDesk';
import { fmtDayTiny } from '@/lib/util';
import { clockText } from '@/lib/clock';

const ICONS = { add: Plus, edit: Pencil, remove: Trash2 };

/**
 * Proposed changes to the planning desk, to check and apply: what each does,
 * the photograph it will show, and Apply. Shown by the Assistant under its
 * answer (AskDesk) and by the command bar, like the trip's own ChangeList.
 *
 * Nothing is saved until Apply, which reads the desk as it is then — a note
 * someone deleted meanwhile is skipped, never brought back — and saves the
 * way the desk saves its own (lib/sharedPlanningDesk.js), so the desk beside
 * the itinerary updates for everyone at once.
 */
export default function DeskChanges({ proposal, onApplied, onDiscard }) {
  const { supabase } = useApp();
  const { tripId, days = [] } = useTrip();
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  // New notes keep their ids across a retry, so a second try cannot add them twice.
  const ids = useRef([]);
  const notes = Array.isArray(proposal.notes) ? proposal.notes : [];

  async function apply() {
    if (!supabase) return;
    setBusy(true); setError('');
    try {
      const { data, error: failed } = await supabase.from('trip_desk_items').select('id, payload, deleted')
        .eq('trip_id', tripId).eq('deleted', false).order('created_at').order('id');
      if (failed) throw failed;
      let k = 0;
      const { changes, skipped } = deskSaves(proposal, deskNotes(data), () => {
        ids.current[k] = ids.current[k] || crypto.randomUUID();
        return ids.current[k++];
      });
      const remote = sharedDesk(supabase, tripId);
      for (const change of changes) await remote.save(change); // eslint-disable-line no-await-in-loop
      onApplied(changes.length, skipped);
    } catch {
      setError('Could not save to the planning desk. Check your connection and try again.');
    } finally {
      setBusy(false);
      warmDesk(supabase, tripId, true); // so the itinerary opens on the desk as it is now
    }
  }

  const missing = notes.filter((n) => n.photoMissing).map((n) => n.photoMissing);
  return (
    <>
      <p className="small muted cmd-summary"><StickyNote size={13} aria-hidden="true" /> Planning desk{proposal.summary ? ` · ${clockText(proposal.summary)}` : ''}</p>
      <ul className="cmd-ops">
        {notes.map((n, i) => {
          const Icon = ICONS[n.action] || Pencil;
          const day = n.action === 'add' ? n.day : n.day !== undefined ? n.day : null;
          return (
            <li key={`${n.action}-${i}`} className={n.action === 'remove' ? 'is-destructive' : ''}>
              {n.photo ? <PlacePhoto photoRef={n.photo.ref} size={36} rounded={6} alt={n.photo.place} /> : <Icon size={14} />}
              <span>
                {clockText(describeDeskNote(n, days))}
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
        <button className="btn sm" type="button" disabled={busy} onClick={onDiscard}>
          Discard
        </button>
        <button className="btn sm primary" type="button" disabled={busy} onClick={apply}>
          {busy ? <Loader2 size={14} className="spin" /> : <Check size={14} />} Apply
        </button>
      </div>
    </>
  );
}
