'use client';
import { useRef, useState } from 'react';
import {
  Check, Loader2, Pencil, Plus, StickyNote, Trash2,
} from 'lucide-react';
import { useApp } from '@/components/AppProvider';
import { useTrip } from '@/components/TripProvider';
import PlacePhoto from '@/components/PlacePhoto';
import { useReviewSection } from '@/components/reviewSection';
import { RowActions, TextEdit } from '@/components/ReviewRow';
import { describeDeskNote, deskNotes, deskSaves } from '@/lib/deskAsk';
import { changeKey, replaced, without } from '@/lib/askProposals';
import { sharedDesk, warmDesk } from '@/lib/sharedPlanningDesk';
import { fmtDayTiny } from '@/lib/util';
import { clockText } from '@/lib/clock';
import st from './AskReview.module.css';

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
 *
 * In the Assistant's review (AskReview) its Apply is the review's, and with
 * `onChange` each note's words can be fixed, or the note left out, first.
 */
export default function DeskChanges({
  proposal, onApplied, onDiscard, onChange = null,
}) {
  const { supabase } = useApp();
  const { tripId, days = [] } = useTrip();
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const [editing, setEditing] = useState(-1);
  const [review, applyWith] = useReviewSection('desk');
  // New notes keep their ids across a retry, so a second try cannot add them
  // twice: by each note's key, which a note left out above it does not change.
  const ids = useRef(new Map());
  const notes = Array.isArray(proposal.notes) ? proposal.notes : [];

  // Resolves true once saved, false when it could not be (and says so).
  async function apply() {
    if (!supabase) return false;
    setBusy(true); setError(''); setEditing(-1);
    try {
      const { data, error: failed } = await supabase.from('trip_desk_items').select('id, payload, deleted')
        .eq('trip_id', tripId).eq('deleted', false).order('created_at').order('id');
      if (failed) throw failed;
      const { changes, skipped } = deskSaves(proposal, deskNotes(data), (n) => {
        const k = changeKey(n, notes.indexOf(n));
        if (!ids.current.has(k)) ids.current.set(k, crypto.randomUUID());
        return ids.current.get(k);
      });
      const remote = sharedDesk(supabase, tripId);
      for (const change of changes) await remote.save(change); // eslint-disable-line no-await-in-loop
      onApplied(changes.length, skipped);
      return true;
    } catch {
      setError('Could not save to the planning desk. Check your connection and try again.');
      return false;
    } finally {
      setBusy(false);
      warmDesk(supabase, tripId, true); // so the itinerary opens on the desk as it is now
    }
  }
  applyWith(apply);

  // A note's words, or none of it. Leaving out the last note discards the change.
  const keep = (next) => { setEditing(-1); onChange(next); };
  const fixing = !!onChange && !!review;
  const wording = (n) => n.action === 'add' || (n.action === 'edit' && n.text != null);

  const missing = notes.filter((n) => n.photoMissing).map((n) => n.photoMissing);
  return (
    <>
      <p className="small muted cmd-summary">
        <StickyNote size={13} aria-hidden="true" /> Planning desk
        {proposal.summary && !proposal.edited ? ` · ${clockText(proposal.summary)}` : ''}
      </p>
      <ul className="cmd-ops">
        {notes.map((n, i) => {
          const Icon = ICONS[n.action] || Pencil;
          const day = n.action === 'add' ? n.day : n.day !== undefined ? n.day : null;
          return (
            <li key={changeKey(n, i)} className={`${n.action === 'remove' ? 'is-destructive' : ''}${editing === i ? ` ${st.editing}` : ''}`}>
              {n.photo ? <PlacePhoto photoRef={n.photo.ref} size={36} rounded={6} alt={n.photo.place} /> : <Icon size={14} />}
              {editing === i ? (
                <TextEdit value={n.text} label="Note" empty={!!n.photo}
                  onCancel={() => setEditing(-1)}
                  onDone={(text) => keep(replaced(notes, i, { ...n, text }))} />
              ) : (
                <span>
                  {clockText(describeDeskNote(n, days))}
                  {n.photo ? <span className="tiny dim">{` · photo of ${n.photo.place}${n.photo.author ? `, by ${n.photo.author}` : ''}`}</span> : null}
                </span>
              )}
              {day && editing !== i ? <span className="cmd-day">{fmtDayTiny(day)}</span> : null}
              {fixing && editing !== i ? (
                <RowActions label={n.text || 'this note'} disabled={busy || review.busy}
                  onEdit={wording(n) ? () => setEditing(i) : null}
                  onDrop={() => keep(without(notes, i))} />
              ) : null}
            </li>
          );
        })}
      </ul>
      {missing.length ? <p className="tiny dim">{`No photo found for ${missing.join(', ')}.`}</p> : null}
      {error ? <p className="err" role="alert">{error}</p> : null}
      {/* In the review, its one Apply and Discard are the review's. */}
      {review ? null : (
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
      )}
    </>
  );
}
