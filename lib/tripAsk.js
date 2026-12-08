/**
 * The trip's Ask page: what the model is told about a trip, and the two small
 * languages its answers use to point back at the app — stop links and maps.
 *
 * Pure, so the route builds the context with it, the page reads answers with
 * it, and the tests check both against the same code.
 */
import { groupDay } from './groups.js';

/* ------------------------------------------------------------ stop links --- */

const hex = (id) => String(id || '').replace(/-/g, '').toLowerCase();

/**
 * A short token per activity, for the model to cite a stop by.
 *
 * Not the row's UUID: a model copies 36 characters less reliably than 6, and
 * the UUID is ours rather than something to show anyone. Not a position
 * either ("s3"): positions change as soon as a stop is added, and an answer
 * from yesterday would then point at the wrong one. A prefix of the id stays
 * true as long as the stop exists, and lengthens only where two stops would
 * otherwise share one.
 */
export function stopTokens(activities) {
  const ids = (activities || []).map((a) => hex(a.id)).filter(Boolean);
  const out = new Map();
  for (const id of ids) {
    let n = 6;
    while (n < id.length && ids.some((other) => other !== id && other.startsWith(id.slice(0, n)))) n += 2;
    out.set(id, id.slice(0, n));
  }
  return (a) => out.get(hex(a && a.id)) || hex(a && a.id).slice(0, 6);
}

/** The activity a token names, if it is still in the trip. */
export function stopFor(activities, token) {
  const t = String(token || '').toLowerCase().replace(/[^0-9a-f]/g, '');
  if (t.length < 6) return null;
  return (activities || []).find((a) => hex(a.id).startsWith(t)) || null;
}

/**
 * The href the model writes for a stop: a fragment, because react-markdown's
 * URL check keeps relative links and quietly empties any scheme it does not
 * know — `stop:` would arrive as an empty href.
 */
export const STOP_HREF = /^#stop-([0-9a-f]{6,32})$/i;
export const stopHref = (token) => `#stop-${token}`;

/* ------------------------------------------------------------------ maps --- */

const MAX_PLACES = 10;

/**
 * A ```map block from an answer, read defensively.
 *
 * Returns null for anything that is not a usable map — including the half of
 * a block that has streamed so far, which is how the page knows to hold a
 * placeholder rather than draw a map that will change under the reader.
 * Coordinates from the model are never read: a stop's come from the trip and
 * a place's from Google.
 */
