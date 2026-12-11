/*
 * The trip notes page (components/Notes.jsx) is Markdown: one text in
 * trips.notes that everyone on the trip shares. It is edited two ways, as
 * formatted text (components/NotesEditor.jsx, Tiptap) or as the Markdown
 * itself, and shown formatted in print, the briefing email and the offline
 * reader. This file is the one reading of it all of those share.
 *
 * GitHub's flavour (task lists, tables, strikethrough, bare links), with two
 * changes. A single line break is a line break, not a space: the notes were
 * plain text before they were Markdown, and "Wi-Fi: abc" over "Password: 123"
 * must stay on two lines. And "- [ ]" with nothing after it is an empty
 * checkbox, as it is while someone is still typing it.
 *
 * The formatted editor works on a Tiptap document, so the text goes in
 * (notesDoc) and comes back out (docNotes) through Markdown's syntax tree.
 * Nothing is lost on the way: what the editor has no form for (a table, an
 * image, HTML, a footnote) travels through it untouched, as the Markdown it
 * was written in (notesRaw / notesRawInline). Writing it back can change how
 * something is spelled ("* item" becomes "- item", a blank line goes in
 * before a list), never what it says.
 *
 * Pure, for the server, the page and the tests alike.
 */
import { fromMarkdown } from 'mdast-util-from-markdown';
import { toMarkdown, defaultHandlers } from 'mdast-util-to-markdown';
import { gfmFromMarkdown, gfmToMarkdown } from 'mdast-util-gfm';
import { gfm } from 'micromark-extension-gfm';

/** Links the notes may open: the web, mail and phone numbers. */
export function safeHref(url) {
  const s = String(url == null ? '' : url).trim();
  return /^(https?:|mailto:|tel:)/i.test(s) ? s : '';
}

/* ----------------------------------------------------------- reading --- */

const EMPTY_TICK = /^\[([ xX])\]\s*$/;

// Each line break inside a paragraph becomes a break node, so every reader
// shows it as one and the editor gets a hard break for it; and an item that
// is only "[ ]" or "[x]" is an empty checkbox, unless its bracket was escaped.
function tidy(node, src) {
  if (!Array.isArray(node.children)) return;
  const out = [];
  for (const child of node.children) {
    if (child.type === 'text' && child.value.includes('\n')) {
      child.value.split('\n').forEach((part, i) => {
        if (i) out.push({ type: 'break' });
        if (part) out.push({ type: 'text', value: part });
      });
      continue;
    }
    if (child.type === 'listItem' && child.checked == null && child.children.length) {
      const first = child.children[0];
      const words = first.type === 'paragraph' && first.children.length === 1 && first.children[0].type === 'text'
        ? first.children[0] : null;
      const start = words && words.position ? words.position.start.offset : null;
      const tick = words && (start == null || src[start] === '[') ? words.value.match(EMPTY_TICK) : null;
      if (tick) {
        child.checked = tick[1] !== ' ';
        child.children = child.children.slice(1);
      }
    }
    tidy(child, src);
    out.push(child);
  }
  node.children = out;
}

// A line typed straight under a list item or a quote, not indented to it,
// is its own paragraph after the list or quote. Markdown would run it on
// into the item ("lazy continuation"), so "- [x] Rail pass" over "Wi-Fi:
// abc" would tick off the Wi-Fi too; written as plain text, it is a new
// line. Only where a line of the item's text starts short of the item (or
// without the quote's ">"), and the paragraph is the item's last block; a
// line that ends inside bold or a link is left as Markdown reads it. What
// is written back always indents an item's lines, so it reads back the same.
const ITEM_HEAD = /^[ \t]*(?:[-*+]|\d{1,9}[.)])([ \t]*)/;

function columns(text) {
  let col = 0;
  for (const ch of text) col = ch === '\t' ? col + 4 - (col % 4) : col + 1;
  return col;
}

