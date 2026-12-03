'use client';

import { useRef, useState } from 'react';
import { Check, Loader2, TriangleAlert } from 'lucide-react';
import { useApp } from '@/components/AppProvider';
import { SettingRow } from '@/components/SettingRow';
import { colorFor, initials } from '@/lib/util';

/**
 * Your name, on the Settings page (app/account).
 *
 * It was set once at sign-up and could not be changed anywhere after, though
 * everyone on a shared trip sees it. Trips stopped having a name field of
 * their own (People.jsx) so that there is one answer; this is where that
 * answer is changed, and saveDisplayName (AppProvider) copies it onto every
 * trip you are on.
 */
export default function AccountName() {
  const { displayName, saveDisplayName } = useApp();
  const [editing, setEditing] = useState(false);
  const [text, setText] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const change = useRef(null);

  function open() {
    setText(displayName || '');
    setError('');
    setEditing(true);
  }

  function close() {
    setEditing(false);
    setError('');
    requestAnimationFrame(() => change.current?.focus({ preventScroll: true }));
  }

  async function save(e) {
    e.preventDefault();
    if (busy) return;
    const next = text.trim();
    if (!next) { setError('Your name can’t be empty.'); return; }
    if (next === displayName) { close(); return; }
    setBusy(true); setError('');
    try {
      await saveDisplayName(next);
      close();
    } catch (err) {
      setError('Could not save your name. Try again.');
    } finally {
      setBusy(false);
    }
  }

  const form = editing ? (
    <>
      <form className="tset-row" onSubmit={save}>
        <input className="input" value={text} autoFocus maxLength={40} autoComplete="name"
          aria-labelledby="account-name"
          onFocus={(e) => e.target.select()}
          onChange={(e) => { setText(e.target.value); setError(''); }}
          onKeyDown={(e) => { if (e.key === 'Escape' && !busy) { e.preventDefault(); close(); } }} />
        <button className="btn primary" type="submit" disabled={busy || !text.trim()}>
          {busy ? <Loader2 size={15} className="spin" /> : <Check size={15} />} Save
        </button>
        <button className="btn ghost" type="button" disabled={busy} onClick={close}>Cancel</button>
      </form>
      <p className="tiny dim tset-foot">Everyone on your trips sees this name, on every trip you are on.</p>
    </>
  ) : null;

  return (
    <SettingRow
      name="Name" nameId="account-name" sub={displayName || 'Not set'}
      lead={(
        <span className="avatar" aria-hidden="true" style={{ background: colorFor(displayName || '?') }}>
          {initials(displayName || '?')}
        </span>
      )}
      more={form || error ? (
        <>
          {form}
          {error ? <p className="err" role="alert" style={form ? { marginTop: 12 } : null}><TriangleAlert size={14} /> {error}</p> : null}
        </>
      ) : null}
    >
      {!editing ? (
        <button ref={change} className="btn sm" type="button" aria-label="Change name"
          onClick={open}>Change</button>
      ) : null}
    </SettingRow>
  );
}
