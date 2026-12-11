'use client';
import Link from 'next/link';
import { useContext } from 'react';
import { ArrowRight, Check, X } from 'lucide-react';
import { useTrip } from '@/components/TripProvider';
import DeskChanges from '@/components/DeskChanges';
import { ReviewContext } from '@/components/reviewSection';
import { clockText } from '@/lib/clock';
import s from './TripAsk.module.css';

/**
 * Notes for the planning desk that the Assistant proposed, under the answer
 * that proposed them (DeskChanges), and afterwards what became of them —
 * kept with the chat, so an applied change is never offered again.
 */
export default function AskDesk({ message, onMark }) {
  const { tripId } = useTrip();
  const review = useContext(ReviewContext);
  const p = message.deskProposal;
  const notes = Array.isArray(p.notes) ? p.notes : [];

  if (!notes.length) {
    return <p className={`small muted ${s.changesNote}`}>{clockText(p.summary) || 'Nothing on the planning desk needed changing for that.'}</p>;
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

  const changes = (
    <DeskChanges proposal={p}
      onApplied={(done, skipped) => onMark(message.id, { state: 'applied', done, skipped, at: new Date().toISOString() })}
      onDiscard={() => onMark(message.id, { state: 'discarded' })}
      // Fixed before it is applied, and kept with the chat; the last note left out discards it.
      onChange={(notes) => onMark(message.id, notes.length ? { notes, edited: true } : { state: 'discarded' })} />
  );
  // In the answer's review, a section of its card.
  return review ? changes : <div className={`card ${s.changes}`}>{changes}</div>;
}