function sourceLines(src) {
  const starts = [0];
  for (let i = 0; i < src.length; i += 1) if (src[i] === '\n') starts.push(i + 1);
  const line = (n) => {
    const from = starts[n - 1];
    const to = n < starts.length ? starts[n] - 1 : src.length;
    return src.slice(from, to).replace(/\r$/, '');
  };
  const end = (n) => ({ line: n, column: line(n).length + 1, offset: starts[n - 1] + line(n).length });
  const start = (n) => {
    const lead = line(n).match(/^[ \t]*/)[0].length;
    return { line: n, column: lead + 1, offset: starts[n - 1] + lead };
  };
  // The line an offset is on (a checkbox's marker can leave its text's
  // position on the line before).
  const lineOf = (offset) => {
    let lo = 0;
    let hi = starts.length - 1;
    while (lo < hi) {
      const mid = (lo + hi + 1) >> 1;
      if (starts[mid] <= offset) lo = mid; else hi = mid - 1;
    }
    return lo + 1;
  };
  return { line, start, end, lineOf };
}

// The first line of `para` from `from` on that `lazy` says does not belong,
// and the paragraph split before it: [kept, rest], or null.
function splitLazy(para, from, lazy, lines) {
  const last = para.position && para.position.end.line;
  if (!last) return null;
  let at = 0;
  for (let n = from; n <= last && !at; n += 1) if (lazy(lines.line(n))) at = n;
  if (!at) return null;
  if (at === para.position.start.line) return [null, para];
  const kept = [];
  const rest = [];
  for (const child of para.children) {
    const pos = child.position;
    if (!pos) return null;
    const from = lines.lineOf(pos.start.offset);
    if (rest.length || from >= at) { rest.push(child); continue; }
    if (pos.end.line < at) { kept.push(child); continue; }
    if (child.type === 'break' && pos.end.line === at) continue;
    // The line ends inside bold, a link or code: not split there.
    if (child.type !== 'text') return null;
    const parts = child.value.split('\n');
    if (parts.length - 1 !== pos.end.line - from) return null;
    const cut = at - from;
    const before = parts.slice(0, cut).join('\n');
    const after = parts.slice(cut).join('\n');
    if (before) kept.push({ type: 'text', value: before, position: { start: pos.start, end: lines.end(at - 1) } });
    if (after) rest.push({ type: 'text', value: after, position: { start: lines.start(at), end: pos.end } });
  }
  if (!rest.length) return null;
  return [
    kept.length ? { ...para, children: kept, position: { start: para.position.start, end: lines.end(at - 1) } } : null,
    { type: 'paragraph', children: rest, position: { start: lines.start(at), end: para.position.end } },
  ];
}

const endAt = (node, end) => ({ ...node, position: node.position && { start: node.position.start, end } });

// A list, cut where an item's text stops belonging to it: lists and the
// paragraphs between them.
function unlazyList(list, lines) {
  const out = [];
  let items = [];
  let split = false;
  let index = list.start == null ? null : list.start;
  const flush = () => {
    if (!items.length) return;
    const first = items[0].position && items[0].position.start;
    const end = items.at(-1).position && items.at(-1).position.end;
    out.push({ ...list, start: index, children: items, position: first && end ? { start: first, end } : list.position });
    if (index != null) index += items.length;
    items = [];
  };
  for (const item of list.children) {
    const para = item.children.at(-1);
    const first = item.position && lines.line(item.position.start.line);
    const at = item.position && item.position.start.column - 1;
    const head = first && first.slice(at).match(ITEM_HEAD);
    if (!head || !para || para.type !== 'paragraph' || !para.position) { items.push(item); continue; }
    // Where the item's text starts: after its marker and the spaces after
    // it, or one column after the marker when those are many or nothing follows.
    const marker = columns(first.slice(0, at + head[0].length - head[1].length));
    const gap = columns(first.slice(0, at + head[0].length)) - marker;
    const inside = marker + (gap >= 1 && gap <= 4 && first.slice(at + head[0].length).trim() ? gap : 1);
    const own = para.position.start.line === item.position.start.line;
    const lazy = (line) => /\S/.test(line) && columns(line.match(/^[ \t]*/)[0]) < inside;
    const cut = splitLazy(para, own ? para.position.start.line + 1 : para.position.start.line, lazy, lines);
    if (!cut) { items.push(item); continue; }
    const [kept, rest] = cut;
    const children = kept ? [...item.children.slice(0, -1), kept] : item.children.slice(0, -1);
    const end = (kept || children.at(-1) || item).position.end;
    items.push(endAt({ ...item, children }, end));
    flush();
    out.push(rest);
    split = true;
  }
  if (!split) return [list];
  flush();
  return out;
}

