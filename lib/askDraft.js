/*
 * Something the Assistant wrote for the traveller to send: an email to a
 * hotel, a message to a host, a review. It arrives in its answer as a fenced
 * block in the language "email" or "draft", header lines first, then a blank
 * line, then the words:
 *
 *   ```email
 *   To: stay@example.com
 *   Subject: Extending our stay
 *
 *   Hi team, …
 *   ```
 *
 * Text rather than JSON, unlike a map: it is read while it is still being
 * written, and half a JSON string is nothing to show anyone.
 *
 * The page draws it as an editor (components/AskDraft.jsx), and what is typed
 * there is written back into the answer itself (`withDraft`). So the answer is
 * the one copy: it is what the chat saves, what "Copy answer" copies, and what
 * the model reads on the next turn when asked to make the email shorter.
 *
 * Pure, so the page, the store, the routes and the tests share it.
 */
import { isCitation, stripCiteTags } from './tripAsk.js';

/* ------------------------------------------------------------- reading --- */

const HEADERS = { email: ['to', 'cc', 'bcc', 'subject'], draft: ['title'] };
// "Subject: x", "**Subject:** x" and "**Subject: x**" alike.
const HEADER = /^\s*(?:\*\*|__)?\s*(to|cc|bcc|from|subject|title)\s*:\s*(.*)$/i;
const LANG = { email: 'email', mail: 'email', draft: 'draft', message: 'draft' };
// A model that forgets the language still opens an email with its subject.
const UNNAMED = new Set(['', 'text', 'txt', 'plain', 'plaintext', 'markdown', 'md']);

const headerOf = (line) => {
  const m = String(line || '').match(HEADER);
  return m ? { name: m[1].toLowerCase(), value: m[2] } : null;
};

/** Whether its opening lines name a subject, which only an email has. */
function hasSubject(text) {
  for (const l of String(text || '').replace(/^\s*\n/, '').split('\n')) {
    const h = headerOf(l);
    if (!h) return false;
    if (h.name === 'subject') return true;
  }
  return false;
}

/** What a fenced block is, by its language and its words: 'email', 'draft', or '' when it is neither. */
export function draftKind(lang, text) {
  const l = String(lang || '').toLowerCase();
  if (LANG[l] === 'email') return 'email';
  if (LANG[l] === 'draft' || UNNAMED.has(l)) return hasSubject(text) ? 'email' : LANG[l] || '';
  return '';
}

// A header is one plain line: no bold, and a linked address is the address.
const headerText = (v) => String(v || '')
  .replace(/\*\*|__/g, '')
  .replace(/\[([^\]]*)\]\([^)]*\)/g, '$1')
  .replace(/^\s*<([^<>]*)>\s*$/, '$1')
  .replace(/\s+/g, ' ')
  .trim()
  .slice(0, 500);

// Links that only mean something in the app or to the reader of the answer: a
// stop's reads as its title, and a cited source goes.
const bodyText = (v) => String(v || '')
  .replace(/\[([^\]]*)\]\(#stop-[^)]*\)/g, '$1')
  .replace(/[ \t]*(\()?\[([^\]]+)\]\((https?:[^\s)]+)\)(\))?/g, (all, open, text, url, close) => (
    isCitation(text, url) && !!open === !!close ? '' : all));

// "Sub", on its way to being "Subject:".
const partHeader = (line, names) => {
  const t = line.replace(/^\s*(?:\*\*|__)?\s*/, '').toLowerCase();
  return names.some((n) => `${n}:`.startsWith(t));
};

/**
 * A block's text as its parts: `{ kind, to, cc, bcc, subject, title, body }`,
 * the body in Markdown. `writing`: more is on its way, so a last line that
 * could still turn into a header is held back rather than shown as the body.
 */
