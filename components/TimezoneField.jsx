'use client';
import { useMemo } from 'react';
import Select from '@/components/Select';

// Current GMT offset for a zone, e.g. "GMT+1" or "GMT+5:30" (UTC reads "GMT").
function gmtOffset(zone, at) {
  try {
    const part = new Intl.DateTimeFormat('en-GB', { timeZone: zone, timeZoneName: 'shortOffset' })
      .formatToParts(at).find((p) => p.type === 'timeZoneName');
    return part ? part.value : '';
  } catch { return ''; }
}

export default function TimezoneField({ id, label = 'Destination time zone', value = '', onChange }) {
  const zones = useMemo(() => [...new Set(['UTC', value,
    ...(Intl.supportedValuesOf ? Intl.supportedValuesOf('timeZone') : ['Asia/Singapore', 'Asia/Tokyo', 'Europe/London', 'America/New_York']),
  ].filter(Boolean))].sort(), [value]);
  const labelled = useMemo(() => {
    const now = new Date();
    return zones.map((z) => {
      const offset = gmtOffset(z, now);
      return { value: z, label: offset ? `${z.replaceAll('_', ' ')} (${offset})` : z.replaceAll('_', ' ') };
    });
  }, [zones]);
  const options = [{ value: '', label: 'Choose a time zone' }, ...labelled];
  // One control: the list opens with a search box, and typing on the closed
  // field starts that search. It used to be a filter box and a select stacked.
  return <div className="field">
    <label className="label" htmlFor={id}>{label}</label>
    <Select id={id} label={label} value={value || ''} onChange={onChange} options={options}
      searchable searchPlaceholder="Search city, region or GMT offset" />
  </div>;
}
