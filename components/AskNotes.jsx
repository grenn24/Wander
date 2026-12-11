'use client';
import { useState } from 'react';
import Link from 'next/link';
import {
  ArrowRight, Check, Loader2, NotebookPen, Pencil, Plus, Trash2, X,
} from 'lucide-react';
import { useApp } from '@/components/AppProvider';
import { useTrip } from '@/components/TripProvider';
import { useReviewSection } from '@/components/reviewSection';
import { RowActions, TextEdit } from '@/components/ReviewRow';
import { describeNotesEdit, notesApply } from '@/lib/notesAsk';
import { replaced, without } from '@/lib/askProposals';
import { clockText } from '@/lib/clock';
import s from './TripAsk.module.css';
import st from './AskReview.module.css';

const ICONS = {
  add: Plus, replace: Pencil, remove: Trash2, rewrite: Pencil,
};

/**
 * Changes to the trip notes page that the Assistant proposed, under the
 * answer that proposed them, and afterwards what became of them — kept with
 * the chat, so an applied change is never offered again.
 *
 * Each change shows the lines it takes out as they really are, not as the
 * model described them. Apply reads the notes again first: the line numbers
 * hold only if nobody has changed them since (notesApply); otherwise only
 * text added at the end goes in.
 *
 * In the Assistant's review (AskReview) its Apply is the review's, and each
 * change's words can be fixed, or the change left out, first.
 */
export default function AskNotes({ message, onMark, bare = false }) {
  const { supabase, pushToast } = useApp();
  const { tripId, saveNotes } = useTrip();
  const p = message.notesProposal;
  const edits = Array.isArray(p.edits) ? p.edits : [];
  const skipped = Array.isArray(p.skipped) ? p.skipped : [];
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const [review, applyWith] = useReviewSection('notes');
  const [editing, setEditing] = useState(-1);

  if (!edits.length) {
    return (
      <p className={`small muted ${s.changesNote}`}>
        {clockText(p.summary) || 'Nothing in the notes needed changing.'}
        {skipped.length ? ` ${skipped.join('; ')}.` : ''}
      </p>
    );
  }

  if (p.state === 'applied') {
    const gone = Number(p.leftOut) || 0;
    return (
      <div className={`${s.changesNote} ${s.changesDone}`} role="status">
        <Check size={15} aria-hidden="true" />
        <span>
          Saved to the notes.
          {gone ? ` ${gone === 1 ? 'One change was' : `${gone} changes were`} left out: the notes had changed since.` : ''}
        </span>
        <Link className={s.changesLink} href={`/trips/${tripId}/notes`}>
          Notes <ArrowRight size={13} aria-hidden="true" />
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

  const readNotes = async () => {
    const { data, error: e } = await supabase.from('trips').select('notes').eq('id', tripId).maybeSingle();
    if (e || !data) throw new Error('unread');
    return data.notes || '';
  };

  // Resolves true once saved, false when it could not be (and says so).
  async function apply() {
    if (!supabase || busy) return false;
    setBusy(true);
    setError('');
    setEditing(-1);
    try {
      const live = await readNotes();
      const out = notesApply(p, live);
      if (!out.done) {
        setError('The notes have changed since. Ask again.');
        return false;
      }
      if (!(await saveNotes(out.text))) {
        setError('Couldn’t save the notes. Try again.');
        return false;
      }
      onMark(message.id, { state: 'applied', leftOut: out.skipped, at: new Date().toISOString() });
      pushToast('Notes updated.', {
        action: {
          label: 'Undo',
          run: async () => {
            // Only while they are still as this left them.
            const now = await readNotes().catch(() => null);
            if (now !== out.text) {
              pushToast('The notes have changed since, so they were left as they are.');
              return;
            }
            await saveNotes(live);
          },
        },
      });
      return true;
    } catch {
      setError('Couldn’t read the notes. Try again.');
      return false;
    } finally {
      setBusy(false);
    }
  }
  applyWith(apply);

  // Kept with the chat at once; leaving out the last change discards it.
  const keep = (next) => {
    setEditing(-1);
    onMark(message.id, next.length ? { edits: next, edited: true } : { state: 'discarded' });
  };

  return (
    // `bare` in the command bar, which is a card already, and in the review.
    <div className={bare || review ? undefined : `card ${s.changes}`}>
      <p className="small muted cmd-summary">
        <NotebookPen size={13} aria-hidden="true" /> Notes
        {p.summary && !p.edited ? ` · ${clockText(p.summary)}` : ''}
      </p>
      <ul className="cmd-ops">
        {edits.map((e, i) => {
          const Icon = ICONS[e.action] || Pencil;
          return (
            // eslint-disable-next-line react/no-array-index-key
            <li key={i} className={`${s.notesEdit} ${e.action === 'remove' ? 'is-destructive' : ''}${editing === i ? ` ${st.editing}` : ''}`}>
              <Icon size={14} aria-hidden="true" />
              {editing === i ? (
                <TextEdit value={e.text} label={describeNotesEdit(e)} lines
                  onCancel={() => setEditing(-1)}
                  onDone={(text) => keep(replaced(edits, i, { ...e, text }))} />
              ) : (
                <span>
                  {describeNotesEdit(e)}
                  {e.was ? <del className={`tiny dim ${s.notesText}`}>{e.was}</del> : null}
                  {e.text ? <span className={`tiny ${s.notesText}`}>{e.text}</span> : null}
                </span>
              )}
              {review && editing !== i ? (
                <RowActions label={describeNotesEdit(e)} disabled={busy || review.busy}
                  onEdit={e.action !== 'remove' ? () => setEditing(i) : null}
                  onDrop={() => keep(without(edits, i))} />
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
          <span className="tiny dim">{`${edits.length} change${edits.length === 1 ? '' : 's'} · nothing saved yet`}</span>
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
