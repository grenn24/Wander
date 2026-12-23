'use client';
import { useState } from 'react';
import Link from 'next/link';
import {
  ArrowRight, Check, Loader2, Pencil, Receipt, Trash2, X,
} from 'lucide-react';
import { useApp } from '@/components/AppProvider';
import { useTrip } from '@/components/TripProvider';
import AskConnect from '@/components/AskConnect';
import { useReviewSection } from '@/components/reviewSection';
import { RowActions } from '@/components/ReviewRow';
import { savedWithout, without } from '@/lib/askProposals';
import { sentAsFile } from '@/components/askThread';
import { receiptProblem } from '@/lib/expenses';
import { describeSpendingChange, spendingSaves } from '@/lib/spendingAsk';
import { fmtDayTiny } from '@/lib/util';
import { clockText } from '@/lib/clock';
import s from './TripAsk.module.css';

const ICONS = { add: Receipt, edit: Pencil, remove: Trash2 };

/**
 * Spending the Assistant proposed to log, change or remove, under the answer
 * that proposed it, and afterwards what became of it — kept with the chat,
 * so a receipt is never offered twice.
 *
 * Nothing is saved until Apply, and then in this browser with the
 * traveller's own session, against the log as it is by then (spendingSaves):
 * a receipt sent in the chat is uploaded from here, an email is drawn as a
 * PDF here (lib/mailPdf.js). A change that fails leaves the others saved;
 * Apply again tries only what is left, and an added entry keeps the id the
 * server gave it, so it cannot be added twice.
 */
