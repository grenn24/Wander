'use client';
import { useEffect, useMemo, useRef, useState } from 'react';
import {
  X, Plus, Minus, Check, Sparkles, Loader2,
  Backpack, Shirt, Plug, FileText, Droplets, Pill, Package,
} from 'lucide-react';
import Select from '@/components/Select';
import TravelArt from '@/components/TravelArt';
import { useApp } from '@/components/AppProvider';
import { cap } from '@/lib/util';
import { authHeader } from '@/lib/supabase';
import { PACK_GROUPS as GROUPS } from '@/lib/packingAsk';
import s from './Packing.module.css';

// One picture per group, so a long list can be scanned by shape as well as by
// name. Anything older than the list of groups is just a parcel.
const GROUP_ICONS = {
  general: Backpack, clothes: Shirt, tech: Plug, documents: FileText, toiletries: Droplets, meds: Pill,
};
const iconFor = (g) => GROUP_ICONS[g] || Package;
const GROUP_OPTIONS = GROUPS.map((g) => {
  const Icon = iconFor(g);
  return { value: g, label: cap(g), icon: <Icon size={15} aria-hidden="true" /> };
});

// A whole number from 1 to 99: the column is an integer, so "2.5" was refused
// by the database and "-3" was saved as written. 99 is the Assistant's ceiling
// too (lib/packingAsk.js).
const MAX_QTY = 99;
const wholeQty = (v) => Math.min(MAX_QTY, Math.max(1, Math.round(Number(v)) || 1));

// How long an item just ticked off stays in sight under "To pack", so the tick
// is seen to land before the row goes.
const LINGER_MS = 900;

