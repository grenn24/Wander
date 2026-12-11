'use client';
import { useMemo } from 'react';
import { parseNotes, safeHref } from '@/lib/notesMarkdown';
import { clockText } from '@/lib/clock';

/*
 * The trip notes (Markdown, lib/notesMarkdown.js) drawn read-only: for print,
 * and inside the formatted editor for what it keeps as written (a table).
 * Times read in the person's own clock unless `asWritten`. Headings start
 * at h3, under the page's own; `data-level` is the level as written, which
 * the stylesheet sizes (.notes-md), as it does the editor's.
 */
export default function NotesRender({ text, className = 'notes-md', asWritten = false }) {
  const tree = useMemo(() => parseNotes(text), [text]);
  const ctx = useMemo(() => {
    const defs = new Map();
    const walk = (n) => {
      if (n.type === 'definition') defs.set(String(n.identifier).toLowerCase(), n.url);
      (n.children || []).forEach(walk);
    };
    walk(tree);
    return { defs, words: asWritten ? (s) => s : (s) => clockText(s) };
  }, [tree, asWritten]);
  return <div className={className}>{kids(tree, ctx)}</div>;
}

const PHRASING = new Set(['paragraph', 'heading', 'emphasis', 'strong', 'delete', 'link', 'linkReference', 'tableCell']);
const kids = (n, ctx) => (n.children || []).map((c, i) => draw(c, i, ctx, PHRASING.has(n.type)));

function link(href, key, children) {
  const url = safeHref(href);
  if (!url) return <span key={key}>{children}</span>;
  return <a key={key} href={url} target="_blank" rel="noopener noreferrer nofollow">{children}</a>;
}

function draw(n, key, ctx, inline) {
  switch (n.type) {
    case 'paragraph': return <p key={key}>{kids(n, ctx)}</p>;
    case 'heading': {
      const H = `h${Math.min(6, n.depth + 2)}`;
      return <H key={key} data-level={n.depth}>{kids(n, ctx)}</H>;
    }
    case 'text': return ctx.words(n.value);
    case 'break': return <br key={key} />;
    case 'emphasis': return <em key={key}>{kids(n, ctx)}</em>;
    case 'strong': return <strong key={key}>{kids(n, ctx)}</strong>;
    case 'delete': return <del key={key}>{kids(n, ctx)}</del>;
    case 'inlineCode': return <code key={key}>{n.value}</code>;
    case 'link': return link(n.url, key, kids(n, ctx));
    case 'linkReference': return link(ctx.defs.get(String(n.identifier).toLowerCase()), key, kids(n, ctx));
    case 'image': return link(n.url, key, n.alt || n.url);
    case 'imageReference': return link(ctx.defs.get(String(n.identifier).toLowerCase()), key, n.alt || '');
    case 'footnoteReference': return <sup key={key}>{n.label || n.identifier}</sup>;
    case 'footnoteDefinition':
      return <div key={key} className="notes-footnote"><sup>{n.label || n.identifier}</sup>{kids(n, ctx)}</div>;
    case 'blockquote': return <blockquote key={key}>{kids(n, ctx)}</blockquote>;
    case 'code': return <pre key={key}><code>{n.value}</code></pre>;
    case 'thematicBreak': return <hr key={key} />;
    case 'list': {
      const tasks = n.children.some((i) => typeof i.checked === 'boolean');
      const items = n.children.map((item, i) => (
        typeof item.checked === 'boolean' ? (
          // eslint-disable-next-line react/no-array-index-key
          <li key={i} className="notes-task" data-checked={item.checked}>
            <input type="checkbox" checked={item.checked} disabled aria-label={item.checked ? 'Done' : 'Not done'} />
            <div>{kids(item, ctx)}</div>
          </li>
        // eslint-disable-next-line react/no-array-index-key
        ) : <li key={i}>{kids(item, ctx)}</li>
      ));
      const cls = tasks ? 'notes-tasks' : undefined;
      return n.ordered
        ? <ol key={key} className={cls} start={n.start == null || n.start === 1 ? undefined : n.start}>{items}</ol>
        : <ul key={key} className={cls}>{items}</ul>;
    }
    case 'table': {
      const [head, ...body] = n.children;
      const cell = (row, Tag) => row.children.map((c, i) => (
        // eslint-disable-next-line react/no-array-index-key
        <Tag key={i} style={n.align && n.align[i] ? { textAlign: n.align[i] } : undefined}>{kids(c, ctx)}</Tag>
      ));
      return (
        <div key={key} className="notes-table">
          <table>
            {head ? <thead><tr>{cell(head, 'th')}</tr></thead> : null}
            {/* eslint-disable-next-line react/no-array-index-key */}
            <tbody>{body.map((row, i) => <tr key={i}>{cell(row, 'td')}</tr>)}</tbody>
          </table>
        </div>
      );
    }
    // Raw HTML is shown as the text it is, never run.
    case 'html': return inline ? n.value : <p key={key} className="notes-asis">{n.value}</p>;
    case 'definition': return null;
    default: return n.children ? kids(n, ctx) : null;
  }
}
