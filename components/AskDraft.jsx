'use client';
import { useEffect, useMemo, useRef, useState } from 'react';
import {
  Check, Copy, ExternalLink, Loader2, Mail, SquarePen,
} from 'lucide-react';
import GrowArea from '@/components/GrowArea';
import NotesEditor, { NotesStill } from '@/components/NotesEditor';
import { draftText, mailLinks, parseDraft } from '@/lib/askDraft';
import { draftHtml, draftPlain } from '@/lib/draftText';
import s from './AskDraft.module.css';

/*
 * Something the Assistant wrote for them to send (lib/askDraft.js): an email,
 * or a message, as an editor in the answer. It is read as it is written, and
 * once the answer is finished it is theirs to change where it stands, copy,
 * and open in Gmail or their own mail app. Sending stays with them: the app
 * reads their Gmail and cannot write to it.
 *
 * Every change is saved into the answer (`onSave`), so it is there when the
 * chat is opened again and it is what "make it shorter" starts from.
 */

const FIELDS = [['to', 'To'], ['cc', 'Cc'], ['bcc', 'Bcc'], ['subject', 'Subject']];
const PAUSE = 700; // typing has stopped for this long: keep it

// The words with their formatting where the browser can, as plain text where it cannot.
async function copyDraft(body) {
  const text = draftPlain(body);
  try {
    await navigator.clipboard.write([new ClipboardItem({
      'text/html': new Blob([draftHtml(body)], { type: 'text/html' }),
      'text/plain': new Blob([text], { type: 'text/plain' }),
    })]);
  } catch {
    await navigator.clipboard.writeText(text);
  }
}

function CopyDraft({ body, disabled }) {
  const [state, setState] = useState('');
  useEffect(() => {
    if (!state) return undefined;
    const t = setTimeout(() => setState(''), state === 'failed' ? 4000 : 1500);
    return () => clearTimeout(t);
  }, [state]);
  return (
    <button type="button" className="btn ghost sm" disabled={disabled}
      onClick={() => copyDraft(body).then(() => setState('done'), () => setState('failed'))}>
      {state === 'done' ? <Check size={15} aria-hidden="true" /> : <Copy size={15} aria-hidden="true" />}
      <span role="status">{state === 'done' ? 'Copied' : state === 'failed' ? 'Could not copy' : 'Copy'}</span>
    </button>
  );
}

/* What both states of the card share: its name, Copy, and the lines above the words. */
function Card({ draft, still = false, onField, onEnter, onBlur, children }) {
  const email = draft.kind === 'email';
  const Icon = email ? Mail : SquarePen;
  // Cc and Bcc have a line only when the draft came with one; emptied, it stays.
  const [extra] = useState(() => new Set(['cc', 'bcc'].filter((k) => draft[k])));
  const shown = FIELDS.filter(([k]) => k === 'to' || k === 'subject' || extra.has(k) || draft[k]);
  return (
    // The chat around it is read out as it grows; what they type here is not news to them.
    <section className={s.draft} aria-label={email ? 'Email draft' : 'Draft'} aria-live="off" onBlur={onBlur}>
      <div className={s.head}>
        <Icon size={15} aria-hidden="true" />
        <span className={s.name}>{email ? 'Email' : draft.title || 'Draft'}</span>
        <CopyDraft body={draft.body} disabled={still || !draft.body.trim()} />
      </div>
      {email ? (
        <div className={s.fields}>
          {shown.map(([k, label]) => (
            <label key={k} className={s.field}>
              <span className={s.label}>{label}</span>
              {/* A subject wraps rather than running out of sight on a phone. */}
              <GrowArea className={s.value} value={draft[k]} readOnly={still} spellCheck={k === 'subject'}
                inputMode={k === 'subject' ? undefined : 'email'} autoCapitalize={k === 'subject' ? undefined : 'off'}
                placeholder={still ? '' : k === 'subject' ? 'Add a subject' : 'Add an email address'}
                enterKeyHint="next" onSubmit={onEnter}
                onChange={(e) => {
                  // One line each. A phone's Enter types a break rather than submitting, so it moves on here.
                  if (e.nativeEvent.inputType === 'insertLineBreak') onEnter();
                  else onField(k, e.target.value.replace(/\s*\n\s*/g, ' '));
                }} />
            </label>
          ))}
        </div>
      ) : null}
      {children}
    </section>
  );
}

