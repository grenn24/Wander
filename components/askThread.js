'use client';
import { useCallback, useSyncExternalStore } from 'react';
import { getClient } from '@/lib/supabase';
import { attachmentNote, changeNote, settledSteps, withStep } from '@/lib/tripAsk';
import { dropPhotos, keepPhotos, photoLinks, photoPaths } from '@/lib/chatPhotos';
import { clearOpenChats, setOpenChat } from '@/lib/askRoute';
import { wantsReply } from '@/lib/askReply';
import { withDraft } from '@/lib/askDraft';

/*
 * The trip Assistant's conversations, kept outside the page.
 *
 * Leaving the tab unmounts the page, and an answer still being written should
 * not be thrown away because someone glanced at the map meanwhile: the request
 * belongs to this store, which outlives the page, and the page only watches it.
 *
 * Every finished answer is saved to `trip_chats`, one row per conversation,
 * readable only by the person who had it (row level security does the
 * checking). Once saved, a conversation has an address of its own
 * (/trips/<id>/assistant/<chat>, lib/askRoute.js), so a reload, a new visit
 * or Back from somewhere else at that address opens it again. One that never
 * got saved lasts only as long as the page.
 *
 * An answer can also carry a change to the trip: the edits the Assistant
 * proposed (`proposal`, with its `state` — pending, applied or discarded), a
 * question the editor needs answered first (`editQuestion`), or why the edits
 * could not be worked out (`proposalError`) — or notes for the planning desk
 * (`deskProposal`, with a state of its own). They are kept with the chat, so
 * reopening it shows what was proposed and what became of it.
 */

const EMPTY_LIST = Object.freeze([]);
const fresh = () => ({ key: uid(), messages: EMPTY_LIST, busy: false });
const threads = new Map(); // tripId -> { key, messages, busy }
const lists = new Map(); // tripId -> { chats, ready, canSave }
const watchers = new Map();
const running = new Map(); // tripId -> { ctrl, done: Promise }
const ids = new Map(); // thread key -> saved chat id
const chains = new Map(); // tripId -> Promise (saves, one at a time)
const uploads = new Map(); // tripId -> Promise (sent photos still being kept)
const NO_LIST = Object.freeze({ chats: EMPTY_LIST, ready: false, canSave: true });
const HELD = 'wander:ask-held'; // the chat kept in the tab across a trip to Google (holdChat)
const taken = new Map(); // tripId -> Promise of the held chat put back, so a second mount gets the same answer
const turns = new Map(); // tripId -> how many times the open chat has been switched (the last switch wins)

function uid() {
  return Math.random().toString(36).slice(2, 10) + Date.now().toString(36);
}
const SERVER_EMPTY = fresh();

/*
 * Whose conversations these are. They live in memory and in the tab's
 * storage, both of which outlast a sign-out; the next person to sign in on
 * this browser must not find the last one's chat open on a trip they share.
 */
let watching = false;
function watchAuth() {
  if (watching || typeof window === 'undefined') return;
  const client = getClient();
  if (!client) return;
  watching = true;
  client.auth.onAuthStateChange((event) => {
    if (event !== 'SIGNED_OUT') return;
    running.forEach((r) => r.ctrl.abort());
    const trips = [...watchers.keys()];
    threads.clear();
    lists.clear();
    ids.clear();
    taken.clear();
    clearOpenChats();
    try {
      Object.keys(sessionStorage).filter((k) => k.startsWith('wander:ask')).forEach((k) => sessionStorage.removeItem(k));
    } catch { /* blocked */ }
    trips.forEach(notify);
  });
}

function notify(tripId) {
  // Which saved chat is open, for the trip's links to the Assistant.
  const open = threads.get(tripId);
  setOpenChat(tripId, open ? ids.get(open.key) : null);
  (watchers.get(tripId) || new Set()).forEach((fn) => fn());
}

function read(tripId) {
  if (!threads.has(tripId)) threads.set(tripId, fresh());
  return threads.get(tripId);
}

function set(tripId, next) {
  threads.set(tripId, next);
  notify(tripId);
}

