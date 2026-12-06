'use client';
import { useEffect, useRef, useState } from 'react';
import dynamic from 'next/dynamic';
import {
  FileImage, FileText, Paperclip, Pencil, Plus, X,
} from 'lucide-react';
import Select from '@/components/Select';
import DateField from '@/components/DateField';
import Lightbox from '@/components/Lightbox';
import { useApp } from '@/components/AppProvider';
import { useTrip } from '@/components/TripProvider';
import { authHeader } from '@/lib/supabase';
import {
  CATEGORIES, CURRENCIES, amountError, fmtDay, money, todayISO,
} from '@/lib/util';
import { isPicture } from '@/lib/activityFiles';
import {
  RECEIPT_ACCEPT, byDate, inTripCurrency, priced, rateNote, receiptFile, receiptLink, receiptProblem, spending,
} from '@/lib/expenses';

const FileViewer = dynamic(() => import('@/components/FileViewer'), { ssr: false });

const nameOf = (members, id) => {
  const m = members.find((x) => x.user_id === id);
  return m ? m.display_name || m.email || 'Traveller' : '';
};

/**
 * The trip's spending on the Budget page: what was actually paid, newest
 * first, with its receipt, beside the planned costs above it. Anyone on the
 * trip can log, change or remove spending.
 */
export default function Spending({ trip, members = [] }) {
  const { supabase } = useApp();
  const { expenses, removeExpense } = useTrip();
  const currency = trip.currency || 'SGD';
  const [editing, setEditing] = useState(null); // 'new', or the id of the row
  const [viewing, setViewing] = useState(null); // { file, view, save }
  const rows = byDate(expenses);
  const { uncounted } = spending(expenses, currency);

  async function open(e) {
    const file = receiptFile(e);
    if (!file || !supabase) return;
    const [view, save] = await Promise.all([receiptLink(supabase, e), receiptLink(supabase, e, true)]);
    if (view) setViewing({ file, view, save });
  }

  return (
    <section className="card" style={{ marginTop: 14 }} aria-labelledby="spend-title">
      <div className="spread" style={{ marginBottom: 10 }}>
        <h3 id="spend-title" style={{ margin: 0 }}>Spending</h3>
        {editing ? null : (
          <button className="btn sm" type="button" onClick={() => setEditing('new')}><Plus size={15} /> Add</button>
        )}
      </div>

      {editing === 'new' ? (
        <SpendForm trip={trip} members={members} onDone={() => setEditing(null)} />
      ) : null}

      {rows.length ? (
        <table className="data">
          <thead>
            <tr><th>Day</th><th>What</th><th>Paid by</th><th className="num">Amount</th><th aria-label="Actions" /></tr>
          </thead>
          <tbody>
            {rows.map((e) => (editing === e.id ? (
              <tr key={e.id}>
                <td colSpan={5}>
                  <SpendForm trip={trip} members={members} initial={e} onDone={() => setEditing(null)}
                    onRemove={() => { setEditing(null); removeExpense(e); }} />
                </td>
              </tr>
            ) : (
              <tr key={e.id}>
                <td className="muted day">{e.spent_on ? fmtDay(e.spent_on) : '—'}</td>
                <td>
                  {e.label}
                  {e.receipt_path ? (
                    <button className="btn ghost sm icon-btn" type="button" style={{ marginLeft: 4 }}
                      aria-label={`Open the receipt for ${e.label}`} data-tip="Receipt" onClick={() => open(e)}>
                      {isPicture(e.receipt_mime) ? <FileImage size={14} /> : <FileText size={14} />}
                    </button>
                  ) : null}
                </td>
                <td className="muted">{nameOf(members, e.paid_by) || '—'}</td>
                <td className="num">
                  {inTripCurrency(e, currency) == null ? <span className="dim">—</span> : money(inTripCurrency(e, currency), currency)}
                  {e.currency !== currency ? <div className="tiny dim">{money(e.amount, e.currency)}</div> : null}
                </td>
                <td className="num">
                  <button className="btn ghost sm icon-btn" type="button" aria-label={`Edit ${e.label}`} data-tip="Edit"
                    disabled={!!editing} onClick={() => setEditing(e.id)}>
                    <Pencil size={14} />
                  </button>
                </td>
              </tr>
            )))}
          </tbody>
        </table>
      ) : editing ? null : <p className="small muted" style={{ margin: 0 }}>Nothing logged yet.</p>}

      {uncounted.length ? (
        <p className="tiny dim" style={{ margin: '8px 0 0' }}>
          {`${uncounted.length} not counted: no amount in ${currency}.`}
        </p>
      ) : null}

      {viewing && isPicture(viewing.file.mime) ? (
        <Lightbox photos={[{ url: viewing.view, download: viewing.save, caption: viewing.file.name }]}
          index={0} alt="Receipt" onIndex={() => {}} onClose={() => setViewing(null)} />
      ) : null}
      {viewing && !isPicture(viewing.file.mime) ? (
        <FileViewer file={viewing.file} url={viewing.view} saveUrl={viewing.save} onClose={() => setViewing(null)} />
      ) : null}
    </section>
  );
}

