'use client';
import { useEffect, useRef, useState } from 'react';
import { Loader2, Sparkles, Plus, X } from 'lucide-react';
import { parseQuickAdd, usualEnd } from '@/lib/util';
import { authHeader } from '@/lib/supabase';
import { checkNewEntries } from '@/lib/entryChecks';
import { notesLine } from '@/lib/travelFit';
import { clockText } from '@/lib/clock';
import { wakeAt } from '@/lib/dayList';
import { useApp } from '@/components/AppProvider';
import GmailNeeded, { takeKept } from '@/components/GmailNeeded';
import { useCommand } from '@/components/Command';

/**
 * The line at the foot of each day. You write what you mean — "dinner at that
 * ramen place around 7, maybe 2000 yen" — and it becomes an entry, or one entry
 * per place when the line names several. When one short question would
 * genuinely change the result it asks instead of guessing.
 *
 * Falls back to the local time-prefix parser when the planner is unconfigured,
 * so the field always does something useful.
 */
export default function QuickAdd({
  day, label, trip, activities, existing, onCreate, onSuggest, onManual, suggestOpen,
}) {
  const { open: openCommand } = useCommand();
  const { pushToast } = useApp();
  const [text, setText] = useState('');
  const [busy, setBusy] = useState(false);
  const [question, setQuestion] = useState('');
  const [answer, setAnswer] = useState('');
  const [error, setError] = useState('');
  // Asked to check their email, and Gmail is not there to read (GmailNeeded).
  const [gmail, setGmail] = useState(null);
  const inputRef = useRef(null);
  // Back from connecting Gmail: the line they had written, to send again.
  const keptAs = `qa:${trip.id}:${day}`;
  useEffect(() => {
    const line = takeKept(keptAs);
    if (line) setText(line);
  }, [keptAs]);
  /*
   * The sentence in this box is the brief for the suggestions panel, so
   * closing the panel ends it. Leaving it behind meant the next thing typed
   * here was appended to a request already answered and dismissed.
   */
  const wasOpen = useRef(false);
  useEffect(() => {
    if (wasOpen.current && !suggestOpen) setText('');
    wasOpen.current = suggestOpen;
  }, [suggestOpen]);
  const answerRef = useRef(null);
  const pending = useRef('');
  /*
   * Back in the box once it is usable again. After an add the box is still
   * disabled while busy, and focusing a disabled input does nothing, so the
   * cursor used to be lost after every entry.
   */
  const refocus = useRef(false);
  useEffect(() => {
    if (busy || !refocus.current) return;
    refocus.current = false;
    if (inputRef.current) inputRef.current.focus();
  }, [busy]);

  function reset() {
    setText(''); setQuestion(''); setAnswer(''); setError(''); setGmail(null);
    pending.current = '';
    // The box itself says whether it is usable yet: `busy` here is the value
    // from when submit began, not now.
    const box = inputRef.current;
    if (box && !box.disabled) box.focus();
    else refocus.current = true;
  }

  async function submit(e, clarification) {
    if (e) e.preventDefault();
    const raw = clarification ? pending.current : text.trim();
    if (!raw) return;

    setBusy(true); setError(''); setGmail(null);
    try {
      const res = await fetch('/api/parse', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', ...(await authHeader()) },
        body: JSON.stringify({
          text: raw,
          answer: clarification || '',
          destination: trip.destination || trip.name,
          currency: trip.currency,
          dayLabel: label,
          existing: existing.map((a) => ({
            title: a.title, start_time: a.start_time, end_time: a.end_time, location: a.location, phase: a._phase,
          })),
          wake: wakeAt(activities, day),
        }),
      });
      const body = await res.json();

      if (!res.ok) {
        // No planner configured: the local parser still understands "9am Ramen".
        if (body.code === 'no_key') {
          const { title, start_time } = parseQuickAdd(raw);
          await onCreate([{
            day, title: title || raw, start_time, end_time: usualEnd(start_time, 'sightseeing'),
            category: 'sightseeing', cost: 0,
          }]);
          reset();
          return;
        }
        // Asked for their email: connecting Gmail is the way on, not a guess.
        if (body.connect) { setQuestion(''); setGmail(body); return; }
        setError(body.error || 'Could not read that.');
        return;
      }

      // Not something to add (a change, a reminder, a question): the
      // command bar does those, for this day, as if it had been typed there.
      if (body.elsewhere) {
        reset();
        openCommand({ text: `On ${label}: ${raw}`, run: true });
        return;
      }

      if (!body.understood && body.question) {
        pending.current = raw;
        setQuestion(body.question);
        setTimeout(() => answerRef.current && answerRef.current.focus(), 0);
        return;
      }

      // One line can name several places; each becomes its own stop, pinned
      // to its own address.
      const drafts = (body.activities || (body.activity ? [body.activity] : []))
        .map((a) => ({ ...a, day }));
      if (!drafts.length) { setError('Could not read that.'); return; }
      // Its flight made real and its place pinned, as every new entry is.
      // A service number read from their email is held to as if they had typed it.
      const said = [raw, ...(Array.isArray(body.confirmed) ? body.confirmed : [])].join(' ');
      await onCreate(await checkNewEntries(drafts, {
        bias: trip.destination || '', said, currency: trip.currency || '', zone: trip.timezone || '',
        existing: activities, tell: (notes) => pushToast(clockText(notesLine(notes))),
      }));
      reset();
    } catch (err) {
      setError('Something went wrong. Please try again later.');
    } finally {
      setBusy(false);
    }
  }

  return (
    <div className="qa">
      <form className="qa-row" onSubmit={submit}>
        <div className="qa-field">
          <input
            ref={inputRef}
            className="qa-input"
            value={text}
            disabled={busy}
            aria-label={`Add something to ${label}`}
            placeholder="Describe what to add or get ideas for…"
            onChange={(e) => { setText(e.target.value); setError(''); setGmail(null); }}
            onKeyDown={(e) => {
              if (e.key === 'Escape') { setText(''); e.currentTarget.blur(); }
            }}
          />
          {busy ? <Loader2 size={15} className="spin qa-spin" aria-label="Working" /> : null}
        </div>

        <button className="btn sm" type="button" aria-pressed={suggestOpen}
          onClick={() => onSuggest(text.trim())}>
          <Sparkles size={15} /> Suggest
        </button>
        {/* Reads the line the way Enter does; pasting the sentence into the
            editor as a title was never what anyone meant. Empty, it is the
            way in to a blank entry. */}
        <button className="btn sm" type="button" disabled={busy}
          onClick={() => (text.trim() ? submit() : onManual(day, ''))}>
          <Plus size={15} /> Add
        </button>
      </form>

      {question ? (
        <form
          className="qa-ask"
          onSubmit={(e) => { e.preventDefault(); const a = answer.trim(); if (a) submit(null, a); }}
        >
          <div className="qa-ask-q">
            <Sparkles size={14} />
            <span>{question}</span>
          </div>
          <div className="qa-ask-row">
            <input
              ref={answerRef}
              className="input"
              value={answer}
              disabled={busy}
              placeholder="Answer, or just say what you meant…"
              onChange={(e) => setAnswer(e.target.value)}
            />
            <button className="btn sm primary" type="submit" disabled={busy || !answer.trim()}>
              {busy ? <Loader2 size={14} className="spin" /> : 'Continue'}
            </button>
            <button className="btn ghost sm icon-btn" type="button" data-tip="Cancel" aria-label="Cancel"
              onClick={reset}><X size={14} /></button>
          </div>
        </form>
      ) : null}

      {gmail ? (
        <GmailNeeded notice={gmail} keep={{ key: keptAs, text: text.trim() }}
          onClose={() => setGmail(null)} />
      ) : null}

      {error ? <div className="err qa-err">{error}</div> : null}
    </div>
  );
}