/*
 * Back from another site can bring the page back whole, chat and all, from
 * the browser's back-forward cache. A saved chat stays: its address names it,
 * and a reload there would open it too. One never saved is gone on a reload,
 * so it goes here as well — unless an answer is still being written, or it is
 * Back from Google's consent screen, where the chat held for the trip stays.
 */
if (typeof window !== 'undefined') {
  window.addEventListener('pageshow', (e) => {
    if (!e.persisted) return;
    let held = null;
    try { held = JSON.parse(sessionStorage.getItem(HELD) || 'null'); } catch { /* blocked or garbled */ }
    if (held) dropHeld();
    threads.forEach((t, tripId) => {
      if (held && held.tripId === tripId) return;
      if (!t.busy && t.messages.length && !ids.get(t.key)) set(tripId, fresh());
    });
  });
}

function setList(tripId, patch) {
  lists.set(tripId, { ...(lists.get(tripId) || NO_LIST), ...patch });
  notify(tripId);
}

function patchLast(tripId, fn) {
  const s = read(tripId);
  const last = s.messages[s.messages.length - 1];
  if (!last || last.role !== 'assistant') return;
  set(tripId, { ...s, messages: [...s.messages.slice(0, -1), fn(last)] });
}

/* ------------------------------------------------------------- database --- */

// A database that has not been given the table yet (production before its
// SQL has been run) is not an error to show anyone: conversations just are
// not kept there, the way they were not before.
const missingTable = (error) => !!error && (error.code === '42P01' || error.code === 'PGRST205'
  || /trip_chats/.test(String(error.message || '')));

const titleOf = (messages) => {
  const first = messages.find((m) => m.role === 'user');
  const said = String((first && first.content) || '').replace(/\s+/g, ' ').trim();
  // A photo sent on its own is titled by what was sent.
  const sent = ((first && first.attachments) || [])[0];
  const t = said || (sent ? (sent.kind === 'image' ? 'A photo' : sent.name) : '');
  return t.length > 80 ? `${t.slice(0, 79)}…` : t;
};

// What is worth keeping of a turn: not whether a search (or a proposal) was
// under way, and not the attached files themselves — their names and
// thumbnails stay, the photographs and PDFs do not (a database row is no
// place for megabytes). What the search did is kept, so a chat reopened later
// still shows it.
const changed = (m) => !!(m.proposal || m.deskProposal || m.filesProposal || m.packingProposal || m.notesProposal
  || m.spendingProposal || m.editQuestion || m.proposalError || m.connect);
const keepable = (messages) => messages
  .filter((m) => m.role === 'user' || m.content || m.error || changed(m))
  .map(({
    // `reply`: the suggested next message, only for the moment (suggestReply).
    searching, proposing, files, reply, ...m
  }) => {
    // The original photo is a blob: address that dies with the page.
    const kept = Array.isArray(m.attachments)
      ? { ...m, attachments: m.attachments.map(({ full, ...a }) => a) } : m;
    return Array.isArray(kept.steps) ? { ...kept, steps: settledSteps(kept.steps) } : kept;
  });

export async function loadChats(tripId) {
  const client = getClient();
  if (!client) return;
  const { data, error } = await client.from('trip_chats')
    .select('id, title, updated_at').eq('trip_id', tripId)
    .order('updated_at', { ascending: false }).limit(50);
  if (error) {
    if (!missingTable(error)) console.warn('[assistant] could not list chats:', error.message);
    setList(tripId, { ready: true, canSave: !missingTable(error) && (lists.get(tripId) || NO_LIST).canSave });
    return;
  }
  setList(tripId, { chats: data || [], ready: true, canSave: true });
  // A conversation from before it could be saved is saved now.
  const s = read(tripId);
  if (s.messages.length && !ids.get(s.key) && !s.busy) save(tripId);
}

/**
 * Save the open conversation as it is now. Saves run one at a time per trip,
 * so a second answer finishing before the first save has come back updates
 * the row the first one made rather than making another.
 */