export function parseDraft(text, kind = 'email', { writing = false } = {}) {
  const names = HEADERS[kind] || HEADERS.email;
  const lines = String(text || '').replace(/\r\n?/g, '\n').split('\n');
  const out = { kind, ...Object.fromEntries(names.map((n) => [n, ''])), body: '' };
  let i = 0;
  let ended = false;
  for (; i < lines.length; i += 1) {
    if (!lines[i].trim()) { i += 1; ended = true; break; }
    const h = headerOf(lines[i]);
    // "From" is them: the mail app fills it in.
    if (!h || !(names.includes(h.name) || (kind === 'email' && h.name === 'from'))) break;
    if (names.includes(h.name) && !out[h.name]) out[h.name] = headerText(h.value);
  }
  const rest = lines.slice(i);
  if (writing && !ended && rest.length === 1 && partHeader(rest[0], names)) return out;
  out.body = bodyText(rest.join('\n')).replace(/^(?:[ \t]*\n)+/, '').trimEnd();
  return out;
}

/** The parts as a block's text again. */
export function draftText(draft) {
  const kind = draft && draft.kind === 'draft' ? 'draft' : 'email';
  const head = HEADERS[kind]
    .map((n) => [n, headerText(draft && draft[n])])
    .filter(([, v]) => v)
    .map(([n, v]) => `${n[0].toUpperCase()}${n.slice(1)}: ${v}`);
  const body = String((draft && draft.body) || '').replace(/^\n+/, '').trimEnd();
  // A body that opens like a header needs the blank line that ends the headers.
  return [...head, ...(head.length || headerOf(body.split('\n')[0]) ? [''] : []), body].join('\n');
}

// A fence longer than any the text has inside it.
function fenced(kind, text) {
  const longest = Math.max(2, ...[...text.matchAll(/^[ \t>]*(`{3,})/gm)].map((m) => m[1].length));
  const fence = '`'.repeat(longest + 1);
  return `${fence}${kind}\n${text}\n${fence}`;
}

/* ------------------------------------------------ finding and replacing --- */

// A fence opening, alone or in a list item or quote.
const OPEN = /^((?:[ \t]*(?:>|(?:[-*+]|\d{1,9}[.)])(?=[ \t])))*[ \t]*)(`{3,}|~{3,})[ \t]*([^\s`]*)[^`]*$/;

/**
 * Every draft in an answer, in order: `{ start, end, line, prefix, kind, text }`.
 * `start` and `end` are offsets of its whole lines, `line` the line it opens
 * on (from 1, as Markdown's own positions count), `prefix` what stands before
 * the fence. Other fenced blocks are stepped over, so one quoted inside
 * another is not taken for a draft.
 */
export function draftBlocks(content) {
  const src = String(content || '');
  const out = [];
  let open = null;
  let at = 0;
  const close = (end) => {
    const text = open.lines.join('\n');
    const kind = draftKind(open.lang, text);
    if (kind) out.push({ start: open.start, end, line: open.line, prefix: open.prefix, kind, text });
    open = null;
  };
  src.split('\n').forEach((line, i) => {
    const end = at + line.length;
    if (open) {
      const quotes = (open.prefix.match(/>/g) || []).length;
      const quoted = line.match(new RegExp(`^(?:[ \\t]*>){${quotes}} ?`));
      // A quote that stops takes its unfinished block with it.
      if (quotes && !quoted) close(at - 1);
      else {
        const inner = quotes ? line.slice(quoted[0].length)
          : line.replace(new RegExp(`^[ \\t]{0,${open.prefix.length}}`), '');
        const shut = inner.match(/^[ \t]*(`{3,}|~{3,})[ \t]*$/);
        if (shut && shut[1][0] === open.fence[0] && shut[1].length >= open.fence.length) close(end);
        else open.lines.push(inner);
        at = end + 1;
        return;
      }
    }
    const m = line.match(OPEN);
    if (m) open = { start: at, line: i + 1, prefix: m[1], fence: m[2], lang: m[3], lines: [] };
    at = end + 1;
  });
  if (open) close(src.length);
  return out;
}

