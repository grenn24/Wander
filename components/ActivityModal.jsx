'use client';
import { useCallback, useEffect, useRef, useState } from 'react';
import { X, Loader2, MapPin, Paperclip, FileText, FileImage } from 'lucide-react';
import { CATEGORIES, amountError, fmtDay } from '@/lib/util';
import { categoryIcon, categoryTint } from '@/lib/icons';
import { TRANSPORT, transportOf } from '@/lib/transport';
import { searchPlaces } from '@/lib/geo';
import TimezoneField from '@/components/TimezoneField';
import Select from '@/components/Select';
import DateField from '@/components/DateField';
import { hasStayDates, lodgingError, cleanLodging } from '@/lib/lodging';
import ActivityMap from '@/components/ActivityMap';
import TimeField from '@/components/TimeField';
import { googleMapsAvailable } from '@/components/GoogleMap';
import { useModalChrome } from '@/lib/useModal';
import useBackClose from '@/lib/useBackClose';
import useSheetDismiss from '@/components/useSheetDismiss';
import { useShortcut } from '@/lib/modKey';
import { useApp } from '@/components/AppProvider';
import dynamic from 'next/dynamic';
import Lightbox from '@/components/Lightbox';
import { ACCEPT, checkFiles, fileKind, fileLink, fileSize, isPicture } from '@/lib/activityFiles';

// Only in the browser, and only once a file is opened: it brings pdf.js.
const FileViewer = dynamic(() => import('@/components/FileViewer'), { ssr: false });

/**
 * Whether there is room to put the map beside the form.
 *
 * Asked in JavaScript rather than answered in CSS because only one map may
 * exist: a Google map built inside a display:none column measures zero and
 * comes back blank when the column is shown. Crossing the breakpoint rebuilds
 * it, which is the correct amount of work for something that happens when you
 * drag a window edge.
 */
const ROOM = '(min-width: 900px)';

function useRoomForMap() {
  /*
   * Read before the first render, not after it.
   *
   * Starting at false and correcting in an effect meant every modal on a
   * desktop opened in the one-column layout for a frame and then rebuilt
   * itself in two — a 60-pixel lurch a tenth of a second after it appeared,
   * which is exactly when someone is looking at it. There is no server render
   * to disagree with here: this component only ever mounts on a click.
   */
  const [wide, setWide] = useState(
    () => typeof window !== 'undefined' && window.matchMedia(ROOM).matches,
  );
  useEffect(() => {
    const m = window.matchMedia(ROOM);
    const read = () => setWide(m.matches);
    read();
    m.addEventListener('change', read);
    return () => m.removeEventListener('change', read);
  }, []);
  return wide;
}

