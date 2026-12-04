'use client';
import { useEffect, useId, useRef, useState } from 'react';
import { ArrowLeft, Bookmark, Check, Plus, SquarePen, Tags, Trash2 } from 'lucide-react';
import Popover from '@/components/Popover';
import { useApp } from '@/components/AppProvider';
import { EMOJI_CHOICES, oneEmoji } from '@/lib/mapFilter';
import s from './BookmarkButton.module.css';

/*
 * Bookmarking a place on the trip map, the way a map app saves one: the
 * button opens the trip's categories, and picking one (or none) keeps the
 * place on the map in it. Pressed again, the same list moves the bookmark to
 * another category or removes it. A category can be made on the spot, with
 * an emoji to mark its pins, and the categories renamed or given another
 * emoji from the same menu.
 *
 *   bookmark     the place's bookmark, or null
 *   categories   the trip's bookmark categories, in order
 *   onSave       (categoryId | null) => Promise: bookmark it there, or move it
 *   onRemove     () => remove the bookmark
 *   onAddCategory     ({ name, emoji }) => Promise<category | null>
 *   onUpdateCategory  (id, { name, emoji }) => Promise<boolean>
 *   onRemoveCategory  (id) => delete it (its bookmarks stay, without one)
 */
/* What Delete asks first (AppProvider askConfirm). */
export const removeBookmarkQuestion = (name) => ({
  title: 'Remove bookmark?',
  confirmLabel: 'Remove bookmark',
  body: `Remove “${name}” from this trip’s bookmarks?`,
});
const deleteCategoryQuestion = (c) => ({
  title: 'Delete category?',
  confirmLabel: 'Delete category',
  body: `Delete “${[c.emoji, c.name].filter(Boolean).join(' ')}”? Its bookmarks stay, without a category.`,
});