function save(tripId) {
  const { key, messages, title: named } = read(tripId);
  const snapshot = keepable(messages);
  if (!snapshot.length) return Promise.resolve();
  // The chat's own name when it has one, its first question until then.
  const title = named || titleOf(snapshot);
  const run = async () => {
    const list = lists.get(tripId) || NO_LIST;
    const client = getClient();
    if (!client || !list.canSave) return;
    const now = new Date().toISOString();
    const id = ids.get(key);
    if (id) {
      const { error } = await client.from('trip_chats').update({ messages: snapshot, title, updated_at: now }).eq('id', id);
      if (error) { console.warn('[assistant] could not save the chat:', error.message); return; }
      const rest = (lists.get(tripId) || NO_LIST).chats.filter((c) => c.id !== id);
      setList(tripId, { chats: [{ id, title, updated_at: now }, ...rest] });
      return;
    }
    const { data, error } = await client.from('trip_chats')
      .insert({ trip_id: tripId, title, messages: snapshot })
      .select('id, title, updated_at').single();
    if (error) {
      if (missingTable(error)) setList(tripId, { canSave: false });
      else console.warn('[assistant] could not save the chat:', error.message);
      return;
    }
    ids.set(key, data.id);
    setList(tripId, { chats: [data, ...(lists.get(tripId) || NO_LIST).chats.filter((c) => c.id !== data.id)] });
  };
  const next = (chains.get(tripId) || Promise.resolve()).then(run, run);
  chains.set(tripId, next);
  notify(tripId);
  return next;
}

/*
 * Keep the photos a question carried, as they were picked, so the chat can
 * show them full size when it is reopened (lib/chatPhotos.js). Runs beside
 * the answer; each stored path lands on its attachment, and the chat is saved
 * again with it unless an answer is still being written (that save takes it).
 */
function keepOriginals(tripId, messageId, attachments) {
  const urls = attachments.filter((a) => a.kind === 'image' && a.full).map((a) => a.full);
  // Where chats are not kept, nothing would ever point at (or remove) a photo.
  if (!urls.length || !(lists.get(tripId) || NO_LIST).canSave) return;
  const { key } = read(tripId);
  const job = keepPhotos(getClient(), tripId, urls).then((got) => {
    if (!Object.keys(got).length) return;
    const s = read(tripId);
    if (s.key !== key) return; // signed out, or the page came back from the cache
    set(tripId, {
      ...s,
      messages: s.messages.map((m) => (m.id !== messageId ? m : {
        ...m,
        attachments: (m.attachments || []).map((a) => (a.full && got[a.full] ? { ...a, path: got[a.full] } : a)),
      })),
    });
    if (!s.busy) save(tripId);
  });
  uploads.set(tripId, Promise.all([uploads.get(tripId), job]).catch(() => {}));
}

/* --------------------------------------------------------------- asking --- */

/**
 * Ask, and stream the answer into the thread.
 *
 * `token` is the asker's Supabase access token; the route reads the trip
 * with it. `again` re-asks the last question in place of its answer.
 *
 * A question sent while an answer is still being written (`interrupt`) stops
 * that answer and goes at once, the way it does in other chat apps: what was
 * written so far stays as stopped, and the new answer reads both questions.
 * Sent twice in quick succession, the second stops the first's answer too.
 */
