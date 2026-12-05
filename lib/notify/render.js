import { buildBriefing } from './briefing.js';
import { briefingEmail } from './email.js';

/*
 * One day's briefing email from what was already loaded: the trip, its
 * activities and packing, and the day's forecast.
 *
 * Pure, and the one place that turns settings into an email, for both of its
 * readers: the schedule and Send me one on the server (lib/notify/compose.js),
 * and the preview in Settings → Notifications, which runs it in the browser on
 * every change so what it shows is what would be sent, without waiting on the
 * server each time a box is ticked.
 *
 * settings: { briefing, sections, email_theme }. `forecast` is used only when
 * the weather is one of the sections. `clock` is the reader's 12- or 24-hour
 * time (lib/clock.js); the server always passes it.
 */
export function renderBriefing({ trip, data, day, settings, forecast = null, links, clock }) {
  const sections = settings.sections || [];
  const model = buildBriefing({
    trip,
    activities: data.activities,
    packing: data.packing,
    day,
    sections,
    weather: sections.includes('weather') ? forecast : null,
    clock,
  });
  const mail = briefingEmail(model, {
    links,
    mode: settings.briefing === 'evening' ? 'evening' : 'morning',
    theme: settings.email_theme,
  });
  return { ...mail, model };
}