export default function BookmarkButton({
  bookmark, categories, onSave, onRemove, onAddCategory, onUpdateCategory, onRemoveCategory,
  className = 'btn sm', disabled = false,
}) {
  const { askConfirm } = useApp();
  const [anchor, setAnchor] = useState(null);
  const [open, setOpen] = useState(false);
  const [view, setView] = useState('menu'); // menu | new | edit
  const saved = !!bookmark;
  const current = saved ? categories.find((c) => c.id === bookmark.category_id) || null : null;
  const close = () => { setOpen(false); setView('menu'); };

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
      <Popover anchorEl={anchor} open={open} align="start" width={288} onClose={close}>
        {/* A new category is a small form, in the panel the app's other popover forms use. */}
        {view === 'new' ? (
          <div className="date-panel" role="dialog" aria-label="New category">
            <div className={s.viewHead}>
              <button type="button" className="btn ghost sm icon-btn" aria-label="Back"
                onClick={() => setView('menu')}>
                <ArrowLeft size={15} />
              </button>
              <span className={s.viewName}>New category</span>
            </div>
            <CategoryForm submitLabel={saved ? 'Add and move' : 'Add and bookmark'}
              onSubmit={addAndPick} onCancel={() => setView('menu')} autoFocus />
          </div>
        ) : view === 'edit' ? (
          <CategoryManager categories={categories} onAdd={onAddCategory}
            onUpdate={onUpdateCategory} onRemove={onRemoveCategory}
            onBack={() => setView('menu')} backLabel="Back" />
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
          <div className="menu-rule" role="separator" />
          <button type="button" role="menuitem" onClick={() => setView('new')}>
            <span className={s.mark} aria-hidden="true"><Plus size={15} /></span>
            New category
          </button>
          {categories.length && onUpdateCategory ? (
            <button type="button" role="menuitem" onClick={() => setView('edit')}>
              <span className={s.mark} aria-hidden="true"><Tags size={15} /></span>
              Edit categories
            </button>
          ) : null}
          {saved ? (
            <button type="button" role="menuitem" className="danger" onClick={async () => {
              close();
              if (await askConfirm(removeBookmarkQuestion(bookmark.name))) onRemove();
            }}>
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
 * The trip's categories, each renamed, given another emoji or deleted where
 * it stands, and new ones added. Shown from the bookmark menu and from the
 * map's Filter.
 *
 *   counts   { [categoryId]: bookmarks in it }, to show beside each (optional)
 *   onBack   a step back to whatever opened this (optional)
 */
export function CategoryManager({
  categories, counts = null, onAdd, onUpdate, onRemove, onBack = null, backLabel = 'Back',
}) {
  const { askConfirm } = useApp();
  const [editing, setEditing] = useState(null); // a category's id, or 'new'
  return (
    <div className={`date-panel ${s.manage}`} role="dialog" aria-label="Bookmark categories">
      <div className={s.viewHead}>
        {onBack ? (
          <button type="button" className="btn ghost sm icon-btn" aria-label={backLabel} onClick={onBack}>
            <ArrowLeft size={15} />
          </button>
        ) : null}
        <span className={s.viewName}>Bookmark categories</span>
      </div>
      {categories.length ? (
        <ul className={s.cats}>
          {categories.map((c) => (
            <li key={c.id}>
              {editing === c.id ? (
                <CategoryForm initial={c} submitLabel="Save" autoFocus onCancel={() => setEditing(null)}
                  onSubmit={async (draft) => {
                    const ok = await onUpdate(c.id, draft);
                    if (ok) setEditing(null);
                    return ok;
                  }} />
              ) : (
                <div className={s.catRow}>
                  <span className={s.mark} aria-hidden="true">{c.emoji || <Bookmark size={15} />}</span>
                  <span className={s.name}>{c.name}</span>
                  {counts ? <span className={s.count}>{counts[c.id] || 0}</span> : null}
                  <button type="button" className="btn ghost sm icon-btn" data-tip="Edit"
                    aria-label={`Edit ${c.name}`} onClick={() => setEditing(c.id)}>
                    <SquarePen size={14} />
                  </button>
                  <button type="button" className="btn ghost sm icon-btn" data-tip="Delete"
                    aria-label={`Delete ${c.name}`} onClick={async () => {
                      setEditing(null);
                      if (await askConfirm(deleteCategoryQuestion(c))) onRemove(c.id);
                    }}>
                    <Trash2 size={14} />
                  </button>
                </div>
              )}
            </li>
          ))}
        </ul>
      ) : (
        <p className={`small muted ${s.hint}`}>No categories yet.</p>
      )}
      {editing === 'new' ? (
        <div className={s.newCat}>
          <CategoryForm submitLabel="Add" autoFocus onCancel={() => setEditing(null)}
            onSubmit={async (draft) => {
              const made = await onAdd(draft);
              if (made) setEditing(null);
              return !!made;
            }} />
        </div>
      ) : (
        <div className={s.manageFoot}>
          <button type="button" className="btn sm" onClick={() => setEditing('new')}>
            <Plus size={14} aria-hidden="true" /> New category
          </button>
        </div>
      )}
    </div>
  );
}

/**
 * "New category" beside the title of the map's list of bookmarks: the
 * category form in a popover, and the new heading in the list once it is kept.
 */
export function NewCategoryButton({ onAdd, className = 'btn sm' }) {
  const [anchor, setAnchor] = useState(null);
  const [open, setOpen] = useState(false);
  return (
    <>
      <button ref={setAnchor} type="button" className={className}
        aria-haspopup="dialog" aria-expanded={open} onClick={() => setOpen(!open)}>
        <Plus size={13} aria-hidden="true" /> New category
      </button>
      <Popover anchorEl={anchor} open={open} align="end" width={288} onClose={() => setOpen(false)}>
        <div className="date-panel" role="dialog" aria-label="New category">
          <div className={s.viewHead}>
            <span className={s.viewName}>New category</span>
          </div>
          <CategoryForm submitLabel="Add" autoFocus onCancel={() => setOpen(false)}
            onSubmit={async (draft) => {
              const made = await onAdd(draft);
              if (made) setOpen(false);
              return !!made;
            }} />
        </div>
      </Popover>
    </>
  );
}

/**
 * A pencil beside a category's name (the map's list of bookmarks): its name
 * and emoji changed in place, or the category deleted.
 */
export function EditCategoryButton({ category, onUpdate, onRemove, className = 'btn ghost sm icon-btn' }) {
  const { askConfirm } = useApp();
  const [anchor, setAnchor] = useState(null);
  const [open, setOpen] = useState(false);
  return (
    <>
      <button ref={setAnchor} type="button" className={className} data-tip="Edit category"
        aria-label={`Edit ${category.name}`} aria-haspopup="dialog" aria-expanded={open}
        onClick={() => setOpen(!open)}>
        <SquarePen size={14} />
      </button>
      <Popover anchorEl={anchor} open={open} align="end" width={288} onClose={() => setOpen(false)}>
        <div className="date-panel" role="dialog" aria-label={`Edit ${category.name}`}>
          <div className={s.viewHead}>
            <span className={s.viewName}>Edit category</span>
          </div>
          <CategoryForm initial={category} submitLabel="Save" autoFocus onCancel={() => setOpen(false)}
            onSubmit={async (draft) => {
              const ok = await onUpdate(category.id, draft);
              if (ok) setOpen(false);
              return ok;
            }}
            aside={onRemove ? (
              <button type="button" className="btn sm danger" onClick={async () => {
                if (!(await askConfirm(deleteCategoryQuestion(category)))) return;
                setOpen(false);
                onRemove(category.id);
              }}>
                <Trash2 size={14} aria-hidden="true" /> Delete
              </button>
            ) : null} />
        </div>
      </Popover>
    </>
  );
}

/**
 * A category's emoji and name, for a new one or one being changed. The emoji
 * is optional: chosen from the grid below the name, or typed or pasted into
 * its own box (the system's emoji keyboard works there).
 *
 *   initial   { name, emoji } to start from
 *   onSubmit  ({ name, emoji }) => Promise<boolean>: true once it is kept
 *   onCancel  a step back; Escape takes it too, without closing the popover
 *   aside     something for the start of the footer (a Delete button)
 */
export function CategoryForm({
  initial = null, submitLabel = 'Save', onSubmit, onCancel, autoFocus = false, aside = null,
}) {
  const [name, setName] = useState(initial ? initial.name : '');
  const [emoji, setEmoji] = useState(initial ? initial.emoji || '' : '');
  const [typed, setTyped] = useState(initial ? initial.emoji || '' : '');
  const [busy, setBusy] = useState(false);
  const nameRef = useRef(null);
  const id = useId();
  useEffect(() => {
    if (!autoFocus) return undefined;
    // A frame later: a popover opening with this inside is still hidden while
    // it measures itself, and a hidden field cannot take the focus.
    const frame = requestAnimationFrame(() => {
      const el = nameRef.current;
      if (!el) return;
      el.focus();
      // Changing a name starts from its end, not with the whole of it about to be typed over.
      el.setSelectionRange(el.value.length, el.value.length);
    });
    return () => cancelAnimationFrame(frame);
  }, [autoFocus]);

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
    <form className={s.form} onSubmit={submit} data-own-escape={onCancel ? '' : undefined}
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
          <Bookmark size={15} aria-hidden="true" />
        </button>
        {EMOJI_CHOICES.map((e) => (
          <button key={e} type="button" className={s.emojiPick} aria-pressed={emoji === e} onClick={() => choose(e)}>
            {e}
          </button>
        ))}
      </div>
      <div className={s.formFoot}>
        {aside ? <span className={s.aside}>{aside}</span> : null}
        {onCancel ? <button type="button" className="btn ghost sm" onClick={onCancel}>Cancel</button> : null}
        <button type="submit" className="btn primary sm" disabled={!name.trim()} aria-busy={busy || undefined}>
          {submitLabel}
        </button>
      </div>
    </form>
  );
}