async function run(tripId, question, token, { again = false, attachments = [], interrupt = false } = {}) {
  if (interrupt) {
    const key = read(tripId).key;
    for (let r = running.get(tripId); r; r = running.get(tripId)) {
      r.ctrl.abort();
      // eslint-disable-next-line no-await-in-loop
      await r.done;
    }
    // Another chat opened meanwhile (or they signed out): not asked in it.
    if (read(tripId).key !== key) return;
  }
  const s = read(tripId);
  if (s.busy) return;
  let messages = s.messages;
  if (again) {
    // Drop the last answer and ask its question again.
    while (messages.length && messages[messages.length - 1].role === 'assistant') messages = messages.slice(0, -1);
  } else {
    messages = [...messages, {
      id: uid(),
      role: 'user',
      content: question,
      at: new Date().toISOString(),
      // What is shown and kept: kind, name and a small thumbnail (and, until
      // the page is left, the photo as it was picked, for the viewer).
      attachments: attachments.map(({
        kind, name, thumb, full,
      }) => ({ kind, name, ...(thumb ? { thumb } : {}), ...(full ? { full } : {}) })),
      // What is sent: the files themselves, for this request (and Ask again) only.
      files: attachments.map(({ thumb, full, ...a }) => a),
    }];
  }
  const asked = messages[messages.length - 1];
  if (!asked || asked.role !== 'user') return;
  if (!again) keepOriginals(tripId, asked.id, attachments);
  // Earlier attachments are named, not sent again; earlier changes say what
  // became of them.
  const history = messages.slice(0, -1)
    .filter((m) => (m.content || (m.attachments || []).length || changed(m)) && m.status !== 'error')
    .map((m) => ({
      role: m.role,
      content: [m.content, attachmentNote(m.attachments), changeNote(m)].filter(Boolean).join('\n'),
    }));
  set(tripId, {
    ...s,
    busy: true,
    messages: [...messages, { id: uid(), role: 'assistant', content: '', sources: [], steps: [], status: 'writing', searching: false }],
  });

  const ctrl = new AbortController();
  let finish;
  running.set(tripId, { ctrl, done: new Promise((r) => { finish = r; }) });
  let got = '';
  try {
    const res = await fetch('/api/trips/ask', {
      method: 'POST',
      signal: ctrl.signal,
      headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${token}` },
      // A chat without a name yet is named from its first question.
      body: JSON.stringify({
        tripId, question: asked.content, history, attachments: asked.files || [], wantTitle: !history.length && !s.title,
      }),
    });
    if (!res.ok) {
      const body = await res.json().catch(() => ({}));
      throw new Error(body.error || (res.status === 401 ? 'Your session ended. Sign in again to ask.' : 'Something went wrong. Please try again.'));
    }
    const reader = res.body.getReader();
    const decoder = new TextDecoder();
    let buf = '';
    let failed = '';
    let cut = false;
    let proposed = false; // a change came back, so an answer with no words is still an answer
    const take = (line) => {
      if (!line.trim()) return;
      let ev;
      try { ev = JSON.parse(line); } catch { return; }
      if (ev.type === 'text') got += ev.delta;
      else if (ev.type === 'status') {
        patchLast(tripId, (m) => ({
          ...m,
          searching: ev.status === 'searching',
          searched: ev.query || m.searched,
          steps: withStep(m.steps, ev),
          proposing: ev.status === 'proposing' || m.proposing,
        }));
      } else if (ev.type === 'proposal') {
        proposed = true;
        const ops = Array.isArray(ev.ops) ? ev.ops : [];
        patchLast(tripId, (m) => ({
          ...m, proposing: false, proposal: { summary: String(ev.summary || ''), ops, state: 'pending' },
        }));
      } else if (ev.type === 'desk') {
        proposed = true;
        const notes = Array.isArray(ev.notes) ? ev.notes : [];
        patchLast(tripId, (m) => ({
          ...m, proposing: false, deskProposal: { summary: String(ev.summary || ''), notes, state: 'pending' },
        }));
      } else if (ev.type === 'files') {
        proposed = true;
        patchLast(tripId, (m) => ({
          ...m,
          proposing: false,
          filesProposal: {
            summary: String(ev.summary || ''),
            items: Array.isArray(ev.items) ? ev.items : [],
            ...(Array.isArray(ev.skipped) ? { skipped: ev.skipped } : {}),
            state: 'pending',
          },
        }));
      } else if (ev.type === 'packing' || ev.type === 'notes') {
        // The packing list or the notes page (lib/packingAsk.js, lib/notesAsk.js).
        proposed = true;
        const field = ev.type === 'packing' ? 'packingProposal' : 'notesProposal';
        const list = ev.type === 'packing' ? 'items' : 'edits';
        patchLast(tripId, (m) => ({
          ...m,
          proposing: false,
          [field]: {
            summary: String(ev.summary || ''),
            [list]: Array.isArray(ev[list]) ? ev[list] : [],
            ...(ev.type === 'notes' ? { base: String(ev.base || '') } : {}),
            ...(Array.isArray(ev.skipped) ? { skipped: ev.skipped } : {}),
            state: 'pending',
          },
        }));
      } else if (ev.type === 'spending') {
        // The spending log (lib/spendingAsk.js), priced in the trip's currency.
        proposed = true;
        patchLast(tripId, (m) => ({
          ...m,
          proposing: false,
          spendingProposal: {
            summary: String(ev.summary || ''),
            currency: String(ev.currency || ''),
            items: Array.isArray(ev.items) ? ev.items : [],
            ...(Array.isArray(ev.skipped) ? { skipped: ev.skipped } : {}),
            state: 'pending',
          },
        }));
      } else if (ev.type === 'question' && ev.question) {
        proposed = true;
        patchLast(tripId, (m) => ({ ...m, proposing: false, editQuestion: ev.question }));
      } else if (ev.type === 'proposal_error') {
        proposed = true;
        patchLast(tripId, (m) => ({
          ...m,
          proposing: false,
          proposalError: ev.message || 'The changes could not be worked out.',
          // 'reconnect': it needs their Google Calendar, which the card offers to connect.
          ...(ev.code ? { proposalCode: String(ev.code) } : {}),
        }));
      }
      else if (ev.type === 'connect') {
        // It needs their Gmail or Google Calendar: a button to connect it (AskConnect).
        proposed = true;
        patchLast(tripId, (m) => ({ ...m, connect: ev.app === 'gmail' ? 'gmail' : 'calendar' }));
      }
      else if (ev.type === 'source') patchLast(tripId, (m) => ({ ...m, sources: [...(m.sources || []), { url: ev.url, title: ev.title }] }));
      else if (ev.type === 'error') failed = ev.message || 'Something went wrong. Please try again.';
      else if (ev.type === 'done') cut = !!ev.cut;
      else if (ev.type === 'title' && ev.title) {
        const now = read(tripId);
        // Unless they have named it themselves in the meantime.
        if (!now.title) set(tripId, { ...now, title: String(ev.title).slice(0, 80) });
      }
    };
    for (;;) {
      // eslint-disable-next-line no-await-in-loop
      const { done, value } = await reader.read();
      if (done) break;
      buf += decoder.decode(value, { stream: true });
      const lines = buf.split('\n');
      buf = lines.pop() || '';
      lines.forEach(take);
      const now = got;
      // Words arriving mean the search is over, whatever the stream said last.
      patchLast(tripId, (m) => ({ ...m, content: now, searching: now ? false : m.searching }));
    }
    take(buf);
    if (failed && !got.trim() && !proposed) throw new Error(failed);
    if (!got.trim() && !proposed) throw new Error('No answer came back. Please try again.');
    patchLast(tripId, (m) => ({
      ...m,
      content: got,
      searching: false,
      proposing: false,
      steps: settledSteps(m.steps),
      status: failed || cut ? 'stopped' : 'done',
      error: failed,
      at: new Date().toISOString(),
    }));
  } catch (e) {
    const stopped = e && e.name === 'AbortError';
    const was = read(tripId).messages;
    // Words, or a change already proposed: worth keeping, stopped as it is.
    const kept = !!got || (was.length > 0 && changed(was[was.length - 1]));
    patchLast(tripId, (m) => ({
      ...m,
      content: got,
      searching: false,
      proposing: false,
      steps: settledSteps(m.steps),
      status: stopped && kept ? 'stopped' : stopped ? 'cancelled' : 'error',
      error: stopped ? '' : (e && e.message) || 'Something went wrong. Please try again.',
    }));
    // Stopped before anything arrived: nothing worth keeping on screen.
    if (stopped && !kept) {
      const st = read(tripId);
      set(tripId, { ...st, messages: st.messages.slice(0, -1) });
    }
  } finally {
    set(tripId, { ...read(tripId), busy: false });
    running.delete(tripId);
    finish();
    save(tripId);
    const now = read(tripId).messages;
    const answered = now[now.length - 1];
    if (wantsReply(answered)) suggestReply(tripId, answered, asked.content, token);
  }
}

/*
 * The reply they would most likely send next (lib/askReply.js), asked for
 * once the answer is done, so the answer is never kept waiting for it. It
 * lands on the answer only while that is still the last thing in the chat
 * and nothing new has been asked; anything going wrong is simply no reply.
 */
async function suggestReply(tripId, answered, question, token) {
  const key = read(tripId).key;
  try {
    const res = await fetch('/api/trips/ask/reply', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${token}` },
      body: JSON.stringify({ tripId, question, answer: answered.content }),
    });
    if (!res.ok) return;
    const { reply } = await res.json();
    if (!reply || typeof reply !== 'string') return;
    const s = read(tripId);
    const last = s.messages[s.messages.length - 1];
    if (s.key !== key || s.busy || !last || last.id !== answered.id) return;
    patchLast(tripId, (m) => ({ ...m, reply: reply.slice(0, 120) }));
  } catch {
    // Offline, or the page went: no suggestion, nothing to say about it.
  }
}

