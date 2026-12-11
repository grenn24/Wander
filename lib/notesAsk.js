/*
 * The Assistant and the trip notes page (components/Notes.jsx): one text
 * everyone on the trip shares and edits, in Markdown (lib/notesMarkdown.js),
 * which the page shows formatted or as written. The model reads and writes
 * the Markdown itself, so its line numbers are the text's own lines.
 *
 * The model reads the notes line by line, numbered, and asks for changes with
 * change_notes: text added after a line or at the end, lines replaced or
 * removed by their numbers, or the whole page rewritten. The server checks
 * the numbers against the notes it read and keeps, with each change, the
 * exact lines it touches (cleanNotesCall), so the card shows what really
 * goes. The proposal carries a fingerprint of those notes (notesHash): on
 * Apply the page reads the notes again, and only if they are still the same
 * are the line numbers trusted (notesApply). Text added at the end needs no
 * line number, so it goes in either way.
 *
 * Pure, for the server and the page alike.
 */

export const MAX_NOTES_EDITS = 12;
// What the model is shown of the notes, and so what it can number.
const SHOWN_CHARS = 8000;
const SHOWN_LINES = 300;
const TEXT_MAX = 4000;
const REWRITE_MAX = 12000;
const clip = (v, n) => String(v == null ? '' : v).replace(/\s+/g, ' ').trim().slice(0, n);
const lift = (v, n) => String(v == null ? '' : v).replace(/\r\n?/g, '\n').replace(/^\n+|\s+$/g, '').slice(0, n);

/** A fingerprint of the notes: their length and an FNV-1a hash. */
export function notesHash(text) {
  const s = String(text == null ? '' : text);
  let h = 0x811c9dc5;
  for (let i = 0; i < s.length; i += 1) {
    h ^= s.charCodeAt(i);
    h = Math.imul(h, 0x01000193) >>> 0;
  }
  return `${s.length}:${h.toString(16).padStart(8, '0')}`;
}

const linesOf = (text) => String(text == null ? '' : text).split('\n');
const blank = (text) => !String(text == null ? '' : text).trim();

/** The lines the model is shown: from the top, as many as fit. */
export function notesView(text) {
  const lines = blank(text) ? [] : linesOf(text);
  let room = SHOWN_CHARS;
  let shown = 0;
  while (shown < lines.length && shown < SHOWN_LINES && room - lines[shown].length - 1 >= 0) {
    room -= lines[shown].length + 1;
    shown += 1;
  }
  return { lines, shown, whole: shown === lines.length };
}

/** The notes, for the trip context: every shown line with its number. */
export function notesContext(text) {
  const { lines, shown, whole } = notesView(text);
  if (!lines.length) return 'Trip notes page: empty.';
  const head = 'Trip notes page: Markdown everyone on the trip shares, shown line by line as "12| text" (the number and bar are not part of it).';
  const body = lines.slice(0, shown).map((l, i) => `${i + 1}| ${l}`);
  const rest = whole ? [] : [`(${lines.length - shown} more lines not shown: you can add text at the end, but not rewrite the page)`];
  return [head, ...body, ...rest].join('\n');
}

/*
 * What changing the notes page means, and which of the trip's three kinds of
 * note a note is, in the same words for the Assistant, the command bar's
 * editor (which decides where a request goes) and its notes writer.
 */
export const NOTES_RULE = 'Change the notes page by the line numbers shown: add text after a line or at the end, replace or remove lines, or rewrite the page when they ask to reorganise or tidy it. Keep what others wrote unless they ask otherwise. The page is Markdown, shown formatted: "# " and "## " headings, **bold**, "- " lists, "- [ ] " checklists ("- [x] " ticked) and [words](https://…) links. A checklist suits things to buy, book or do; a heading a day or a topic. No HTML, tables or images. Each line break is kept as a line break.';

export const NOTES_KINDS = '"Notes" can mean three things. The notes page is for the whole trip in words: a visa detail, a Wi-Fi password, a shortlist, who pays for what. The planning desk is for a note pinned to a day or with a picture. A stop\'s own notes are about that one stop. When unsure, a note about the whole trip goes on the notes page and one about a day on the desk.';

export const NOTES_TOOL = {
  type: 'function',
  name: 'change_notes',
  description: 'Change the trip notes page, the Markdown everyone on the trip shares: add text, replace or remove lines by their numbers, or rewrite the page. The app shows the traveller the changes and saves nothing until they approve.',
  strict: true,
  parameters: {
    type: 'object',
    additionalProperties: false,
    required: ['summary', 'edits'],
    properties: {
      summary: { type: 'string', description: 'One short sentence saying what changes in the notes.' },
      edits: {
        type: 'array',
        description: `Every change to the notes, at most ${MAX_NOTES_EDITS}, by the line numbers shown.`,
        items: {
          type: 'object',
          additionalProperties: false,
          required: ['action', 'line', 'to_line', 'text'],
          properties: {
            action: { type: 'string', enum: ['add', 'replace', 'remove', 'rewrite'] },
            line: {
              type: ['integer', 'null'],
              description: 'add: the line to put the text after, 0 for the very top, null for the end. replace and remove: the first line. rewrite: null.',
            },
            to_line: { type: ['integer', 'null'], description: 'replace and remove: the last line, null for just the one. Otherwise null.' },
            text: { type: ['string', 'null'], description: 'add, replace and rewrite: the new text, Markdown, one or more lines. remove: null.' },
          },
        },
      },
    },
  },
};

/**
 * What the model asked for, checked against the notes it was shown: line
 * numbers must be ones it saw, changes may not overlap, and the page can be
 * rewritten only when it was shown whole (and then nothing else changes).
 * Each replace and remove keeps the exact lines it takes out (`was`), and an
 * add the line it follows (`after`), for the card.
 */
