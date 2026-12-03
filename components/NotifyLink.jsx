'use client';

import { useState } from 'react';
import Link from 'next/link';
import { Loader2 } from 'lucide-react';

/*
 * The button on the page an email's link opens (app/notifications): Confirm,
 * or Stop the emails. Only pressing it acts (app/api/notify/link).
 */
export default function NotifyLink({ action, token }) {
  const [busy, setBusy] = useState(false);
  const [done, setDone] = useState('');
  const [error, setError] = useState('');

  if (!action || !token) {
    return (
      <p>
        This link is not complete. Open it from the email again, or change your email
        notifications in <Link href="/account?section=notifications">Settings</Link>.
      </p>
    );
  }

  async function go() {
    setBusy(true);
    setError('');
    try {
      const res = await fetch(`/api/notify/link?do=${action}&t=${encodeURIComponent(token)}`, { method: 'POST' });
      const json = await res.json().catch(() => ({}));
      if (!res.ok) setError(json.error || 'Something went wrong. Try again.');
      else setDone(json.done);
    } catch {
      setError('Could not reach Wander. Check the connection and try again.');
    }
    setBusy(false);
  }

  if (done === 'confirmed') {
    return (
      <p>
        Confirmed. Your briefings start with the next trip day. Change when they come or what is in
        them in <Link href="/account?section=notifications">Settings</Link>.
      </p>
    );
  }
  if (done === 'unsubscribed') {
    return (
      <p>
        Done. Wander will not email you again unless you turn notifications back on in{' '}
        <Link href="/account?section=notifications">Settings</Link>.
      </p>
    );
  }

  return (
    <>
      <p>
        {action === 'confirm'
          ? 'Confirm this is your address, and Wander starts sending your daily trip briefings to it.'
          : 'Stop all email notifications from Wander, for every trip. You can turn them on again in Settings.'}
      </p>
      <p>
        <button className="btn primary" type="button" disabled={busy} onClick={go}>
          {busy ? <Loader2 size={15} className="spin" aria-hidden="true" /> : null}
          {action === 'confirm' ? 'Yes, send them' : 'Stop the emails'}
        </button>
      </p>
      {error ? <p role="alert">{error}</p> : null}
    </>
  );
}
