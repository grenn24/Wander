'use client';
import { useEffect, useRef, useState } from 'react';
import { EditorContent, NodeViewWrapper, ReactNodeViewRenderer, useEditor, useEditorState } from '@tiptap/react';
import { Node, mergeAttributes } from '@tiptap/core';
import StarterKit from '@tiptap/starter-kit';
import Heading from '@tiptap/extension-heading';
import Code from '@tiptap/extension-code';
import { TaskItem, TaskList } from '@tiptap/extension-list';
import { Placeholder } from '@tiptap/extensions';
import {
  Bold, Check, ExternalLink, Heading1, Heading2, Italic, Link2, List, ListOrdered, ListTodo,
  Redo2, Strikethrough, TextQuote, Undo2, Unlink, X,
} from 'lucide-react';
import NotesRender from '@/components/NotesRender';
import { docNotes, notesDoc, safeHref } from '@/lib/notesMarkdown';
import s from './Notes.module.css';

/*
 * The notes as formatted text. The notes are Markdown (lib/notesMarkdown.js):
 * the text comes in as `text`, every change goes out through `onChange` as
 * Markdown again, and the document is only rebuilt from `text` when it
 * changes from elsewhere (someone else's edit, the Assistant, Use theirs).
 *
 * The editor offers what Markdown can say, so either way of editing can
 * open what the other wrote: headings, bold, italic, strikethrough, code,
 * links, lists, checklists, quotes, code blocks and rules. Anything else (a
 * table, an image, HTML) is kept as written and shown read-only.
 *
 * An email or message the Assistant drafts (components/AskDraft.jsx) is edited
 * here too, `compact`: only the buttons a message needs, and no more height
 * than its words.
 */

// The toolbar is wider than a phone: its cut edge fades until it is scrolled to the end.
function fadeCutEdge(el) {
  if (!el) return undefined;
  const check = () => el.classList.toggle(s.atEnd, el.scrollLeft + el.clientWidth >= el.scrollWidth - 2);
  const seen = new ResizeObserver(check);
  seen.observe(el);
  el.addEventListener('scroll', check, { passive: true });
  check();
  return () => { seen.disconnect(); el.removeEventListener('scroll', check); };
}

// What the editor keeps as written: a block (a table, HTML) and a piece of a line (an image).
function RawBlockView({ node }) {
  return (
    <NodeViewWrapper className={s.raw} data-drag-handle="">
      <NotesRender text={node.attrs.markdown} asWritten />
      <span className={`tiny dim ${s.rawHint}`}>Edit this in Markdown</span>
    </NodeViewWrapper>
  );
}

const NotesRaw = Node.create({
  name: 'notesRaw',
  group: 'block',
  atom: true,
  selectable: true,
  draggable: false,
  addAttributes() {
    return { markdown: { default: '', parseHTML: (el) => el.getAttribute('data-markdown') || '' } };
  },
  parseHTML() { return [{ tag: 'div[data-notes-raw]' }]; },
  renderHTML({ node }) {
    return ['div', { 'data-notes-raw': '', 'data-markdown': node.attrs.markdown }, node.attrs.markdown];
  },
  addNodeView() { return ReactNodeViewRenderer(RawBlockView); },
});

const NotesRawInline = Node.create({
  name: 'notesRawInline',
  group: 'inline',
  inline: true,
  atom: true,
  selectable: true,
  addAttributes() {
    return { markdown: { default: '', parseHTML: (el) => el.getAttribute('data-markdown') || '' } };
  },
  parseHTML() { return [{ tag: 'span[data-notes-raw]' }]; },
  renderHTML({ node }) {
    return ['span', { 'data-notes-raw': '', 'data-markdown': node.attrs.markdown, class: s.rawInline }, node.attrs.markdown];
  },
});

// Headings sit under the page's own (h2): level 1 is an h3. data-level sizes them (.notes-md).
const NotesHeading = Heading.extend({
  parseHTML() {
    return [
      ...this.options.levels.map((level) => ({
        tag: `h${Math.min(6, level + 2)}[data-level="${level}"]`, attrs: { level }, priority: 60,
      })),
      ...(this.parent?.() || []),
    ];
  },
  renderHTML({ node, HTMLAttributes }) {
    const level = this.options.levels.includes(node.attrs.level) ? node.attrs.level : this.options.levels[0];
    return [`h${Math.min(6, level + 2)}`, mergeAttributes(this.options.HTMLAttributes, HTMLAttributes, { 'data-level': level }), 0];
  },
}).configure({ levels: [1, 2, 3, 4, 5, 6] });

