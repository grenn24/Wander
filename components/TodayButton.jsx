'use client';
import { useEffect, useState } from 'react';
import { CalendarDays, ChevronRight, Navigation } from 'lucide-react';
import { offTripClock, tripNow } from '@/public/trip-time';
import { fmtTime } from '@/lib/util';

// "in 25 min", "in 1 h 5 min". tripNow counts whole minutes, rounded up.
function countdown(minutes) {
  if (!Number.isFinite(minutes) || minutes <= 0) return '';
  if (minutes < 60) return `in ${minutes} min`;
  const h = Math.floor(minutes / 60);
  const m = minutes % 60;
  return m ? `in ${h} h ${m} min` : `in ${h} h`;
}

export default function TodayButton({ trip, activities, onOpen }) {
  // Now, as the first paint is made: waiting a tick made the banner drop in
  // after the trip around it. Never on the server, whose clock is not yours.
  const [date, setDate] = useState(() => (typeof window === 'undefined' ? null : new Date()));
  useEffect(() => { setDate(new Date()); const t = setInterval(() => setDate(new Date()), 30000); return () => clearInterval(t); }, []);
  if (!trip || !date) return null;
  const state = tripNow(trip, activities, date);
  if (!state.live) return null;
  const lead = state.next || state.now;
  const upNext = !!state.next;

  // Every line wraps. Nothing in here is cut off with an ellipsis: a long
  // title simply takes another line, and the card grows to hold it.
  let title;
  if (!trip.timezone) title = 'Choose the destination time zone in trip settings';
  else if (lead) title = lead.title;
  else title = 'Your day is clear';

  const showLead = !!trip.timezone && !!lead;
  // A flight leaves on its airport's clock, which can differ from the trip's;
  // the day view marks that in the accent with the zone's offset, so this does.
  const mark = showLead ? offTripClock(lead, trip.timezone).start : null;
  const when = showLead && lead.start_time ? fmtTime(lead.start_time) : '';
  const eta = showLead && upNext ? countdown(state.minutesUntil) : '';

  return <button type="button" className="today-entry" onClick={onOpen}>
    <span className="today-entry-main">
      <span className="today-entry-icon" aria-hidden="true"><CalendarDays size={22} /></span>
      <span className="today-entry-body">
        <span className="today-entry-head">
          <strong>Today</strong>
          {showLead ? <span className={`today-entry-state${upNext ? '' : ' is-now'}`}>
            {upNext ? null : <span className="pulse" aria-hidden="true" />}
            {upNext ? 'Up next' : 'Now'}
          </span> : null}
        </span>
        <span className="today-entry-title">{title}</span>
        {when || eta ? <span className="today-entry-meta">
          {when ? <span className="today-entry-when">
            {upNext ? '' : 'Since '}<span className={`mono${mark ? ' off-clock' : ''}`}>{when}</span>
            {mark ? <span className="mono today-entry-tz">{mark.label}</span> : null}
          </span> : null}
          {eta ? <span className="today-entry-eta">{eta}</span> : null}
        </span> : null}
      </span>
    </span>
    <span className="today-entry-action">
      <Navigation size={17} aria-hidden="true" />
      <span>View day &amp; directions</span>
      <ChevronRight size={18} className="today-entry-go" aria-hidden="true" />
    </span>
  </button>;
}