/**
 * Logging spending, or changing it: what, how much in what currency, the day,
 * the type, who paid, and the receipt. An amount in another currency is
 * converted at the day's rate (lib/fx.js); without one, the amount in the
 * trip's currency is asked for.
 */
function SpendForm({
  trip, members, initial = null, onDone, onRemove,
}) {
  const { user, askConfirm } = useApp();
  const { saveExpense } = useTrip();
  const currency = trip.currency || 'SGD';
  const [draft, setDraft] = useState(() => ({
    label: initial ? initial.label : '',
    amount: initial ? String(Number(initial.amount)) : '',
    currency: initial ? initial.currency : currency,
    spent_on: initial ? initial.spent_on || '' : todayISO(),
    category: initial ? initial.category : 'food',
    paid_by: initial ? initial.paid_by || '' : (user && members.some((m) => m.user_id === user.id) ? user.id : ''),
  }));
  const [typed, setTyped] = useState('');
  const [fx, setFx] = useState(null); // { rate, on, from } | { rate: null } | null while looking
  const [file, setFile] = useState(null);
  const [dropped, setDropped] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const pick = useRef(null);
  const set = (patch) => { setDraft((d) => ({ ...d, ...patch })); setError(''); };
  const foreign = draft.currency !== currency;
  // The rate it was logged at, while it is in the currency it was logged in
  // (and, for an amount typed by hand, while the amount is the same).
  const keep = !!(initial && initial.currency === draft.currency && initial.trip_currency === currency
    && initial.rate_from && initial.rate_from !== 'same'
    && (initial.rate_from !== 'typed' || Number(draft.amount) === Number(initial.amount)));

  useEffect(() => {
    if (!foreign || keep) { setFx(null); return undefined; }
    let alive = true;
    setFx(null);
    (async () => {
      try {
        const res = await fetch(`/api/fx?from=${draft.currency}&to=${currency}`, { headers: { ...(await authHeader()) } });
        const body = await res.json();
        if (alive) setFx(res.ok ? body : { rate: null });
      } catch {
        if (alive) setFx({ rate: null });
      }
    })();
    return () => { alive = false; };
  }, [draft.currency, currency, foreign, keep]);

  const amountWhy = draft.amount.trim() ? amountError(draft.amount) : 'How much was it?';
  const needsTyped = foreign && !keep && fx && !(Number(fx.rate) > 0);
  const typedWhy = needsTyped ? (typed.trim() ? amountError(typed) : `How much in ${currency}?`) : '';
  // The rate this would be saved at.
  const rate = !foreign ? null
    : keep && initial.rate_from === 'typed' ? { typed: Number(initial.amount_trip) }
      : keep ? { rate: initial.rate, on: initial.rate_on, from: initial.rate_from }
        : needsTyped ? (typed.trim() && !amountError(typed) ? { typed: Number(typed) } : null)
          : fx;
  const preview = foreign && !needsTyped && !amountWhy
    ? priced({ amount: Number(draft.amount), currency: draft.currency }, currency, rate)
    : null;

  async function save() {
    if (busy) return;
    if (!draft.label.trim()) { setError('What was it for?'); return; }
    if (amountWhy) { setError(amountWhy); return; }
    if (typedWhy) { setError(typedWhy); return; }
    if (foreign && !keep && !fx) { setError('Still finding the rate. Try again in a moment.'); return; }
    const row = priced({
      ...(initial ? { id: initial.id } : {}),
      label: draft.label.trim().slice(0, 200),
      amount: Number(draft.amount),
      currency: draft.currency,
      spent_on: draft.spent_on || null,
      category: draft.category,
      paid_by: draft.paid_by || null,
    }, currency, rate);
    setBusy(true);
    try {
      await saveExpense(row, { file, dropReceipt: dropped });
      onDone();
    } catch (e) {
      setError(e.message || 'Couldn’t save. Try again.');
    } finally {
      setBusy(false);
    }
  }

  async function remove() {
    const yes = await askConfirm({
      title: 'Remove spending?',
      body: `“${initial.label}” will be removed for everyone on the trip.`,
      confirmLabel: 'Remove',
    });
    if (yes) onRemove();
  }

  const hasReceipt = file || (initial && initial.receipt_path && !dropped);
  const id = initial ? `sp-${initial.id.slice(0, 8)}` : 'sp-new';
  return (
    <form style={{ marginBottom: initial ? 4 : 14 }} onSubmit={(e) => { e.preventDefault(); save(); }}>
      <div className="row">
        <div className="field">
          <label className="label" htmlFor={`${id}-what`}>What</label>
          <input id={`${id}-what`} className="input" value={draft.label} maxLength={200} autoFocus
            placeholder="Dinner at Kyubey" onChange={(e) => set({ label: e.target.value })} />
        </div>
        <div className="field">
          <label className="label" htmlFor={`${id}-day`}>Day</label>
          <DateField id={`${id}-day`} label="Day" value={draft.spent_on} onChange={(v) => set({ spent_on: v })} />
        </div>
      </div>
      <div className="row">
        <div className="field">
          <label className="label" htmlFor={`${id}-amount`}>Amount</label>
          <input id={`${id}-amount`} className="input mono" inputMode="decimal" value={draft.amount}
            placeholder="18500" onChange={(e) => set({ amount: e.target.value })} />
          {preview && preview.amount_trip != null ? (
            <div className="tiny dim" style={{ marginTop: 4 }}>
              {`≈ ${money(preview.amount_trip, currency)} · ${rateNote(preview)}`}
            </div>
          ) : null}
        </div>
        <div className="field">
          <label className="label" htmlFor={`${id}-cur`}>Currency</label>
          <Select id={`${id}-cur`} label="Currency" value={draft.currency}
            onChange={(v) => set({ currency: v })}
            options={[...new Set([currency, ...CURRENCIES, draft.currency])].map((c) => ({ value: c, label: c }))} />
        </div>
        {needsTyped ? (
          <div className="field">
            <label className="label" htmlFor={`${id}-typed`}>{`In ${currency}`}</label>
            <input id={`${id}-typed`} className="input mono" inputMode="decimal" value={typed}
              onChange={(e) => { setTyped(e.target.value); setError(''); }} />
          </div>
        ) : null}
      </div>
      <div className="row">
        <div className="field">
          <label className="label" htmlFor={`${id}-type`}>Type</label>
          <Select id={`${id}-type`} label="Type" value={draft.category} onChange={(v) => set({ category: v })}
            options={CATEGORIES.map((c) => ({ value: c.id, label: c.label }))} />
        </div>
        <div className="field">
          <label className="label" htmlFor={`${id}-paid`}>Paid by</label>
          <Select id={`${id}-paid`} label="Paid by" value={draft.paid_by} onChange={(v) => set({ paid_by: v })}
            options={[{ value: '', label: 'Not said' }, ...members.map((m) => ({ value: m.user_id, label: m.display_name || m.email || 'Traveller' }))]} />
        </div>
      </div>
      <div className="field">
        <span className="label" id={`${id}-receipt`}>Receipt</span>
        <div className="filechips" role="group" aria-labelledby={`${id}-receipt`}>
          {hasReceipt ? (
            <span className="filechip">
              <Paperclip size={14} aria-hidden="true" />
              <span className="filechip-name">{file ? file.name : initial.receipt_name || 'Receipt'}</span>
              <button className="filechip-x" type="button" aria-label="Take the receipt off" data-tip="Take off"
                onClick={() => { setFile(null); setDropped(true); }}><X size={14} /></button>
            </span>
          ) : null}
          <button className="btn sm" type="button" onClick={() => pick.current && pick.current.click()}>
            <Paperclip size={15} /> {hasReceipt ? 'Replace' : 'Attach'}
          </button>
          <input ref={pick} type="file" accept={RECEIPT_ACCEPT} hidden
            onChange={(e) => {
              const f = e.target.files && e.target.files[0];
              e.target.value = '';
              if (!f) return;
              const why = receiptProblem(f);
              if (why) { setError(why); return; }
              setFile(f); setDropped(false); setError('');
            }} />
        </div>
      </div>
      {error ? <p className="err" role="alert">{error}</p> : null}
      <div className="cmd-actions">
        {onRemove ? (
          <button className="btn sm danger" type="button" disabled={busy} onClick={remove}>Remove</button>
        ) : null}
        <span className="tiny dim" />
        <button className="btn sm" type="button" disabled={busy} onClick={onDone}>Cancel</button>
        <button className="btn sm primary" type="submit" disabled={busy}>{busy ? 'Saving' : 'Save'}</button>
      </div>
    </form>
  );
}