export function cleanNotesCall(args, notes = '') {
  const { lines, shown, whole } = notesView(notes);
  const asked = Array.isArray(args && args.edits) ? args.edits.slice(0, MAX_NOTES_EDITS) : [];
  const summary = clip(args && args.summary, 300);
  const base = notesHash(notes);
  const skipped = [];
  const rewrite = asked.find((e) => e && e.action === 'rewrite');
  if (rewrite) {
    const text = lift(rewrite.text, REWRITE_MAX);
    if (!whole) skipped.push('The notes are too long to rewrite whole');
    else if (text && text !== lift(notes, REWRITE_MAX)) {
      return {
        type: 'notes', summary, base, edits: [{ action: 'rewrite', text, lines: lines.length }],
      };
    }
  }
  const out = [];
  const taken = []; // [first, last] line ranges already replaced or removed
  const inside = (n) => taken.some(([a, b]) => n >= a && n < b);
  const int = (v) => (Number.isInteger(v) ? v : null);
  for (const e of asked) {
    if (!e || e.action === 'rewrite') continue;
    if (e.action === 'add') {
      const text = lift(e.text, TEXT_MAX);
      if (!text) continue;
      const at = int(e.line);
      // Past the last shown line is the end, when the whole page was shown.
      const after = at === null || (whole && at >= lines.length) ? null : at;
      if (after !== null && (after < 0 || after > shown)) { skipped.push(`No line ${after} to add after`); continue; }
      out.push({
        action: 'add', after, text, ...(after ? { anchor: lines[after - 1] } : {}),
      });
      continue;
    }
    if (e.action !== 'replace' && e.action !== 'remove') continue;
    const first = int(e.line);
    const last = int(e.to_line) === null ? first : int(e.to_line);
    if (first === null || first < 1 || last < first || last > shown) { skipped.push(`No lines ${first}–${last}`); continue; }
    if (taken.some(([a, b]) => first <= b && last >= a)) { skipped.push(`Lines ${first}–${last} were already being changed`); continue; }
    const text = e.action === 'replace' ? lift(e.text, TEXT_MAX) : '';
    const was = lines.slice(first - 1, last).join('\n');
    if (e.action === 'replace' && text === was) continue;
    taken.push([first, last]);
    out.push({
      action: text || e.action === 'remove' ? e.action : 'remove', from: first, to: last, was, ...(text ? { text } : {}),
    });
  }
  // An add inside a range being replaced would land in the middle of it.
  const edits = out.filter((e) => e.action !== 'add' || e.after === null || !inside(e.after));
  if (edits.length < out.length) skipped.push('Text to add inside lines being changed');
  return {
    type: 'notes', summary, base, edits, ...(skipped.length ? { skipped } : {}),
  };
}

/** The notes with the edits made, by the line numbers of the text they were made for. */
export function notesWith(text, edits) {
  const list = edits || [];
  const rewrite = list.find((e) => e.action === 'rewrite');
  if (rewrite) return rewrite.text;
  let lines = blank(text) ? [] : linesOf(text);
  // Bottom up, so each edit's numbers still point at its own lines; the
  // end first of all, and an add after line n before a change starting there.
  // Two adds at one place keep their order: the later goes in first, so the
  // earlier lands above it; at the end each simply follows the one before.
  const pos = (e) => (e.action === 'add' ? (e.after === null ? Infinity : e.after + 0.5) : e.from);
  const order = list.map((e, i) => [e, i]).sort(([a, i], [b, j]) => pos(b) - pos(a)
    || (pos(a) === Infinity ? i - j : j - i)).map(([e]) => e);
  for (const e of order) {
    const added = e.text ? linesOf(e.text) : [];
    if (e.action === 'add' && e.after === null) {
      // A blank line between what was there and what is added, as sections are.
      const gap = lines.length && lines[lines.length - 1].trim() && added.length ? [''] : [];
      lines = [...lines, ...gap, ...added];
    } else if (e.action === 'add') {
      lines.splice(e.after, 0, ...added);
    } else if (e.action === 'replace' || e.action === 'remove') {
      lines.splice(e.from - 1, e.to - e.from + 1, ...added);
    }
  }
  return lines.join('\n');
}

/**
 * The notes after applying a proposal to them as they are now (`live`, read
 * just before): every edit if the notes are still the ones it was made for,
 * else only the text added at the end, the rest left out (`skipped`).
 */
export function notesApply(proposal, live = '') {
  const edits = (proposal && Array.isArray(proposal.edits) ? proposal.edits : []);
  const usable = notesHash(live) === (proposal && proposal.base) ? edits
    : edits.filter((e) => e.action === 'add' && e.after === null);
  return {
    text: usable.length ? notesWith(live, usable) : String(live || ''),
    done: usable.length,
    skipped: edits.length - usable.length,
  };
}

/** How a change reads on the card, before its text. */
export function describeNotesEdit(e) {
  const first = (t) => clip(String(t || '').split('\n').find((l) => l.trim()) || '', 60);
  if (e.action === 'rewrite') return 'Rewrite the notes';
  if (e.action === 'remove') return e.from === e.to ? `Remove line ${e.from}` : `Remove lines ${e.from}–${e.to}`;
  if (e.action === 'replace') return e.from === e.to ? `Change line ${e.from}` : `Change lines ${e.from}–${e.to}`;
  if (e.after === null) return 'Add at the end';
  if (e.after === 0) return 'Add at the top';
  return `Add after “${first(e.anchor)}”`;
}