/** The answer with its `n`th draft replaced by the parts given. */
export function withDraft(content, n, draft) {
  const src = readyDrafts(content);
  const block = draftBlocks(src)[n];
  if (!block) return String(content || '');
  // Its other lines stand under the first: a list's marker becomes its indent.
  const under = block.prefix.replace(/[^>\s]/g, ' ');
  const text = fenced(draft.kind || block.kind, draftText({ kind: block.kind, ...draft })).split('\n')
    .map((l, i) => (i ? `${under}${l}`.trimEnd() : `${block.prefix}${l}`)).join('\n');
  return `${src.slice(0, block.start)}${text}${src.slice(block.end)}`;
}

/** The answer with each draft put through `fn(draft)`: for copying it, and for the reply it suggests. */
export function replaceDrafts(content, fn) {
  const src = readyDrafts(content);
  let out = '';
  let from = 0;
  draftBlocks(src).forEach((b) => {
    out += `${src.slice(from, b.start)}${fn(parseDraft(b.text, b.kind))}`;
    from = b.end;
  });
  return out + src.slice(from);
}

/** The answer as words to paste elsewhere: a draft is its text, not a code block. */
export const copiedAnswer = (content) => replaceDrafts(content, draftText);

/* ------------------------------------------------- an email in the prose --- */

/*
 * Chats from before drafts had a block of their own, and answers that forget
 * it, write the email straight into the prose: a bold "Subject:", a greeting,
 * a few paragraphs, a sign-off. Those become a block too, when all three are
 * there and the answer offers it to be sent. An email it only quotes ("The
 * hotel wrote:") is not theirs to edit, and stays words.
 */