const QUOTE_MARKS = /^[ ]{0,3}>[ ]?/;
function quoteDepth(line) {
  let depth = 0;
  let rest = line;
  for (let m = rest.match(QUOTE_MARKS); m; m = rest.match(QUOTE_MARKS)) { depth += 1; rest = rest.slice(m[0].length); }
  return depth;
}

function unlazy(node, lines, quotes = 0, inList = false) {
  if (!Array.isArray(node.children)) return;
  for (const child of node.children) {
    if (child.type === 'blockquote') unlazy(child, lines, quotes + 1, inList);
    else if (child.type === 'list' || child.type === 'listItem') unlazy(child, lines, quotes, true);
    else unlazy(child, lines, quotes, inList);
  }
  const out = [];
  for (const child of node.children) {
    if (child.type === 'list' && !quotes) { out.push(...unlazyList(child, lines)); continue; }
    const para = child.type === 'blockquote' && !inList ? child.children.at(-1) : null;
    if (para && para.type === 'paragraph' && para.position) {
      const lazy = (line) => /\S/.test(line) && quoteDepth(line) < quotes + 1;
      const split = splitLazy(para, para.position.start.line, lazy, lines);
      if (split) {
        const [kept, rest] = split;
        const children = kept ? [...child.children.slice(0, -1), kept] : child.children.slice(0, -1);
        if (children.length) out.push(endAt({ ...child, children }, children.at(-1).position.end));
        out.push(rest);
        continue;
      }
    }
    out.push(child);
  }
  node.children = out;
}

/** The notes as Markdown's syntax tree (mdast), line breaks kept. */
export function parseNotes(text) {
  const src = String(text == null ? '' : text);
  const tree = fromMarkdown(src, {
    extensions: [gfm()],
    mdastExtensions: [gfmFromMarkdown()],
  });
  unlazy(tree, sourceLines(src));
  tidy(tree, src);
  return tree;
}

/** The tree with nothing but what a reader draws: for the offline copy. */
export function notesTree(text) {
  if (!String(text == null ? '' : text).trim()) return null;
  return JSON.parse(JSON.stringify(parseNotes(text), (k, v) => (k === 'position' ? undefined : v)));
}

/* ----------------------------------------------------------- writing --- */

// A break in a paragraph is written as the line break it was read from, not
// as Markdown's "\" at the end of a line. Where a line cannot end (a heading,
// a table cell), the library's own answer stands: a space.
function hardBreak(node, parent, state, info) {
  const out = defaultHandlers.break(node, parent, state, info);
  return out === '\\\n' ? '\n' : out;
}

/*
 * The library escapes every character that could ever mean something, so
 * "B&B" would come back "B\&B" and "2 * 3" as "2 \* 3". Where a character
 * cannot mean anything there, the backslash goes:
 * - "&" that starts no character reference ("&amp;", "&#123;");
 * - "*" and "_" with a space on both sides, and "_" inside a word, which
 *   can open or close nothing;
 * - ":", escaped only to stop "http://" becoming a link, which it does anyway;
 * - "[" in notes without link definitions, closed in the same text and not
 *   followed by "(" or "[" or ":", nor first in its text, where "[ ]" would
 *   be a checkbox: with nothing to refer to, it can only be a bracket.
 * State carries whether the notes being written have definitions.
 */
