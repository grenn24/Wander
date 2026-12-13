'use client';
import { useEffect, useState } from 'react';
import TrainOptions from '@/components/TrainOptions';
import Departures from '@/components/Departures';

/**
 * A hop's train options, and a train's departures when its step is tapped:
 * one panel that turns from the one to the other and back, wherever it is
 * shown — the trip map's side panel, the itinerary's sheet, directions.
 *
 *   ends     the hop's two ends, { from, to } as { lat, lng }
 *   date     the hop's day, YYYY-MM-DD, for the departures' timetable
 *   leaveAt  the minute you leave, for the departures to start from
 *   live     the day is today
 *   timeZone where the trains run, for what time it is there now
 *   onFocus  (id, leg) a step lit on the map, (null) none; a train stays lit
 *            while its departures are shown
 *
 * Everything else is TrainOptions'.
 */
export default function TrainPanel({ ends, date, leaveAt, live = false, timeZone, onFocus, ...options }) {
  const [leg, setLeg] = useState(null); // { option, index, ride }
  /*
   * Another leg lit from the map while a train's departures are shown: that
   * train's departures instead, where it has a timetable; otherwise back to
   * the options, with the leg lit among their steps.
   */
  const { focus } = options;
  useEffect(() => {
    if (!leg) return;
    if (focus && focus.id === leg.option.id && focus.leg === leg.index) return;
    const option = focus && (options.options || []).find((o) => o.id === focus.id);
    const picked = option && option.legs[focus.leg];
    if (picked && picked.kind === 'ride' && option.source === 'timetable' && ends) {
      setLeg(departuresOf(option, focus.leg));
    } else {
      setLeg(null);
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [focus]);
  if (leg) {
    return (
      <Departures option={leg.option} ride={leg.ride} from={ends.from} to={ends.to}
        date={date} leaveAt={leaveAt} live={live} timeZone={timeZone} stickHead={options.stickHead !== false}
        onClose={() => { setLeg(null); if (onFocus) onFocus(null); }} />
    );
  }
  return (
    <TrainOptions {...options} onFocus={onFocus}
      onLeg={ends ? (option, index) => setLeg(departuresOf(option, index)) : null} />
  );
}

// A train's departures: its option, its index among the option's legs, and which of its trains it is.
const departuresOf = (option, index) => ({
  option, index, ride: option.legs.slice(0, index).filter((l) => l.kind === 'ride').length,
});
