'use client';
import { useEffect, useState } from 'react';
import { Loader2, Mail, X } from 'lucide-react';
import { useApp } from '@/components/AppProvider';

/**
 * Asked to check their email, with no Gmail to read: not connected, or the
 * grant has lapsed (MAIL_NOTICES, lib/mailTool.js). One button goes to Google
 * and comes back to this page, as the Assistant's calendar prompt does
 * (CalendarNeeded, components/AskChanges.jsx).
 *
 * In the question box of whichever asked: `box` "qa" is the line under a day,
 * "cmdq" the command bar. `keep` ({ key, text }) is what they wrote, kept for
 * this tab across the trip to Google: takeKept(key) gives it back on return.
 */
const KEPT = 'wander:gmail-line:';

export function takeKept(key) {
  try {
    const line = window.sessionStorage.getItem(KEPT + key);
    if (line != null) window.sessionStorage.removeItem(KEPT + key);
    return line || '';
  } catch {
    return ''; // storage blocked
  }
}

export default function GmailNeeded({
  notice, box = 'qa', keep = null, onClose,
}) {
  const { connectGoogle } = useApp();
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState('');

  // Back from Google's consent screen can bring this page back as it was left.
  useEffect(() => {
    const back = (e) => { if (e.persisted) setBusy(false); };
    window.addEventListener('pageshow', back);
    return () => window.removeEventListener('pageshow', back);
  }, []);

  async function connect() {
    setErr(''); setBusy(true);
    try { if (keep && keep.text) window.sessionStorage.setItem(KEPT + keep.key, keep.text); } catch { /* storage blocked */ }
    try {
      await connectGoogle('gmail'); // leaves for Google
    } catch (e) {
      if (keep) takeKept(keep.key);
      setErr((e && e.message) || 'Could not start the connection.');
      setBusy(false);
    }
  }

  const button = (
    <button className="btn sm primary" type="button" disabled={busy} onClick={connect}>
      {busy ? <Loader2 size={14} className="spin" /> : <Mail size={14} />}
      {' '}Connect Gmail
    </button>
  );

  if (box === 'cmdq') {
    return (
      <div className="cmdq ck-pad" role="alert">
        <p className="cmdq-ask"><Mail size={14} aria-hidden="true" />{notice.error}</p>
        <div className="cmdq-foot">
          <span className="tiny dim">You&rsquo;ll come back here.</span>
          {button}
        </div>
        {err ? <p className="err">{err}</p> : null}
      </div>
    );
  }
  return (
    <div className="qa-ask" role="alert">
      <div className="qa-ask-q">
        <Mail size={14} aria-hidden="true" />
        <span>{notice.error}</span>
      </div>
      <div className="qa-ask-row">
        {button}
        <button className="btn ghost sm icon-btn" type="button" data-tip="Cancel" aria-label="Cancel"
          onClick={onClose}><X size={14} /></button>
      </div>
      {err ? <div className="err">{err}</div> : null}
    </div>
  );
}
