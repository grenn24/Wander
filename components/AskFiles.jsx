'use client';
import { useState } from 'react';
import Link from 'next/link';
import {
  ArrowRight, Check, FolderInput, Loader2, Mail, Paperclip, Pencil, Trash2, X,
} from 'lucide-react';
import { useApp } from '@/components/AppProvider';
import { useTrip } from '@/components/TripProvider';
import AskConnect from '@/components/AskConnect';
import { useReviewSection } from '@/components/reviewSection';
import { RowActions } from '@/components/ReviewRow';
import { savedWithout, without } from '@/lib/askProposals';
import { sentAsFile } from '@/components/askThread';
import { attachFile, checkFiles, refileFile } from '@/lib/activityFiles';
import { describeFileChange } from '@/lib/filesAsk';
import { fmtDayTiny } from '@/lib/util';
import { clockText } from '@/lib/clock';
import s from './TripAsk.module.css';

const ICONS = {
  attach: Paperclip, rename: Pencil, move: FolderInput, remove: Trash2,
};

/** "Booking.com" from "Booking.com <noreply@booking.com>". */
function sender(from) {
  const f = String(from || '').trim();
  const named = /^"?([^"<]+?)"?\s*<[^>]+>$/.exec(f);
  return (named ? named[1] : f.replace(/^<|>$/g, '')).trim();
}

/** The itinerary, marking the stops the files went to, opened on the earliest day. */
function itineraryAt(tripId, stops) {
  const list = (stops || []).filter(Boolean);
  const q = new URLSearchParams();
  const ids = [...new Set(list.map((t) => t.id).filter(Boolean))];
  const day = list.map((t) => t.day).filter(Boolean).sort()[0];
  if (ids.length) q.set('changed', ids.slice(0, 40).join(','));
  if (day) q.set('day', day);
  const qs = q.toString();
  return `/trips/${tripId}/itinerary${qs ? `?${qs}` : ''}`;
}

/**
 * Files the Assistant proposed to attach, rename, move or remove, under the
 * answer that proposed them, and afterwards what became of them — kept with
 * the chat, so a change is never offered twice.
 *
 * Nothing is saved until Apply, and then in this browser with the
 * traveller's own session: a file sent in the chat is uploaded from here, an
 * email is drawn as a PDF here (lib/mailPdf.js), and an email's own file is
 * fetched and stored by the server (/api/google/mail/save). A change that
 * fails leaves the others saved; Apply again tries only what is left.
 */