// Markdown can make code bold or a link: the editor lets it, so nothing is lost.
// What is typed after code (a booking reference, say) is words again, on
// that line and the next.
const NotesCode = Code.extend({ excludes: '', inclusive: false });

/*
 * A checkbox that ticks without taking the keyboard: Tiptap's own focuses the
 * editor, which on a phone opens the keyboard over the list being ticked
 * off in a shop.
 */
const NotesTaskItem = TaskItem.extend({
  addNodeView() {
    return ({ node, getPos, editor }) => {
      const item = document.createElement('li');
      const label = document.createElement('label');
      const box = document.createElement('input');
      const content = document.createElement('div');
      label.contentEditable = 'false';
      box.type = 'checkbox';
      const show = (n) => {
        item.dataset.checked = n.attrs.checked;
        box.checked = n.attrs.checked;
        box.setAttribute('aria-label', n.attrs.checked ? 'Done. Untick' : 'Tick off');
      };
      show(node);
      box.addEventListener('mousedown', (e) => e.preventDefault());
      box.addEventListener('change', () => {
        const pos = typeof getPos === 'function' ? getPos() : null;
        if (!editor.isEditable || typeof pos !== 'number') { box.checked = !box.checked; return; }
        const { tr } = editor.view.state;
        const current = tr.doc.nodeAt(pos);
        if (!current) return;
        editor.view.dispatch(tr.setNodeMarkup(pos, undefined, { ...current.attrs, checked: box.checked }));
      });
      label.append(box);
      item.append(label, content);
      item.dataset.type = 'taskItem';
      return {
        dom: item,
        contentDOM: content,
        update: (next) => {
          if (next.type !== this.type) return false;
          show(next);
          return true;
        },
      };
    };
  },
}).configure({ nested: true });

const EXTENSIONS = [
  StarterKit.configure({
    heading: false,
    code: false,
    // Neither is Markdown: underline has no syntax, and a trailing paragraph
    // would be added on opening, a change nobody made.
    underline: false,
    trailingNode: false,
    link: {
      openOnClick: false,
      autolink: true,
      linkOnPaste: true,
      markdownLinks: true,
      defaultProtocol: 'https',
      isAllowedUri: (url) => Boolean(safeHref(url)),
    },
  }),
  NotesHeading,
  NotesCode,
  TaskList,
  NotesTaskItem,
  NotesRaw,
  NotesRawInline,
];

// The buttons in a compact editor: what an email or a message is written with.
const COMPACT_TOOLS = ['bold', 'italic', 'link', 'bullets', 'numbers'];
// Kept clear of the caret as it moves, in the Assistant: the chat's name above, the question box below.
const COMPACT_ROOM = { top: 120, bottom: 150, left: 0, right: 0 };

const SINGLE_URL = /^\s*(https?:\/\/|www\.)\S+\s*$/i;

// What a link field typed becomes: a web address, mail or phone, or nothing.
function hrefFrom(input) {
  const v = String(input || '').trim();
  if (!v) return '';
  if (safeHref(v)) return v;
  if (/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(v)) return `mailto:${v}`;
  if (/^[^\s/]+\.[^\s]+$/.test(v)) return `https://${v}`;
  return '';
}

/* The text as the editor will show it, where the editor is not up yet, or is
   not wanted yet: `children`, where the buttons will be, says why. */
export function NotesStill({ text, compact = false, children = null }) {
  return (
    <>
      <div className={`${s.bar}${compact ? ` ${s.compactBar}` : ''}`}>
        <div className={s.toolbar} aria-hidden={children ? undefined : 'true'}>{children}</div>
      </div>
      <div className={s.content}>
        <NotesRender text={text} className={`notes-md ${s.pm}${compact ? ` ${s.compactPm}` : ''}`} asWritten />
      </div>
    </>
  );
}

/**
 * `label` names it for a screen reader. `copyAs` turns the Markdown of what is
 * copied into its plain text, where that is not to be Markdown. `handle`, a
 * ref, is given Tiptap's editor, for whatever moves the focus into it.
 */