function text(node, parent, state, info) {
  const out = defaultHandlers.text(node, parent, state, info);
  const plainBrackets = !state.options.notesDefinitions;
  // Escapes are read in pairs from the left, so "\\" (a backslash) is never split.
  return out.replace(/\\([\s\S])/g, (m, ch, at, whole) => {
    const rest = whole.slice(at + 2);
    if (ch === '&') return /^#?[a-z0-9]+;/i.test(rest) ? m : ch;
    if (ch === '*' || ch === '_') {
      // Not beside the text's first or last character, which the library may
      // still write as a character reference when bold or italic is next to it.
      if (at < 2 || rest.length < 2) return m;
      if (/[ \t]/.test(whole[at - 1]) && /^[ \t]/.test(rest)) return ch;
      // Inside a word, "_" can open or close nothing: snake_case.
      if (ch === '_' && /[\p{L}\p{N}]/u.test(whole[at - 1]) && /^[\p{L}\p{N}]/u.test(rest)) return ch;
      return m;
    }
    // A bare web address is a link whether its colon is escaped or not.
    if (ch === ':') return ch;
    if (ch === '[' && plainBrackets && at > 0) {
      const close = rest.match(/^[^[\]\\]*\]([\s\S]?)/);
      const next = close ? close[1] || (info.after || '').charAt(0) : '(';
      return /[([:]/.test(next) ? m : ch;
    }
    return m;
  });
}

const WRITE = {
  bullet: '-',
  bulletOther: '*',
  emphasis: '*',
  strong: '*',
  fence: '`',
  fences: true,
  rule: '-',
  listItemIndent: 'one',
  resourceLink: true,
  extensions: [gfmToMarkdown()],
  // What was kept as written stands apart from what is next to it, as a table
  // or HTML has to: in a tight list item it would otherwise run on from the line above.
  // And in a list item, anything but a list under its first line gets a blank
  // line before it: a quote straight under a line of an item can be read as
  // part of that line.
  // A list under it needs one too if it could not interrupt a line: one
  // numbered from other than 1, or one whose first item is empty.
  join: [
    (left, right, parent) => {
      if (!parent || parent.type !== 'listItem') return undefined;
      if (right.type !== 'list') return 1;
      const first = right.children[0];
      const empty = !first || !first.children.length
        || (first.children[0].type === 'paragraph' && !first.children[0].children.length);
      return (right.ordered && (right.start ?? 1) !== 1) || empty ? 1 : undefined;
    },
    (left, right) => (left.type === 'notesRaw' || right.type === 'notesRaw' ? 1 : undefined),
  ],
  // Markdown the editor kept as written goes back as written. Not as "html":
  // the library puts a space for a line break before that, lest HTML start a block.
  handlers: { break: hardBreak, text, notesRaw: (node) => node.value },
};

const DEFINITION = /^ {0,3}\[[^\]]+\]:/m;

/** Markdown for a syntax tree (or one node of one), as the notes write it. */
// A checkbox with nothing after it on its line is read as an item that does
// not start with a paragraph, which Markdown would write without its "[ ]":
// it gets an empty first line to tick.
function emptyTicks(node) {
  if (!Array.isArray(node.children)) return node;
  const children = node.children.map(emptyTicks);
  if (node.type === 'listItem' && typeof node.checked === 'boolean' && children[0]?.type !== 'paragraph') {
    children.unshift({ type: 'paragraph', children: [] });
  }
  return { ...node, children };
}

export function writeNotes(tree, { definitions = true } = {}) {
  return toMarkdown(emptyTicks(tree), { ...WRITE, notesDefinitions: definitions })
    // An empty checkbox is just its brackets (see tidy).
    .replace(/^((?:[ \t]*(?:[-*+>]|\d+[.)]))*?[ \t]*(?:[-*+]|\d+[.)]) \[[ xX]\])(?:[ \t]|&#x20;)+$/gm, '$1')
    .replace(/\n+$/, '');
}

/* ------------------------------------- Markdown to the editor and back --- */

// What the editor cannot edit is kept as it was written: the text itself when
// it stands alone (a whole block at the top, or something on one line), else
// written out again, which Markdown containers indent for themselves.
function source(node, src, alone) {
  const p = node.position;
  if (p && p.start && p.end && Number.isInteger(p.start.offset) && Number.isInteger(p.end.offset)) {
    const slice = src.slice(p.start.offset, p.end.offset);
    if (alone || !slice.includes('\n')) return slice;
  }
  return writeNotes(node);
}

const para = (content) => (content.length ? { type: 'paragraph', content } : { type: 'paragraph' });

