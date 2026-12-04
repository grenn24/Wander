'use client';
import { useEffect, useId, useRef, useState } from 'react';
import { Bookmark, Check, Plus, Trash2 } from 'lucide-react';
import Popover from '@/components/Popover';
import { EMOJI_CHOICES, oneEmoji } from '@/lib/mapFilter';
import s from './BookmarkButton.module.css';

/*
 * Bookmarking a place on the trip map, the way a map app saves one: the
 * button opens the trip's categories, and picking one (or none) keeps the
 * place on the map in it. Pressed again, the same list moves the bookmark to
 * another category or removes it. A category can be made on the spot, with
 * an emoji to mark its pins.
 *
 *   bookmark     the place's bookmark, or null
 *   categories   the trip's bookmark categories, in order
 *   onSave       (categoryId | null) => Promise: bookmark it there, or move it
 *   onRemove     () => remove the bookmark
 *   onAddCategory  ({ name, emoji }) => Promise<category | null>
 */
export default function BookmarkButton({
  bookmark, categories, onSave, onRemove, onAddCategory, className = 'btn sm', disabled = false,
}) {
  const [anchor, setAnchor] = useState(null);
  const [open, setOpen] = useState(false);
  const [adding, setAdding] = useState(false);
  const saved = !!bookmark;
  const current = saved ? categories.find((c) => c.id === bookmark.category_id) || null : null;
  const close = () => { setOpen(false); setAdding(false); };

  async function pick(categoryId) {
    close();
    await onSave(categoryId);
  }

  async function addAndPick(draft) {
    const made = await onAddCategory(draft);
    if (!made) return false;
    await pick(made.id);
    return true;
  }

  return (
    <>
      <button ref={setAnchor} type="button" className={className} disabled={disabled}
        aria-haspopup="menu" aria-expanded={open}
        aria-label={saved ? `Bookmarked${current ? ` in ${current.name}` : ''}. Change or remove` : undefined}
        onClick={() => (open ? close() : setOpen(true))}>
        {saved && current && current.emoji ? <span className={s.emoji} aria-hidden="true">{current.emoji}</span>
          : <Bookmark size={14} aria-hidden="true" fill={saved ? 'currentColor' : 'none'} />}
        {saved ? (current ? current.name : 'Bookmarked') : 'Bookmark'}
      </button>
      <Popover anchorEl={anchor} open={open} align="start" width={272} onClose={close}>
        {/* A new category is a small form, in the panel the app's other popover forms use. */}
        {adding ? (
          <div className="date-panel" role="dialog" aria-label="New category">
            <p className={`label ${s.panelHead}`}>New category</p>
            <CategoryForm submitLabel={saved ? 'Add and move' : 'Add and bookmark'}
              onSubmit={addAndPick} onCancel={() => setAdding(false)} autoFocus />
          </div>
        ) : (
        <div className={`act-menu ${s.menu}`} role="menu" aria-label={saved ? 'Move the bookmark' : 'Bookmark in'}>
          <p className="menu-who">{saved ? 'Bookmarked in' : 'Bookmark in'}</p>
          <button type="button" role="menuitemradio" aria-checked={saved && !current}
            onClick={() => pick(null)}>
            <span className={s.mark} aria-hidden="true"><Bookmark size={14} /></span>
            <span className={s.name}>No category</span>
            {saved && !current ? <Check size={15} className={s.tick} aria-hidden="true" /> : null}
          </button>
          {categories.map((c) => (
            <button key={c.id} type="button" role="menuitemradio" aria-checked={!!current && current.id === c.id}
              onClick={() => pick(c.id)}>
              <span className={s.mark} aria-hidden="true">{c.emoji || <Bookmark size={14} />}</span>
              <span className={s.name}>{c.name}</span>
              {current && current.id === c.id ? <Check size={15} className={s.tick} aria-hidden="true" /> : null}
            </button>
          ))}
          <button type="button" role="menuitem" onClick={() => setAdding(true)}>
            <span className={s.mark} aria-hidden="true"><Plus size={15} /></span>
            New category
          </button>
          {saved ? (
            <button type="button" role="menuitem" className="danger" onClick={() => { close(); onRemove(); }}>
              <span className={s.mark} aria-hidden="true"><Trash2 size={14} /></span>
              Remove bookmark
            </button>
          ) : null}
        </div>
        )}
      </Popover>
    </>
  );
}

/**
 * A category's emoji and name, for a new one or one being changed. The emoji
 * is optional: chosen from the row below the name, or typed or pasted into
 * its own box (the system's emoji keyboard works there).
 *
 *   initial   { name, emoji } to start from
 *   onSubmit  ({ name, emoji }) => Promise<boolean>: true once it is kept
 */
export function CategoryForm({
  initial = null, submitLabel = 'Save', onSubmit, onCancel, autoFocus = false,
}) {
  const [name, setName] = useState(initial ? initial.name : '');
  const [emoji, setEmoji] = useState(initial ? initial.emoji || '' : '');
  const [typed, setTyped] = useState(initial ? initial.emoji || '' : '');
  const [busy, setBusy] = useState(false);
  const nameRef = useRef(null);
  const id = useId();
  useEffect(() => { if (autoFocus && nameRef.current) nameRef.current.focus(); }, [autoFocus]);

  function choose(e) { setEmoji(e); setTyped(e); }

  async function submit(event) {
    event.preventDefault();
    event.stopPropagation();
    const clean = name.trim();
    if (!clean || busy) return;
    setBusy(true);
    const kept = await onSubmit({ name: clean, emoji });
    setBusy(false);
    if (kept && !initial) { setName(''); choose(''); }
  }

  return (
    <form className={s.form} onSubmit={submit}
      onKeyDown={(e) => { if (e.key === 'Escape' && onCancel) { e.stopPropagation(); onCancel(); } }}>
      <div className={s.fields}>
        <input className={`input ${s.emojiIn}`} value={typed} aria-label="Emoji" placeholder="🙂"
          inputMode="text" autoComplete="off"
          onChange={(e) => { setTyped(e.target.value); setEmoji(oneEmoji(e.target.value)); }}
          onBlur={() => setTyped(emoji)} />
        <input ref={nameRef} id={`${id}-name`} className="input" value={name} maxLength={40}
          aria-label="Category name" placeholder="Category name" autoComplete="off"
          onChange={(e) => setName(e.target.value)} />
      </div>
      <div className={s.emojis} role="group" aria-label="Choose an emoji">
        <button type="button" className={s.emojiPick} aria-pressed={!emoji} data-tip="No emoji"
          aria-label="No emoji" onClick={() => choose('')}>
          <Bookmark size={14} aria-hidden="true" />
        </button>
        {EMOJI_CHOICES.map((e) => (
          <button key={e} type="button" className={s.emojiPick} aria-pressed={emoji === e} onClick={() => choose(e)}>
            {e}
          </button>
        ))}
      </div>
      <div className={s.formFoot}>
        {onCancel ? <button type="button" className="btn ghost sm" onClick={onCancel}>Cancel</button> : null}
        <button type="submit" className="btn primary sm" disabled={!name.trim()} aria-busy={busy || undefined}>
          {submitLabel}
        </button>
      </div>
    </form>
  );
}
