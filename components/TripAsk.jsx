'use client';
import { useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react';
import { usePathname, useRouter } from 'next/navigation';
import {
  ArrowUp, FileText, History, Loader2, Mic, Paperclip, Sparkles, Square, SquarePen, Trash2, X,
} from 'lucide-react';
import ShotStrip from '@/components/ShotStrip';
import Lightbox from '@/components/Lightbox';
import {
  ACCEPT, attach, canRecord, handedPictures, useRecorder,
} from '@/components/askAttach';
import { HANDOFF_EVENT, takeHandoff } from '@/lib/askHandoff';
import { useApp } from '@/components/AppProvider';
import { useTrip } from '@/components/TripProvider';
import GrowArea from '@/components/GrowArea';
import Popover from '@/components/Popover';
import ConfirmModal from '@/components/ConfirmModal';
import useKept from '@/components/useKept';
import useKeyboardInset from '@/components/useKeyboardInset';
import AskAnswer from '@/components/AskAnswer';
import { useAskThread } from '@/components/askThread';
import TripTabWaiting from '@/components/TripTabWaiting';
import { askPath, chatInPath } from '@/lib/askRoute';
import { keptState } from '@/lib/useBackClose';
import { askGreetings, askSuggestions } from '@/lib/tripAsk';
import { photoLinks } from '@/lib/chatPhotos';
import { zonedNow } from '@/lib/util';
import { clockAt, clockText } from '@/lib/clock';
import g from './Guides.module.css';
import s from './TripAsk.module.css';

const MON = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];

/** When a chat was last added to: a time today, a date otherwise. */
function when(iso) {
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return '';
  const now = new Date();
  if (d.toDateString() === now.toDateString()) {
    return clockAt(d);
  }
  return `${d.getDate()} ${MON[d.getMonth()]}${d.getFullYear() === now.getFullYear() ? '' : ` ${d.getFullYear()}`}`;
}

/**
 * The trip Assistant: questions about the trip, answered by a model that has
 * read all of it. A trip opens here.
 *
 * It reads the plan (days, stops, costs, packing, notes), searches the web for
 * what changes, and writes back in Markdown — tables, lists, links to the
 * trip's own stops, and maps. Asked to change the plan, it proposes the edits
 * itself — the command bar's editor writes them — and they sit under its
 * answer to apply or discard; nothing is saved before Apply. Conversations are
 * kept for the person who had them, and nobody else on the trip sees them,
 * each at an address of its own (lib/askRoute.js).
 */