/**
 * A photo or file sent earlier in the open chat, by name, newest first, with
 * whatever of it this page still has: the photo as picked (`full`, until the
 * page is left), its kept original (`path`), or what was sent (`url`, `data`
 * or `text`, also only until the page is left). Null when none was sent.
 */
export function sentFile(tripId, name) {
  const want = String(name || '').trim().toLowerCase();
  const msgs = read(tripId).messages;
  let named = null;
  for (let i = msgs.length - 1; i >= 0; i -= 1) {
    const m = msgs[i];
    if (m.role !== 'user') continue;
    const had = m.attachments || [];
    for (let k = 0; k < had.length; k += 1) {
      if (String(had[k].name || '').trim().toLowerCase() !== want) continue;
      const got = { ...((m.files || [])[k] || {}), ...had[k] };
      if (got.full || got.path || got.url || got.data || got.text) return got;
      named = named || got;
    }
  }
  return named;
}

async function blobAt(url) {
  const res = await fetch(url);
  if (!res.ok) throw new Error('gone');
  return res.blob();
}

/**
 * A photo or file sent earlier in the chat, as a file to save (`name`, else
 * its own): the photo as it was picked while the page has it, else its kept
 * original, else the copy that was sent. A reopened chat has kept only the
 * photos. Whoever saves it checks it is a file they take.
 */