function inline(nodes, src, marks = []) {
  const out = [];
  const withMarks = (extra) => [...marks, ...extra];
  for (const n of nodes || []) {
    if (n.type === 'text') {
      if (n.value) out.push({ type: 'text', text: n.value, ...(marks.length ? { marks } : {}) });
    } else if (n.type === 'break') {
      out.push({ type: 'hardBreak' });
    } else if (n.type === 'emphasis') {
      out.push(...inline(n.children, src, withMarks([{ type: 'italic' }])));
    } else if (n.type === 'strong') {
      out.push(...inline(n.children, src, withMarks([{ type: 'bold' }])));
    } else if (n.type === 'delete') {
      out.push(...inline(n.children, src, withMarks([{ type: 'strike' }])));
    } else if (n.type === 'inlineCode') {
      if (n.value) out.push({ type: 'text', text: n.value, marks: withMarks([{ type: 'code' }]) });
    } else if (n.type === 'link' && safeHref(n.url) && n.children.length) {
      const link = { type: 'link', attrs: { href: n.url, title: n.title || null } };
      out.push(...inline(n.children, src, withMarks([link])));
    } else {
      const node = { type: 'notesRawInline', attrs: { markdown: source(n, src, false) } };
      out.push(marks.length ? { ...node, marks } : node);
    }
  }
  return out;
}

const isTask = (item) => typeof item.checked === 'boolean';

function item(n, type, src) {
  const content = flow(n.children, src, false);
  // An item starts with a line of text in the editor, empty if need be.
  if (!content.length || content[0].type !== 'paragraph') content.unshift(para([]));
  return type === 'taskItem'
    ? { type, attrs: { checked: Boolean(n.checked) }, content }
    : { type, content };
}

function list(n, src, top) {
  if (n.ordered) {
    // The editor's checklists have no numbers: a numbered one stays as written.
    if (n.children.some(isTask)) return [{ type: 'notesRaw', attrs: { markdown: source(n, src, top) } }];
    const start = Number.isInteger(n.start) ? n.start : 1;
    return [{ type: 'orderedList', attrs: { start }, content: n.children.map((i) => item(i, 'listItem', src)) }];
  }
  // A list of ticks and plain points becomes a run of each, joined again on the way out.
  const runs = [];
  for (const i of n.children) {
    const type = isTask(i) ? 'taskList' : 'bulletList';
    if (!runs.length || runs[runs.length - 1].type !== type) runs.push({ type, content: [] });
    runs[runs.length - 1].content.push(item(i, type === 'taskList' ? 'taskItem' : 'listItem', src));
  }
  return runs;
}

function flow(nodes, src, top) {
  const out = [];
  for (const n of nodes || []) {
    if (n.type === 'paragraph') out.push(para(inline(n.children, src)));
    else if (n.type === 'heading') {
      const content = inline(n.children, src);
      out.push({ type: 'heading', attrs: { level: n.depth }, ...(content.length ? { content } : {}) });
    } else if (n.type === 'thematicBreak') out.push({ type: 'horizontalRule' });
    else if (n.type === 'blockquote') {
      const content = flow(n.children, src, false);
      out.push({ type: 'blockquote', content: content.length ? content : [para([])] });
    } else if (n.type === 'code' && !n.meta) {
      out.push({ type: 'codeBlock', attrs: { language: n.lang || null }, ...(n.value ? { content: [{ type: 'text', text: n.value }] } : {}) });
    } else if (n.type === 'list') out.push(...list(n, src, top));
    else out.push({ type: 'notesRaw', attrs: { markdown: source(n, src, top) } });
  }
  return out;
}

/** The notes as a Tiptap document (JSON), for the formatted editor. */
export function notesDoc(text) {
  const src = String(text == null ? '' : text);
  const content = flow(parseNotes(src).children, src, true);
  return { type: 'doc', content: content.length ? content : [para([])] };
}

// Marks nest in this order, links outermost; code is the text itself.
const RANK = { link: 0, bold: 1, italic: 2, strike: 3 };
const WRAP = { bold: 'strong', italic: 'emphasis', strike: 'delete' };
const sameMark = (a, b) => a.type === b.type && (a.type !== 'link'
  || (a.attrs?.href === b.attrs?.href && (a.attrs?.title || null) === (b.attrs?.title || null)));

// Spaces at the ends of a line are lost in Markdown or written as "&#x20;":
// neither is wanted, so a line's text is trimmed where it starts and ends.
function trimLines(content) {
  const out = (content || []).map((n) => ({ ...n }));
  let start = true;
  for (let i = 0; i < out.length; i += 1) {
    const n = out[i];
    if (n.type === 'hardBreak') { start = true; continue; }
    if (n.type !== 'text') { start = false; continue; }
    if (start) n.text = n.text.replace(/^[ \t]+/, '');
    const next = out.slice(i + 1).find((m) => m.type !== 'text' || m.text);
    if (!next || next.type === 'hardBreak') n.text = n.text.replace(/[ \t]+$/, '');
    if (n.text) start = false;
  }
  return out.filter((n) => n.type !== 'text' || n.text);
}

