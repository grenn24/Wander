'use client';
import { useEffect, useLayoutEffect, useRef, useState, useSyncExternalStore } from 'react';
import { fmtDay } from '@/lib/util';
import { createNotesSync } from '@/lib/notesSync';
import NotesEditor from '@/components/NotesEditor';
import s from './Notes.module.css';

/*
 * The notes are Markdown (lib/notesMarkdown.js), edited as formatted text or
 * as the Markdown itself. Which, is this device's choice and nobody else's:
 * kept in localStorage, so it is known before the first paint after a
 * client-side move and swaps in once after a full load (the server cannot
 * see it). Both edit the same text through the same sync (lib/notesSync.js).
 */
const VIEW_KEY = 'wander:notes-view';
const viewers = new Set();
const readView = () => {
  try { return localStorage.getItem(VIEW_KEY) === 'markdown' ? 'markdown' : 'formatted'; } catch { return 'formatted'; }
};
function watchView(fn) {
  viewers.add(fn);
  const other = (e) => { if (e.key === VIEW_KEY) fn(); };
  window.addEventListener('storage', other);
  return () => { viewers.delete(fn); window.removeEventListener('storage', other); };
}
function chooseView(view) {
  try { localStorage.setItem(VIEW_KEY, view); } catch { /* Private mode: this visit only. */ }
  viewers.forEach((fn) => fn());
}

function ViewSwitch({ view }) {
  return (
    <div className={`viewswap ${s.views}`} role="group" aria-label="Edit the notes as">
      <button type="button" className="viewswap-b" aria-pressed={view !== 'markdown'} onClick={() => chooseView('formatted')}>
        Formatted
      </button>
      <button type="button" className="viewswap-b" aria-pressed={view === 'markdown'} onClick={() => chooseView('markdown')}>
        Markdown
      </button>
    </div>
  );
}

// The Markdown itself, in a box as tall as the text: one scroll, the page's.
function MarkdownBox({ text, onChange }) {
  const ref = useRef(null);
  useLayoutEffect(() => {
    const el = ref.current;
    if (!el) return undefined;
    const fit = () => { el.style.height = 'auto'; el.style.height = `${el.scrollHeight + 2}px`; };
    fit();
    window.addEventListener('resize', fit);
    return () => window.removeEventListener('resize', fit);
  }, [text]);
  return (
    <textarea ref={ref} className={`textarea ${s.markdown}`} value={text} spellCheck
      placeholder="Visa notes, transit passes, restaurant shortlist, who is paying for what…"
      aria-label="Trip notes, in Markdown" aria-describedby="notes-markdown-hint"
      onChange={(e) => onChange(e.target.value)} />
  );
}

export default function Notes({ trip, activities, onSave }) {
  const [{ text, status, incoming }, setState] = useState({ text: trip.notes || '', status: '', incoming: null });
  const sync = useRef(null);
  const saveRef = useRef(onSave);
  saveRef.current = onSave;
  const tripId = trip.id;
  const view = useSyncExternalStore(watchView, readView, () => null);

  useEffect(() => {
    setState({ text: trip.notes || '', status: '', incoming: null });
    const editor = createNotesSync(trip.notes || '', { save: (value) => saveRef.current(value), publish: setState });
    sync.current = editor;
    return () => editor.dispose();
  }, [tripId]); // eslint-disable-line react-hooks/exhaustive-deps

  useEffect(() => {
    sync.current?.receive(trip.notes || '');
  }, [tripId, trip.notes]);

  const refs = activities.filter((a) => (a.booking_ref || '').trim());
  const change = (value) => sync.current?.change(value);

  return (
    <div>
      <div className="page-head spread">
        <div>
          <h2>Notes</h2>
          <div className="small muted">Shared with everyone on this trip</div>
        </div>
        <div className={`page-head-acts ${s.acts}`}>
          <span className="small dim" role="status">{status}</span>
          {status === 'Could not save' && <button className="btn sm" onClick={() => sync.current?.retry()}>Retry</button>}
          <ViewSwitch view={view} />
        </div>
      </div>

      {incoming !== null ? (
        <div className="card notice" style={{ marginBottom: 12 }}>
          <div className="spread">
            <span className="small">Someone else edited these notes while you were typing.</span>
            <div className="chiprow">
              <button className="btn sm" onClick={() => sync.current?.useTheirs()}>Use theirs</button>
              <button className="btn sm" onClick={() => sync.current?.keepMine()}>Keep mine</button>
            </div>
          </div>
        </div>
      ) : null}

      <div className={s.notes}>
        {view === 'markdown' ? (
          <>
            <MarkdownBox text={text} onChange={change} />
            <p className={`tiny dim ${s.hint}`} id="notes-markdown-hint">
              <code># Heading</code> <code>**bold**</code> <code>- list</code> <code>- [ ] checkbox</code> <code>[link](https://…)</code>
            </p>
          </>
        ) : (
          <NotesEditor key={tripId} text={text} onChange={change} />
        )}
      </div>

      {refs.length ? (
        <div className="card" style={{ marginTop: 16 }}>
          <h3 style={{ marginBottom: 10 }}>Booking references</h3>
          <table className="data">
            <thead><tr><th>Item</th><th>Day</th><th>Reference</th></tr></thead>
            <tbody>
              {refs.map((a) => (
                <tr key={a.id}>
                  <td>{a.title}</td>
                  <td className="muted day">{fmtDay(a.day)}</td>
                  <td className="mono">{a.booking_ref}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      ) : null}

    </div>
  );
}