export default function NotesEditor({
  text, onChange, label = 'Trip notes', compact = false, copyAs = null, handle = null,
  placeholder = 'Visa notes, transit passes, restaurant shortlist, who is paying for what…',
}) {
  const last = useRef(text);
  const copyRef = useRef(copyAs);
  copyRef.current = copyAs;
  // Once: a new list would make a new editor.
  const [extensions] = useState(() => [...EXTENSIONS, Placeholder.configure({ placeholder })]);
  const changeRef = useRef(onChange);
  changeRef.current = onChange;
  const editorRef = useRef(null);
  const [linkDraft, setLinkDraft] = useState(null);

  const editor = useEditor({
    extensions,
    content: notesDoc(text),
    immediatelyRender: false,
    shouldRerenderOnTransaction: false,
    editorProps: {
      attributes: {
        class: `notes-md ${s.pm}${compact ? ` ${s.compactPm}` : ''}`,
        'aria-label': label,
        'aria-multiline': 'true',
        role: 'textbox',
      },
      ...(compact ? { scrollMargin: COMPACT_ROOM, scrollThreshold: COMPACT_ROOM } : {}),
      // Copied text is Markdown, so it pastes into the Markdown view as it looks here.
      clipboardTextSerializer: (slice) => {
        const json = slice.content.toJSON() || [];
        if (json.length === 1 && json[0].type === 'codeBlock') return (json[0].content || []).map((t) => t.text).join('');
        const md = docNotes({ type: 'doc', content: json });
        return copyRef.current ? copyRef.current(md) : md;
      },
      // Plain text pasted is read as the notes are: Markdown, its lines kept.
      handlePaste: (view, event) => {
        const e = editorRef.current;
        const data = event.clipboardData;
        const plain = data ? data.getData('text/plain') : '';
        if (!e || !plain || data.getData('text/html') || e.isActive('codeBlock')) return false;
        // A web address over selected words makes them a link to it (the link extension's).
        if (!view.state.selection.empty && SINGLE_URL.test(plain)) return false;
        const { content } = notesDoc(plain);
        const one = content.length === 1 && content[0].type === 'paragraph';
        e.commands.insertContent(one ? content[0].content || [] : content);
        return true;
      },
    },
    onUpdate: ({ editor: e }) => {
      const md = docNotes(e.getJSON());
      if (md === last.current) return;
      last.current = md;
      changeRef.current(md);
    },
  });
  editorRef.current = editor;
  useEffect(() => {
    if (!handle) return undefined;
    handle.current = editor;
    return () => { handle.current = null; };
  }, [handle, editor]);

  // Someone else's change: the document is rebuilt, the caret kept near where it was.
  useEffect(() => {
    if (!editor || text === last.current) return;
    last.current = text;
    const { from, to } = editor.state.selection;
    editor.chain().setMeta('addToHistory', false).setContent(notesDoc(text), { emitUpdate: false }).run();
    const size = editor.state.doc.content.size;
    try {
      editor.commands.setTextSelection({ from: Math.min(from, size), to: Math.min(to, size) });
    } catch { /* The old place may not hold text any more; the caret stays where it landed. */ }
  }, [editor, text]);

  // Tiptap's snapshot holds no editor until its first transaction, so the
  // editor this render has stands in until then.
  const on = useEditorState({
    editor,
    selector: ({ editor: snap }) => {
      const e = snap || editor;
      return e ? {
      h1: e.isActive('heading', { level: 1 }),
      h2: e.isActive('heading', { level: 2 }),
      bold: e.isActive('bold'),
      italic: e.isActive('italic'),
      strike: e.isActive('strike'),
      bullets: e.isActive('bulletList'),
      numbers: e.isActive('orderedList'),
      tasks: e.isActive('taskList'),
      quote: e.isActive('blockquote'),
      link: e.isActive('link') ? e.getAttributes('link').href || '' : null,
      code: e.isActive('codeBlock'),
      undo: e.can().undo(),
      redo: e.can().redo(),
      } : null;
    },
  });

  // Until the editor is up (it is drawn in the browser only), the notes as they will look.
  if (!editor || !on) return <NotesStill text={text} compact={compact} />;

  const run = (fn) => () => fn(editor.chain().focus()).run();
  const tools = [
    { id: 'h1', label: 'Heading', Icon: Heading1, act: run((c) => c.toggleHeading({ level: 1 })) },
    { id: 'h2', label: 'Subheading', Icon: Heading2, act: run((c) => c.toggleHeading({ level: 2 })) },
    { id: 'bold', label: 'Bold', Icon: Bold, act: run((c) => c.toggleBold()), off: on.code },
    { id: 'italic', label: 'Italic', Icon: Italic, act: run((c) => c.toggleItalic()), off: on.code },
    { id: 'strike', label: 'Strikethrough', Icon: Strikethrough, act: run((c) => c.toggleStrike()), off: on.code },
    { id: 'link', label: 'Link', Icon: Link2, act: () => setLinkDraft(on.link || ''), off: on.code },
    { id: 'bullets', label: 'Bulleted list', Icon: List, act: run((c) => c.toggleBulletList()) },
    { id: 'numbers', label: 'Numbered list', Icon: ListOrdered, act: run((c) => c.toggleOrderedList()) },
    { id: 'tasks', label: 'Checklist', Icon: ListTodo, act: run((c) => c.toggleTaskList()) },
    { id: 'quote', label: 'Quote', Icon: TextQuote, act: run((c) => c.toggleBlockquote()) },
  ].filter((t) => !compact || COMPACT_TOOLS.includes(t.id));

  function saveLink(e) {
    e.preventDefault();
    const href = hrefFrom(linkDraft);
    const chain = editor.chain().focus();
    if (!href) chain.extendMarkRange('link').unsetLink().run();
    else if (editor.state.selection.empty && !editor.isActive('link')) {
      chain.insertContent({ type: 'text', text: linkDraft.trim(), marks: [{ type: 'link', attrs: { href } }] }).run();
    } else chain.extendMarkRange('link').setLink({ href }).run();
    setLinkDraft(null);
  }

  return (
    <>
      <div className={`${s.bar}${compact ? ` ${s.compactBar}` : ''}`}>
        {/* Buttons keep the editor's focus and selection: mousedown is not let through. */}
        <div ref={fadeCutEdge} className={s.toolbar} role="toolbar" aria-label="Formatting" onMouseDown={(e) => e.preventDefault()}>
        {tools.map((t) => (
          <button key={t.id} type="button" className={s.tool} aria-label={t.label} data-tip={t.label}
            aria-pressed={t.id === 'link' ? on.link !== null : Boolean(on[t.id])} disabled={t.off} onClick={t.act}>
            <t.Icon size={17} aria-hidden="true" />
          </button>
        ))}
        <span className={s.toolGap} />
        <button type="button" className={s.tool} aria-label="Undo" data-tip="Undo" disabled={!on.undo} onClick={run((c) => c.undo())}>
          <Undo2 size={17} aria-hidden="true" />
        </button>
        <button type="button" className={s.tool} aria-label="Redo" data-tip="Redo" disabled={!on.redo} onClick={run((c) => c.redo())}>
          <Redo2 size={17} aria-hidden="true" />
        </button>
        </div>
      </div>

      {linkDraft !== null ? (
        <form className={s.linkRow} onSubmit={saveLink}>
          <input className="input" type="text" inputMode="url" autoCapitalize="off" autoCorrect="off" spellCheck={false}
            // eslint-disable-next-line jsx-a11y/no-autofocus
            autoFocus aria-label="Link address" placeholder="Paste or type a link"
            value={linkDraft} onChange={(e) => setLinkDraft(e.target.value)}
            onKeyDown={(e) => { if (e.key === 'Escape') { setLinkDraft(null); editor.commands.focus(); } }} />
          <button className="btn sm primary" type="submit" aria-label="Save link"><Check size={15} aria-hidden="true" /></button>
          {on.link !== null ? (
            <button className="btn sm" type="button" aria-label="Remove link"
              onClick={() => { editor.chain().focus().extendMarkRange('link').unsetLink().run(); setLinkDraft(null); }}>
              <Unlink size={15} aria-hidden="true" />
            </button>
          ) : null}
          <button className="btn sm ghost" type="button" aria-label="Cancel" onClick={() => { setLinkDraft(null); editor.commands.focus(); }}>
            <X size={15} aria-hidden="true" />
          </button>
        </form>
      ) : on.link ? (
        <div className={s.linkRow} onMouseDown={(e) => e.preventDefault()}>
          <span className={`small muted ${s.linkHref}`}>{on.link}</span>
          {safeHref(on.link) ? (
            <a className="btn sm" href={safeHref(on.link)} target="_blank" rel="noopener noreferrer nofollow">
              <ExternalLink size={14} aria-hidden="true" /> Open
            </a>
          ) : null}
          <button className="btn sm" type="button" onClick={() => setLinkDraft(on.link)}>Edit</button>
        </div>
      ) : null}

      <EditorContent editor={editor} className={s.content} />
    </>
  );
}
