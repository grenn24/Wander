'use client';
import { useMemo, useRef, useState } from 'react';
import { Check, Loader2 } from 'lucide-react';
import AskChanges from '@/components/AskChanges';
import AskConnect from '@/components/AskConnect';
import AskDesk from '@/components/AskDesk';
import AskFiles from '@/components/AskFiles';
import AskNotes from '@/components/AskNotes';
import AskPacking from '@/components/AskPacking';
import AskSpending from '@/components/AskSpending';
import { useTrip } from '@/components/TripProvider';
import { ReviewContext } from '@/components/reviewSection';
import {
  PROPOSAL_FIELDS, PROPOSAL_KINDS, PROPOSAL_LISTS, pendingProposals,
} from '@/lib/askProposals';
import { expandAll, joinStopEdits } from '@/lib/tripChanges';
import s from './TripAsk.module.css';
import st from './AskReview.module.css';

/**
 * Everything one answer proposed, reviewed together: the stops, the planning
 * desk, the packing list, the notes page, files and spending, each as a
 * section of one card with one Apply and one Discard (lib/askProposals.js).
 *
 * Each change can be edited or left out in its own row before anything is
 * saved, and what was changed is kept with the chat. Apply saves the
 * sections in order, the stops first: a section that fails, or a choice of
 * place they back out of, stops it there, and Apply again carries on from
 * that section. What has been applied or discarded is said under the answer,
 * as before.
 */
export default function AskReview({
  message, writing, last, onMark, onReply, onConnect,
}) {
  const { activities } = useTrip();
  const sections = useRef(new Map()); // kind -> its apply (components/reviewSection.js)
  const [busy, setBusy] = useState(false);
  const review = useMemo(() => ({
    busy,
    register(kind, run) {
      sections.current.set(kind, run);
      return () => { if (sections.current.get(kind) === run) sections.current.delete(kind); };
    },
  }), [busy]);

  const pending = pendingProposals(message);
  const waiting = new Set(pending.map(([kind]) => kind));
  const markAs = (kind) => (id, patch) => onMark(id, patch, PROPOSAL_FIELDS[kind]);
  const card = (kind) => {
    if (kind === 'trip') {
      return (
        <AskChanges key="trip" message={message} writing={writing} last={last} onMark={onMark}
          onReply={onReply} onConnect={onConnect} />
      );
    }
    const Card = {
      desk: AskDesk, packing: AskPacking, notes: AskNotes, files: AskFiles, spending: AskSpending,
    }[kind];
    return <Card key={kind} message={message} onMark={markAs(kind)} onConnect={onConnect} />;
  };
  // The stops' card also says a change is being prepared, asks a question, or why it failed.
  const shown = (kind) => (kind === 'trip'
    ? !!(message.proposing || message.proposal || message.editQuestion || message.proposalError)
    : !!message[PROPOSAL_FIELDS[kind]]);
  const settled = PROPOSAL_KINDS.filter((kind) => !waiting.has(kind) && shown(kind));

  // What is left to save: files and spending keep what an earlier try saved.
  const count = pending.reduce((n, [kind, p]) => {
    if (kind === 'trip') return n + expandAll(joinStopEdits(p.ops), activities).length;
    const saved = Array.isArray(p.saved) ? p.saved.length : 0;
    return n + Math.max(0, p[PROPOSAL_LISTS[kind]].length - saved);
  }, 0);
  const partly = pending.some(([, p]) => Array.isArray(p.saved) && p.saved.length > 0);

  async function apply() {
    if (busy) return;
    setBusy(true);
    try {
      for (const [kind] of pending) {
        const run = sections.current.get(kind);
        // eslint-disable-next-line no-await-in-loop
        if (run && !(await run())) break;
      }
    } finally {
      setBusy(false);
    }
  }

  function discard() {
    pending.forEach(([kind]) => onMark(message.id, { state: 'discarded' }, PROPOSAL_FIELDS[kind]));
  }

  return (
    <>
      {settled.map(card)}
      {message.connect ? (
        <AskConnect service={message.connect} live={last && !writing} onConnect={onConnect} />
      ) : null}
      {pending.length ? (
        <ReviewContext.Provider value={review}>
          <div className={`card ${s.changes}`}>
            {pending.map(([kind]) => <div key={kind} className={st.part}>{card(kind)}</div>)}
            <div className="cmd-actions">
              <span className="tiny dim">
                {partly ? `${count} left to save` : `${count} change${count === 1 ? '' : 's'} · nothing saved yet`}
              </span>
              <button className="btn sm" type="button" disabled={busy} onClick={discard}>
                Discard
              </button>
              <button className="btn sm primary" type="button" disabled={busy} onClick={apply}>
                {busy ? <Loader2 size={14} className="spin" /> : <Check size={14} />} {partly ? 'Try again' : 'Apply'}
              </button>
            </div>
          </div>
        </ReviewContext.Provider>
      ) : null}
    </>
  );
}
