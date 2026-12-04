'use client';
import { useId, useMemo, useState } from 'react';
import { ArrowLeft, Bookmark, ListFilter, Plus, SquarePen, Trash2 } from 'lucide-react';
import Popover from '@/components/Popover';
import Switch from '@/components/Switch';
import { CategoryForm } from '@/components/BookmarkButton';
import { CATEGORIES } from '@/lib/util';
import { categoryIcon } from '@/lib/icons';
import { actKey, bmKey, hiddenCount, toggleKey } from '@/lib/mapFilter';
import s from './MapFilter.module.css';

/*
 * What the trip map shows of the trip's own places: its activities and its
 * bookmarks, each on or off as a whole and narrowed by category. Searching
 * Google for places (the chips over the map) is a different thing — that adds
 * to the map; this takes away — so it is a control of its own beside Map
 * appearance, and says on its face how many things it is hiding.
 *
 * The categories themselves are looked after here too: renamed, given another
 * emoji, deleted (their bookmarks stay, without one) or added.
 *
 *   hidden      the keys hidden (lib/mapFilter), and onChange with the new list
 *   tripStops   every located activity in the trip, for which kinds there are
 *   dayStops    those on the day being shown, for the counts beside them
 *   bookmarks, categories, bookmarksOn   from the trip (TripProvider)
 */