export default function Packing({
  items, onAdd, onUpdate, onDelete, trip, days, activities, onAddMany,
  focusAdd, onFocused,
}) {
  const { askConfirm } = useApp();
  const addRef = useRef(null);

  // Arrived here to add something, so the cursor is already in the box.
  useEffect(() => {
    if (!focusAdd || !addRef.current) return;
    addRef.current.focus();
    addRef.current.scrollIntoView({ block: 'center', behavior: 'smooth' });
    if (onFocused) onFocused();
  }, [focusAdd, onFocused]);

  const [aiBusy, setAiBusy] = useState(false);
  const [aiErr, setAiErr] = useState('');
  /*
   * What the trip cannot say for itself.
   *
   * Dates and stops give the weather and the length; they do not say you are
   * travelling hand luggage only, that you feel the cold, or that the baby is
   * coming. Optional, and empty is the ordinary case — the button works the
   * same whether or not anyone types here.
   */
  const [note, setNote] = useState('');

  async function generate() {
    setAiBusy(true); setAiErr('');
    try {
      const res = await fetch('/api/packing', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', ...(await authHeader()) },
        body: JSON.stringify({
          destination: (trip && (trip.destination || trip.name)) || '',
          dates: trip ? `${trip.start_date} to ${trip.end_date}` : '',
          days: days ? days.length : 1,
          existing: items.map((i) => i.label),
          themes: (activities || []).map((a) => a.title).slice(0, 30),
          note: note.trim(),
        }),
      });
      const body = await res.json();
      if (!res.ok) { setAiErr(body.error || 'Could not build a list.'); return; }
      setNote('');
      const fresh = (body.items || []).filter(
        (i) => !items.some((e) => e.label.toLowerCase() === i.label.toLowerCase()),
      );
      if (!fresh.length) { setAiErr('Nothing new to add — your list already covers it.'); return; }
      await onAddMany(fresh);
    } catch (e) {
      setAiErr('Something went wrong. Please try again later.');
    } finally {
      setAiBusy(false);
    }
  }

  const [label, setLabel] = useState('');
  const [category, setCategory] = useState('general');
  const [qty, setQty] = useState(1);

  function submit(e) {
    e.preventDefault();
    const t = label.trim();
    if (!t) { if (addRef.current) addRef.current.focus(); return; }
    onAdd({ label: t, category, qty: wholeQty(qty) });
    // The group stays: things tend to be added a few of a kind at a time. The
    // cursor stays too, so a phone's keyboard is still up for the next one.
    setLabel(''); setQty(1);
    if (addRef.current) addRef.current.focus();
  }

  /*
   * Everything, or only what is still to pack.
   *
   * Half way through packing the list is mostly ticks; "To pack" leaves the
   * rest. Ticking something off there lets it linger a moment, struck
   * through, rather than vanishing under the finger.
   */
  const [view, setView] = useState('all');
  const [lingering, setLingering] = useState(() => new Set());
  const timers = useRef(new Map());
  useEffect(() => {
    const live = timers.current;
    return () => { live.forEach(clearTimeout); live.clear(); };
  }, []);

  function chooseView(next) {
    timers.current.forEach(clearTimeout);
    timers.current.clear();
    setLingering(new Set());
    setView(next);
  }

  function toggle(item, packed) {
    onUpdate(item.id, { packed });
    if (view !== 'left' || !packed) return;
    clearTimeout(timers.current.get(item.id));
    setLingering((was) => new Set(was).add(item.id));
    timers.current.set(item.id, setTimeout(() => {
      timers.current.delete(item.id);
      setLingering((was) => {
        const next = new Set(was);
        next.delete(item.id);
        return next;
      });
    }, LINGER_MS));
  }

  async function remove(item) {
    const yes = await askConfirm({
      title: 'Remove item?',
      confirmLabel: 'Remove item',
      body: `Remove “${item.label}” from the packing list?`,
    });
    if (yes) onDelete(item.id);
  }

  const packed = items.filter((i) => i.packed).length;
  const left = items.length - packed;
  const pct = items.length ? Math.round((packed / items.length) * 100) : 0;
  const allPacked = items.length > 0 && left === 0;

  // In the order the Group picker lists them, rather than whichever was added
  // first, so the sections do not reshuffle from one trip to the next.
  const grouped = useMemo(() => {
    const map = {};
    items.forEach((i) => {
      const k = i.category || 'general';
      if (!map[k]) map[k] = [];
      map[k].push(i);
    });
    const rank = (k) => (GROUPS.includes(k) ? GROUPS.indexOf(k) : GROUPS.length);
    return Object.entries(map).sort(([a], [b]) => rank(a) - rank(b));
  }, [items]);

  const sections = grouped
    .map(([g, all]) => ({
      g,
      total: all.length,
      done: all.filter((i) => i.packed).length,
      shown: view === 'left' ? all.filter((i) => !i.packed || lingering.has(i.id)) : all,
    }))
    .filter((sec) => sec.shown.length);

  return (
    <div>
      <div className={`page-head ${s.head}`}>
        <h2>Packing list</h2>
        {items.length ? (
          <>
            <div className={s.status}>
              <span className={`${s.count}${allPacked ? ` ${s.countDone}` : ''}`}>
                {allPacked
                  ? <><Check size={15} aria-hidden="true" /> All {items.length} packed</>
                  : <><b>{packed}</b> of {items.length} packed</>}
              </span>
              <div className={`viewswap ${s.views}`} role="group" aria-label="Show">
                <button type="button" className="viewswap-b" aria-pressed={view === 'all'}
                  onClick={() => chooseView('all')}>All</button>
                <button type="button" className="viewswap-b" aria-pressed={view === 'left'}
                  onClick={() => chooseView('left')}>To pack</button>
              </div>
            </div>
            <div className={`meter ${s.meter}`} role="progressbar" aria-label="Packed"
              aria-valuemin={0} aria-valuemax={100} aria-valuenow={pct}>
              <div style={{ width: `${pct}%` }} />
            </div>
          </>
        ) : null}
      </div>

      {/* The brief and the button that acts on it, as one control: the field
          is optional, so it must not look like a step to complete first. */}
      {onAddMany ? (
        <form className={s.ask} onSubmit={(e) => { e.preventDefault(); generate(); }}>
          <Sparkles size={16} className={s.askIco} aria-hidden="true" />
          <input
            className={s.askInput} value={note} disabled={aiBusy}
            aria-label="Anything the list should account for"
            placeholder={items.length ? 'A hike, colder nights…' : 'Carry-on only, a hike, a baby…'}
            onChange={(e) => setNote(e.target.value)}
          />
          <button className={`btn sm ${s.askGo}`} type="submit" disabled={aiBusy}
            data-tip={note.trim() ? 'Build with this in mind' : 'Build from the trip'}>
            {aiBusy ? <Loader2 size={15} className="spin" aria-hidden="true" /> : null}
            {items.length ? 'Suggest more' : 'Build the list'}
          </button>
        </form>
      ) : null}
      {aiErr ? <div className={`err ${s.askErr}`} role="alert">{aiErr}</div> : null}

      <form className={s.add} onSubmit={submit}>
        <label className={s.addField}>
          <Plus size={18} aria-hidden="true" />
          <input ref={addRef} className={s.addInput} value={label} aria-label="Item"
            placeholder="Add an item" enterKeyHint="done"
            onChange={(e) => setLabel(e.target.value)} />
        </label>
        <div className={s.addBar}>
          <Select className={s.group} label="Group" value={category} onChange={setCategory}
            options={GROUP_OPTIONS} menuWidth={184} />
          <div className={s.qty} role="group" aria-label="Quantity">
            <button type="button" aria-label="One fewer" disabled={wholeQty(qty) <= 1}
              onClick={() => setQty((q) => wholeQty(q) - 1)}><Minus size={15} /></button>
            <input className="mono" inputMode="numeric" value={qty} aria-label="How many"
              onChange={(e) => setQty(e.target.value.replace(/\D/g, '').slice(0, 2))}
              onBlur={() => setQty(wholeQty(qty))} />
            <button type="button" aria-label="One more" disabled={wholeQty(qty) >= MAX_QTY}
              onClick={() => setQty((q) => wholeQty(q) + 1)}><Plus size={15} /></button>
          </div>
          <button className={`btn primary sm ${s.addGo}`} type="submit">Add</button>
        </div>
      </form>

      {items.length === 0 ? (
        <div className="empty">
          <TravelArt kind="packing" />
          <p className="empty-title">Nothing on the list yet</p>
          <p className="small muted" style={{ margin: 0 }}>
            Add items above, or have one built from where you are going and how long for.
          </p>
        </div>
      ) : sections.length === 0 ? (
        <div className={s.allDone}>
          <span className={s.allDoneIco}><Check size={18} aria-hidden="true" /></span>
          <div>
            <p className={s.allDoneTitle}>Everything is packed</p>
            <button type="button" className={s.showAll} onClick={() => chooseView('all')}>
              Show the whole list
            </button>
          </div>
        </div>
      ) : (
        <div className={`${s.groups}${sections.length > 1 ? ` ${s.cols}` : ''}`}>
          {sections.map(({ g, total, done, shown }) => {
            const Icon = iconFor(g);
            const complete = done === total;
            return (
              <section key={g} className={s.section}>
                <h3 className={`${s.groupHead}${complete ? ` ${s.groupDone}` : ''}`}>
                  <span className={s.groupIco}><Icon size={15} aria-hidden="true" /></span>
                  {cap(g)}
                  <span className={s.groupCount}>
                    {complete ? <Check size={14} aria-hidden="true" /> : null}
                    <span className="sr-only">{`${done} of ${total} packed`}</span>
                    <span aria-hidden="true">{`${done}/${total}`}</span>
                  </span>
                </h3>
                <ul className={s.list}>
                  {shown.map((i) => (
                    <li key={i.id}
                      className={`${s.item}${i.packed ? ` ${s.done}` : ''}${view === 'left' && i.packed ? ` ${s.leaving}` : ''}`}>
                      <label className={s.check}>
                        <input type="checkbox" className={s.box} checked={!!i.packed}
                          onChange={(e) => toggle(i, e.target.checked)} />
                        <span className={s.tick} aria-hidden="true"><Check size={14} strokeWidth={3} /></span>
                        <span className={s.label}>{i.label}</span>
                        {i.qty > 1 ? (
                          <span className={`mono ${s.many}`}>
                            <span aria-hidden="true">×</span>
                            <span className="sr-only">, </span>{i.qty}
                          </span>
                        ) : null}
                      </label>
                      <button type="button" className={s.remove}
                        data-tip="Remove" aria-label={`Remove ${i.label}`}
                        onClick={() => remove(i)}><X size={16} /></button>
                    </li>
                  ))}
                </ul>
              </section>
            );
          })}
        </div>
      )}
    </div>
  );
}