// "** bold **" is not bold: spaces at the edges of a mark or a link's words go outside it.
const SPANS = new Set(['strong', 'emphasis', 'delete', 'link']);
function spacesOut(children) {
  const out = [];
  for (const c of children) {
    if (c.children) c.children = spacesOut(c.children);
    if (!SPANS.has(c.type)) { out.push(c); continue; }
    const first = c.children[0];
    const last = c.children[c.children.length - 1];
    let before = '';
    let after = '';
    if (first && first.type === 'text') {
      [before] = first.value.match(/^\s*/);
      first.value = first.value.slice(before.length);
    }
    if (last && last.type === 'text') {
      [after] = last.value.match(/\s*$/);
      last.value = last.value.slice(0, last.value.length - after.length);
    }
    c.children = c.children.filter((k) => k.type !== 'text' || k.value);
    if (before) out.push({ type: 'text', value: before });
    if (c.children.length) out.push(c);
    if (after) out.push({ type: 'text', value: after });
  }
  // Text next to text is one text, and code next to code one code: two
  // spans side by side ("`a``b`") read back as one span with backticks in it.
  return out.reduce((acc, c) => {
    const prev = acc[acc.length - 1];
    if (prev && prev.type === c.type && (c.type === 'text' || c.type === 'inlineCode')) prev.value += c.value;
    else acc.push(c);
    return acc;
  }, []);
}