export default function TripAsk({ trip, days, activities }) {
  const router = useRouter();
  const { supabase, connectGoogle, calendar } = useApp();
  const { request } = useTrip();
  const {
    messages, busy, title, chatId, chats, chatsReady, ask, again, stop, clear, open, remove, load, rename, mark,
    hold, unhold, takeHeld, resumed, editDraft,
  } = useAskThread(trip.id);
  const empty = !messages.length;
  const [text, setText] = useState('');
  const [error, setError] = useState('');
  const [menuEl, setMenuEl] = useState(null);
  const [doomed, setDoomed] = useState(null); // { id, title } waiting on a yes
  const doomedShown = useKept(doomed);
  const input = useRef(null);
  const end = useRef(null);
  const pinned = useRef(true);
  // The on-screen keyboard's height while it is up: the box rides above it.
  const keyboard = useKeyboardInset();
  // What goes with the next question: photos, PDFs, text files.
  const [files, setFiles] = useState([]);
  const [over, setOver] = useState(false); // something is being dragged onto the box
  const [viewing, setViewing] = useState(null); // { photos, index } from a sent message
  const [naming, setNaming] = useState(null); // the title being typed, while renaming
  const picker = useRef(null);
  // The microphone shows only where the browser can record. Decided before the
  // first paint: in an effect the box drew without it for a frame, and the
  // paperclip and the field jumped 46px sideways when it arrived.
  const [mic, setMic] = useState(false);
  useLayoutEffect(() => { setMic(canRecord()); }, []);

  const today = useMemo(() => zonedNow(trip.timezone || undefined).date, [trip.timezone]);
  const suggestions = useMemo(() => askSuggestions(trip, activities, today), [trip, activities, today]);
  const pickGreeting = () => {
    const lines = askGreetings(trip, today);
    return lines[Math.floor(Math.random() * lines.length)];
  };
  const [greeting, setGreeting] = useState(pickGreeting);

  useEffect(() => { load(); }, [load]);

  /*
   * The address names the chat on screen (lib/askRoute.js): /assistant/<id> a
   * saved one, the bare /assistant a new one. Opening a chat, New chat, Back
   * and Forward move the address and the chat follows it (below, after the
   * held chat is back); a new chat takes its address once it is saved. The
   * address moves without a navigation, so the page stays as it is — what is
   * being typed, where it is scrolled — and Next keeps usePathname in step.
   */
  const pathname = usePathname();
  const want = chatInPath(pathname);
  const chatNow = useRef(chatId);
  chatNow.current = chatId;
  const routed = useRef(undefined); // the chat the address named when it was last followed
  const switching = useRef(0); // New chat, or a chat opening, under way
  const landing = useRef(false); // the chat this page was opened at, arriving
  const [settled, setSettled] = useState(false); // the chat held for Google is back
  const [gone, setGone] = useState(null); // a chat that did not open, so nothing waits for it

  const goTo = useCallback((id, how = 'push') => {
    const url = askPath(trip.id, id);
    if (window.location.pathname === url) return;
    if (how === 'replace') window.history.replaceState(keptState(), '', url);
    else window.history.pushState(null, '', url);
  }, [trip.id]);
  // The address put right to match the page, with nothing to follow.
  const show = useCallback((id) => {
    routed.current = id || null;
    goTo(id, 'replace');
  }, [goTo]);
  const follow = useCallback(async (job) => {
    switching.current += 1;
    try { return await job(); } finally { switching.current -= 1; }
  }, []);

  async function token() {
    const { data } = supabase ? await supabase.auth.getSession() : { data: null };
    return data && data.session && data.session.access_token;
  }

  // Sent while an answer is still being written, it stops that answer and
  // goes at once (askThread.js).
  async function send(said) {
    const q = String(said || '').trim();
    if ((!q && !files.length) || voice.state !== 'idle') return;
    const t = await token();
    if (!t) { setError('Sign in again to ask about this trip.'); return; }
    setError('');
    setText('');
    const sending = files;
    setFiles([]);
    pinned.current = true;
    ask(q, t, sending);
  }

  // A tapped answer to a question the editor asked, sent as the next message.
  const sendRef = useRef(send);
  sendRef.current = send;
  const reply = useCallback((said) => sendRef.current(said), []);

  // An email or message edited in the answer it came in. The page stays where
  // it is: following the end is for an answer that is being written.
  const draftEdited = useCallback((id, n, draft) => {
    pinned.current = false;
    editDraft(id, n, draft);
  }, [editDraft]);

  /*
   * Handed over from the command bar (lib/askHandoff.js): asked at once, in
   * a new chat. Only at the bare address, so a chat being left for it is not
   * cleared after the question goes; the bar's event covers the bar opened
   * on this very page, where the address does not change.
   */
  const [handed, setHanded] = useState(0);
  useEffect(() => {
    const on = (e) => { if (e.detail === trip.id) setHanded((n) => n + 1); };
    window.addEventListener(HANDOFF_EVENT, on);
    return () => window.removeEventListener(HANDOFF_EVENT, on);
  }, [trip.id]);

  async function take(list) {
    if (!list || !list.length) return;
    setError('');
    const { list: next, why } = await attach(list, files);
    setFiles(next);
    if (why) setError(why);
    input.current?.focus();
  }

  /*
   * Talking instead of typing: what was said lands in the box, to be read
   * and sent like anything typed, rather than going straight to the model.
   */
  const hint = useMemo(() => [trip.destination, ...activities.slice(0, 20).map((a) => a.title)]
    .filter(Boolean).join(', '), [trip.destination, activities]);
  const voice = useRecorder({
    token,
    hint,
    onText: (said) => {
      setError('');
      setText((was) => (was.trim() ? `${was.trimEnd()} ${said}` : said));
      input.current?.focus();
    },
    onError: setError,
  });

  async function askAgain() {
    const t = await token();
    if (!t) { setError('Sign in again to ask about this trip.'); return; }
    pinned.current = true;
    again(t);
  }

  function openChat(id) {
    setMenuEl(null);
    setError('');
    if (id !== want) goTo(id);
  }

  // A chat in a list: a link to its address (so a new tab works), opened in
  // place on a plain click.
  const chatLink = (id) => ({
    href: askPath(trip.id, id),
    onClick: (e) => {
      if (e.button !== 0 || e.metaKey || e.ctrlKey || e.shiftKey || e.altKey) return;
      e.preventDefault();
      openChat(id);
    },
  });

  function startNew() {
    setError('');
    // At a saved chat's address: to the bare one, and the chat follows.
    if (want) { goTo(null); return; }
    follow(clear);
    setGreeting(pickGreeting());
    input.current?.focus();
  }

  async function confirmDelete() {
    const target = doomed;
    setDoomed(null);
    if (!target) return;
    setGone(target.id);
    if (!(await follow(() => remove(target.id)))) {
      setGone(null);
      setError('That conversation could not be deleted. Please try again.');
      return;
    }
    // Its address goes with it, so Back cannot come back to it.
    if (chatInPath(window.location.pathname) === target.id) show(null);
  }

  /*
   * Follow the answer down while it is written, unless the reader has
   * scrolled up to read something else: then the page stays where they put
   * it, the way it would in any other conversation.
   */
  useEffect(() => {
    // Any upward scroll lets go at once (a band near the bottom would snap
    // a small scroll back); scrolling back to the end picks it up again.
    let lastY = window.scrollY;
    const onScroll = () => {
      const y = window.scrollY;
      const room = document.documentElement.scrollHeight - window.innerHeight - y;
      if (y < lastY - 1) pinned.current = false;
      else if (room < 24) pinned.current = true;
      lastY = y;
    };
    // A wheel turned upward lets go before the scroll event lands.
    const onWheel = (e) => { if (e.deltaY < 0 && window.scrollY > 0) pinned.current = false; };
    window.addEventListener('scroll', onScroll, { passive: true });
    window.addEventListener('wheel', onWheel, { passive: true });
    return () => {
      window.removeEventListener('scroll', onScroll);
      window.removeEventListener('wheel', onWheel);
    };
  }, []);
  const last = messages[messages.length - 1];
  useEffect(() => {
    if (pinned.current && end.current) end.current.scrollIntoView({ block: 'end' });
  }, [messages.length, last && last.content, last && last.searching, last && last.steps]);

  // The keyboard coming up takes the bottom of the window, so a reader who
  // was at the end is kept at the end, above it.
  useEffect(() => {
    if (keyboard && pinned.current && end.current) end.current.scrollIntoView({ block: 'end' });
  }, [keyboard]);

  // The box is a different element on the blank page and under a
  // conversation, so the cursor follows it across. Not on first load,
  // though: focusing then pops the keyboard open on a phone unasked.
  const wasEmpty = useRef(empty);
  const restoring = useRef(false); // a chat held for Google, being put back
  useEffect(() => {
    if (wasEmpty.current === empty) return;
    wasEmpty.current = empty;
    if (restoring.current || landing.current) return;
    if (input.current) input.current.focus({ preventScroll: true });
  }, [empty]);

  /*
   * An answer that needed Gmail or Google Calendar offers to connect it
   * (AskConnect), which leaves for Google. The chat is held first
   * (askThread.js); back here it is put back, and once the app is connected
   * its last question is asked again, unless all that was waiting on it is a
   * change to apply. `resume` is { at, again }: a connection saved after `at`
   * is this one.
   */
  const [resume, setResume] = useState(null);
  const connect = useCallback(async (service = 'calendar', { again: reask = true } = {}) => {
    await hold({ again: reask });
    try {
      await connectGoogle(service);
    } catch (e) {
      unhold();
      throw e;
    }
  }, [hold, unhold, connectGoogle]);
  useEffect(() => {
    let alive = true;
    restoring.current = true;
    takeHeld().then((held) => {
      restoring.current = false;
      if (!alive) return;
      setSettled(true);
      if (!held) return;
      wasEmpty.current = false;
      setResume(held);
    });
    return () => { alive = false; };
  }, [takeHeld]);

  // The chat follows the address: when it names another chat, and once when
  // the page opens (after the held chat, which may be the one it names).
  useEffect(() => {
    if (!settled) return;
    const was = routed.current;
    if (was === want) return;
    routed.current = want;
    if (want) {
      if (want === chatNow.current) return;
      landing.current = was === undefined;
      follow(() => open(want)).then((got) => {
        landing.current = false;
        if (got === true) {
          // An opened chat starts at its latest message, and follows from there.
          pinned.current = true;
          requestAnimationFrame(() => end.current?.scrollIntoView({ block: 'end' }));
          return;
        }
        if (got === null) return; // another switch took over
        // Deleted, someone else's, or not to be read: the address goes back
        // to what is on screen.
        setGone(want);
        if (got === false) setError('That conversation could not be opened. Please try again.');
        show(chatNow.current);
      });
    } else if (chatNow.current || switching.current) {
      // A saved chat (or one on its way) and an address naming none: Back
      // to before it was opened, or New chat.
      follow(clear);
      setGreeting(pickGreeting());
      setError('');
    }
  // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [want, settled]);

  // After the effect above, so the new chat is this one and the question lands in it.
  useEffect(() => {
    if (!settled || want) return;
    const got = takeHandoff(trip.id);
    if (!got) return;
    (async () => {
      const attached = await handedPictures(got.pictures);
      await follow(clear);
      setGreeting(pickGreeting());
      const t = await token();
      if (!t) { setError('Sign in again to ask about this trip.'); return; }
      setError('');
      pinned.current = true;
      ask(got.text, t, attached);
    })();
  // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [settled, want, handed]);

  // A new chat, saved for the first time, takes its address in place of the
  // bare one, so Back does not lead to it blank.
  const lastId = useRef(chatId);
  useEffect(() => {
    const was = lastId.current;
    lastId.current = chatId;
    if (settled && !switching.current && !want && chatId && !was) show(chatId);
  }, [chatId, want, settled, show]);
  useEffect(() => {
    if (!resume || busy) return;
    if (calendar.at > resume.at) {
      setResume(null);
      resumed();
      if (resume.again) askAgain();
    } else if (calendar.error) {
      setResume(null);
      resumed();
      setError(calendar.error);
    }
  // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [resume, busy, calendar.at, calendar.error]);

  const openStop = useCallback((a) => {
    if (a && a.id) router.push(`/trips/${trip.id}/itinerary?focus=${encodeURIComponent(a.id)}`);
  }, [router, trip.id]);

  // "Add to trip" on a place an answer mapped: the usual editor, filled in.
  const addPlace = useCallback((p) => {
    request('activity', {
      title: p.name,
      location: p.location || p.label || p.name,
      lat: p.lat,
      lng: p.lng,
      category: p.category || 'sightseeing',
      photo_ref: p.photo_ref,
      place_id: p.place_id,
    });
  }, [request]);

  const current = chats.find((c) => c.id === chatId);

  const chatMenu = (
    <Popover anchorEl={menuEl} open={!!menuEl} onClose={() => setMenuEl(null)} width={320}>
      <div className={`act-menu ${s.chatMenu}`} role="menu">
        {chats.map((c) => (
          <a key={c.id} role="menuitem" aria-current={c.id === chatId || undefined} {...chatLink(c.id)}>
            <span className={s.chatTitle}>{clockText(c.title) || 'Untitled chat'}</span>
            <span className="menu-tail">{when(c.updated_at)}</span>
          </a>
        ))}
      </div>
    </Popover>
  );

  const photos = files.filter((a) => a.kind === 'image');
  const docs = files.filter((a) => a.kind !== 'image');
  const listening = voice.state === 'listening';

  /*
   * The reply they would most likely send next, when the last answer makes
   * it obvious (lib/askReply.js): the box's placeholder. The send button
   * sends it as it is; Tab, or the Tab chip beside it, puts it in the box to
   * change first; typing anything else replaces it. Enter alone does not
   * send it: a reflex should not send words nobody typed.
   */
  const suggested = !busy && !files.length && voice.state === 'idle' && last && last.role === 'assistant'
    && last.reply ? last.reply : '';
  const offered = suggested && !text ? suggested : '';
  function takeSuggestion() {
    if (!offered) return;
    setText(offered);
    const el = input.current;
    if (!el) return;
    el.focus({ preventScroll: true });
    requestAnimationFrame(() => { el.setSelectionRange(offered.length, offered.length); });
  }
  const box = (
    <div className={s.composer}>
      {files.length ? (
        <div className={s.attached}>
          <ShotStrip shots={photos} onRemove={(i) => setFiles((was) => was.filter((a) => a !== photos[i]))} />
          {docs.map((a) => (
            <span key={`${a.name}-${files.indexOf(a)}`} className="filechip">
              <FileText size={14} aria-hidden="true" />
              <span className="filechip-name">{a.name}</span>
              <button type="button" className="filechip-x" aria-label={`Remove ${a.name}`} data-tip="Remove"
                onClick={() => setFiles((was) => was.filter((x) => x !== a))}>
                <X size={12} />
              </button>
            </span>
          ))}
        </div>
      ) : null}
      <form className={`planbox-field${over ? ' is-over' : ''}`}
        onSubmit={(e) => { e.preventDefault(); send(offered || text); }}
        onDragOver={(e) => { e.preventDefault(); setOver(true); }}
        onDragLeave={() => setOver(false)}
        onDrop={(e) => { e.preventDefault(); setOver(false); take(e.dataTransfer && e.dataTransfer.files); }}>
        <span className="planbox-spark" aria-hidden="true"><Sparkles size={17} /></span>
        {listening ? (
          <div className={`planbox-input ${s.input} ${s.listening}`} role="status">
            <span className={s.recDot} aria-hidden="true" />
            Listening {Math.floor(voice.seconds / 60)}:{String(voice.seconds % 60).padStart(2, '0')}
            <button type="button" className={`btn ghost sm ${s.recCancel}`} onClick={voice.cancel}>Cancel</button>
          </div>
        ) : (
          <GrowArea ref={input} className={`planbox-input ${s.input}`} value={text} maxLength={2000}
            aria-label="Your question"
            placeholder={suggested || (empty ? 'Ask about this trip' : 'Ask a follow-up')}
            fitPlaceholder={!!suggested}
            enterKeyHint="send"
            onKeyDown={(e) => {
              // Tab takes the suggestion, as Right does at the start of an empty box.
              if (!offered || e.shiftKey || e.altKey || e.ctrlKey || e.metaKey) return;
              if (e.key === 'Tab' || e.key === 'ArrowRight') { e.preventDefault(); takeSuggestion(); }
            }}
            onChange={(e) => setText(e.target.value)} onSubmit={() => send(text)}
            onPaste={(e) => {
              const pasted = e.clipboardData && e.clipboardData.files;
              if (pasted && pasted.length) { e.preventDefault(); take(pasted); }
            }} />
        )}
        {offered ? (
          // Where there is a keyboard: what Tab does, and a click does the same.
          <button type="button" className={s.tabKey} tabIndex={-1}
            aria-label="Put the suggested reply in the box" data-tip="Put it in the box to change it"
            onClick={takeSuggestion}>
            Tab
          </button>
        ) : null}
        <input ref={picker} type="file" accept={ACCEPT} multiple hidden
          onChange={(e) => { take(e.target.files); e.target.value = ''; }} />
        <button className="btn ghost planbox-clip" type="button" disabled={listening}
          data-tip="Add photos or files" aria-label="Add photos or files"
          onClick={() => picker.current && picker.current.click()}>
          <Paperclip size={17} />
        </button>
        {mic ? (
          voice.state === 'working' ? (
            <button className="btn ghost planbox-clip" type="button" disabled aria-label="Working out what was said">
              <Loader2 size={17} className="spin" />
            </button>
          ) : (
            <button className={`btn ghost planbox-clip${listening ? ` ${s.recOn}` : ''}`} type="button"
              data-tip={listening ? 'Done talking' : 'Talk instead of typing'}
              aria-label={listening ? 'Done talking' : 'Talk instead of typing'}
              onClick={listening ? voice.stop : voice.start}>
              {listening ? <Square size={14} /> : <Mic size={17} />}
            </button>
          )
        ) : null}
        {/* While an answer is written: Stop, until there is something to send instead. */}
        {busy && !text.trim() && !files.length ? (
          <button type="button" className="btn planbox-go" aria-label="Stop" data-tip="Stop" onClick={stop}>
            <Square size={14} />
          </button>
        ) : (
          <button type="submit" className="btn primary planbox-go"
            aria-label={offered ? `Send “${offered}”` : 'Ask'} data-tip={offered ? 'Send the suggested reply' : undefined}
            disabled={(!text.trim() && !files.length && !offered) || voice.state !== 'idle'}>
            <ArrowUp size={18} />
          </button>
        )}
      </form>
    </div>
  );

  /*
   * A sent photo, full size: the file as it was picked while this page still
   * has it, else the kept original (a signed link, fetched as the viewer
   * opens, the thumbnail standing in until it comes), else the thumbnail.
   */
  async function view(shots, index) {
    setViewing({ photos: shots.map((a) => ({ url: a.full || a.thumb, name: a.name })), index, of: shots });
    const kept = shots.map((a) => (!a.full && a.path ? a.path : ''));
    if (!kept.some(Boolean)) return;
    const got = await photoLinks(supabase, kept);
    setViewing((v) => (v && v.of === shots ? {
      ...v,
      photos: v.photos.map((p, i) => (got[i] ? { ...p, url: got[i] } : p)),
    } : v));
  }

  // What a sent question carried, under its words: thumbnails and file names.
  const sentWith = (m) => {
    const had = m.attachments || [];
    if (!had.length) return null;
    const shots = had.filter((a) => a.kind === 'image' && a.thumb);
    return (
      <div className={s.sent}>
        {shots.map((p, i) => (
          // eslint-disable-next-line react/no-array-index-key
          <button key={i} type="button" className={s.sentShot} aria-label={`Attached photo ${i + 1}`}
            onClick={() => view(shots, i)}>
            <img src={p.thumb} alt="" />
          </button>
        ))}
        {had.filter((a) => a.kind !== 'image').map((a, i) => (
          // eslint-disable-next-line react/no-array-index-key
          <span key={i} className="filechip"><FileText size={14} aria-hidden="true" /><span className="filechip-name">{a.name}</span></span>
        ))}
      </div>
    );
  };

  /*
   * Before the first question the page is the question: one line, the box
   * right under it, a few short starters, and the last few chats. The box
   * moves to the foot of the window once there is a conversation to read
   * above it.
   */
  // A saved chat on its way (opened at its address, or Back to it from a new
  // one): the conversation in outline, not the blank page in between.
  if (empty && want && want !== gone) return <TripTabWaiting tab="assistant" />;
  if (empty) {
    return (
      <div className={`${s.page} ${s.blank}`}>
        <div className={s.corner}>
          {chats.length ? (
            <button type="button" className="btn ghost sm" aria-haspopup="menu" aria-expanded={!!menuEl}
              data-tip="Your chats. Only you can see them."
              onClick={(e) => setMenuEl(menuEl ? null : e.currentTarget)}>
              <History size={15} /> Chats
            </button>
          ) : null}
        </div>
        {chatMenu}
        <div className={s.hero}>
          <div className={`page-head ${s.greet}`}><h2>{greeting}</h2></div>
          {error ? <p className="err" role="alert">{error}</p> : null}
          {box}
          <div className={`cmd-examples ${s.chips}`}>
            {suggestions.map((q) => (
              <button key={q} type="button" className="samplechip" onClick={() => send(q)}>{q}</button>
            ))}
          </div>
          {chatsReady && chats.length ? (
            <div className={s.recent}>
              <div className="small muted">Recent</div>
              <ul className={s.chatList}>
                {chats.slice(0, 3).map((c) => (
                  <li key={c.id}>
                    <a className={s.chatRow} {...chatLink(c.id)}>
                      <span className={s.chatTitle}>{clockText(c.title) || 'Untitled chat'}</span>
                      <span className="small muted">{when(c.updated_at)}</span>
                    </a>
                  </li>
                ))}
              </ul>
            </div>
          ) : null}
        </div>
      </div>
    );
  }

  // `ask-page` is global on purpose: globals.css takes the trip page's bottom
  // padding away for it, so the prompt box has one place to sit.
  return (
    <div className={`${s.page} ask-page`} data-keyboard={keyboard ? '' : undefined}
      style={keyboard ? { '--kb': `${keyboard}px` } : undefined}>
      <div className={`page-head spread ${s.head}`}>
        {/* The chat's name, written for it from its first question; clicking
            it renames it. "Assistant" only until it has one. Pinned under the
            top bar, with Chats and New chat, however far down the reader is. */}
        <h2 className={s.titled}>
          {naming !== null ? (
            <input className={s.titleInput} value={naming} maxLength={80} autoFocus
              aria-label="Chat name"
              onChange={(e) => setNaming(e.target.value)}
              onBlur={() => { if (naming.trim()) rename(naming); setNaming(null); }}
              onKeyDown={(e) => {
                if (e.key === 'Enter') { e.preventDefault(); e.currentTarget.blur(); }
                if (e.key === 'Escape') { e.preventDefault(); setNaming(null); }
              }} />
          ) : (
            <button type="button" className={s.titleButton} data-tip="Rename this chat"
              onClick={() => setNaming(title || '')}>
              {clockText(title) || 'Assistant'}
            </button>
          )}
        </h2>
        {chats.length || !empty ? (
          <div className="page-head-acts">
            {chats.length ? (
              <button type="button" className="btn ghost sm" aria-haspopup="menu" aria-expanded={!!menuEl}
                aria-label="Chats" data-tip="Your chats. Only you can see them."
                onClick={(e) => setMenuEl(menuEl ? null : e.currentTarget)}>
                <History size={15} /> <span className={s.btnWord}>Chats</span>
              </button>
            ) : null}
            {current ? (
              <button type="button" className="btn ghost sm icon-btn" data-tip="Delete this chat" aria-label="Delete this chat"
                disabled={busy} onClick={() => setDoomed(current)}>
                <Trash2 size={15} />
              </button>
            ) : null}
            {!empty ? (
              <button type="button" className="btn ghost sm" aria-label="New chat" data-tip="New chat" onClick={startNew}>
                <SquarePen size={15} /> <span className={s.btnWord}>New chat</span>
              </button>
            ) : null}
          </div>
        ) : null}
      </div>

      {chatMenu}

      <div className={s.log} aria-live="polite">
        {messages.map((m, i) => (m.role === 'user' ? (
          <div key={m.id} className={`${g.askMe} ${s.me}`}>
            {sentWith(m)}
            {m.content ? <p>{clockText(m.content)}</p> : null}
          </div>
        ) : (
          <AskAnswer key={m.id} message={m} last={i === messages.length - 1 && !busy}
            trip={trip} days={days} activities={activities}
            onOpenStop={openStop} onAddPlace={addPlace} onAgain={askAgain} onMark={mark} onReply={reply}
            onConnect={connect} onDraft={draftEdited} />
        )))}
      </div>
      <div ref={end} className={s.end} />

      <div className={s.dock}>
        {error ? <p className="err" role="alert">{error}</p> : null}
        {box}
        <p className={`small muted ${s.fine}`}>Answers can be wrong. Check times and prices before you rely on them.</p>
      </div>

      {viewing ? (
        <Lightbox photos={viewing.photos} index={viewing.index} alt="Attached photo"
          onIndex={(i) => setViewing((v) => (v ? { ...v, index: i } : v))}
          onClose={() => setViewing(null)} />
      ) : null}

      {doomedShown.value ? (
        <ConfirmModal title="Delete this chat?" confirmLabel="Delete chat" leaving={doomedShown.leaving}
          onClose={() => setDoomed(null)} onConfirm={confirmDelete}>
          <p>Delete &ldquo;{clockText(doomedShown.value.title) || 'Untitled chat'}&rdquo;? This cannot be undone.</p>
        </ConfirmModal>
      ) : null}
    </div>
  );
}