export function parseMapSpec(raw) {
  let spec;
  try {
    spec = JSON.parse(String(raw || '').trim());
  } catch {
    return null;
  }
  if (!spec || typeof spec !== 'object' || !Array.isArray(spec.places)) return null;
  const clip = (v, n) => String(v || '').replace(/\s+/g, ' ').trim().slice(0, n);
  const places = [];
  const seen = new Set();
  for (const p of spec.places) {
    if (places.length >= MAX_PLACES) break;
    if (!p || typeof p !== 'object') continue;
    const stop = clip(p.stop, 32).toLowerCase().replace(/^#?stop-/, '');
    if (/^[0-9a-f]{6,32}$/.test(stop)) {
      if (seen.has(`s:${stop}`)) continue;
      seen.add(`s:${stop}`);
      places.push({ stop, note: clip(p.note, 160) });
      continue;
    }
    const name = clip(p.name, 120);
    if (!name || seen.has(`n:${name.toLowerCase()}`)) continue;
    seen.add(`n:${name.toLowerCase()}`);
    places.push({ name, near: clip(p.near, 120), note: clip(p.note, 160) });
  }
  if (!places.length) return null;
  return { title: clip(spec.title, 120), places };
}

/* -------------------------------------------------------------- pictures --- */

/**
 * A ```places block: places shown with their photographs, as a row of
 * cards (a few highlights, a name and a caption each) or as a list (each
 * one described, with a thumbnail beside it).
 *
 * Read as defensively as a map. The photographs are never the model's: a
 * stop's come from the trip, a named place's from Google's own search.
 */
export function parsePlacesSpec(raw) {
  let spec;
  try {
    spec = JSON.parse(String(raw || '').trim());
  } catch {
    return null;
  }
  if (!spec || typeof spec !== 'object' || !Array.isArray(spec.places)) return null;
  const style = spec.style === 'list' ? 'list' : 'cards';
  const most = style === 'list' ? 8 : 4;
  const clip = (v, n) => String(v || '').replace(/[ \t]+/g, ' ').trim().slice(0, n);
  const places = [];
  const seen = new Set();
  for (const p of spec.places) {
    if (places.length >= most) break;
    if (!p || typeof p !== 'object') continue;
    const words = { caption: clip(p.caption, 80), meta: clip(p.meta, 120), text: clip(p.text, 900) };
    const stop = clip(p.stop, 32).toLowerCase().replace(/^#?stop-/, '');
    if (/^[0-9a-f]{6,32}$/.test(stop)) {
      if (seen.has(`s:${stop}`)) continue;
      seen.add(`s:${stop}`);
      places.push({ stop, ...words });
      continue;
    }
    const name = clip(p.name, 120);
    if (!name || seen.has(`n:${name.toLowerCase()}`)) continue;
    seen.add(`n:${name.toLowerCase()}`);
    places.push({ name, near: clip(p.near, 120), ...words });
  }
  if (!places.length) return null;
  return { style, title: clip(spec.title, 120), places };
}

/* ----------------------------------------------------------- attachments --- */

export const MAX_PHOTOS = 4;
export const MAX_FILES = 3;
/* Base64 a third bigger than the file, the whole request under Vercel's
   4.5 MB, and room left for the conversation: about 2.5 MB of PDF. */
export const MAX_PDF_BYTES = 2.5 * 1024 * 1024;
export const MAX_TEXT_CHARS = 40000;
/** What one question may carry, encoded, before it is refused on the device. */
export const MAX_ATTACHED_CHARS = 3.6 * 1024 * 1024;

const IMAGE_URL = /^data:image\/(jpeg|png|webp|gif);base64,[A-Za-z0-9+/=]+$/;
const PDF_URL = /^data:application\/pdf;base64,([A-Za-z0-9+/=]+)$/;

/**
 * What came with a question, as the route will pass it on: photos as data
 * URLs, PDFs as data URLs that really are PDFs, text files as text. Anything
 * else is dropped without a word — what the browser said a file was is not
 * evidence of what it is.
 */
export function cleanAttachments(list) {
  const out = [];
  let photos = 0;
  let files = 0;
  let room = MAX_TEXT_CHARS;
  const name = (v, fallback) => String(v || '').replace(/[\r\n"]+/g, ' ').trim().slice(0, 120) || fallback;
  for (const a of Array.isArray(list) ? list : []) {
    if (!a || typeof a !== 'object') continue;
    if (a.kind === 'image' && photos < MAX_PHOTOS && IMAGE_URL.test(String(a.url || ''))) {
      photos += 1;
      out.push({ kind: 'image', name: name(a.name, 'photo'), url: a.url });
    } else if (a.kind === 'pdf' && files < MAX_FILES) {
      const m = String(a.data || '').match(PDF_URL);
      // Decoded, a PDF starts "%PDF", which is "JVBERi" in base64.
      if (!m || !m[1].startsWith('JVBERi') || (m[1].length * 3) / 4 > MAX_PDF_BYTES * 1.02) continue;
      files += 1;
      out.push({ kind: 'pdf', name: name(a.name, 'document.pdf'), data: a.data });
    } else if (a.kind === 'text' && files < MAX_FILES && room > 0) {
      const text = String(a.text || '').slice(0, room);
      if (!text.trim()) continue;
      room -= text.length;
      files += 1;
      out.push({ kind: 'text', name: name(a.name, 'notes.txt'), text });
    }
  }
  return out;
}

/** How an earlier question's attachments read in the history: named, not sent again. */
export function attachmentNote(list) {
  const names = (list || []).map((a) => (a.kind !== 'image' ? a.name
    : a.name && a.name !== 'photo' ? `photo "${a.name}"` : 'a photo')).filter(Boolean);
  return names.length ? `[Attached: ${names.join(', ')}]` : '';
}

/**
 * How an earlier answer's change to the trip reads in the history: what was
 * proposed and what became of it. Without this the model cannot tell "I
 * offered that" from "that is done", and either repeats the change or claims
 * one that was discarded.
 */
export function changeNote(m) {
  if (!m) return '';
  const p = m.proposal;
  if (p) {
    const ops = Array.isArray(p.ops) ? p.ops : [];
    const what = String(p.summary || ops.map((o) => o && o.describe).filter(Boolean).slice(0, 6).join('; ')).trim();
    if (!ops.length) return `[change_trip: nothing needed changing${what ? `. ${what}` : ''}]`;
    const state = p.state === 'applied' ? 'the traveller applied it'
      : p.state === 'discarded' ? 'the traveller discarded it, so nothing changed'
        : 'not applied yet';
    return `[Proposed change: ${what || `${ops.length} edits`}. ${state}]`;
  }
  const d = m.deskProposal;
  if (d) {
    const notes = Array.isArray(d.notes) ? d.notes : [];
    if (!notes.length) return `[change_desk: nothing needed changing${d.summary ? `. ${d.summary}` : ''}]`;
    const state = d.state === 'applied' ? 'the traveller applied it'
      : d.state === 'discarded' ? 'the traveller discarded it, so nothing changed'
        : 'not applied yet';
    return `[Proposed planning desk change: ${String(d.summary || `${notes.length} notes`).trim()}. ${state}]`;
  }
  const f = m.filesProposal;
  if (f) {
    const items = Array.isArray(f.items) ? f.items : [];
    if (!items.length) return `[change_files: nothing to change${f.summary ? `. ${f.summary}` : ''}]`;
    const state = f.state === 'applied' ? `the traveller applied it${Number(f.failed) ? `, but ${f.failed} could not be saved` : ''}`
      : f.state === 'discarded' ? 'the traveller discarded it, so nothing changed'
        : 'not applied yet';
    return `[Proposed file change: ${String(f.summary || `${items.length} files`).trim()}. ${state}]`;
  }
  const k = m.packingProposal || m.notesProposal;
  if (k) {
    const list = Array.isArray(k.items) ? k.items : Array.isArray(k.edits) ? k.edits : [];
    const tool = m.packingProposal ? 'packing' : 'notes';
    if (!list.length) return `[change_${tool}: nothing needed changing${k.summary ? `. ${k.summary}` : ''}]`;
    const state = k.state === 'applied' ? `the traveller applied it${Number(k.leftOut) ? `, but ${k.leftOut} of the changes were left out` : ''}`
      : k.state === 'discarded' ? 'the traveller discarded it, so nothing changed'
        : 'not applied yet';
    return `[Proposed ${m.packingProposal ? 'packing list' : 'notes page'} change: ${String(k.summary || `${list.length} changes`).trim()}. ${state}]`;
  }
  const sp = m.spendingProposal;
  if (sp) {
    const items = Array.isArray(sp.items) ? sp.items : [];
    if (!items.length) return `[change_spending: nothing needed changing${sp.summary ? `. ${sp.summary}` : ''}]`;
    const state = sp.state === 'applied' ? `the traveller applied it${Number(sp.leftOut) ? `, but ${sp.leftOut} of the changes were left out` : ''}`
      : sp.state === 'discarded' ? 'the traveller discarded it, so nothing changed'
        : 'not applied yet';
    return `[Proposed spending log change: ${String(sp.summary || `${items.length} entries`).trim()}. ${state}]`;
  }
  if (m.editQuestion && m.editQuestion.ask) return `[Before changing the trip, asked: ${m.editQuestion.ask}]`;
  if (m.proposalError) return `[The change could not be worked out: ${m.proposalError}]`;
  return '';
}

/* --------------------------------------------------------------- sources --- */

/** A cited page's address without the tracking parameter search adds to it. */
export function cleanSourceUrl(url) {
  try {
    const u = new URL(url);
    if (!/^https?:$/.test(u.protocol)) return '';
    u.searchParams.delete('utm_source');
    return u.toString();
  } catch {
    return '';
  }
}

/** The name a source goes by in a pill: its site, without the "www.". */
export function sourceSite(url) {
  try {
    return new URL(url).hostname.replace(/^www\./, '');
  } catch {
    return '';
  }
}

/*
 * Web search writes its citations inline as a link whose text is the site,
 * in brackets: "([tnm.jp](https://…))". Those read as pills, not as prose
 * links, so the page needs to tell them apart.
 */
export function isCitation(text, href) {
  const t = String(text || '').trim().toLowerCase().replace(/^www\./, '');
  const site = sourceSite(href);
  return !!t && !!site && !/\s/.test(t) && (site === t || site.endsWith(`.${t}`) || t.endsWith(site));
}

const hastText = (node) => (!node ? '' : node.type === 'text' ? node.value
  : (node.children || []).map(hastText).join(''));

/**
 * A rehype step: "claim ([site](url))" becomes "claim [site]", the brackets
 * gone from around a citation that already reads as a pill.
 */
export function tidyCitations() {
  const walk = (node) => {
    const kids = node && node.children;
    if (!kids) return;
    kids.forEach((k, i) => {
      if (k.type === 'element' && k.tagName === 'a' && isCitation(hastText(k), k.properties && k.properties.href)) {
        const prev = kids[i - 1];
        const next = kids[i + 1];
        if (prev && prev.type === 'text' && /\(\s*$/.test(prev.value) && next && next.type === 'text' && /^\s*\)/.test(next.value)) {
          prev.value = prev.value.replace(/\s*\(\s*$/, ' ');
          next.value = next.value.replace(/^\s*\)/, '');
        }
      }
      walk(k);
    });
  };
  return walk;
}

/*
 * Web search's own citation tag, which the model sometimes writes out instead
 * of leaving it to the API to turn into a link: U+E200 "cite" U+E202
 * "turn…view2" … U+E201. Private-use characters, so they read as boxes. A tag
 * still being written (no closing mark yet) goes too, and so does any stray
 * mark left over.
 */
const CITE_TAG = /[ \t]*[^]*(?:|$)/g;
const CITE_MARK = /[-]/g;

/** An answer's words without web search's raw citation tags. */
export function stripCiteTags(text) {
  const t = String(text || '');
  return /[-]/.test(t) ? t.replace(CITE_TAG, '').replace(CITE_MARK, '') : t;
}

const BREAK = /^<br\s*\/?>$/i;

/**
 * A rehype step: a bare `<br>` the model wrote becomes a line break.
 *
 * Markdown has no line break inside a table cell, so a model reaching for one
 * writes `<br>`. Raw HTML otherwise stays as the words it is (an answer can
 * carry text from a search result), but a lone break tag carries nothing and
 * reads as a stray `<br>` in the middle of a row.
 */
export function htmlBreaks() {
  const walk = (node) => {
    const kids = node && node.children;
    if (!kids) return;
    kids.forEach((k, i) => {
      if (k.type === 'raw' && BREAK.test(String(k.value).trim())) {
        kids[i] = { type: 'element', tagName: 'br', properties: {}, children: [], position: k.position };
      } else {
        walk(k);
      }
    });
  };
  return walk;
}

/* -------------------------------------------------------- richer answers --- */

/** GitHub's alert kinds, which a model already knows how to write. */
export const CALLOUTS = ['note', 'tip', 'important', 'warning', 'caution'];
// "[!TIP]" opening a blockquote, or the start of one still being written ("[!TI").
const CALLOUT_MARK = /^\s*\[!([A-Za-z]*)(\]?)[ \t]*\n?/;

/**
 * A rehype step: "> [!TIP]" and its kin become a callout. The marker goes and
 * the blockquote carries its kind as data-callout; an unknown kind stays a
 * plain quote. A marker still arriving is a callout already, so the box does
 * not appear only once the word is finished.
 */
export function answerCallouts() {
  const mark = (q) => {
    const p = (q.children || []).find((c) => c.type === 'element');
    const first = p && p.tagName === 'p' && p.children && p.children[0];
    if (!first || first.type !== 'text') return;
    const m = first.value.match(CALLOUT_MARK);
    if (!m) return;
    const word = m[1].toLowerCase();
    let kind;
    if (m[2]) {
      kind = CALLOUTS.includes(word) ? word : null;
    } else if (!first.value.slice(m[0].length).trim() && p.children.length === 1) {
      kind = word ? CALLOUTS.find((c) => c.startsWith(word)) : 'note';
    }
    if (!kind) return;
    first.value = first.value.slice(m[0].length).replace(/^\s+/, '');
    if (!first.value) p.children.shift();
    if (p.children[0] && p.children[0].type === 'element' && p.children[0].tagName === 'br') p.children.shift();
    if (!p.children.length) q.children.splice(q.children.indexOf(p), 1);
    q.properties = { ...q.properties, dataCallout: kind };
  };
  const walk = (node) => {
    (node.children || []).forEach((k) => {
      if (k.type !== 'element') return;
      if (k.tagName === 'blockquote') mark(k);
      walk(k);
    });
  };
  return walk;
}

// A clock time or a range of them, 24- or 12-hour, as clockRehype leaves it.
const TIME_LEAD = /^(?:\d{1,2}[:.]\d{2}(?:\s?[ap]\.?m\.?)?|\d{1,2}\s?[ap]\.?m\.?)(?:\s*(?:[–—-]|to)\s*(?:\d{1,2}[:.]\d{2}(?:\s?[ap]\.?m\.?)?|\d{1,2}\s?[ap]\.?m\.?))?$/i;
// What sits between a schedule row's time and its words: "— ", ": ", " · ".
const LEAD_GAP = /^[\s:·|—–-]+/;

const blank = (n) => n.type === 'text' && !n.value.trim();

/* A list item's opening bold time, and the element it sits in. */
function timeLead(li) {
  let box = li;
  let kids = (li.children || []).filter((c) => !blank(c));
  if (kids[0] && kids[0].type === 'element' && kids[0].tagName === 'p') {
    box = kids[0];
    kids = (box.children || []).filter((c) => !blank(c));
  }
  const k = kids[0];
  return k && k.type === 'element' && k.tagName === 'strong' && TIME_LEAD.test(hastText(k).trim())
    ? { box, strong: k } : null;
}

/**
 * A rehype step: a list whose every item opens with a bold time
 * ("- **09:30–10:15** — Senso-ji") is a day's timings, drawn as the itinerary
 * draws them: the time in its own column, the words beside it. The list
 * carries data-schedule, each time data-when.
 */
export function answerSchedules() {
  const mark = (list) => {
    const items = (list.children || []).filter((c) => c.type === 'element' && c.tagName === 'li');
    if (items.length < 2) return;
    const leads = items.map(timeLead);
    if (leads.some((x) => !x)) return;
    items.forEach((li, i) => {
      const { box, strong } = leads[i];
      const at = box.children.indexOf(strong);
      box.children.splice(at, 1);
      const next = box.children[at];
      if (next && next.type === 'text') next.value = next.value.replace(LEAD_GAP, '');
      li.children = [
        { type: 'element', tagName: 'span', properties: { className: ['mono'], dataWhen: '' },
          children: [{ type: 'text', value: hastText(strong).trim() }] },
        { type: 'element', tagName: 'div', properties: { dataWhat: '' }, children: li.children },
      ];
    });
    list.properties = { ...list.properties, dataSchedule: '' };
  };
  const walk = (node) => {
    (node.children || []).forEach((k) => {
      if (k.type !== 'element') return;
      walk(k);
      if (k.tagName === 'ul' || k.tagName === 'ol') mark(k);
    });
  };
  return walk;
}

// Money and clock times in a sentence: "¥2,000", "SGD 62", "13,970 yen", "14:00", "9:30 am".
const FIGURE = /(?:[$€£¥₩₫฿]|\b(?:[SAU]S?\$|HK\$|NT\$|SGD|USD|JPY|EUR|GBP|AUD|HKD|TWD|KRW|VND|THB|MYR|CNY|RMB|NZD|CAD|CHF)\s?)\d[\d,]*(?:\.\d+)?|\b\d[\d,]*(?:\.\d+)?\s?(?:yen|SGD|USD|JPY|EUR|GBP|AUD|HKD|TWD|KRW|VND|THB|MYR|CNY|NZD|CAD)\b|\b\d{1,2}:\d{2}\b(?:\s?[ap]\.?m\.?)?|\b\d{1,2}\s?[ap]m\b/gi;
const PLAIN = new Set(['code', 'pre', 'a']);

/**
 * A rehype step: money and times in the mono face, as the rest of the app
 * sets them. Not inside code, links, or anything already mono.
 */
export function monoFigures() {
  const walk = (node) => {
    const kids = node.children;
    if (!kids) return;
    for (let i = 0; i < kids.length; i += 1) {
      const k = kids[i];
      if (k.type === 'text') {
        const parts = [];
        let from = 0;
        for (const m of k.value.matchAll(FIGURE)) {
          if (m.index > from) parts.push({ type: 'text', value: k.value.slice(from, m.index) });
          parts.push({ type: 'element', tagName: 'span', properties: { className: ['mono'] },
            children: [{ type: 'text', value: m[0] }] });
          from = m.index + m[0].length;
        }
        if (!parts.length) continue;
        if (from < k.value.length) parts.push({ type: 'text', value: k.value.slice(from) });
        kids.splice(i, 1, ...parts);
        i += parts.length - 1;
      } else if (k.type === 'element' && !PLAIN.has(k.tagName)
        && !(k.properties && [].concat(k.properties.className || []).includes('mono'))) {
        walk(k);
      }
    }
  };
  return walk;
}

/* ------------------------------------------------------------- searching --- */

/*
 * What the web search did on the way to an answer, shown while it happens:
 * each search with the sites it turned up, each page opened, each phrase
 * looked for on one. Something to watch instead of a spinner, and a record of
 * where the answer came from beside the sources it cites.
 */

/** Sites kept from one search: enough to show, not a database row of links. */
export const STEP_SITES = 10;
/** Steps kept for one answer. A long research answer can run to dozens. */
export const MAX_STEPS = 16;

const line = (s, n) => String(s || '').replace(/\s+/g, ' ').trim().slice(0, n);

/**
 * One finished `web_search_call` from the Responses API, as a step the page
 * can show: `{ id, kind, query?, sites?, found?, url?, pattern? }`, where
 * `kind` is `search`, `open` (a page opened) or `find` (a phrase looked for on
 * a page). Only web addresses survive, cleaned as citations are.
 */
export function searchStep(item) {
  const it = item && typeof item === 'object' ? item : {};
  const action = it.action && typeof it.action === 'object' ? it.action : {};
  const id = line(it.id, 80);
  if (action.type === 'open_page') {
    const url = cleanSourceUrl(action.url);
    return { id, kind: 'open', ...(url ? { url } : {}) };
  }
  if (action.type === 'find_in_page') {
    const url = cleanSourceUrl(action.url);
    const pattern = line(action.pattern, 120);
    return { id, kind: 'find', ...(url ? { url } : {}), ...(pattern ? { pattern } : {}) };
  }
  const query = line(action.query || (Array.isArray(action.queries) ? action.queries[0] : ''), 200);
  const seen = new Set();
  (Array.isArray(action.sources) ? action.sources : []).forEach((src) => {
    const url = cleanSourceUrl(src && src.url);
    if (url) seen.add(url);
  });
  const sites = [...seen].slice(0, STEP_SITES);
  return {
    id,
    kind: 'search',
    ...(query ? { query } : {}),
    ...(sites.length ? { sites, found: seen.size } : {}),
  };
}

/**
 * The steps of an answer with one more stream event applied. `searching`
 * starts a step whose kind is not known yet; `searched` fills it in (or adds
 * it, when its start was missed). Anything else leaves the list as it was.
 */
export function withStep(steps, ev) {
  const list = Array.isArray(steps) ? steps : [];
  if (!ev || ev.type !== 'status') return list;
  const id = line(ev.id, 80);
  if (ev.status === 'searching') {
    if (id && list.some((x) => x.id === id)) return list;
    // An email search, or a file being read, says what it is from the start; the web's does not.
    const mail = ev.kind === 'mail' ? { mail: true, query: line(ev.query, 200) } : {};
    const file = ev.kind === 'file' ? { file: true, name: line(ev.name, 120) } : {};
    return [...list, {
      id, kind: '', pending: true, ...mail, ...file,
    }].slice(-MAX_STEPS);
  }
  if (ev.status !== 'searched') return list;
  const kind = ['search', 'open', 'find', 'mail', 'file'].includes(ev.kind) ? ev.kind : 'search';
  const step = { id, kind };
  // A file on one of the stops, read by name (app/api/trips/ask).
  if (kind === 'file') {
    const name = line(ev.name, 120);
    if (name) step.name = name;
    if (ev.failed) step.failed = true;
  }
  const query = line(ev.query, 200);
  if ((kind === 'search' || kind === 'mail') && query) step.query = query;
  // Their own inbox (app/api/trips/ask): how many emails, and their subjects.
  if (kind === 'mail') {
    if (ev.failed) step.failed = true;
    else {
      step.found = Math.max(0, Number(ev.found) || 0);
      const subjects = (Array.isArray(ev.subjects) ? ev.subjects : []).map((x) => line(x, 90)).filter(Boolean);
      if (subjects.length) step.subjects = subjects.slice(0, STEP_SITES);
    }
  }
  const url = cleanSourceUrl(ev.url);
  if ((kind === 'open' || kind === 'find') && url) step.url = url;
  const pattern = line(ev.pattern, 120);
  if (kind === 'find' && pattern) step.pattern = pattern;
  if (kind === 'search' && Array.isArray(ev.sites)) {
    const sites = [...new Set(ev.sites.map(cleanSourceUrl).filter(Boolean))].slice(0, STEP_SITES);
    if (sites.length) {
      step.sites = sites;
      step.found = Math.max(sites.length, Number(ev.found) || 0);
    }
  }
  const at = id ? list.findIndex((x) => x.id === id) : list.findIndex((x) => x.pending);
  if (at < 0) return [...list, step].slice(-MAX_STEPS);
  return [...list.slice(0, at), step, ...list.slice(at + 1)];
}

/** Steps worth keeping once the answer is over: none still waiting to start. */
export const settledSteps = (steps) => (Array.isArray(steps) ? steps.filter((x) => x && !x.pending && x.kind) : []);

/** "2 searches · 1 page read · 3 emails", for the line the steps fold into. */
export function stepsSummary(steps) {
  const done = settledSteps(steps);
  const searches = done.filter((x) => x.kind === 'search' || x.kind === 'mail').length;
  // A page opened and then searched within is one page read, not two.
  const pages = new Set(done.filter((x) => x.kind === 'open' || x.kind === 'find')
    .map((x, i) => x.url || `#${i}`)).size;
  const emails = done.reduce((n, x) => n + (x.kind === 'mail' ? Number(x.found) || 0 : 0), 0);
  const files = done.filter((x) => x.kind === 'file' && !x.failed).length;
  return [
    searches ? `${searches} ${searches === 1 ? 'search' : 'searches'}` : '',
    pages ? `${pages} ${pages === 1 ? 'page' : 'pages'} read` : '',
    emails ? `${emails} ${emails === 1 ? 'email' : 'emails'}` : '',
    files ? `${files} ${files === 1 ? 'file' : 'files'} read` : '',
  ].filter(Boolean).join(' · ');
}

/**
 * Where an answer's steps looked: 'web', 'mail' or 'both', or 'files' when
 * all it did was read the trip's own files (which do not count as either).
 */
export function stepsWhere(steps) {
  const list = (Array.isArray(steps) ? steps : []).filter((x) => x && x.kind !== 'file' && !x.file);
  if (!list.length && (Array.isArray(steps) ? steps : []).length) return 'files';
  const mail = list.some((x) => x.kind === 'mail' || x.mail);
  const web = list.some((x) => x.kind !== 'mail' && !x.mail);
  return mail && web ? 'both' : mail ? 'mail' : 'web';
}

/* --------------------------------------------------------------- context --- */

const DOW = ['Sun', 'Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat'];
const MON = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];

function dayName(iso) {
  const m = String(iso || '').match(/^(\d{4})-(\d{2})-(\d{2})$/);
  if (!m) return '';
  const d = new Date(Date.UTC(+m[1], +m[2] - 1, +m[3]));
  return `${DOW[d.getUTCDay()]} ${+m[3]} ${MON[+m[2] - 1]} ${m[1]}`;
}

function daysBetween(a, b) {
  const t = (iso) => Date.parse(`${iso}T00:00:00Z`);
  return Math.round((t(b) - t(a)) / 86400000);
}

// Postgres sends `time` as "09:00:00"; nobody reads the seconds.
const hm = (t) => (String(t || '').match(/^(\d{2}:\d{2})/) || [])[1] || '';

// The code rather than a symbol: "¥" is two currencies and "$" is a dozen,
// and the model should not have to guess which one a trip means.
function moneyOf(n, currency) {
  const v = Number(n);
  if (!Number.isFinite(v) || v <= 0) return '';
  return `${currency || 'SGD'} ${v.toLocaleString('en-US', { maximumFractionDigits: 2 })}`;
}

function zoned(timeZone, at) {
  let zone = timeZone || 'UTC';
  try { new Intl.DateTimeFormat('en-CA', { timeZone: zone }); } catch { zone = 'UTC'; }
  const p = Object.fromEntries(new Intl.DateTimeFormat('en-CA', {
    timeZone: zone, year: 'numeric', month: '2-digit', day: '2-digit', hour: '2-digit', minute: '2-digit', hourCycle: 'h23',
  }).formatToParts(at).map((x) => [x.type, x.value]));
  return { zone, date: `${p.year}-${p.month}-${p.day}`, time: `${p.hour}:${p.minute}` };
}

/*
 * The plain fields of an activity's `details` (a flight's terminal, a
 * hotel's check-in), one line, capped. Nested values are the app's own
 * machinery — a chosen train route, a cached photo set — and only cost tokens.
 */
function detailLine(details) {
  if (!details || typeof details !== 'object') return '';
  const bits = Object.entries(details)
    .filter(([k, v]) => !k.startsWith('_') && v !== '' && v !== null && ['string', 'number', 'boolean'].includes(typeof v))
    .map(([k, v]) => `${k.replace(/_/g, ' ')}: ${String(v).slice(0, 80)}`);
  return bits.join(', ').slice(0, 400);
}

const one = (s, n) => String(s || '').replace(/\s+/g, ' ').trim().slice(0, n);

/**
 * Everything the assistant knows about the trip, as one block of text.
 *
 * Built on the server from rows read with the asker's own session, so it is
 * exactly what they could open themselves, and a request cannot bring a trip
 * of its own. Emails are left out: names are enough to answer "who".
 */
export function tripContext({
  trip, activities = [], members = [], stopFiles = null, now = new Date(),
}) {
  const t = trip || {};
  const token = stopTokens(activities);
  const here = zoned(t.timezone, now);
  const start = t.start_date || '';
  const end = t.end_date || start;
  const length = start && end ? daysBetween(start, end) + 1 : 0;
  const lines = [];

  lines.push(`Trip: ${one(t.name, 120) || 'Untitled trip'}`);
  if (t.destination) lines.push(`Destination: ${one(t.destination, 160)}`);
  if (start) lines.push(`Dates: ${dayName(start)} to ${dayName(end)} (${length} day${length === 1 ? '' : 's'})`);
  let when = '';
  if (start && here.date < start) {
    const n = daysBetween(here.date, start);
    when = `${n} day${n === 1 ? '' : 's'} before the trip starts`;
  } else if (start && here.date <= end) when = `day ${daysBetween(start, here.date) + 1} of the trip`;
  else if (start) when = 'the trip is over';
  lines.push(`Now at the destination (${here.zone}): ${dayName(here.date)}, ${here.time}${when ? `, ${when}` : ''}.`);

  const spent = activities.reduce((sum, a) => sum + (Number(a.cost) || 0), 0);
  lines.push(`Currency: ${t.currency || 'SGD'}.${t.budget ? ` Budget: ${moneyOf(t.budget, t.currency)}.` : ' No budget set.'} Planned costs so far: ${moneyOf(spent, t.currency) || 'none'}.`);
  const names = members.map((m) => one(m.display_name, 40)).filter(Boolean);
  lines.push(`Travellers: ${members.length || 1}${names.length ? ` (${names.join(', ')})` : ''}.`);

  const sorted = [...activities].sort((a, b) => String(a.day).localeCompare(String(b.day))
    || (a.start_time ? 0 : 1) - (b.start_time ? 0 : 1)
    || String(a.start_time || '').localeCompare(String(b.start_time || ''))
    || (a.sort_order || 0) - (b.sort_order || 0));
  const byDay = new Map();
  sorted.forEach((a) => {
    if (!byDay.has(a.day)) byDay.set(a.day, []);
    byDay.get(a.day).push(a);
  });
  const dayList = [];
  if (start && length > 0 && length <= 120) {
    for (let i = 0; i < length; i += 1) {
      const d = new Date(Date.parse(`${start}T00:00:00Z`) + i * 86400000).toISOString().slice(0, 10);
      dayList.push(d);
    }
  }
  [...byDay.keys()].forEach((d) => { if (!dayList.includes(d)) dayList.push(d); });
  dayList.sort();

  lines.push('', 'Itinerary. Each stop: [token] time, title (type), place, cost, notes, attached files. "located" means the app has its position. An indented stop sits inside the stop above it (a shop inside its Ginza), and the itinerary folds it under that stop.');
  dayList.slice(0, 160).forEach((d) => {
    const n = start ? daysBetween(start, d) + 1 : 0;
    const label = n >= 1 && n <= length ? `Day ${n}, ${dayName(d)}` : `${dayName(d)} (outside the trip's dates)`;
    const day = byDay.get(d) || [];
    // Each group's stops straight after it, as the itinerary shows them.
    const kidsOf = new Map(groupDay(day).tops.filter((g) => g.kids.length).map((g) => [g.a, g.kids]));
    const held = new Set([...kidsOf.values()].flat());
    const acts = day.filter((a) => !held.has(a)).flatMap((a) => [a, ...(kidsOf.get(a) || [])]);
    lines.push(`${label}${acts.length ? '' : ': nothing planned'}`);
    acts.slice(0, 60).forEach((a) => {
      const time = a.start_time ? `${hm(a.start_time)}${a.end_time ? `–${hm(a.end_time)}` : ''}` : 'no time';
      const kind = [a.category, a.subtype].filter(Boolean).join('/');
      const bits = [
        `${held.has(a) ? '  ' : ''}- [${token(a)}] ${time}, ${one(a.title, 140)}${kind ? ` (${kind})` : ''}`,
        a.location ? one(a.location, 140) : '',
        moneyOf(a.cost, t.currency),
        Number.isFinite(Number(a.lat)) && a.lat !== null && Number.isFinite(Number(a.lng)) && a.lng !== null ? 'located' : '',
        a.booking_ref ? `booking ref on file` : '',
        detailLine(a.details),
        a.notes ? `notes: ${one(a.notes, 300)}` : '',
        // Its attached files, named, with the token change_files takes (lib/filesAsk.js).
        stopFiles && stopFiles.get(a.id) ? `files: ${stopFiles.get(a.id).slice(0, 8).join('; ')}` : '',
      ].filter(Boolean);
      lines.push(bits.join(' · '));
    });
  });

  // The packing list and the notes page follow it, with the tokens and line
  // numbers their tools take (lib/packingAsk.js, lib/notesAsk.js).
  return lines.join('\n').slice(0, 60000);
}

// "Tokyo, Japan" reads as "Tokyo" in a sentence.
const placeOf = (t) => one(String((t && t.destination) || '').split(',')[0], 30);

const phase = (t, today) => {
  if (!t.start_date || !today || today < t.start_date) return 'before';
  return t.end_date && today > t.end_date ? 'after' : 'during';
};

/** A handful of short questions that fit this trip, for the blank page. */
export function askSuggestions(trip, activities = [], today = '') {
  const t = trip || {};
  const where = placeOf(t);
  const month = t.start_date ? MON[Number(t.start_date.slice(5, 7)) - 1] : '';
  const when = phase(t, today);
  // Under way, the days already gone are not the ones to map: today if it
  // has stops, else the busiest of the days still to come.
  const ahead = when === 'during' ? activities.filter((a) => a.day >= today) : activities;
  const busiest = (() => {
    const count = new Map();
    ahead.forEach((a) => count.set(a.day, (count.get(a.day) || 0) + 1));
    let best = null;
    count.forEach((n, d) => { if (!best || n > best.n) best = { d, n }; });
    return best && t.start_date ? daysBetween(t.start_date, best.d) + 1 : 0;
  })();
  const mapToday = when === 'during' && ahead.some((a) => a.day === today);
  return [
    mapToday ? 'Map out today'
      : busiest > 0 ? `Map out day ${busiest}` : where ? `What to see in ${where}` : 'What to see there',
    where && month ? `Weather in ${where} in ${month}` : 'What the weather will be like',
    when === 'before' ? 'What to book ahead' : when === 'after' ? 'Sum up the trip' : 'Open late near us',
    'Any gaps or clashes?',
  ];
}

/**
 * The blank page's heading, one picked per visit. The same words every time
 * stop being read; a few that say the same thing keep it a question.
 */
export function askGreetings(trip, today = '') {
  const t = trip || {};
  const where = placeOf(t);
  const lines = ['Ask anything about the trip', 'What would you like to know?'];
  if (where) lines.push(`Ask anything about ${where}`, `What do you want to know about ${where}?`);
  const when = phase(t, today);
  if (where && when === 'before') lines.push(`Anything to check before ${where}?`);
  if (when === 'during') lines.push('What do you need today?');
  return lines;
}