export default function AskSpending({ message, onMark, onConnect }) {
  const { supabase } = useApp();
  const {
    tripId, members = [], expenses = [], saveExpense, removeExpense, reloadExpenses,
  } = useTrip();
  const p = message.spendingProposal;
  const items = Array.isArray(p.items) ? p.items : [];
  const skipped = Array.isArray(p.skipped) ? p.skipped : [];
  const currency = p.currency || 'SGD';
  const [busy, setBusy] = useState(false);
  const [review, applyWith] = useReviewSection('spending');
  const [step, setStep] = useState('');
  const [problems, setProblems] = useState([]);
  const [lapsed, setLapsed] = useState(false); // their Gmail needs connecting again to save the rest

  if (!items.length) {
    return (
      <p className={`small muted ${s.changesNote}`}>
        {clockText(p.summary) || 'Nothing in the spending log needed changing.'}
        {skipped.length ? ` Left out: ${skipped.join('; ')}.` : ''}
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
          {done ? `Saved to the spending log${done > 1 ? `: ${done} changes` : ''}.` : 'Nothing saved.'}
          {gone ? ` ${gone} no longer in the log, so left alone.` : ''}
        </span>
        <Link className={s.changesLink} href={`/trips/${tripId}/budget`}>
          Budget <ArrowRight size={13} aria-hidden="true" />
        </Link>
      </div>
    );
  }

  if (p.state === 'discarded') {
    const kept = Array.isArray(p.saved) ? p.saved.length : 0;
    return (
      <p className={`small muted ${s.changesNote} ${s.changesDone} ${s.changesOff}`}>
        <X size={15} aria-hidden="true" />
        <span>{kept ? `Stopped. ${kept} of ${items.length} saved.` : 'Discarded. Nothing was changed.'}</span>
      </p>
    );
  }

  const saved = new Set(Array.isArray(p.saved) ? p.saved : []);

  async function receiptFor(r, token) {
    if (!r) return null;
    const file = r.source === 'email'
      ? await (await import('@/lib/mailPdf')).emailPdf({ id: r.email.id, name: r.name, token })
      : await sentAsFile(supabase, tripId, r.sent, r.name);
    const why = receiptProblem(file);
    if (why) throw new Error(why);
    return file;
  }

  // Resolves true once all is saved, false when some could not be (and says which).
  async function apply() {
    if (!supabase || busy) return false;
    setBusy(true);
    setProblems([]);
    setLapsed(false);
    const { data } = await supabase.auth.getSession();
    const token = data && data.session && data.session.access_token;
    const { steps, leftOut } = spendingSaves(p, expenses);
    const todo = steps.filter((st) => !saved.has(st.index));
    const failed = [];
    let needsGmail = false;
    for (let i = 0; i < todo.length; i += 1) {
      const st = todo[i];
      setStep(`${i + 1} of ${todo.length}`);
      try {
        // One at a time: an email drawn as a PDF takes the page's attention.
        if (st.kind === 'remove') {
          // eslint-disable-next-line no-await-in-loop
          if (!(await removeExpense(st.row))) throw new Error(`Couldn’t remove “${st.row.label}”.`);
        } else {
          // eslint-disable-next-line no-await-in-loop
          const file = await receiptFor(st.receipt, token);
          // eslint-disable-next-line no-await-in-loop
          await saveExpense(st.row, { file });
        }
        saved.add(st.index);
      } catch (e) {
        if (e && e.code === 'reconnect') { needsGmail = true; continue; }
        failed.push((e && e.message) || 'Something went wrong.');
      }
    }
    setBusy(false);
    if (!failed.length && !needsGmail) {
      onMark(message.id, {
        state: 'applied', saved: [...saved], leftOut, at: new Date().toISOString(),
      });
      return true;
    }
    if (reloadExpenses) reloadExpenses();
    // What was saved is kept with the chat, so trying again cannot save it twice.
    if (saved.size) onMark(message.id, { saved: [...saved] });
    setProblems(failed);
    setLapsed(needsGmail);
    return false;
  }
  applyWith(apply);

  // Leaving one out, in the review: what an earlier try saved stays counted.
  const drop = (at) => {
    const left = without(items, at);
    onMark(message.id, left.length
      ? { items: left, saved: savedWithout([...saved], at), edited: true } : { state: 'discarded' });
  };

  const shared = members.length > 1 && items.some((it) => it.receipt);
  const left = items.length - saved.size;
  return (
    // In the review, a section of its card.
    <div className={review ? undefined : `card ${s.changes}`}>
      <p className="small muted cmd-summary">
        <Receipt size={13} aria-hidden="true" /> Spending{p.summary && !p.edited ? ` · ${clockText(p.summary)}` : ''}
      </p>
      <ul className="cmd-ops">
        {items.map((it, i) => {
          const Icon = ICONS[it.action] || Receipt;
          const { text, day, more } = describeSpendingChange(it, currency);
          return (
            // eslint-disable-next-line react/no-array-index-key
            <li key={i} className={it.action === 'remove' ? 'is-destructive' : ''}>
              {saved.has(i) ? <Check size={14} aria-label="Saved" /> : <Icon size={14} aria-hidden="true" />}
              <span>
                {text}
                {more ? <span className="tiny dim">{` · ${more}`}</span> : null}
              </span>
              {day ? <span className="cmd-day">{fmtDayTiny(day)}</span> : null}
              {review && !saved.has(i) ? (
                <RowActions label="this change" disabled={busy || review.busy} onDrop={() => drop(i)} />
              ) : null}
            </li>
          );
        })}
      </ul>
      {skipped.length ? <p className="tiny dim">{`Left out: ${skipped.join('; ')}.`}</p> : null}
      {shared ? <p className="tiny dim">Everyone on this trip can see the receipts.</p> : null}
      {problems.length ? (
        <div className="err" role="alert">
          {problems.map((x, i) => <div key={i /* eslint-disable-line react/no-array-index-key */}>{x}</div>)}
        </div>
      ) : null}
      {lapsed ? <AskConnect service="gmail" live again={false} onConnect={onConnect} /> : null}
      {/* In the review, its one Apply and Discard are the review's. */}
      {review ? null : (
        <div className="cmd-actions">
          <span className="tiny dim">
            {busy ? `Saving ${step}`
              : saved.size ? `${left} left to save`
                : `${items.length} change${items.length === 1 ? '' : 's'} · nothing saved yet`}
          </span>
          <button className="btn sm" type="button" disabled={busy}
            onClick={() => onMark(message.id, { state: 'discarded' })}>
            Discard
          </button>
          <button className="btn sm primary" type="button" disabled={busy} onClick={apply}>
            {busy ? <Loader2 size={14} className="spin" /> : <Check size={14} />} {saved.size ? 'Try again' : 'Apply'}
          </button>
        </div>
      )}
    </div>
  );
}
