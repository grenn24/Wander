'use client';
import { useEffect, useState } from 'react';
import { createPortal } from 'react-dom';
import {
  X, MapPin, Navigation, CalendarDays, Ticket,
} from 'lucide-react';
import RouteView from '@/components/RouteView';
import useBackClose from '@/lib/useBackClose';
import { useTrip } from '@/components/TripProvider';
import { activityIcon } from '@/lib/icons';
import { transportLine } from '@/lib/transport';
import {
  fmtDayTiny, fmtTime, money, shortPlace,
} from '@/lib/util';
import { clockText } from '@/lib/clock';
import { until } from '@/lib/day';
import { tripNow } from '@/public/trip-time';

/**
 * The trip, while you are on it.
 *
 * A plan and a day are different documents. Planning wants the whole fortnight
 * at once — every day, every cost, every alternative. Standing somewhere with a
 * bag and one bar of signal, all of that is in the way of the only two things
 * that matter: what you are doing, and what comes after it.
 *
 * So there are no cards. What you are doing now is simply the screen — set in
 * the middle, in the largest type in the app, readable at arm's length in
 * daylight. What comes next is one line along the bottom, because it is not a
 * decision yet; it is the thing you will want the moment this one ends, and
 * that is the only moment it needs a button.
 *
 * Nothing here offers to take you to where you already are.
 */

/**
 * The leg, as a departure board would put it.
 *
 * "Singapore Changi Airport (SIN)" is what the booking says; "SIN" is what
 * the board says, and the title has already named the cities. The flight
 * number goes too when the title already carries it.
 */
const code = (s) => String(s || '').match(/\(([A-Z0-9]{3,4})\)\s*$/)?.[1] || s;
function legLine(act) {
  const d = act.details || {};
  const named = d.code && String(act.title || '').includes(d.code);
  return transportLine(act.subtype, {
    ...d,
    from: code(d.from),
    to: code(d.to),
    code: named ? '' : d.code,
    carrier: named ? '' : d.carrier,
  });
}

/** Days a flight lands after it leaves, as the "+1" on a ticket. */
function landsLater(act) {
  const to = act.details?.arrival_date;
  if (!to || !act.day || to <= act.day) return 0;
  return Math.round((Date.parse(to) - Date.parse(act.day)) / 86400000);
}

/** Where a place is, handed to whatever the phone uses for directions. */
function directions(act) {
  if (!act) return '';
  if (act.lat != null && act.lng != null) {
    return `https://www.google.com/maps/dir/?api=1&destination=${act.lat},${act.lng}`;
  }
  return act.location
    ? `https://www.google.com/maps/dir/?api=1&destination=${encodeURIComponent(act.location)}`
    : '';
}