export async function sentAsFile(supabase, tripId, sent, name) {
  const got = sentFile(tripId, sent);
  const gone = new Error(`“${sent}” is no longer in this chat. Send it again.`);
  if (!got) throw gone;
  let blob = null;
  if (got.kind === 'image') {
    if (got.full) blob = await blobAt(got.full).catch(() => null);
    if (!blob && got.path) {
      const [url] = await photoLinks(supabase, [got.path]);
      if (url) blob = await blobAt(url).catch(() => null);
    }
    if (!blob && got.url) blob = await blobAt(got.url).catch(() => null);
  } else if (got.kind === 'pdf' && got.data) {
    blob = await blobAt(got.data).catch(() => null);
  } else if (got.kind === 'text' && got.text) {
    // No type of its own: the name decides (a .csv stays a CSV).
    blob = new Blob([got.text]);
  }
  if (!blob) throw gone;
  return new File([blob], name || got.name, { type: got.kind === 'text' ? '' : blob.type });
}

function stop(tripId) {
  const r = running.get(tripId);
  if (r) r.ctrl.abort();
}

/** Stop whatever is being written, and let its save land, before switching. */
async function settle(tripId) {
  const r = running.get(tripId);
  if (r) { r.ctrl.abort(); await r.done; }
  await (uploads.get(tripId) || Promise.resolve());
  await (chains.get(tripId) || Promise.resolve());
}

/** A switch of the open chat begins; it lands only if no other has begun since. */
function turn(tripId) {
  const n = (turns.get(tripId) || 0) + 1;
  turns.set(tripId, n);
  return () => turns.get(tripId) === n;
}

async function newChat(tripId) {
  const current = turn(tripId);
  await settle(tripId);
  if (current()) set(tripId, fresh());
}