export default function MapFilter({
  hidden, onChange, tripStops, dayStops, bookmarks, categories, bookmarksOn,
  onAddCategory, onUpdateCategory, onRemoveCategory, className = '',
}) {
  const [anchor, setAnchor] = useState(null);
  const [open, setOpen] = useState(false);
  const [view, setView] = useState('filter'); // filter | categories
  const [editing, setEditing] = useState(null); // a category's id, or 'new'
  const id = useId();
  const close = () => { setOpen(false); setView('filter'); setEditing(null); };

  // The kinds of activity this trip has, in the app's own order.
  const actCats = useMemo(() => {
    const present = new Set(tripStops.map((a) => a.category || 'other'));
    return CATEGORIES.filter((c) => present.has(c.id));
  }, [tripStops]);
  const actCounts = useMemo(() => {
    const n = {};
    dayStops.forEach((a) => { const c = a.category || 'other'; n[c] = (n[c] || 0) + 1; });
    return n;
  }, [dayStops]);
  const bmCounts = useMemo(() => {
    const n = {};
    bookmarks.forEach((b) => { const c = b.category_id || 'none'; n[c] = (n[c] || 0) + 1; });
    return n;
  }, [bookmarks]);

  const count = hiddenCount(hidden, {
    actIds: actCats.map((c) => c.id),
    bmIds: bookmarksOn ? categories.map((c) => c.id) : [],
  });
  const stopsOn = !hidden.includes('stops');
  const marksOn = !hidden.includes('bookmarks');
  const set = (key, show) => onChange(toggleKey(hidden, key, show));

  const check = (key, label, mark, n) => (
    <li key={key}>
      <label className="set-check">
        <input type="checkbox" checked={!hidden.includes(key)} onChange={(e) => set(key, e.target.checked)} />
        <span className={s.row}>
          <span className={s.mark} aria-hidden="true">{mark}</span>
          <span className={s.rowName}>{label}</span>
          <span className="small muted">{n || 0}</span>
        </span>
      </label>
    </li>
  );

  return (
    <>
      <button ref={setAnchor} type="button" className={`${s.trigger} ${className}`}
        aria-haspopup="dialog" aria-expanded={open} data-active={count ? '' : undefined}
        aria-label={count ? `Filter the map, ${count} hidden` : 'Filter the map'}
        onClick={() => (open ? close() : setOpen(true))}>
        <ListFilter size={15} aria-hidden="true" />
        <span className={s.label}>Filter</span>
        {count ? <span className={s.count} aria-hidden="true">{count}</span> : null}
      </button>
      <Popover anchorEl={anchor} open={open} align="start" width={300} onClose={close}>
        {view === 'filter' ? (
          <div className={`date-panel ${s.panel}`} role="dialog" aria-label="Filter the map">
            <section className={s.group} aria-labelledby={`${id}-acts`}>
              <div className={s.groupHead}>
                <span id={`${id}-acts`} className={s.groupName}>Trip activities</span>
                <span className="small muted">{dayStops.length}</span>
                <Switch checked={stopsOn} labelledBy={`${id}-acts`} onChange={(on) => set('stops', on)} />
              </div>
              {stopsOn && actCats.length > 1 ? (
                <ul className="set-checks">
                  {actCats.map((c) => {
                    const Icon = categoryIcon(c.id);
                    return check(actKey(c.id), c.label, <Icon size={15} />, actCounts[c.id]);
                  })}
                </ul>
              ) : null}
            </section>

            {bookmarksOn ? (
              <section className={s.group} aria-labelledby={`${id}-marks`}>
                <div className={s.groupHead}>
                  <span id={`${id}-marks`} className={s.groupName}>Bookmarks</span>
                  <span className="small muted">{bookmarks.length}</span>
                  <Switch checked={marksOn} labelledBy={`${id}-marks`} onChange={(on) => set('bookmarks', on)} />
                </div>
                {marksOn && (categories.length || bookmarks.length) ? (
                  <ul className="set-checks">
                    {categories.map((c) => check(bmKey(c.id), c.name, c.emoji || <Bookmark size={15} />, bmCounts[c.id]))}
                    {check(bmKey(null), 'No category', <Bookmark size={15} />, bmCounts.none)}
                  </ul>
                ) : null}
                {!bookmarks.length ? (
                  <p className={`small muted ${s.hint}`}>Open a place on the map and press Bookmark to keep it here.</p>
                ) : null}
              </section>
            ) : null}

            <div className={s.foot}>
              <button type="button" className="btn ghost sm" disabled={!hidden.length} onClick={() => onChange([])}>
                Show everything
              </button>
              {bookmarksOn ? (
                <button type="button" className="btn sm" onClick={() => setView('categories')}>
                  Edit categories
                </button>
              ) : null}
            </div>
          </div>
        ) : (
          <div className={`date-panel ${s.panel}`} role="dialog" aria-label="Bookmark categories">
            <div className={s.viewHead}>
              <button type="button" className="btn ghost sm icon-btn" aria-label="Back to the filter"
                onClick={() => { setView('filter'); setEditing(null); }}>
                <ArrowLeft size={15} />
              </button>
              <span className={s.groupName}>Bookmark categories</span>
            </div>
            {categories.length ? (
              <ul className={s.cats}>
                {categories.map((c) => (
                  <li key={c.id}>
                    {editing === c.id ? (
                      <CategoryForm initial={c} submitLabel="Save" autoFocus onCancel={() => setEditing(null)}
                        onSubmit={async (draft) => {
                          const ok = await onUpdateCategory(c.id, draft);
                          if (ok) setEditing(null);
                          return ok;
                        }} />
                    ) : (
                      <div className={s.catRow}>
                        <span className={s.mark} aria-hidden="true">{c.emoji || <Bookmark size={15} />}</span>
                        <span className={s.rowName}>{c.name}</span>
                        <span className="small muted">{bmCounts[c.id] || 0}</span>
                        <button type="button" className="btn ghost sm icon-btn" data-tip="Edit"
                          aria-label={`Edit ${c.name}`} onClick={() => setEditing(c.id)}>
                          <SquarePen size={14} />
                        </button>
                        <button type="button" className="btn ghost sm icon-btn" data-tip="Delete"
                          aria-label={`Delete ${c.name}`} onClick={() => { setEditing(null); onRemoveCategory(c.id); }}>
                          <Trash2 size={14} />
                        </button>
                      </div>
                    )}
                  </li>
                ))}
              </ul>
            ) : (
              <p className={`small muted ${s.hint}`}>
                No categories yet. A category groups bookmarks, and its emoji marks them on the map.
              </p>
            )}
            {editing === 'new' ? (
              <div className={s.newCat}>
                <CategoryForm submitLabel="Add" autoFocus onCancel={() => setEditing(null)}
                  onSubmit={async (draft) => {
                    const made = await onAddCategory(draft);
                    if (made) setEditing(null);
                    return !!made;
                  }} />
              </div>
            ) : (
              <div className={s.foot}>
                <button type="button" className="btn sm" onClick={() => setEditing('new')}>
                  <Plus size={14} aria-hidden="true" /> New category
                </button>
              </div>
            )}
          </div>
        )}
      </Popover>
    </>
  );
}