export default function Tourist({ onClose }) {
  const { trip, days, activities } = useTrip();
  const [date, setDate] = useState(() => new Date());
  const [ready, setReady] = useState(false);
  const [routeTo, setRouteTo] = useState(null); // the stop being routed to
  const [noteOpen, setNoteOpen] = useState(null); // the activity whose notes are open

  useEffect(() => { setReady(true); }, []);

  // The clock is the only thing on this screen that changes by itself.
  useEffect(() => {
    const t = setInterval(() => setDate(new Date()), 30000);
    return () => clearInterval(t);
  }, []);

  // Back, as Escape.
  useBackClose(true, () => { if (routeTo) setRouteTo(null); else onClose(); });

  useEffect(() => {
    const onKey = (e) => {
      if (e.key !== 'Escape') return;
      // The route sits on top, so it goes first.
      if (routeTo) setRouteTo(null); else onClose();
    };
    document.addEventListener('keydown', onKey, true);
    return () => document.removeEventListener('keydown', onKey, true);
  }, [onClose, routeTo]);

  if (!ready || !trip) return null;

  const { live, day, minutes: at, now, next, minutesUntil: away } = tripNow(trip, activities, date);
  const list = activities.filter((a) => a.day === day);
  const dayNo = days.indexOf(day) + 1;

  /*
   * The middle of the screen is whatever is closest to hand: what you are
   * doing, or failing that what you are about to. Between two activities the
   * honest answer is the one coming, not a claim that the day is over.
   */
  const lead = now || next;
  const onIt = !!now;
  const after = now ? next : null;
  const Icon = lead ? activityIcon(lead) : Ticket;
  const leg = lead && lead.category === 'transport' ? legLine(lead) : '';
  // A leg already says where; the street address of an airport says nothing more.
  const place = lead && !leg ? shortPlace(lead.location) : '';
  const later = lead ? landsLater(lead) : 0;
  const leadAway = !onIt && live && lead ? away : null;
  const leadTo = onIt ? '' : directions(lead);
  const afterTo = directions(after);

  return createPortal((
    <div className="tmode">
      <header className="today-top">
        <span className="today-day">
          <CalendarDays size={14} aria-hidden="true" />
          Day {dayNo} of {days.length}
          {live ? '' : ` · ${fmtDayTiny(day)}`}
        </span>
        <span className="today-clock mono">
          {live ? fmtTime(`${String(Math.floor(at / 60)).padStart(2, '0')}:${String(at % 60).padStart(2, '0')}`)
            : 'Not started'}
        </span>
        <button className="btn ghost sm icon-btn" type="button"
          data-tip="Close  Esc" aria-label="Close" onClick={onClose}><X size={16} /></button>
      </header>

      <main className="today-now">
        {trip.timezone ? null : <p className="tiny dim">Set a time zone in trip settings.</p>}
        {lead ? (
          <>
            <span className="today-mark" aria-hidden="true"><Icon size={26} /></span>
            <p className="today-label">
              {onIt ? 'Now' : 'Up next'}
              {leadAway != null && leadAway > 0 ? ` · ${until(leadAway)}` : ''}
            </p>
            <h1 className="today-title">{lead.title}</h1>
            <p className="today-at mono">
              {lead.start_time ? fmtTime(lead.start_time) : ''}
              {lead.end_time ? ` – ${fmtTime(lead.end_time)}` : ''}
              {lead.end_time && later ? <sup className="today-later">+{later}</sup> : null}
            </p>
            {leg ? <p className="today-leg mono">{leg}</p> : null}
            {place ? <p className="today-place"><MapPin size={14} /> {place}</p> : null}
            {lead.booking_ref ? <p className="today-ref mono">{lead.booking_ref}</p> : null}
            {Number(lead.cost) > 0 ? (
              <p className="today-cost mono">{money(lead.cost, trip.currency)}</p>
            ) : null}
            {/* Two lines at a glance; the rest is a tap away. */}
            {lead.notes ? (
              <button type="button" className="today-notes"
                data-open={noteOpen === lead.id ? '' : undefined}
                aria-expanded={noteOpen === lead.id}
                onClick={() => setNoteOpen(noteOpen === lead.id ? null : lead.id)}>
                {clockText(lead.notes)}
              </button>
            ) : null}
            {/* Directions only where you have not arrived yet. */}
            {leadTo ? (
              <button className="btn primary today-go" type="button"
                onClick={() => setRouteTo(lead)}>
                <Navigation size={15} /> Take me there
              </button>
            ) : null}
          </>
        ) : (
          <p className="today-free">
            {list.length ? 'The day is yours from here.' : 'Nothing planned. Enjoy it.'}
          </p>
        )}
      </main>

      {/*
        * Next is a line, not a card. It is not a decision until this one ends —
        * but when it is, the way there should already be under your thumb.
        */}
      {after ? (
        <footer className="today-next">
          <div className="today-next-what">
            <span className="today-next-label">
              Next{away != null && away > 0 ? ` · ${until(away)}` : ''}
            </span>
            <span className="today-next-title">
              {after.start_time ? <b className="mono">{fmtTime(after.start_time)}</b> : null}
              {after.title}
            </span>
          </div>
          {afterTo ? (
            <button className="btn sm today-next-go" type="button"
              data-tip="Take me there" aria-label={`Take me to ${after.title}`}
              onClick={() => setRouteTo(after)}>
              <Navigation size={14} /> <span>Take me there</span>
            </button>
          ) : null}
        </footer>
      ) : null}
      {routeTo && routeTo.lat != null ? (
        <RouteView
          to={{ lat: routeTo.lat, lng: routeTo.lng }}
          title={routeTo.title}
          /* Where you probably are if the phone will not say: the activity you
             are in the middle of — and never the destination itself, which
             would measure a journey of nothing. */
          fallback={now && now !== routeTo && now.lat != null
            ? { lat: now.lat, lng: now.lng } : null}
          fallbackName={now && now !== routeTo ? shortPlace(now.location) || now.title : ''}
          onClose={() => setRouteTo(null)} />
      ) : null}
    </div>
  ), document.body);
}