/**
 * Reopen a saved conversation. Resolves true when it is open, false when it
 * could not be read, 'missing' when there is no such chat of theirs (deleted,
 * or someone else's), and null when another switch took over meanwhile.
 */
async function openChat(tripId, chatId) {
  const current = turn(tripId);
  await settle(tripId);
  const client = getClient();
  if (!client) return false;
  const { data, error } = await client.from('trip_chats').select('id, title, messages').eq('id', chatId).maybeSingle();
  if (!current()) return null;
  if (error) return false;
  if (!data) return 'missing';
  const key = uid();
  ids.set(key, data.id);
  set(tripId, { key, messages: Array.isArray(data.messages) ? data.messages : [], busy: false, title: data.title || '' });
  return true;
}

/**
 * Name the open conversation. Saved at once when it is already saved;
 * otherwise it goes with the first save.
 */
async function renameChat(tripId, title) {
  const name = String(title || '').replace(/\s+/g, ' ').trim().slice(0, 80);
  const s = read(tripId);
  if (!name || name === s.title) return true;
  set(tripId, { ...s, title: name });
  const id = ids.get(s.key);
  const client = getClient();
  if (!id || !client) return true;
  const { error } = await client.from('trip_chats').update({ title: name }).eq('id', id);
  if (error) { console.warn('[assistant] could not rename the chat:', error.message); return false; }
  setList(tripId, { chats: (lists.get(tripId) || NO_LIST).chats.map((c) => (c.id === id ? { ...c, title: name } : c)) });
  return true;
}

/**
 * What became of a proposed change: applied (with how many edits) or
 * discarded. Kept with the chat, so the card never offers to apply twice.
 */
function markProposal(tripId, messageId, patch, field = 'proposal') {
  const s = read(tripId);
  let hit = false;
  const messages = s.messages.map((m) => {
    if (m.id !== messageId || !m[field]) return m;
    hit = true;
    return { ...m, [field]: { ...m[field], ...patch } };
  });
  if (!hit) return;
  set(tripId, { ...s, messages });
  // An answer still being written is saved, with this, when it finishes.
  if (!s.busy) save(tripId);
}

/**
 * An email or message in an answer, changed by them (AskDraft): written back
 * into the answer's own words, so the chat keeps it and the next question is
 * asked about what it says now (lib/askDraft.js).
 */
function editDraft(tripId, messageId, n, draft) {
  const s = read(tripId);
  let hit = false;
  const messages = s.messages.map((m) => {
    if (m.id !== messageId || m.status === 'writing') return m;
    const content = withDraft(m.content, n, draft);
    if (content === m.content) return m;
    hit = true;
    return { ...m, content, draftEdited: true };
  });
  if (!hit) return;
  set(tripId, { ...s, messages });
  // Another answer still being written is saved, with this, when it finishes.
  if (!s.busy) save(tripId);
}

/** Delete a conversation for good. Resolves false when it could not be. */
async function removeChat(tripId, chatId) {
  const client = getClient();
  if (!client) return false;
  const open = ids.get(read(tripId).key) === chatId;
  if (open) await settle(tripId);
  // Its kept photos go with it: what the saved row points at, and (for the
  // open chat) anything kept since it was last saved.
  const { data: row } = await client.from('trip_chats').select('messages').eq('id', chatId).maybeSingle();
  const paths = [...new Set([
    ...photoPaths(row && row.messages),
    ...(open ? photoPaths(read(tripId).messages) : []),
  ])];
  const { error } = await client.from('trip_chats').delete().eq('id', chatId);
  if (error) { console.warn('[assistant] could not delete the chat:', error.message); return false; }
  dropPhotos(client, paths);
  setList(tripId, { chats: (lists.get(tripId) || NO_LIST).chats.filter((c) => c.id !== chatId) });
  if (ids.get(read(tripId).key) === chatId) set(tripId, fresh());
  return true;
}

/*
 * Across a trip to Google and back.
 *
 * Connecting Gmail or the calendar leaves the page, and coming back would start a new
 * chat. So the open one is held in the tab first (sessionStorage outlives the
 * page; the sign-out above clears it) and put back on return, saved row and
 * all, for the question to be asked again once it is connected.
 */
