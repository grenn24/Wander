'use client';

import { useState } from 'react';
import { Loader2, TriangleAlert, Trash2 } from 'lucide-react';
import { useApp } from '@/components/AppProvider';
import ConfirmModal from '@/components/ConfirmModal';
import useKept from '@/components/useKept';
import { SettingRow } from '@/components/SettingRow';
import { authHeader } from '@/lib/supabase';
import { CONFIRM_WORD } from '@/lib/accountDeletion';

/**
 * Deleting the account, at the bottom of Settings (app/account).
 *
 * It used to be an email to an address on the privacy page. Now the server
 * first says what would happen to each trip (app/api/account), so the
 * confirmation can name them: the ones that go, the shared ones that pass to
 * someone else, the ones you are only taken off. Typing the word is the last
 * step, because there is no undo.
 */

const SHOWN = 5;

function TripList({ trips, line }) {
  const more = trips.length - SHOWN;
  return (
    <ul className="delete-trips">
      {trips.slice(0, SHOWN).map((t, i) => <li key={i}>{line(t)}</li>)}
      {more > 0 ? <li className="dim">and {more} more</li> : null}
    </ul>
  );
}

export default function DeleteAccount() {
  const { signOut } = useApp();
  const [plan, setPlan] = useState(null); // what would happen; set while asking
  const shown = useKept(plan);
  const [typed, setTyped] = useState('');
  const [busy, setBusy] = useState(''); // 'look' | 'delete'
  const [error, setError] = useState('');
  const ready = typed.trim().toLowerCase() === CONFIRM_WORD;

  async function ask() {
    setBusy('look'); setError('');
    try {
      const res = await fetch('/api/account', { headers: await authHeader() });
      const body = await res.json().catch(() => ({}));
      if (!res.ok) { setError(body.error || 'Could not look up your trips. Try again.'); return; }
      setTyped('');
      setPlan(body);
    } catch (e) {
      setError('The connection dropped. Try again.');
    } finally {
      setBusy('');
    }
  }

  async function confirm() {
    if (busy || !ready) return;
    setBusy('delete'); setError('');
    try {
      const res = await fetch('/api/account', {
        method: 'DELETE',
        headers: { 'Content-Type': 'application/json', ...(await authHeader()) },
        body: JSON.stringify({ confirm: typed }),
      });
      const body = await res.json().catch(() => ({}));
      if (!res.ok) {
        setError(body.error || 'Could not delete your account. Nothing was deleted.');
        setBusy('');
        return;
      }
      // Still busy on purpose: nothing here should be pressed on the way out.
      // Signing out also clears this browser's offline copies of trips.
      await signOut('/goodbye');
    } catch (e) {
      setError('The connection dropped before an answer came back. Reload to see whether it went through.');
      setBusy('');
    }
  }

  const p = shown.value;
  return (
    <>
      <SettingRow name="Delete account"
        sub="Removes your account and what only you can see. Trips you share stay with the people on them."
        more={!plan && error ? <p className="err" role="alert"><TriangleAlert size={14} /> {error}</p> : null}>
        <button className="btn sm danger" type="button" disabled={!!busy} onClick={ask}>
          {busy === 'look' ? <Loader2 size={15} className="spin" /> : <Trash2 size={15} />} Delete account
        </button>
      </SettingRow>

      {p ? (
        <ConfirmModal leaving={shown.leaving} title="Delete your account?"
          confirmLabel={busy === 'delete' ? 'Deleting…' : 'Delete account'}
          confirmDisabled={!ready || busy === 'delete'}
          onClose={() => { if (busy !== 'delete') { setPlan(null); setError(''); } }}
          onConfirm={confirm}>
          <div className="delete-plan">
            <p><b>This can’t be undone.</b> You will be signed out, and the account cannot be brought back.</p>
            {p.removed.length ? (
              <div>
                <p>Deleted for good, as only you are on {p.removed.length === 1 ? 'it' : 'them'}:</p>
                <TripList trips={p.removed} line={(t) => t.name} />
              </div>
            ) : null}
            {p.handed.length ? (
              <div>
                <p>Kept for the others, who take {p.handed.length === 1 ? 'it' : 'them'} over:</p>
                <TripList trips={p.handed} line={(t) => `${t.name} — to ${t.toName}`} />
              </div>
            ) : null}
            {p.left.length ? (
              <div>
                <p>You are taken off, and {p.left.length === 1 ? 'it stays' : 'they stay'} with {p.left.length === 1 ? 'its' : 'their'} owner:</p>
                <TripList trips={p.left} line={(t) => t.name} />
              </div>
            ) : null}
            <p>Your saved places, favourites, Assistant chats and Google Calendar connection go too.</p>
            <div className="field" style={{ margin: 0 }}>
              <label className="label" htmlFor="delete-confirm">Type “{CONFIRM_WORD}” to confirm</label>
              <input id="delete-confirm" className="input" value={typed} autoComplete="off"
                autoCapitalize="none" spellCheck={false} disabled={busy === 'delete'}
                onChange={(e) => { setTyped(e.target.value); setError(''); }} />
            </div>
            {error ? <p className="err" role="alert"><TriangleAlert size={14} /> {error}</p> : null}
          </div>
        </ConfirmModal>
      ) : null}
    </>
  );
}