/* Where it goes from here. A link carries plain text and only so much of it. */
function SendRow({ draft }) {
  const [windows, setWindows] = useState(false);
  useEffect(() => { setWindows(/Windows/i.test(navigator.userAgent)); }, []);
  const [pasted, setPasted] = useState(false);
  const links = useMemo(() => mailLinks(draft, draftPlain(draft.body), { windows }), [draft, windows]);
  // Too long for the link: the words go on the clipboard as the message opens.
  const carry = (link) => () => {
    setPasted(false);
    if (link.cut) copyDraft(draft.body).then(() => setPasted(true), () => {});
  };
  return (
    <div className={s.foot}>
      <a className="btn sm" href={links.gmail.href} target="_blank" rel="noopener noreferrer" onClick={carry(links.gmail)}>
        <ExternalLink size={14} aria-hidden="true" /> Open in Gmail
      </a>
      <a className="btn ghost sm" href={links.mailto.href} onClick={carry(links.mailto)}>
        <Mail size={14} aria-hidden="true" /> Mail app
      </a>
      {pasted ? <span className="small muted" role="status">Too long to carry across. It is copied: paste it in.</span> : null}
    </div>
  );
}

function DraftEditor({ kind, raw, onSave }) {
  const [draft, setDraft] = useState(() => parseDraft(raw, kind));
  const now = useRef(draft); // as last typed, for a save that runs later
  const own = useRef(raw); // the block's text as this card last read or wrote it
  const timer = useRef(0);
  const save = useRef(onSave);
  save.current = onSave;
  const body = useRef(null);

  function keep() {
    if (!timer.current) return;
    clearTimeout(timer.current);
    timer.current = 0;
    own.current = draftText(now.current);
    save.current(now.current);
  }
  const keepRef = useRef(keep);
  keepRef.current = keep;
  // Leaving the tab part way through a sentence keeps it.
  useEffect(() => () => keepRef.current(), []);

  function change(patch) {
    now.current = { ...now.current, ...patch };
    setDraft(now.current);
    clearTimeout(timer.current);
    timer.current = setTimeout(() => keepRef.current(), PAUSE);
  }

  // Changed from somewhere else: the chat read again from the database.
  useEffect(() => {
    if (raw === own.current || timer.current) return;
    own.current = raw;
    now.current = parseDraft(raw, kind);
    setDraft(now.current);
  }, [raw, kind]);

  // Focused here and now: Tiptap's own focus waits a frame, and a letter typed
  // straight after Enter went into the subject.
  function intoWords() {
    if (!body.current) return;
    body.current.view.focus();
    body.current.commands.focus('start');
  }

  return (
    <Card draft={draft} onField={(k, v) => change({ [k]: v })} onBlur={keep} onEnter={intoWords}>
      <NotesEditor compact text={draft.body} label={kind === 'email' ? 'Email text' : 'Draft text'}
        placeholder="Write something…" copyAs={draftPlain} handle={body}
        onChange={(md) => change({ body: md })} />
      {kind === 'email' ? <SendRow draft={draft} /> : null}
    </Card>
  );
}

/** `raw` is the block's text; `writing`, more of the answer is on its way, so it is only read. */
export default function AskDraft({ kind, raw, writing, onSave }) {
  const live = useMemo(() => (writing ? parseDraft(raw, kind, { writing: true }) : null), [writing, raw, kind]);
  if (!live) return <DraftEditor kind={kind} raw={raw} onSave={onSave} />;
  return (
    <Card draft={live} still>
      <NotesStill compact text={live.body}>
        <span className={`small muted ${s.writing}`}><Loader2 size={14} className="spin" aria-hidden="true" /> Writing</span>
      </NotesStill>
    </Card>
  );
}