/**
 * Hold the open chat while the page goes to Google. Resolves when it was held.
 * `again` false: back here its last question is not to be asked again.
 */
async function holdChat(tripId, { again = true } = {}) {
  await (uploads.get(tripId) || Promise.resolve());
  await (chains.get(tripId) || Promise.resolve());
  const s = read(tripId);
  const at = Date.now();
  const base = {
    tripId, at, again, chatId: ids.get(s.key) || null,
  };
  try {
    sessionStorage.setItem(HELD, JSON.stringify({ ...base, title: s.title || '', messages: keepable(s.messages) }));
  } catch {
    // Too big for the tab's storage: the saved row is enough when there is one.
    try { sessionStorage.setItem(HELD, JSON.stringify(base)); } catch { /* blocked */ }
  }
  return at;
}

function dropHeld() {
  try { sessionStorage.removeItem(HELD); } catch { /* blocked */ }
}

/** The chat held for this trip, put back. Resolves { at, again }: when it was held, and whether to ask again; or null. */
function takeHeld(tripId) {
  if (taken.has(tripId)) return taken.get(tripId);
  const job = (async () => {
    let held = null;
    try { held = JSON.parse(sessionStorage.getItem(HELD) || 'null'); } catch { /* blocked or garbled */ }
    if (!held || held.tripId !== tripId) return null;
    dropHeld();
    if (!(Date.now() - held.at < 30 * 60000)) return null;
    const back = { at: held.at, again: held.again !== false };
    if (Array.isArray(held.messages) && held.messages.length) {
      const key = uid();
      if (held.chatId) ids.set(key, held.chatId);
      set(tripId, { key, messages: held.messages, busy: false, title: held.title || '' });
      return back;
    }
    return held.chatId && (await openChat(tripId, held.chatId)) === true ? back : null;
  })();
  taken.set(tripId, job);
  return job;
}

/** Picked up where it left off: coming back to the tab is not another return. */
function resumedHeld(tripId) {
  taken.set(tripId, Promise.resolve(null));
}

/** The open conversation for one trip, the saved ones, and what can be done with them. */
export function useAskThread(tripId) {
  const subscribe = useCallback((fn) => {
    watchAuth();
    if (!watchers.has(tripId)) watchers.set(tripId, new Set());
    watchers.get(tripId).add(fn);
    return () => watchers.get(tripId).delete(fn);
  }, [tripId]);
  const state = useSyncExternalStore(subscribe, () => read(tripId), () => SERVER_EMPTY);
  const list = useSyncExternalStore(subscribe, () => lists.get(tripId) || NO_LIST, () => NO_LIST);
  return {
    messages: state.messages,
    busy: state.busy,
    title: state.title || '',
    chatId: ids.get(state.key) || null,
    chats: list.chats,
    chatsReady: list.ready,
    canSave: list.canSave,
    load: useCallback(() => loadChats(tripId), [tripId]),
    ask: useCallback((q, token, attachments) => run(tripId, q, token, { attachments: attachments || [], interrupt: true }), [tripId]),
    again: useCallback((token) => run(tripId, '', token, { again: true }), [tripId]),
    stop: useCallback(() => stop(tripId), [tripId]),
    clear: useCallback(() => newChat(tripId), [tripId]),
    open: useCallback((id) => openChat(tripId, id), [tripId]),
    remove: useCallback((id) => removeChat(tripId, id), [tripId]),
    rename: useCallback((title) => renameChat(tripId, title), [tripId]),
    mark: useCallback((id, patch, field) => markProposal(tripId, id, patch, field), [tripId]),
    editDraft: useCallback((id, n, draft) => editDraft(tripId, id, n, draft), [tripId]),
    hold: useCallback((opts) => holdChat(tripId, opts), [tripId]),
    unhold: dropHeld,
    takeHeld: useCallback(() => takeHeld(tripId), [tripId]),
    resumed: useCallback(() => resumedHeld(tripId), [tripId]),
  };
}