// A link that is its own address is written bare, as it was typed, when it
// reads back as the same link: on its own, with a space or the line's end on
// either side, so nothing next to it runs into the address.
function bareLinks(children) {
  return children.map((c, i) => {
    if (c.children) c.children = bareLinks(c.children);
    if (c.type !== 'link' || c.title || c.children.length !== 1 || c.children[0].type !== 'text') return c;
    const shown = c.children[0].value;
    if (![shown, `http://${shown}`, `mailto:${shown}`].includes(c.url)) return c;
    const before = children[i - 1];
    const after = children[i + 1];
    if (before && before.type !== 'break' && !(before.type === 'text' && /[\s(]$/.test(before.value))) return c;
    if (after && after.type !== 'break' && !(after.type === 'text' && /^\s/.test(after.value))) return c;
    const back = parseNotes(shown).children;
    const only = back.length === 1 && back[0].type === 'paragraph' && back[0].children.length === 1 ? back[0].children[0] : null;
    return only && only.type === 'link' && only.url === c.url ? { type: 'notesRaw', value: shown } : c;
  });
}

function phrasing(content) {
  const root = { children: [] };
  const stack = [];
  const top = () => (stack.length ? stack[stack.length - 1].node : root);
  for (const n of trimLines(content)) {
    const marks = (n.marks || []).filter((m) => m.type in RANK).sort((a, b) => RANK[a.type] - RANK[b.type]);
    let keep = 0;
    while (keep < stack.length && keep < marks.length && sameMark(stack[keep].mark, marks[keep])) keep += 1;
    stack.length = keep;
    for (const m of marks.slice(keep)) {
      const node = m.type === 'link'
        ? { type: 'link', url: m.attrs?.href || '', title: m.attrs?.title || null, children: [] }
        : { type: WRAP[m.type], children: [] };
      top().children.push(node);
      stack.push({ mark: m, node });
    }
    const code = (n.marks || []).some((m) => m.type === 'code');
    if (n.type === 'text') top().children.push(code ? { type: 'inlineCode', value: n.text } : { type: 'text', value: n.text });
    else if (n.type === 'hardBreak') top().children.push({ type: 'break' });
    else if (n.type === 'notesRawInline') top().children.push({ type: 'notesRaw', value: n.attrs?.markdown || '' });
  }
  return bareLinks(lineEdges(spacesOut(root.children)));
}

// Spaces taken out of a mark can land at a line's end, and are trimmed there
// too; and a line break that starts or ends a paragraph breaks nothing.
function lineEdges(list) {
  const children = list.slice();
  while (children.length && children[0].type === 'break') children.shift();
  while (children.length && children[children.length - 1].type === 'break') children.pop();
  const out = children.map((c, i) => {
    if (c.type !== 'text') return c;
    let { value } = c;
    if (i === 0 || children[i - 1].type === 'break') value = value.replace(/^[ \t]+/, '');
    if (i === children.length - 1 || children[i + 1].type === 'break') value = value.replace(/[ \t]+$/, '');
    return { ...c, value };
  });
  return out.filter((c) => c.type !== 'text' || c.value);
}

const textOf = (content) => (content || []).map((n) => n.text || '').join('');

function itemOut(n) {
  const task = n.type === 'taskItem';
  const children = flowOut(n.content, true);
  // An item may start with one blank line only: with an empty first line,
  // what follows it would fall out of the item. So the empty line goes; a
  // checkbox keeps it, as "- [ ]" is a line of its own.
  if (!task && children.length > 1 && children[0].type === 'paragraph' && !children[0].children.length) children.shift();
  return { type: 'listItem', spread: false, checked: task ? Boolean(n.attrs?.checked) : null, children };
}

function flowOut(content, inItem = false) {
  const out = [];
  (content || []).forEach((n, i) => {
    const prev = out[out.length - 1];
    if (n.type === 'paragraph') {
      const children = phrasing(n.content);
      // An empty line is spacing in the editor and nothing in Markdown, except
      // as the first line of a list item, where it is the item.
      if (children.length || (inItem && i === 0)) out.push({ type: 'paragraph', children });
    } else if (n.type === 'heading') {
      const depth = Math.min(6, Math.max(1, Number(n.attrs?.level) || 1));
      // A heading is one line in Markdown: its line breaks become spaces.
      const words = (n.content || []).map((c) => (c.type === 'hardBreak' ? { type: 'text', text: ' ', marks: c.marks } : c));
      out.push({ type: 'heading', depth, children: phrasing(words) });
    } else if (n.type === 'blockquote') {
      out.push({ type: 'blockquote', children: flowOut(n.content) });
    } else if (n.type === 'codeBlock') {
      out.push({ type: 'code', lang: n.attrs?.language || null, meta: null, value: textOf(n.content) });
    } else if (n.type === 'horizontalRule') {
      out.push({ type: 'thematicBreak' });
    } else if (n.type === 'bulletList' || n.type === 'taskList') {
      const items = (n.content || []).map(itemOut);
      // Ticks and plain points side by side are one list in Markdown.
      if (prev && prev.type === 'list' && prev.joinable) prev.children.push(...items);
      else out.push({ type: 'list', ordered: false, spread: false, joinable: true, children: items });
    } else if (n.type === 'orderedList') {
      const start = Number.isInteger(n.attrs?.start) ? n.attrs.start : 1;
      out.push({ type: 'list', ordered: true, start, spread: false, children: (n.content || []).map(itemOut) });
    } else if (n.type === 'notesRaw') {
      if (n.attrs?.markdown) out.push({ type: 'notesRaw', value: n.attrs.markdown });
    }
  });
  for (const n of out) delete n.joinable;
  return out;
}

function hasDefinitions(doc) {
  let found = false;
  const walk = (n) => {
    if (found || !n) return;
    if (n.type === 'notesRaw' && DEFINITION.test(n.attrs?.markdown || '')) found = true;
    (n.content || []).forEach(walk);
  };
  walk(doc);
  return found;
}

/** The editor's document (Tiptap JSON) as the notes' Markdown. */
export function docNotes(doc) {
  return writeNotes({ type: 'root', children: flowOut(doc && doc.content) }, { definitions: hasDefinitions(doc) });
}

/* ------------------------------------------------------------- plain --- */

/** The notes' words without their Markdown, for a line of text. */
export function notesPlain(text) {
  const words = [];
  const walk = (n) => {
    if (n.type === 'text' || n.type === 'inlineCode' || n.type === 'code') words.push(n.value);
    else if (n.type === 'break') words.push(' ');
    else if (n.type === 'image') words.push(n.alt || '');
    if (n.children) n.children.forEach(walk);
    if (/^(paragraph|heading|listItem|code|tableCell)$/.test(n.type)) words.push(' ');
  };
  walk(parseNotes(text));
  return words.join('').replace(/\s+/g, ' ').trim();
}
