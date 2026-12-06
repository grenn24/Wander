'use client';
import { Footprints, TrainFront, Car, TriangleAlert } from 'lucide-react';
import TravelEstimate from '@/components/TravelEstimate';
import { LineBadge } from '@/components/TrainBits';
import { linesOf } from '@/lib/trainView';
import { fareText } from '@/lib/fareText';
import { fmtDuration } from '@/lib/util';
import { TRAVEL_LABEL, whyEstimate } from '@/lib/travel';
import s from './LegLine.module.css';

const ICON = { WALK: Footprints, TRANSIT: TrainFront, DRIVE: Car };

/**
 * The way from one stop to the next, between them in a list.
 *
 * With the map's Routes off it is a rule of thumb from the straight-line
 * distance. With them on, each way of getting there and how long it takes:
 * 🚶 18m · 🚆 9m · 🚗 6m. The distance itself is not shown: as a crow flies it
 * read like a promise the walk never kept. A time with ~
 * is an estimate: a train in Japan outside greater Tokyo, worked out over the
 * real lines from how often trains run, or a way nothing can route at all;
 * the way the map is drawing is picked out; and where the time between two
 * activities is shorter than the quickest way between them, it says so.
 *
 * Each way is also a button, and the one the map draws is the one selected:
 * the map's Routes setting decides how every hop is drawn, and a click on
 * another way selects it for this hop — the train for the long hop across
 * town when the setting says walk. A click on the selected way opens its
 * other routes, where it has some (a train in Japan, with its lines and
 * fares to compare); a selected walk or drive has none, and stays as it is.
 * With Routes off nothing is drawn and the train is the only way shown, so
 * it opens its routes at once.
 *
 *   km        the straight-line distance, for the rule of thumb
 *   leg       this hop from useLegs, or nothing while Routes are off
 *   gap       minutes between the two activities, where known
 *   onChoose  called with the way selected for this hop
 *   onTrains  called to open the other routes of a train that has some: in
 *             Japan the train chip shows its lines' badges and fare
 */
export default function LegLine({ km, leg, gap = null, onChoose = null, onTrains = null }) {
  if (!leg || !leg.options || (!leg.options.length && !leg.drawn)) return <TravelEstimate km={km} />;
  const known = leg.options.filter((o) => Number.isFinite(o.minutes));
  const quickest = known.length ? Math.min(...known.map((o) => o.minutes)) : null;
  const tight = gap != null && quickest != null && quickest > gap;
  return (
    <div className={`map-leg-detail ${s.detail}`}>
      <span className={s.ways}>
        {leg.options.map((o) => {
          const Icon = ICON[o.mode];
          const time = o.waiting ? '' : `${o.estimate ? '~' : ''}${fmtDuration(o.minutes) || '1m'}`;
          // Which train it is, not where the time came from: the ~ already says when it is a guess.
          const lines = (o.lines || []).join(' → ');
          const reason = o.estimate && !o.source ? whyEstimate(leg.country, o.mode) : '';
          const why = o.waiting ? 'Working it out'
            : o.source === 'walk' ? 'Walking is quicker'
              : o.source === 'model' ? (lines ? `${lines} · estimated` : 'Estimated from train frequency')
                : o.estimate ? `Estimate${reason ? `: ${reason}` : ''}`
                  : lines;
          const said = `${TRAVEL_LABEL[o.mode]}: ${o.waiting ? 'working it out' : `${o.estimate ? 'about ' : ''}${fmtDuration(o.minutes) || '1m'}`}`;
          const drawn = !!leg.drawn && o.mode === leg.drawn;
          const trains = o.mode === 'TRANSIT' && o.trains && onTrains ? o.trains : null;
          // Its other routes open once it is the way selected, or at once where nothing can be.
          const opens = !!trains && (drawn || !leg.drawn);
          const picks = !drawn && !opens && !!onChoose && !!leg.drawn;
          const shared = {
            className: s.way,
            'data-on': drawn ? '' : undefined,
            'data-chosen': o.mode === leg.chosen ? '' : undefined,
            'data-estimate': o.estimate ? '' : undefined,
            'data-waiting': o.waiting ? '' : undefined,
          };
          if (!trains && !onChoose) {
            return (
              <span key={o.mode} {...shared} data-tip={why || undefined} aria-label={said}>
                <Icon size={12} aria-hidden="true" />{time}
              </span>
            );
          }
          const first = trains ? trains[0] : null;
          const badges = first ? linesOf(first) : [];
          const names = badges.map((l) => l.name.replace(/ Line$/, '')).join(' → ');
          const tip = trains ? `${names}${o.estimate ? ' · estimated' : ''}${opens ? ' · Other routes' : ''}`
            : why || undefined;
          const label = opens ? `${said}. ${badges.map((l) => l.name).join(', ')}. Show other routes`
            : picks ? `${said}. Show this hop by ${TRAVEL_LABEL[o.mode].toLowerCase()}`
              : `${said}, shown on the map`;
          return (
            <button key={o.mode} type="button" {...shared}
              data-trains={trains ? '' : undefined}
              data-idle={!opens && !picks ? '' : undefined}
              aria-pressed={leg.drawn ? drawn : undefined}
              data-tip={tip} aria-label={label}
              onClick={(event) => {
                event.preventDefault();
                event.stopPropagation();
                if (opens) onTrains();
                else if (picks) onChoose(o.mode);
              }}>
              {first ? <>
                {badges.slice(0, 3).map((l) => <LineBadge key={l.id} line={l} size="sm" compact />)}
                {time}
                {first.fare ? <span className={s.fare}>· {fareText(first.fare)}</span> : null}
              </> : <><Icon size={12} aria-hidden="true" />{time}</>}
            </button>
          );
        })}
      </span>
      {tight ? (
        <span className={s.tight}>
          <TriangleAlert size={12} aria-hidden="true" />
          Quickest is {fmtDuration(quickest)}, with {fmtDuration(gap) || 'no time'} between
        </span>
      ) : null}
    </div>
  );
}
