'use client';
import {
  createContext, useCallback, useContext, useEffect, useMemo, useRef, useState,
} from 'react';
import { createPortal } from 'react-dom';
import { usePathname, useRouter } from 'next/navigation';
import {
  Sparkles, Loader2, X, Check, Plus, Settings,
  Search, ArrowLeft, ArrowUp, RotateCcw, Backpack, Printer, ImagePlus, Image as ImageIcon, History,
} from 'lucide-react';
import { historyKnown } from '@/components/useHistoryAvailable';
import GrowArea from '@/components/GrowArea';
import { focusCommandField, holdCommandPage } from '@/lib/commandFocus';
import { shrinkAll, pickImages, MAX_SHOTS } from '@/lib/image';
import ShotStrip from '@/components/ShotStrip';
import { useTrip } from '@/components/TripProvider';
import { useApp } from '@/components/AppProvider';
import { authHeader } from '@/lib/supabase';
import { categoryOf, fmtDayTiny, fmtTime, shortPlace, todayISO } from '@/lib/util';
import { activityIcon, categoryIcon } from '@/lib/icons';
import { expandAll, joinStopEdits } from '@/lib/tripChanges';
import { clockText } from '@/lib/clock';
import { stopPoints } from '@/lib/points';
import useApplyChanges from '@/components/useApplyChanges';
import PlaceReview from '@/components/PlaceReview';
import DeskChanges from '@/components/DeskChanges';
import AskPacking from '@/components/AskPacking';
import AskNotes from '@/components/AskNotes';
import { handOff } from '@/lib/askHandoff';
import { askPath } from '@/lib/askRoute';
import ChangeList from '@/components/ChangeList';
import GmailNeeded, { takeKept } from '@/components/GmailNeeded';
import { useShortcut } from '@/lib/modKey';

/**
 * One box for everything you might type at this trip.
 *
 * There used to be two, side by side in the same bar: a magnifying glass that
 * searched what was already there, and a sparkle that changed it. Nobody
 * arrives at a trip knowing which of those their sentence is — "dinner in
 * Kyoto" is a search if it exists and an instruction if it does not, and the
 * only way to find out was to guess a button and start again if you guessed
 * wrong.
 *
 * So there is one input, and the answers are ranked underneath it. Matching
 * runs locally on every keystroke: a few dozen rows, no network, no waiting to
 * be told what you can already see. The model is offered rather than invoked,
 * always as a row you choose, because it costs a minute and a trip-wide edit
 * is not a thing to start by accident.
 *
 * What sits first is decided by shape rather than by intent-detection. A word
 * or two is a lookup, so matches lead; a sentence is an instruction, so the
 * actions do. Nothing is hidden either way.
 */

/** Past this many words it is a sentence, and a sentence is an instruction. */
const SENTENCE = 4;

/* What every action row says. One table, so the words for a thing live in one
   place rather than inside whichever branch happens to render it. */
const ACTIONS = {
  do: {
    icon: Sparkles,
    label: 'Make this change to the trip',
    hint: 'Shows the edits before anything is saved',
  },
  pack: {
    icon: Backpack,
    label: 'Add it to the packing list',
    hint: 'Straight in, and a number on the front counts as the quantity',
  },
  activity: { icon: Plus, label: 'New activity' },
  packing: { icon: Backpack, label: 'New packing item' },
  trip: { icon: Settings, label: 'Trip settings' },
  cover: { icon: ImageIcon, label: 'Change trip cover' },
  history: { icon: History, label: 'Version history' },
  print: { icon: Printer, label: 'Print or save as PDF' },
};

const EXAMPLES = [
  'Move everything on day 3 to day 5',
  'Make the trip two days longer',
  'Add a hotel each night in Kyoto',
  'Nothing before 10am',
];

/** Everything about an activity that someone might reasonably type. */
function haystack(a) {
  return [a.title, a.location, a.notes, a.booking_ref, categoryOf(a.category).label]
    .filter(Boolean).join(' ').toLowerCase();
}

/* ---------------------------------------------------------------- wiring --- */

const Ctx = createContext(null);

/** For anything that wants to open the bar — the top bar's button, mainly. */
export function useCommand() {
  return useContext(Ctx) || { open: () => {} };
}