const GREETING = /^(?:hi|hello|hey|dear|greetings|good (?:morning|afternoon|evening|day)|to whom)\b.{0,80}$/i;
const SIGN_OFF = /^(?:(?:with )?(?:kind|kindest|best|warm|warmest|many) (?:regards|wishes|thanks)|regards|best|thanks|thank you|thanks (?:again|so much|in advance|and regards)|thank you (?:again|so much|very much|in advance|and (?:kind |best )?regards)|sincerely|yours (?:sincerely|faithfully|truly)|sincerely yours|respectfully|cheers)\s*[,.!]?$/i;
const OFFERED = /\b(?:send|draft|write|copy|paste|e-?mail (?:to|them|for|you)|something like|ready to)\b/i;
const RULE = /^ {0,3}(?:-{3,}|\*{3,}|_{3,})\s*$/;
// What a letter does not have in it, so what is being read is not one.
const NOT_LETTER = /^\s*(?:#{1,6}\s|`{3,}|~{3,}|>|\|)/;
const bare = (l) => l.replace(/\*\*|__/g, '').trim();
const nameLine = (l) => l.trim().length <= 60 && !/[.?!:;]$/.test(l.trim()) && !/^\s*(?:[-*+]|\d+[.)])\s|^\s*[#>|`]/.test(l);

/** Where the email opening at line `i` ends (exclusive), or 0 when it is not one. */
function letterEnd(lines, i) {
  let j = i;
  while (j < lines.length && !lines[j].trim()) j += 1;
  if (j >= lines.length || !GREETING.test(bare(lines[j]))) return 0;
  let said = false;
  for (let k = j + 1; k < lines.length; k += 1) {
    const line = lines[k];
    if (RULE.test(line)) return said ? k : 0;
    if (NOT_LETTER.test(line)) return 0;
    if (said && !lines[k - 1].trim() && SIGN_OFF.test(bare(line))) {
      const para = (from) => {
        let e = from;
        while (e < lines.length && lines[e].trim()) e += 1;
        return e;
      };
      const end = para(k);
      if (end > k + 1) return end - k <= 6 ? end : 0;
      // The name can stand a line below its "Kind regards,".
      let n = end;
      while (n < lines.length && !lines[n].trim()) n += 1;
      const last = para(n);
      return last > n && last - n <= 4 && lines.slice(n, last).every(nameLine) ? last : end;
    }
    if (line.trim()) said = true;
  }
  return 0;
}

function proseEmails(content) {
  if (!/subject\s*:/i.test(content) || draftBlocks(content).length) return content;
  const lines = content.split('\n');
  const out = [];
  let fence = '';
  for (let i = 0; i < lines.length; i += 1) {
    const f = lines[i].match(/^\s*(`{3,}|~{3,})/);
    if (f && (!fence || f[1].startsWith(fence))) fence = fence ? '' : f[1];
    const first = !fence && headerOf(lines[i]);
    if (!first || !['to', 'cc', 'subject'].includes(first.name)) { out.push(lines[i]); continue; }
    // Its headers, together or a blank line apart.
    const heads = [];
    let j = i;
    while (j < lines.length) {
      const h = headerOf(lines[j]);
      if (h && HEADERS.email.includes(h.name)) heads.push(lines[j]);
      else if (lines[j].trim()) break;
      j += 1;
    }
    // "Here is a draft:", over the email or over a rule above it.
    let before = out.length - 1;
    let ruled = false;
    while (before >= 0 && (!out[before].trim() || RULE.test(out[before]))) {
      ruled = ruled || !!out[before].trim();
      before -= 1;
    }
    const offered = before < 0 || OFFERED.test(out[before]);
    const end = offered && heads.some((h) => headerOf(h).name === 'subject') ? letterEnd(lines, j) : 0;
    if (!end) { out.push(lines[i]); continue; }
    const draft = parseDraft([...heads, '', ...lines.slice(j, end)].join('\n'), 'email');
    // The card has a frame of its own: rules drawn round the email go.
    out.length = before + 1;
    if (out.length) out.push('');
    out.push(fenced('email', draftText(draft)), '');
    i = end - 1;
    let next = end;
    while (next < lines.length && !lines[next].trim()) next += 1;
    if (ruled && next < lines.length && RULE.test(lines[next])) i = next;
  }
  return out.join('\n');
}

/**
 * A finished answer as the page draws it: raw citation tags gone (see
 * stripCiteTags), and an email written into the prose in a block of its own.
 */
export function readyDrafts(content) {
  return proseEmails(stripCiteTags(content));
}

/* ---------------------------------------------------------- mail links --- */

const ADDRESS = /[^\s<>,;:"'()[\]]+@[^\s<>,;:"'()[\]]+\.[^\s<>,;:"'()[\].]+/g;
/** The addresses in a To or Cc line, without the names beside them. */
export const addressesIn = (v) => [...new Set(String(v || '').match(ADDRESS) || [])];

// Past this Gmail answers with an error page instead of a message.
const GMAIL_MAX = 7500;
// Windows opens nothing at all, and says nothing, for a longer mailto link.
export const MAILTO_MAX = { windows: 2000, other: 12000 };

/**
 * Links that open an email, filled in, in Gmail and in the device's own mail
 * app: `{ gmail, mailto }`, each `{ href, cut }`. `text` is the body as plain
 * text, all a link can carry; too long for one it is left out, and `cut` says
 * so, for the page to copy it instead.
 */
export function mailLinks(draft, text, { windows = false } = {}) {
  const enc = encodeURIComponent;
  const list = (v) => addressesIn(v).map((a) => enc(a).replace(/%40/g, '@')).join(',');
  const query = (pairs) => pairs.filter(([, v]) => v).map(([k, v]) => `${k}=${v}`).join('&');
  const fit = (make, max) => {
    const whole = make(text);
    return whole.length <= max ? { href: whole, cut: false } : { href: make(''), cut: true };
  };
  const { to, cc, bcc, subject } = draft || {};
  return {
    gmail: fit((body) => `https://mail.google.com/mail/?${query([
      ['view', 'cm'], ['fs', '1'], ['to', list(to)], ['cc', list(cc)], ['bcc', list(bcc)],
      ['su', enc(subject || '')], ['body', enc(body)],
    ])}`, GMAIL_MAX),
    mailto: fit((body) => {
      const q = query([
        ['cc', list(cc)], ['bcc', list(bcc)], ['subject', enc(subject || '')],
        ['body', enc(body.replace(/\n/g, '\r\n'))],
      ]);
      return `mailto:${list(to)}${q ? `?${q}` : ''}`;
    }, windows ? MAILTO_MAX.windows : MAILTO_MAX.other),
  };
}
