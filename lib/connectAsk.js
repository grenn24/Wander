/*
 * Connecting Gmail or Google Calendar from the Assistant's chat.
 *
 * What the traveller asked for can need an app that is not connected, or
 * whose connection has lapsed. The answer then carries a button to connect it
 * (a `connect` event, components/AskConnect.jsx), and the question is asked
 * again once it is. The model asks for the button with connect_app; a search
 * of their Gmail that finds the connection gone puts it there by itself.
 *
 * Pure, so the route and the tests share it.
 */

export const CONNECT_APPS = { gmail: 'Gmail', calendar: 'Google Calendar' };

/** The tool, for the apps not connected yet (at least one). */
export function connectTool(missing) {
  return {
    type: 'function',
    name: 'connect_app',
    description: 'Show the traveller a button, under your answer, that connects an app of theirs to Wander. Once they have connected it, their message is asked again by itself. This call ends your answer.',
    strict: true,
    parameters: {
      type: 'object',
      additionalProperties: false,
      required: ['app'],
      properties: {
        app: { type: 'string', enum: missing, description: 'The app their message needs.' },
      },
    },
  };
}

/** The app a call asked for, if it is one that can be connected; else ''. */
export function connectApp(args, missing) {
  const app = String((args && args.app) || '');
  return missing.includes(app) ? app : '';
}

const HOW = 'First write one short sentence saying what you will do once it is connected, then make the call last, on its own, with no change to the trip. Do not ask for details the app would hold, and never send them to Settings: the button is right there.';

/** What the model is told about the apps that are not connected. */
export function connectRules(missing) {
  const out = [];
  if (missing.includes('gmail')) {
    out.push(`- Their Gmail is not connected, so you cannot read their email. When their message needs it (they ask you to check their email, or for a booking that is only there) or they ask to connect it, call connect_app with "gmail". ${HOW}`);
  }
  if (missing.includes('calendar')) {
    out.push('- Their Google Calendar is not connected. When they ask to connect it, call connect_app with "calendar", in the same way: one short sentence, then the call. A change to the trip that needs their calendar still goes to change_trip, which offers the button itself.');
  }
  return out.length ? `Connecting apps\n${out.join('\n')}` : '';
}

/** What the model is told when their Gmail turns out to have lapsed part way through an answer. */
export const GMAIL_LAPSED = 'Their Gmail is no longer connected. A button to connect it again is shown under your answer, and once they use it their message is asked again by itself. Finish now with one or two short sentences: say Gmail needs connecting again, and what you will do then. Do not search again, do not ask for the details the emails would hold, do not call a change that depends on them, and never send them to Settings.';