export default function ActivityModal({
  draft, days, currency, onChange, onSave, onDelete, onClose, leaving = false,
  files = null, onAttach, onRemoveFile, addressed = false,
  // A stop the Assistant proposed, being fixed before it is applied: Save
  // keeps the edit in the proposal, and there is nothing to delete.
  saveLabel = null,
}) {
  const [hits, setHits] = useState([]);
  const saveKey = useShortcut('↵');
  const [searching, setSearching] = useState(false);
  const [geoErr, setGeoErr] = useState('');
  const [active, setActive] = useState(-1);
  const [confirm, setConfirm] = useState(''); // '' | 'delete' | 'discard'
  const [mapExpanded, setMapExpanded] = useState(false);
  // What the map panel has made of the words so far, so the field can say it.
  const [guess, setGuess] = useState({ busy: false, place: null });
  const pristine = useRef(JSON.stringify(draft));
  // Suggestions answer typing. Without this, opening an activity that has a
  // written location dropped a list of alternatives over the form before
  // anyone had touched anything.
  const typed = useRef(false);
  const boxRef = useRef(null);
  const wide = useRoomForMap();

  const set = (patch) => onChange({ ...draft, ...patch });
  /*
   * Files are kept out of the draft. On a saved activity they are stored the
   * moment they are picked, as a cover is; a new one has nowhere to put them
   * yet, so they wait here and go up once it is saved.
   */
  const [queued, setQueued] = useState([]);
  const dirty = JSON.stringify(draft) !== pristine.current || queued.length > 0;

  const attemptClose = useCallback(() => {
    if (dirty) setConfirm('discard'); else onClose();
  }, [dirty, onClose]);

  /*
   * Nothing to save is not a thing to offer.
   *
   * Saving an activity you only opened to look at writes an updated_at, shows
   * a toast and tells everyone else on the trip that something changed, all
   * for no change at all. A new one needs a name before it is anything.
   */
  const stayError = draft.category === 'lodging' ? lodgingError(draft.details) : '';
  // "1,200" used to save as a cost of nothing.
  const costError = amountError(draft.cost);
  const canSave = !stayError && !costError && (draft.id ? dirty : !!(draft.title || '').trim());
  const outsideStay = hasStayDates(draft) && ['check_in_date', 'check_out_date']
    .some((key) => draft.details[key] && !days.includes(draft.details[key]));
  function save() {
    if (!canSave) return;
    if (outsideStay && confirm !== 'outside') { setConfirm('outside'); return; }
    onSave(draft, queued);
  }

  // A question asked over the editor takes Escape and the save keys itself:
  // both dialogs listen on the document, and this one listens first.
  const asking = useRef(false);
  const escape = () => { if (asking.current) return; if (mapExpanded) closeMap(); else attemptClose(); };
  useModalChrome({
    onEscape: escape,
    onSubmit: () => { if (!asking.current && !mapExpanded && !confirm) save(); },
  });
  // Back does what Escape does, so unsaved changes are asked about first. A
  // saved stop's editor has an address of its own (?stop=<id>) where the page
  // reads it back: a reload or a link opens it again.
  useBackClose(!leaving, escape, addressed && draft.id ? ['stop', draft.id] : null);
  // On a phone this is a sheet, and a sheet can be pushed away by its head.
  const pull = useSheetDismiss({ ref: boxRef, onClose: attemptClose });

  /*
   * The dialog takes focus, not the first field in it.
   *
   * Putting the caret in "What" raises the keyboard the moment the editor
   * opens, which on a phone covers half of what you came to look at — and most
   * openings are to check a time or a place, not to rename anything. Focus
   * still has to leave the page behind, or Escape and the tab order would stay
   * out there, so it lands on the dialog itself: announced by screen readers,
   * and no keyboard until someone asks for one by tapping a field.
   */
  useEffect(() => {
    const el = boxRef.current;
    if (el) el.focus({ preventScroll: true });
  }, []);

  const pinned = draft.lat != null && draft.lng != null && draft.lat !== '';
  /*
   * Only what was actually chosen.
   *
   * This used to fall back to 'flight' when nothing had been picked, which
   * meant a taxi to the hotel opened with Flight selected and boxes for the
   * airline, the flight number and the gate. Nothing had classified it as a
   * flight — the form had simply defaulted to the top of the list and then
   * shown the default as though it were an answer.
   */
  const mode = draft.category === 'transport'
    ? transportOf(draft.subtype) : null;

  /*
   * Typing looks for matches; only picking one pins the activity.
   *
   * Those were the same act before, behind a Find button, and the text left in
   * the box afterwards looked identical whether or not anything had been
   * pinned — so an activity could read as located and never appear on the map.
   * Editing the text now clears the pin, because a pin that no longer matches
   * the words next to it is worse than none.
   */
  useEffect(() => {
    const term = (draft.location || '').trim();
    if (!typed.current || pinned || term.length < 3) {
      setHits([]); setGeoErr(''); return undefined;
    }
    let alive = true;
    const timer = setTimeout(async () => {
      setSearching(true); setGeoErr('');
      try {
        const places = await searchPlaces(term);
        if (!alive) return;
        setHits(places);
        setActive(-1);
        if (!places.length) setGeoErr(`Nothing matched “${term}”.`);
      } catch (err) {
        if (alive) setGeoErr('Place search is unavailable — you can still save without a pin.');
      } finally {
        if (alive) setSearching(false);
      }
    }, 320);
    return () => { alive = false; clearTimeout(timer); };
  }, [draft.location, pinned]);

  function choose(h) {
    set({
      location: h.label,
      lat: h.lat,
      lng: h.lng,
      place_id: h.place_id || null,
      photo_ref: h.photo_ref || null,
    });
    setHits([]); setGeoErr(''); setActive(-1);
  }

  function onLocationKey(e) {
    if (!hits.length) return;
    if (e.key === 'ArrowDown') { e.preventDefault(); setActive((i) => Math.min(hits.length - 1, i + 1)); }
    else if (e.key === 'ArrowUp') { e.preventDefault(); setActive((i) => Math.max(0, i - 1)); }
    else if (e.key === 'Enter' && active >= 0) { e.preventDefault(); choose(hits[active]); }
    else if (e.key === 'Escape') { setHits([]); setActive(-1); }
  }


  /*
   * The map goes beside the form when there is width for it and under the
   * location field when there is not.
   *
   * Beside, it is always there — an empty panel that fills in as you pick a
   * place is steadier than a modal that grows a column halfway through, and it
   * says what the field is for before anyone uses it. Underneath, it appears
   * only once there is something to draw: a phone has no room to spend on a
   * box explaining itself.
   */
  const hasMaps = googleMapsAvailable();
  const beside = hasMaps && wide;
  const under = hasMaps && !wide
    && (pinned || (draft.location || '').trim().length >= 3);

  const pick = (patch) => set(patch);

  function closeMap() {
    setMapExpanded(false);
    requestAnimationFrame(() => {
      if (boxRef.current) boxRef.current.focus({ preventScroll: true });
    });
  }

  /* Below three characters there is nothing to look up, so there is nothing
     for the guess to be about — and last search's answer must not hang around
     describing this one. */
  const said = (draft.location || '').trim().length >= 3;
  const found = said && !pinned && !guess.busy ? guess.place : null;

  /* One panel, two homes. Only ever rendered once — two of these would be two
     Google maps competing for the same activity. */
  const where = (compact, expanded = false) => (
    <ActivityMap draft={draft} onPick={pick} onGuess={setGuess} compact={compact}
      expanded={expanded} onExpand={expanded ? undefined : () => setMapExpanded(true)} />
  );

  /* ------------------------------------------------------------ files --- */
  const { supabase, askConfirm } = useApp();
  const picker = useRef(null);
  const [fileErr, setFileErr] = useState('');
  const [links, setLinks] = useState({}); // path -> { view, save } signed links
  const [viewing, setViewing] = useState(-1); // which picture the photo viewer shows
  const [opened, setOpened] = useState(null); // the file in the file viewer
  const attached = files && draft.id
    ? files.filter((f) => String(f.activity_id) === String(draft.id)) : [];
  const stored = attached.filter((f) => f.path && !f.uploading);
  const pictures = stored.filter((f) => isPicture(f.mime) && links[f.path]);

  // Links are asked for before anyone clicks: Download is a plain link, and a
  // phone will not follow one that is made after the tap. Asked again before
  // the last ones run out.
  const [linkRound, setLinkRound] = useState(0);
  useEffect(() => {
    const t = setInterval(() => setLinkRound((n) => n + 1), 30 * 60 * 1000);
    return () => clearInterval(t);
  }, []);
  const storedKey = stored.map((f) => f.path).join('|');
  useEffect(() => {
    if (!supabase || !stored.length) return undefined;
    let alive = true;
    // One signature per file: the download link is the same one with the name added.
    Promise.all(stored.map(async (f) => [f.path, { view: await fileLink(supabase, f), save: await fileLink(supabase, f, true) }]))
      .then((pairs) => { if (alive) setLinks(Object.fromEntries(pairs)); });
    return () => { alive = false; };
  }, [supabase, storedKey, linkRound]); // eslint-disable-line react-hooks/exhaustive-deps

  /* Pictures open in the photo viewer, which can zoom; everything else in the
     file viewer. Both have Download, and neither leaves the page. */
  function openFile(f) {
    const at = pictures.indexOf(f);
    if (at >= 0) setViewing(at); else setOpened(f);
  }

  function take(list) {
    const { ok, why } = checkFiles(list);
    setFileErr(why);
    if (!ok.length) return;
    if (draft.id) onAttach(draft.id, ok);
    else setQueued((was) => [...was, ...ok]);
  }

  async function removeStored(f) {
    asking.current = true;
    const yes = await askConfirm({
      title: 'Remove file?',
      body: `“${f.name}” will be removed for everyone on the trip.`,
      confirmLabel: 'Remove',
    });
    asking.current = false;
    if (yes) onRemoveFile(f);
  }

  const chipIcon = (f) => (isPicture(f.mime || (f.type || ''))
    ? <FileImage size={14} aria-hidden="true" /> : <FileText size={14} aria-hidden="true" />);

  const dropFiles = files ? {
    onDragOver: (e) => {
      if (Array.from(e.dataTransfer?.types || []).includes('Files')) {
        e.preventDefault(); e.dataTransfer.dropEffect = 'copy';
      }
    },
    onDrop: (e) => {
      if (!e.dataTransfer?.files?.length) return;
      e.preventDefault(); take(e.dataTransfer.files);
    },
  } : {};

  return (
    <div className="backdrop" data-state={leaving ? 'exit' : undefined}
      onMouseDown={(e) => { if (e.target === e.currentTarget) attemptClose(); }}>
      <div className={`modal${beside ? ' modal-wide' : ''}`} ref={boxRef} {...pull} {...dropFiles} tabIndex={-1}
        aria-hidden={mapExpanded ? 'true' : undefined}
        role="dialog" aria-modal="true" aria-label="Activity">
        <div className="modal-head">
          <h3>{draft.id ? 'Edit activity' : 'New activity'}</h3>
          <button className="btn ghost sm" onClick={attemptClose}
            data-tip="Close  Esc" aria-label="Close"><X size={15} /></button>
        </div>

        <div className="modal-split">
          <div className="modal-body">
            <div className="field">
              <label className="label" htmlFor="at">What</label>
              <input id="at" className="input" autoFocus value={draft.title || ''}
                placeholder="Senso-ji temple" onChange={(e) => set({ title: e.target.value })} />
            </div>

            <div className="row">
              {!hasStayDates(draft) ? <div className="field">
                <label className="label" htmlFor="ad">Day</label>
                <Select
                  id="ad" label="Day"
                  value={draft.day || (days[0] || '')}
                  onChange={(v) => set({ day: v })}
                  options={(days.includes(draft.day) || !draft.day
                    ? days
                    : [draft.day, ...days]
                  ).map((d) => ({
                    value: d,
                    label: days.includes(d) ? `Day ${days.indexOf(d) + 1}` : 'Outside the trip',
                    hint: fmtDay(d),
                  }))}
                />
              </div> : null}
              <div className="field">
                <label className="label" htmlFor="ac">Type</label>
                <Select
                  id="ac" label="Type"
                  value={draft.category || 'sightseeing'}
                  onChange={(v) => v !== (draft.category || 'sightseeing') && set({
                    category: v,
                    // A bus has no gate. Changing what this is drops what the
                    // last answer carried, rather than keeping fields that
                    // nothing on the form will show.
                    // Becoming transport asks how; it does not answer it.
                    subtype: null,
                    details: v === 'lodging' ? cleanLodging({ check_in_date: '' }) : {},
                  })}
                  options={CATEGORIES.map((c) => ({
                    value: c.id,
                    label: c.label,
                    // The type's own icon, in its colour, as the itinerary draws it.
                    icon: (() => {
                      const Icon = categoryIcon(c.id);
                      return <Icon size={15} style={{ color: categoryTint(c.id) }} aria-hidden="true" />;
                    })(),
                  }))}
                />
              </div>
            </div>

            {/*
              * Transport is a parent type, so it asks a second question — and
              * then asks only what that answer actually has. A flight has a
              * gate and a terminal; a ferry has a pier. One form carrying
              * every field would be nine boxes of which two applied.
              */}
            {draft.category === 'transport' ? (
              <div className="field">
                <label className="label" htmlFor="ak">How</label>
                <Select
                  id="ak" label="How"
                  value={draft.subtype || ''}
                  // Changing how you are travelling drops what the last answer
                  // carried: a bus has no gate.
                  onChange={(v) => set({ subtype: v || null, details: {} })}
                  options={[
                    { value: '', label: 'Not said' },
                    ...TRANSPORT.map((t) => ({
                      value: t.id,
                      label: t.label,
                      icon: <t.icon size={14} aria-hidden="true" />,
                    })),
                  ]}
                />
              </div>
            ) : null}

            {mode ? (
              <div className="row tfields">
                {mode.fields.map((f) => f.type === 'timezone' ? (
                  <TimezoneField key={f.k} id={`tf-${f.k}`} label={f.label}
                    value={draft.details?.[f.k] || ''}
                    onChange={(value) => set({ details: { ...(draft.details || {}), [f.k]: value } })} />
                ) : f.type === 'date' ? (
                  <div className="field" key={f.k}>
                    <label className="label" htmlFor={`tf-${f.k}`}>{f.label}</label>
                    <DateField id={`tf-${f.k}`} label={f.label} value={draft.details?.[f.k] || ''}
                      initialDate={draft.day} onChange={(value) => set({ details: { ...(draft.details || {}), [f.k]: value } })} />
                  </div>
                ) : (
                  <div className="field" key={f.k}>
                    <label className="label" htmlFor={`tf-${f.k}`}>{f.label}</label>
                    <input id={`tf-${f.k}`} className="input" placeholder={f.ph}
                      value={(draft.details && draft.details[f.k]) || ''}
                      onChange={(e) => set({
                        details: { ...(draft.details || {}), [f.k]: e.target.value },
                      })} />
                  </div>
                ))}
              </div>
            ) : null}

            {draft.category === 'lodging' ? (
              <div className="lodging-fields">
                <div className="row">
                  {['check_in', 'check_out'].map((phase) => {
                    const label = phase === 'check_in' ? 'Check-in' : 'Checkout';
                    return <div className="field" key={phase}>
                      <label className="label" htmlFor={phase}>{label} date (optional)</label>
                      <DateField id={phase} label={`${label} date`} initialDate={draft.day || days[0]}
                        value={draft.details?.[`${phase}_date`] || ''}
                        onChange={(value) => set({ details: { ...(draft.details || {}),
                          [`${phase}_date`]: value } })} />
                      <label className="label" htmlFor={`${phase}-time`}>{label} time (optional)</label>
                      <TimeField id={`${phase}-time`} label={`${label} time`}
                        value={draft.details?.[`${phase}_time`] || ''}
                        onChange={(value) => set({ details: { ...(draft.details || {}),
                          [`${phase}_time`]: value } })} />
                    </div>;
                  })}
                </div>
                <p className="small muted">One booking, shared by both entries. Days between show a hotel icon, not another activity.</p>
                {hasStayDates(draft) && !draft.details.check_in_date && !draft.details.check_out_date
                  ? <p className="small muted">No dates set: this booking will appear under Unscheduled lodging.</p> : null}
                {stayError ? <p className="err" role="alert">{stayError}</p> : null}
              </div>
            ) : null}

            <div className="row">
              {!hasStayDates(draft) ? <>
              <div className="field">
                <label className="label" htmlFor="as">{draft.subtype === 'flight' ? 'Departure (local)' : 'Start'}</label>
                <TimeField id="as" label={draft.subtype === 'flight' ? 'Departure (local)' : 'Start'} value={draft.start_time || ''}
                  onChange={(v) => set({ start_time: v })} />
              </div>
              <div className="field">
                <label className="label" htmlFor="ae">{draft.subtype === 'flight' ? 'Arrival (local)' : 'End'}</label>
                <TimeField id="ae" label={draft.subtype === 'flight' ? 'Arrival (local)' : 'End'} value={draft.end_time || ''}
                  onChange={(v) => set({ end_time: v })} />
              </div>
              </> : null}
              <div className="field">
                <label className="label" htmlFor="ax">Cost ({currency})</label>
                <input id="ax" className="input mono" inputMode="decimal" value={draft.cost ?? ''}
                  aria-invalid={costError ? 'true' : undefined}
                  aria-describedby={costError ? 'ax-err' : undefined}
                  placeholder="0" onChange={(e) => set({ cost: e.target.value })} />
                {costError ? <div className="err" id="ax-err">{costError}</div> : null}
              </div>
            </div>

            <div className="field">
              <label className="label" htmlFor="al">Location</label>
              <div className="ac">
                <input
                  id="al" className="input" value={draft.location || ''}
                  placeholder="Start typing a place…"
                  role="combobox" aria-expanded={hits.length > 0} aria-controls="al-list"
                  aria-autocomplete="list" autoComplete="off"
                  aria-activedescendant={active >= 0 ? `al-opt-${active}` : undefined}
                  onChange={(e) => { typed.current = true; set({
                    location: e.target.value,
                    // The words and the pin have to agree, so changing one drops
                    // the other.
                    lat: null, lng: null, place_id: null, photo_ref: null,
                  }); }}
                  onKeyDown={onLocationKey}
                />
                {searching ? <Loader2 size={15} className="spin ac-busy" aria-label="Searching" /> : null}
                {hits.length ? (
                  <ul className="geo-list" id="al-list" role="listbox" aria-label="Matching places">
                    {hits.map((h, i) => (
                      <li key={h.place_id || h.label} id={`al-opt-${i}`} role="option"
                        aria-selected={i === active}
                        className={i === active ? 'is-active' : ''}
                        onMouseEnter={() => setActive(i)}
                        onMouseDown={(e) => { e.preventDefault(); choose(h); }}>
                        <MapPin size={13} aria-hidden="true" />
                        <span>{h.label}</span>
                      </li>
                    ))}
                  </ul>
                ) : null}
              </div>

              {geoErr ? <div className="err">{geoErr}</div> : null}

              {/*
                * No "placed" versus "not placed" here.
                *
                * The map resolves a written location on its own, so the warning
                * this used to show — that typed text stays off the map — was not
                * even true. Picking a match is a shortcut that saves the lookup
                * and pins the exact spot; typing the name is the same thing more
                * slowly. Neither is an error state worth interrupting anyone for.
                */}
              {/*
                * What the map is currently going on, said where the doubt is.
                * "Anything written here is found on the map for you" described
                * the mechanism and left the outcome to be guessed at — and
                * with a marker drawn for the guess as well, a place nobody had
                * agreed to read as a place already chosen.
                */}
              <p className="pinstate is-idle">
                <MapPin size={13} aria-hidden="true" />
                <span>
                  {pinned ? 'Pinned to this spot.'
                    : !said ? 'Anything written here is found on the map for you.'
                      : guess.busy ? 'Looking that up'
                        : found ? `Best match — ${found.name || found.label}`
                          : 'Nothing found for that yet.'}
                </span>
                {pinned ? (
                  <button className="btn ghost sm" type="button"
                    onClick={() => set({ lat: null, lng: null, place_id: null, photo_ref: null })}>
                    clear
                  </button>
                ) : found ? (
                  /* The whole point of naming the match is to be able to take
                     it, so the button that does is on the same line. */
                  <button className="btn sm pinstate-go" type="button"
                    onClick={() => choose(found)}>
                    <MapPin size={13} aria-hidden="true" /> Select
                  </button>
                ) : null}
              </p>

              {under && !mapExpanded ? where(true) : null}
            </div>

            <div className="field">
              <label className="label" htmlFor="ab">Booking reference</label>
              <input id="ab" className="input" value={draft.booking_ref || ''}
                placeholder="JL712 / hotel conf. 4471X" onChange={(e) => set({ booking_ref: e.target.value })} />
            </div>

            <div className="field">
              <label className="label" htmlFor="an">Notes</label>
              <textarea id="an" className="textarea" value={draft.notes || ''}
                placeholder="Opening hours, who booked it, what to bring…"
                onChange={(e) => set({ notes: e.target.value })} />
            </div>

            {files ? (
              <div className="field">
                <span className="label" id="af-label">Files</span>
                <div className="filechips" role="group" aria-labelledby="af-label">
                  {attached.map((f) => {
                    const tip = `${fileKind(f)} · ${fileSize(f.size)}`;
                    return (
                      <span key={f.id} className="filechip" aria-busy={f.uploading ? 'true' : undefined}>
                        {f.uploading ? <Loader2 size={14} className="spin" aria-label="Uploading" /> : chipIcon(f)}
                        {f.uploading || !links[f.path] ? (
                          <span className="filechip-name" data-tip={tip}>{f.name}</span>
                        ) : (
                          <button type="button" className="filechip-name" data-tip={tip}
                            onClick={() => openFile(f)}>{f.name}</button>
                        )}
                        {f.uploading ? null : (
                          <button type="button" className="filechip-x" aria-label={`Remove ${f.name}`}
                            data-tip="Remove" onClick={() => removeStored(f)}>
                            <X size={12} />
                          </button>
                        )}
                      </span>
                    );
                  })}
                  {queued.map((f, i) => (
                    <span key={`q-${i}-${f.name}`} className="filechip">
                      {chipIcon(f)}
                      <span className="filechip-name" data-tip={`${fileKind(f)} · ${fileSize(f.size)}`}>{f.name}</span>
                      <button type="button" className="filechip-x" aria-label={`Remove ${f.name}`}
                        data-tip="Remove" onClick={() => setQueued((was) => was.filter((x) => x !== f))}>
                        <X size={12} />
                      </button>
                    </span>
                  ))}
                  <button className="btn sm" type="button" onClick={() => picker.current && picker.current.click()}>
                    <Paperclip size={14} aria-hidden="true" /> Attach files
                  </button>
                </div>
                <input ref={picker} type="file" accept={ACCEPT} multiple hidden
                  onChange={(e) => { take(e.target.files); e.target.value = ''; }} />
                {fileErr ? <div className="err" role="alert">{fileErr}</div> : null}
              </div>
            ) : null}
          </div>

          {beside && !mapExpanded ? (
            <aside className="modal-aside" aria-label="Where this is">
              <span className="label">Where this is</span>
              {where(false)}
            </aside>
          ) : null}
        </div>

        <div className="modal-foot">
          {confirm === 'outside' ? (
            <>
              <span className="small muted" style={{ marginRight: 'auto' }}>Some booking dates are outside this trip. Keep the full booking without changing the trip dates?</span>
              <button className="btn" onClick={() => setConfirm('')}>Keep editing</button>
              <button className="btn primary" onClick={save}>Keep booking dates</button>
            </>
          ) : confirm === 'discard' ? (
            <>
              <span className="small muted" style={{ marginRight: 'auto' }}>Discard your changes?</span>
              <button className="btn" onClick={() => setConfirm('')}>Keep editing</button>
              <button className="btn danger-solid" onClick={onClose}>Discard</button>
            </>
          ) : confirm === 'delete' ? (
            <>
              <span className="small muted" style={{ marginRight: 'auto' }}>Delete this activity?</span>
              <button className="btn" onClick={() => setConfirm('')}>Cancel</button>
              <button className="btn danger-solid" onClick={() => onDelete(draft)}>Delete</button>
            </>
          ) : (
            <>
              {draft.id && onDelete ? (
                <button className="btn danger" style={{ marginRight: 'auto' }}
                  onClick={() => setConfirm('delete')}>Delete</button>
              ) : null}
              <span className="kbd-hint">{saveKey} to save · Esc to close</span>
              <button className="btn" onClick={attemptClose}>
                {dirty ? 'Cancel' : 'Close'}
              </button>
              <button className="btn primary" disabled={!canSave}
                data-tip={stayError || costError || (canSave ? undefined
                  : draft.id ? 'Nothing has changed yet' : 'Give it a name first')}
                onClick={save}>
                {saveLabel || (draft.id ? 'Save' : 'Add activity')}
              </button>
            </>
          )}
        </div>
      </div>

      {viewing >= 0 && pictures[viewing] ? (
        <Lightbox photos={pictures.map((f) => ({ url: links[f.path].view, download: links[f.path].save, caption: f.name }))}
          index={viewing} alt={draft.title || 'Attached picture'}
          onIndex={setViewing} onClose={() => setViewing(-1)} />
      ) : null}

      {opened ? (
        <FileViewer file={opened} url={links[opened.path]?.view} saveUrl={links[opened.path]?.save}
          onClose={() => setOpened(null)} />
      ) : null}

      {mapExpanded ? (
        <div className="amap-expanded-backdrop"
          onMouseDown={(e) => { if (e.target === e.currentTarget) closeMap(); }}>
          <section className="amap-expanded-shell" role="dialog" aria-modal="true"
            aria-labelledby="amap-expanded-title">
            <header className="amap-expanded-head">
              <div>
                <span className="label">Map location</span>
                <h3 id="amap-expanded-title">
                  {draft.title || draft.location || 'Activity location'}
                </h3>
              </div>
              <button className="btn ghost" type="button" onClick={closeMap} autoFocus>
                <X size={15} /> Close
              </button>
            </header>
            <div className="amap-expanded-map">{where(!wide, true)}</div>
          </section>
        </div>
      ) : null}
    </div>
  );
}