export function CommandTrigger() {
  const { open } = useCommand();
  const shortcut = useShortcut('K');
  return (
    <button className="btn ghost sm icon-btn" type="button"
      data-tip={`Search or change  ${shortcut}`} aria-label="Search or change this trip"
      onClick={open}>
      <Search size={16} />
    </button>
  );
}

export function CommandProvider({ children, floating = true }) {
  const [open, setOpen] = useState(false);
  /*
   * What to open with, from the day line (components/QuickAdd.jsx): its
   * line, for that day, and whether to run it at once. A click's event, from
   * a button that calls open directly, is not one.
   */
  const [seed, setSeed] = useState(null);
  const value = useMemo(() => ({
    open: (s) => {
      setSeed(s && typeof s.text === 'string' ? { text: s.text, run: !!s.run, at: Date.now() } : null);
      setOpen(true);
    },
  }), []);
  const shortcut = useShortcut('K');

  /*
   * Two ways in from the keyboard, because there are two habits: ⌘K is the
   * command palette everybody has, and "/" is the search box everybody has.
   * They arrive at the same place, which is the point of merging them.
   */
  useEffect(() => {
    const onKey = (e) => {
      const typing = /^(INPUT|TEXTAREA)$/.test(
        document.activeElement && document.activeElement.tagName,
      ) || (document.activeElement && document.activeElement.isContentEditable);
      if ((e.metaKey || e.ctrlKey) && e.key.toLowerCase() === 'k') {
        e.preventDefault();
        setOpen(true);
      } else if (e.key === '/' && !typing) {
        e.preventDefault();
        setOpen(true);
      }
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, []);

  return (
    <Ctx.Provider value={value}>
      {children}
      {open || !floating ? null : (
        <button className="cmd-pill" type="button" data-tip={`Search or change  ${shortcut}`}
          aria-label="Search or change this trip" onClick={() => setOpen(true)}>
          <Sparkles size={15} />
          <span>Search or change…</span>
          <kbd>{shortcut}</kbd>
        </button>
      )}
      {open ? <CommandBar key={seed ? seed.at : 'bar'} seed={seed} onClose={() => { setOpen(false); setSeed(null); }} /> : null}
    </Ctx.Provider>
  );
}

/* ------------------------------------------------------------- the panel --- */

function CommandBar({ seed, onClose }) {
  const router = useRouter();
  const pathname = usePathname();
  const { supabase, pushToast, fail } = useApp();
  const {
    tripId, trip, activities, agentHistory, appendAgentMessage, requestFocus, request, addPacking,
  } = useTrip();
  // Applying an approved plan, with the place check: shared with the Assistant.
  const changes = useApplyChanges();

  const [text, setText] = useState(seed ? seed.text : '');
  const [active, setActive] = useState(0);
  const [asking, setAsking] = useState(false);
  const busy = asking || changes.busy;
  const [plan, setPlan] = useState(null); // { summary, ops }
  const [deskPlan, setDeskPlan] = useState(null); // { summary, notes }: for the planning desk
  // { kind: 'packing' | 'notes', proposal }: the Assistant's own card for it
  const [listPlan, setListPlan] = useState(null);
  const [forAssistant, setForAssistant] = useState(false); // a question, spending, files: its to answer
  const [question, setQuestion] = useState(null); // { ask, header, kind, options }
  const [answers, setAnswers] = useState([]); // every reply so far, in order
  const [picked, setPicked] = useState([]); // multi-select, before Continue
  const [typing, setTyping] = useState(false); // "something else" is open
  const [answer, setAnswer] = useState('');
  const [error, setError] = useState('');
  // Asked to check their email, and Gmail is not there to read (GmailNeeded).
  const [gmail, setGmail] = useState(null);
  const [ready, setReady] = useState(false);
  const inputRef = useRef(null);
  const askRef = useRef(null);
  const pending = useRef('');

  useEffect(() => holdCommandPage(document), []);

  // Back from connecting Gmail: what they had asked, to send again.
  const keptAs = `cmd:${tripId}`;
  useEffect(() => {
    const line = takeKept(keptAs);
    if (line) setText(line);
  }, [keptAs]);

  // Portals need a DOM to aim at, so nothing escapes during SSR.
  useEffect(() => {
    setReady(true);
    const t = setTimeout(() => focusCommandField(inputRef.current), 20);
    return () => clearTimeout(t);
  }, []);

  // Opened from the day line to do what was written there: done at once.
  const seeded = useRef(!!(seed && seed.run));
  useEffect(() => {
    if (!ready || !seeded.current) return;
    seeded.current = false;
    run();
  // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [ready]);

  const clearAsk = useCallback(() => {
    setQuestion(null); setPicked([]); setAnswer(''); setTyping(false);
  }, []);

  const resetChanges = changes.reset;
  const startOver = useCallback(() => {
    setText(''); setPlan(null); setDeskPlan(null); setListPlan(null); setForAssistant(false); resetChanges();
    setAnswers([]); setError(''); setGmail(null); setActive(0);
    clearAsk();
    pending.current = '';
    focusCommandField(inputRef.current);
  }, [clearAsk, resetChanges]);

  useEffect(() => {
    const onKey = (e) => {
      if (e.key === 'Escape' && !busy) { e.stopPropagation(); onClose(); }
    };
    document.addEventListener('keydown', onKey, true);
    return () => document.removeEventListener('keydown', onKey, true);
  }, [busy, onClose]);

  /* ------------------------------------------------------------ matching --- */

  /*
   * Pictures attached to the instruction.
   *
   * The same idea as the planner's, for the same reason: what you want changed
   * is often already written down somewhere — a confirmation email, a page of
   * a guidebook, a friend's message. They are read into words first and then
   * handed to the command as if they had been typed, so everything downstream
   * is unchanged.
   */
  const [shots, setShots] = useState([]);
  const fileRef = useRef(null);


  async function take(files) {
    const picked = pickImages(files);
    if (!picked.length) return;
    setError('');
    const { ok, failed, over } = await shrinkAll(picked, MAX_SHOTS - shots.length);
    if (ok.length) setShots((was) => [...was, ...ok]);
    if (over > 0) setError(`${MAX_SHOTS} pictures is the most I can read at once.`);
    else if (failed.length) setError(failed[0]);
  }

  const term = text.trim().toLowerCase();
  const words = term ? term.split(/\s+/) : [];

  const hits = useMemo(() => {
    if (!term) return [];
    // Every word must appear somewhere, so "ramen shibuya" narrows rather than
    // widens the way a single-string match would.
    return activities
      .filter((a) => { const h = haystack(a); return words.every((w) => h.includes(w)); })
      .sort((a, b) => (a.day === b.day
        ? String(a.start_time || '').localeCompare(String(b.start_time || ''))
        : String(a.day).localeCompare(String(b.day))))
      .slice(0, 30);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [term, activities]);

  /*
   * The whole answer, in the order it should be read. A sentence leads with
   * what to do about it; a word or two leads with what it already matches.
   */
  const rows = useMemo(() => {
    /* A picture is an instruction, not a search term — there is nothing in the
       trip it could match against. */
    if (shots.length) return [{ id: 'do', kind: 'do' }];
    // Nothing typed yet: the things someone might have opened this to start.
    if (!term) {
      return [
        { id: 'new-act', kind: 'start', arg: 'activity' },
        { id: 'new-pack', kind: 'start', arg: 'packing' },
        { id: 'trip', kind: 'start', arg: 'trip' },
        { id: 'cover', kind: 'start', arg: 'cover' },
        ...(historyKnown() ? [{ id: 'history', kind: 'start', arg: 'history' }] : []),
        { id: 'print', kind: 'print' },
      ];
    }
    const found = hits.map((a) => ({ id: `a-${a.id}`, kind: 'act', act: a }));
    const acts = [
      { id: 'do', kind: 'do' },
      { id: 'pack', kind: 'pack' },
    ];
    return words.length >= SENTENCE || !found.length
      ? [...acts, ...found] : [...found, ...acts];
  }, [term, hits, words.length, shots.length]);

  useEffect(() => { setActive(0); }, [term]);

  const itinerary = `/trips/${tripId}/itinerary`;
  const packingTab = `/trips/${tripId}/packing`;

  /** Go to an activity: the itinerary scrolls to it and opens it. */
  function go(a) {
    onClose();
    requestFocus(a.id);
    if (pathname !== itinerary) router.push(itinerary);
  }

  /* -------------------------------------------------------------- doing --- */

  /**
   * Send the instruction, plus every answer given to every question so far.
   *
   * `reply` is a new answer being added, or nothing for a first attempt. The
   * whole run goes each time because an answer is meaningless without the
   * question it belongs to, and a second question would otherwise arrive with
   * the first answer already forgotten.
   */
  async function run(reply) {
    const first = reply == null;
    let instruction = first ? text.trim() : pending.current;
    if (!instruction && !(first && shots.length)) return;
    const said = first ? [] : [...answers, reply];
    setAnswers(said);
    setAsking(true); setError(''); setGmail(null); setForAssistant(false); clearAsk();

    /*
     * Pictures become words before anything else happens, so a picture nobody
     * can read fails here — with a sentence about the picture — rather than
     * being handed to the editor as an empty instruction.
     */
    if (first && shots.length) {
      try {
        const res = await fetch('/api/vision', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json', ...(await authHeader()) },
          body: JSON.stringify({ images: shots.map((sh) => sh.url), said: instruction }),
        });
        const seen = await res.json().catch(() => ({}));
        if (!res.ok) {
          setError(seen.error || 'Those pictures could not be read.');
          setAsking(false);
          return;
        }
        const from = shots.length === 1 ? 'From an attached picture:' : 'From attached pictures:';
        instruction = instruction
          ? `${instruction}\n\n${from}\n${seen.brief}`
          : `Add this to the trip.\n\n${from}\n${seen.brief}`;
        pending.current = instruction;
      } catch (e) {
        setError('The connection dropped while reading. Try again.');
        setAsking(false);
        return;
      }
    }
    pending.current = instruction;
    if (first) {
      void appendAgentMessage({
        role: 'user', kind: 'change_request', content: instruction,
        meta: { pictures: shots.length },
      });
    } else {
      void appendAgentMessage({ role: 'user', kind: 'clarification_answer', content: reply });
    }
    /*
     * A trip-wide edit genuinely takes a minute or two. Left to the default,
     * a stalled request hangs forever and then reports the same shrug as a
     * server fault — this gives up deliberately and says something you can
     * act on.
     */
    const stop = new AbortController();
    const gaveUp = setTimeout(() => stop.abort(), 180000);
    try {
      const { data } = await supabase.auth.getSession();
      const token = data?.session?.access_token;
      if (!token) { setError('Sign in again to make changes.'); return; }
      const res = await fetch('/api/command', {
        method: 'POST',
        signal: stop.signal,
        headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${token}` },
        body: JSON.stringify({
          // Read by the server for the desk, packing and notes, with your own session.
          tripId,
          instruction,
          answers: said,
          today: todayISO(),
          trip: {
            name: trip.name,
            destination: trip.destination,
            start_date: trip.start_date,
            end_date: trip.end_date,
            currency: trip.currency,
            timezone: trip.timezone,
            budget: trip.budget,
          },
          history: agentHistory.slice(-24).map((m) => ({
            role: m.role,
            kind: m.kind,
            content: m.content,
          })),
          activities: activities.map((a) => ({
            id: a.id,
            day: a.day,
            start_time: a.start_time,
            // Without it "30 minutes longer" has nothing to add the half-hour
            // to, and the model reads the 30 minutes as the stop's length.
            end_time: a.end_time,
            title: a.title,
            category: a.category,
            // A flight is known as one, so a moved flight is re-timed.
            subtype: a.category === 'transport' ? a.subtype || null : null,
            // "Asakusa, Tokyo" rather than the full postal address Google
            // returned: enough to reason about, a third of the tokens, and
            // every token in the question is time before the answer starts.
            location: shortPlace(a.location),
            cost: a.cost,
            details: a.details,
            notes: a.category === 'lodging' ? a.notes : undefined,
            // Which stop it is folded inside, so "move Ginza" knows its shops.
            parent_id: a.parent_id || null,
            booking_ref: a.booking_ref || null,
          })),
          // Where they are, for the way between them; never shown to the model.
          points: stopPoints(activities),
        }),
      });
      const body = await res.json();
      // Asked for their email: connecting Gmail is the way on, not a guess.
      if (!res.ok && body.connect) { setGmail(body); return; }
      if (!res.ok) { setError(body.error || 'Could not work that out.'); return; }
      if (!body.understood && body.question) {
        pending.current = instruction;
        void appendAgentMessage({
          role: 'assistant', kind: 'clarification', content: body.question.ask,
          meta: { question: body.question },
        });
        setQuestion(body.question);
        setTyping(body.question.kind === 'text');
        setTimeout(() => focusCommandField(askRef.current), 0);
        return;
      }
      /*
       * Meant for the planning desk, not the stops: its notes, with the
       * photos found for them, to check and apply like any other change.
       */
      if (body.desk) {
        const notes = Array.isArray(body.desk.notes) ? body.desk.notes : [];
        void appendAgentMessage({
          role: 'assistant', kind: 'result',
          content: body.desk.summary || 'Proposed notes for the planning desk.',
          meta: { desk: notes.length },
        });
        if (!notes.length) { setError(body.desk.summary || 'Nothing on the planning desk needed changing for that.'); return; }
        setDeskPlan(body.desk);
        return;
      }
      /*
       * Meant for the packing list or the notes page: written as the
       * Assistant writes them, on the Assistant's own card.
       */
      if (body.route === 'packing' || body.route === 'notes') {
        const proposal = body[body.route] || {};
        const count = ((body.route === 'packing' ? proposal.items : proposal.edits) || []).length;
        void appendAgentMessage({
          role: 'assistant', kind: 'result',
          content: proposal.summary || `Proposed changes to the ${body.route === 'packing' ? 'packing list' : 'notes'}.`,
          meta: { [body.route]: count },
        });
        if (!count) {
          setError(proposal.summary || (body.route === 'packing'
            ? 'Nothing on the packing list needed changing for that.' : 'Nothing in the notes needed changing for that.'));
          return;
        }
        setListPlan({ kind: body.route, proposal });
        return;
      }
      // A question, money spent, files, a mix: offered to the Assistant.
      if (body.route === 'assistant') {
        setForAssistant(true);
        return;
      }
      if (!body.ops.length) {
        void appendAgentMessage({
          role: 'assistant', kind: 'result',
          content: body.summary || 'No changes were needed.',
        });
        setError(body.summary || 'Nothing in the trip needed changing for that.');
        return;
      }
      void appendAgentMessage({
        role: 'assistant', kind: 'proposal', content: body.summary || 'Proposed trip changes.',
        meta: { ops: body.ops },
      });
      setPlan({ summary: body.summary, ops: body.ops });
    } catch (e) {
      setError(e.name === 'AbortError'
        ? 'That took too long to work out. Try asking for a few days at a time.'
        : 'Something went wrong. Please try again later.');
    } finally {
      clearTimeout(gaveUp);
      setAsking(false);
    }
  }

  /**
   * Straight onto the packing list, with no model in the way.
   *
   * A number on the front is a quantity, and reading it off is arithmetic
   * rather than judgement — worth doing, and not worth a round trip to do it.
   */
  async function pack() {
    const said = text.trim();
    if (!said || busy) return;
    const m = said.match(/^(\d{1,3})\s*x?\s+(.+)$/);
    const label = ((m ? m[2] : said)).trim().slice(0, 120);
    setAsking(true);
    try {
      await addPacking({ label, category: 'general', qty: m ? Number(m[1]) : 1 });
      pushToast(`Added “${label}” to the packing list.`);
      onClose();
      if (pathname !== packingTab) router.push(packingTab);
    } catch (e) {
      fail(e);
    } finally {
      setAsking(false);
    }
  }

  /** Ask it in a new Assistant chat, pictures and all (lib/askHandoff.js). */
  function toAssistant() {
    handOff(tripId, { text: text.trim(), pictures: shots, brief: pending.current });
    onClose();
    router.push(askPath(tripId));
  }

  /** A packing or notes card applied or discarded, here as on the Assistant. */
  function listMarked(_, { state }) {
    if (state !== 'applied') { setListPlan(null); return; }
    const page = `/trips/${tripId}/${listPlan.kind}`;
    // The notes card says so itself, with an Undo.
    if (listPlan.kind === 'packing') pushToast('Saved to the packing list.');
    onClose();
    if (pathname !== page) router.push(page);
  }

  /** Start something that belongs to the page underneath. */
  function start(kind) {
    onClose();
    if (kind === 'packing' && pathname !== packingTab) router.push(packingTab);
    request(kind);
  }

  /** Save the plan, once any place with several matches has been chosen. */
  async function apply() {
    if (!plan) return;
    if ((await changes.apply(plan)) != null) onClose();
  }

  // The apply waiting on this choice saves and closes the bar itself.
  function continueAfterPlaceReview() {
    changes.continueReview();
  }

  function choose(row) {
    if (!row || busy) return;
    if (row.kind === 'act') go(row.act);
    else if (row.kind === 'do') run();
    else if (row.kind === 'pack') pack();
    else if (row.kind === 'start') start(row.arg);
    else if (row.kind === 'print') { onClose(); setTimeout(() => window.print(), 60); }
  }

  if (!trip || !ready) return null;

  // The preview lists intents; this is how many activities they land on.
  const edits = plan ? expandAll(joinStopEdits(plan.ops), activities).length : 0;
  // Asked to connect Gmail is an answer too: the suggestions would sit above it.
  const answered = !!question || !!plan || !!deskPlan || !!listPlan || forAssistant || !!gmail;
  const showList = !answered && !busy;

  /** A row of the answer, whichever kind it is. */
  const row = (r, i) => {
    const on = i === active;
    const pick = { onMouseEnter: () => setActive(i), onMouseDown: (e) => { e.preventDefault(); choose(r); } };
    if (r.kind === 'act') {
      const cat = categoryOf(r.act.category);
      const Icon = activityIcon(r.act);
      const place = shortPlace(r.act.location);
      return (
        <li key={r.id} role="option" aria-selected={on}
          className={`ck-row${on ? ' is-active' : ''}`} {...pick}>
          <span className={`catico cat-${cat.id}`} aria-hidden="true"><Icon size={14} /></span>
          <span className="ck-main">
            <span className="ck-title">{r.act.title}</span>
            <span className="tiny dim">
              {fmtDayTiny(r.act.day)}
              {r.act.start_time ? ` · ${fmtTime(r.act.start_time)}` : ''}
              {place ? ` · ${place}` : ''}
            </span>
          </span>
        </li>
      );
    }
    const said = ACTIONS[r.kind === 'start' ? r.arg : r.kind];
    const Icon = said.icon;
    return (
      <li key={r.id} role="option" aria-selected={on}
        className={`ck-row is-action${on ? ' is-active' : ''}`} {...pick}>
        <span className="ck-ico" aria-hidden="true"><Icon size={15} /></span>
        <span className="ck-main">
          <span className="ck-title">{said.label}</span>
          {said.hint ? <span className="tiny dim">{said.hint}</span> : null}
        </span>
      </li>
    );
  };

  return createPortal((
    <div className="ck-back" onMouseDown={(e) => { if (e.target === e.currentTarget) onClose(); }}>
      <div className="ck card" role="dialog" aria-modal="true"
        aria-label="Search or change this trip"
        onPaste={(e) => {
          if (pickImages(e.clipboardData && e.clipboardData.files).length) {
            e.preventDefault(); take(e.clipboardData.files);
          }
        }}
        onDragOver={(e) => e.preventDefault()}
        onDrop={(e) => { e.preventDefault(); take(e.dataTransfer && e.dataTransfer.files); }}
      >
        <div className="ck-top">
          {busy ? <Loader2 size={17} className="spin ck-ico-lead" />
            : <Sparkles size={17} className="ck-ico-lead" />}
          <GrowArea
            ref={inputRef}
            className="ck-in"
            value={text}
            disabled={busy}
            placeholder="Search this trip, or say what to change…"
            aria-label="Search this trip, or say what to change"
            onSubmit={() => run()}
            onChange={(e) => {
              setText(e.target.value); setError(''); setGmail(null); setPlan(null); setDeskPlan(null);
              setListPlan(null); setForAssistant(false);
              changes.reset();
              // A new sentence is a new conversation; the old answers were
              // about a question nobody is being asked any more.
              setAnswers([]); clearAsk(); pending.current = '';
            }}
          />
          {answered && !busy ? (
            <button className="btn ghost sm icon-btn" type="button"
              data-tip="Start over" aria-label="Start over" onClick={startOver}>
              <RotateCcw size={15} />
            </button>
          ) : null}
          <input ref={fileRef} type="file" accept="image/*" multiple hidden
            onChange={(e) => { take(e.target.files); e.target.value = ''; }} />
          <button className="btn ghost sm icon-btn" type="button"
            disabled={busy || shots.length >= MAX_SHOTS}
            data-tip={shots.length >= MAX_SHOTS ? `${MAX_SHOTS} is the limit` : 'Add photos'}
            aria-label="Add photos"
            onClick={() => fileRef.current && fileRef.current.click()}>
            <ImagePlus size={15} />
          </button>
          {(text.trim() || shots.length) && !answered ? (
            <button className="btn primary sm icon-btn ck-send" type="button"
              disabled={busy} data-tip="Ask Wander"
              aria-label="Ask Wander" onClick={() => run()}>
              <ArrowUp size={15} />
            </button>
          ) : null}
          <button className="btn ghost sm icon-btn" type="button"
            data-tip="Close  Esc" aria-label="Close" onClick={onClose}><X size={15} /></button>
        </div>

        <ShotStrip className="ck-shots" shots={shots} disabled={busy}
          onRemove={(i) => setShots((was) => was.filter((_, at) => at !== i))} />

        {error || changes.error ? <div className="err ck-err">{error || changes.error}</div> : null}

        {busy ? (
          <p className="ck-empty">Working it out — a whole-trip change can take a minute.</p>
        ) : null}

        {showList ? (
          <ul className="ck-list" role="listbox" aria-label="Results">
            {rows.map(row)}
          </ul>
        ) : null}

        {showList && !term ? (
          <div className="ck-blank">
            <p className="ck-sec">Or say what to change</p>
            <div className="cmd-examples">
              {EXAMPLES.map((x) => (
                <button key={x} type="button" className="samplechip"
                  onClick={() => { setText(x); focusCommandField(inputRef.current); }}>{x}</button>
              ))}
            </div>
          </div>
        ) : null}

        {showList && term ? (
          <p className="ck-foot">
            <ArrowUp size={12} />
            {hits.length
              ? `${hits.length} match${hits.length === 1 ? '' : 'es'} in this trip`
              : 'Nothing in this trip matches — the model can still do it'}
          </p>
        ) : null}

        {/*
          * Answers, not a blank box.
          *
          * The question the model asks is nearly always a choice between
          * readings it has already worked out — offering them turns a decision
          * into one tap and removes the second round that a vaguely worded
          * reply used to cost.
          */}
        {gmail ? (
          <GmailNeeded notice={gmail} box="cmdq" keep={{ key: keptAs, text: text.trim() }} />
        ) : null}

        {question ? (
          <div className="cmdq ck-pad">
            {question.header ? <span className="cmdq-head">{clockText(question.header)}</span> : null}
            <p className="cmdq-ask"><Sparkles size={14} aria-hidden="true" />{clockText(question.ask)}</p>

            {typing ? (
              <form className="cmdq-row"
                onSubmit={(e) => { e.preventDefault(); if (answer.trim()) run(answer.trim()); }}>
                <GrowArea ref={askRef} value={answer} disabled={busy}
                  placeholder="Say what you meant…"
                  onSubmit={() => { if (answer.trim()) run(answer.trim()); }}
                  onChange={(e) => setAnswer(e.target.value)} />
                <button className="btn sm primary" type="submit" disabled={busy || !answer.trim()}>
                  Continue
                </button>
                {question.kind !== 'text' ? (
                  <button className="btn sm ghost" type="button" disabled={busy}
                    onClick={() => { setTyping(false); setAnswer(''); }}>
                    <ArrowLeft size={14} /> Back
                  </button>
                ) : null}
              </form>
            ) : (
              <>
                <div className="cmdq-opts" role={question.kind === 'multi' ? 'group' : 'list'}>
                  {question.options.map((o) => {
                    const on = picked.includes(o.label);
                    return (
                      <button key={o.label} type="button" disabled={busy}
                        aria-pressed={question.kind === 'multi' ? on : undefined}
                        className={`cmdq-opt${on ? ' is-on' : ''}`}
                        onClick={() => {
                          if (question.kind !== 'multi') { run(o.label); return; }
                          setPicked((p) => (on ? p.filter((x) => x !== o.label) : [...p, o.label]));
                        }}>
                        {question.kind === 'multi' ? (
                          <span className="cmdq-box" aria-hidden="true">
                            {on ? <Check size={12} /> : null}
                          </span>
                        ) : null}
                        <span className="cmdq-opt-main">
                          <span className="cmdq-opt-label">{clockText(o.label)}</span>
                          {o.detail ? <span className="cmdq-opt-detail">{clockText(o.detail)}</span> : null}
                        </span>
                      </button>
                    );
                  })}
                </div>

                <div className="cmdq-foot">
                  <button type="button" className="linkbtn" disabled={busy}
                    onClick={() => {
                      setTyping(true);
                    setTimeout(() => focusCommandField(askRef.current), 0);
                    }}>
                    Something else…
                  </button>
                  {question.kind === 'multi' ? (
                    <button className="btn sm primary" type="button"
                      disabled={busy || !picked.length}
                      onClick={() => run(picked.join(', '))}>
                      Continue{picked.length ? ` · ${picked.length}` : ''}
                    </button>
                  ) : null}
                </div>
              </>
            )}
          </div>
        ) : null}

        {plan && changes.placeReview ? (
          <PlaceReview className="ck-pad" review={changes.placeReview} busy={busy}
            onChoose={changes.choosePlace} onBack={changes.cancelReview}
            onContinue={continueAfterPlaceReview} />
        ) : plan ? (
          <div className="cmd-plan ck-pad">
            {plan.summary ? <p className="small muted cmd-summary">{clockText(plan.summary)}</p> : null}
            <ChangeList ops={joinStopEdits(plan.ops)} activities={activities} />
            <div className="cmd-actions">
              <span className="tiny dim">
                {edits} change{edits === 1 ? '' : 's'} · nothing saved yet
              </span>
              <button className="btn sm" onClick={() => setPlan(null)} disabled={busy}>Discard</button>
              <button className="btn sm primary" onClick={apply} disabled={busy}>
                {busy ? <Loader2 size={14} className="spin" /> : <Check size={14} />} Apply
              </button>
            </div>
          </div>
        ) : deskPlan ? (
          <div className="cmd-plan ck-pad">
            <DeskChanges proposal={deskPlan}
              onApplied={(done, skipped) => {
                pushToast(done ? `Saved to the planning desk${skipped ? `; ${skipped} already gone, left alone` : ''}.`
                  : 'Nothing saved: those notes were already gone from the desk.');
                onClose();
                if (pathname !== itinerary) router.push(itinerary);
              }}
              onDiscard={() => setDeskPlan(null)} />
          </div>
        ) : listPlan ? (
          <div className="cmd-plan ck-pad">
            {listPlan.kind === 'packing' ? (
              <AskPacking bare message={{ id: 'cmd', packingProposal: listPlan.proposal }} onMark={listMarked} />
            ) : (
              <AskNotes bare message={{ id: 'cmd', notesProposal: listPlan.proposal }} onMark={listMarked} />
            )}
          </div>
        ) : null}

        {forAssistant ? (
          <div className="cmdq ck-pad">
            <p className="cmdq-ask"><Sparkles size={14} aria-hidden="true" />That one&rsquo;s for the Assistant.</p>
            <div className="cmdq-foot">
              <span className="tiny dim">Opens a new chat.</span>
              <button className="btn sm primary" type="button" onClick={toAssistant}>
                <Sparkles size={14} /> Ask the Assistant
              </button>
            </div>
          </div>
        ) : null}
      </div>
    </div>
  ), document.body);
}
