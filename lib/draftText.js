/*
 * A draft's body (Markdown, lib/askDraft.js) as what leaves the app: plain
 * text, for a mail link, a message box or a notepad, and simple HTML beside it
 * on the clipboard, so a list pasted into Gmail is still a list. Read as the
 * notes are (lib/notesMarkdown.js): a line break is a line break, which a
 * sign-off over a name depends on.
 *
 * Apart from askDraft.js because it brings the Markdown parser, which only
 * the editor's own chunk should.
 */
import { parseNotes, safeHref } from './notesMarkdown.js';

const sliceOf = (n, src) => (n.position ? src.slice(n.position.start.offset, n.position.end.offset) : '');

/** The body as plain text. */
export function draftPlain(md) {
  const src = String(md || '');
  const inline = (nodes) => (nodes || []).map((n) => {
    if (n.type === 'text' || n.type === 'inlineCode') return n.value;
    if (n.type === 'break') return '\n';
    if (n.type === 'link') {
      const words = inline(n.children);
      const url = String(n.url || '').replace(/^mailto:/, '');
      return !url || words === url || `http://${words}` === url ? words : `${words} (${url})`;
    }
    return n.children ? inline(n.children) : sliceOf(n, src);
  }).join('');
  const indent = (text, by) => text.replace(/\n(?=.)/g, `\n${' '.repeat(by)}`);
  const block = (n) => {
    switch (n.type) {
      case 'paragraph': case 'heading': return inline(n.children);
      case 'code': return n.value;
      case 'thematicBreak': return '---';
      case 'blockquote': return flow(n.children).replace(/^/gm, '> ');
      case 'list': return n.children.map((item, i) => {
        const mark = n.ordered ? `${(n.start || 1) + i}. `
          : typeof item.checked === 'boolean' ? `- [${item.checked ? 'x' : ' '}] ` : '- ';
        return mark + indent(item.children.map(block).join('\n'), n.ordered ? mark.length : 2);
      }).join('\n');
      default: return sliceOf(n, src);
    }
  };
  function flow(nodes) { return (nodes || []).map(block).join('\n\n'); }
  return flow(parseNotes(src).children);
}

const esc = (v) => String(v).replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;');

/** The body as HTML for the clipboard: no styles, every word escaped, links only to the web, mail and phone. */
export function draftHtml(md) {
  const src = String(md || '');
  const wrap = { strong: 'strong', emphasis: 'em', delete: 's' };
  const inline = (nodes) => (nodes || []).map((n) => {
    if (n.type === 'text') return esc(n.value);
    if (n.type === 'inlineCode') return `<code>${esc(n.value)}</code>`;
    if (n.type === 'break') return '<br>';
    if (wrap[n.type]) return `<${wrap[n.type]}>${inline(n.children)}</${wrap[n.type]}>`;
    if (n.type === 'link') {
      const href = safeHref(n.url);
      return href ? `<a href="${esc(href)}">${inline(n.children)}</a>` : inline(n.children);
    }
    return n.children ? inline(n.children) : esc(sliceOf(n, src));
  }).join('');
  const block = (n) => {
    switch (n.type) {
      case 'paragraph': return `<p>${inline(n.children)}</p>`;
      case 'heading': return `<p><strong>${inline(n.children)}</strong></p>`;
      case 'code': return `<pre>${esc(n.value)}</pre>`;
      case 'thematicBreak': return '<hr>';
      case 'blockquote': return `<blockquote>${n.children.map(block).join('')}</blockquote>`;
      case 'list': {
        const tag = n.ordered ? 'ol' : 'ul';
        const start = n.ordered && n.start > 1 ? ` start="${n.start}"` : '';
        // An item's first line is its words, not a paragraph with a gap round it.
        const item = (i) => i.children.map((c, k) => (c.type === 'paragraph' && !k ? inline(c.children) : block(c))).join('');
        const tick = (i) => (typeof i.checked === 'boolean' ? (i.checked ? '☑ ' : '☐ ') : '');
        return `<${tag}${start}>${n.children.map((i) => `<li>${tick(i)}${item(i)}</li>`).join('')}</${tag}>`;
      }
      default: return `<p>${esc(sliceOf(n, src))}</p>`;
    }
  };
  return parseNotes(src).children.map(block).join('');
}