export default function AskFiles({ message, onMark, onConnect }) {
  const { supabase } = useApp();
  const {
    tripId, activities, members = [], files, removeFile, reloadFiles,
  } = useTrip();
  const p = message.filesProposal;
  const items = Array.isArray(p.items) ? p.items : [];
  const skipped = Array.isArray(p.skipped) ? p.skipped : [];
  const [busy, setBusy] = useState(false);
  const [review, applyWith] = useReviewSection('files');
  const [step, setStep] = useState(0);
  const [problems, setProblems] = useState([]);
  const [lapsed, setLapsed] = useState(false); // their Gmail needs connecting again to save the rest

  if (!items.length) {
    return (
      <p className={`small muted ${s.changesNote}`}>
        {clockText(p.summary) || 'No files to change.'}
        {skipped.length ? ` Left out: ${skipped.join('; ')}.` : ''}
      </p>
    );
  }

  const stops = items.map((it) => it.stop || (it.file && it.file.on));

  if (p.state === 'applied') {
    return (
      <div className={`${s.changesNote} ${s.changesDone}`} role="status">
        <Check size={15} aria-hidden="true" />
        <span>{`Saved${items.length > 1 ? `: ${items.length} changes` : ''}.`}</span>
        <Link className={s.changesLink} href={itineraryAt(tripId, stops)}>
          Itinerary <ArrowRight size={13} aria-hidden="true" />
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

  async function one(it, token) {
    if (it.action === 'attach') {
      const stop = activities.find((a) => a.id === it.stop.id);
      if (!stop) throw new Error(`“${it.stop.title}” is no longer on the trip.`);
      if (it.source === 'email_file') {
        const res = await fetch('/api/google/mail/save', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${token}` },
          body: JSON.stringify({
            tripId, activityId: stop.id, id: it.email.id, part: it.part, name: it.name,
          }),
        });
        const body = await res.json().catch(() => ({}));
        if (!res.ok) throw Object.assign(new Error(body.error || `Couldn't attach “${it.name}”.`), { code: body.code });
        return;
      }
      const file = it.source === 'email'
        ? await (await import('@/lib/mailPdf')).emailPdf({ id: it.email.id, name: it.name, token })
        : await sentAsFile(supabase, tripId, it.sent, it.name);
      const { ok, why } = checkFiles([file]);
      if (!ok.length) throw new Error(why);
      await attachFile(supabase, tripId, stop.id, file);
      return;
    }
    const row = files.find((f) => f.id === it.file.id && !f.uploading);
    if (it.action === 'remove') {
      // Already gone is what was asked for.
      if (row) await removeFile(row);
      return;
    }
    if (!row) throw new Error(`“${it.file.name}” is no longer on the trip.`);
    if (it.action === 'move') {
      const stop = activities.find((a) => a.id === it.stop.id);
      if (!stop) throw new Error(`“${it.stop.title}” is no longer on the trip.`);
      await refileFile(supabase, row, { activity_id: stop.id, name: it.name });
      return;
    }
    await refileFile(supabase, row, { name: it.name });
  }

  // Resolves true once all is saved, false when some could not be (and says which).
  async function apply() {
    if (!supabase || busy) return false;
    setBusy(true);
    setProblems([]);
    setLapsed(false);
    const { data } = await supabase.auth.getSession();
    const token = data && data.session && data.session.access_token;
    const failed = [];
    let needsGmail = false;
    for (let i = 0; i < items.length; i += 1) {
      if (saved.has(i)) continue;
      setStep(i + 1);
      try {
        // One at a time: an email drawn as a PDF takes the page's attention.
        // eslint-disable-next-line no-await-in-loop
        await one(items[i], token);
        saved.add(i);
      } catch (e) {
        if (e && e.code === 'reconnect') { needsGmail = true; continue; }
        failed.push((e && e.message) || 'Something went wrong.');
      }
    }
    if (reloadFiles) reloadFiles();
    setBusy(false);
    if (!failed.length && !needsGmail) {
      onMark(message.id, { state: 'applied', saved: [...saved], at: new Date().toISOString() });
      return true;
    }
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

  const shared = members.length > 1 && items.some((it) => it.action === 'attach');
  const left = items.length - saved.size;
  return (
    // In the review, a section of its card.
    <div className={review ? undefined : `card ${s.changes}`}>
      <p className="small muted cmd-summary">
        <Paperclip size={13} aria-hidden="true" /> Files{p.summary && !p.edited ? ` · ${clockText(p.summary)}` : ''}
      </p>
      <ul className="cmd-ops">
        {items.map((it, i) => {
          const Icon = it.email ? Mail : ICONS[it.action] || Paperclip;
          const day = (it.stop || (it.file && it.file.on) || {}).day;
          return (
            // eslint-disable-next-line react/no-array-index-key
            <li key={i} className={it.action === 'remove' ? 'is-destructive' : ''}>
              {saved.has(i) ? <Check size={14} aria-label="Saved" /> : <Icon size={14} aria-hidden="true" />}
              <span>
                {clockText(describeFileChange(it))}
                {it.email && sender(it.email.from) ? <span className="tiny dim">{` · from ${sender(it.email.from)}`}</span> : null}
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
      {shared ? <p className="tiny dim">Everyone on this trip can open them.</p> : null}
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
            {busy ? `Saving ${step} of ${items.length}`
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
