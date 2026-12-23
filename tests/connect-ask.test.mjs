import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import {
  GMAIL_LAPSED, connectApp, connectRules, connectTool,
} from '../lib/connectAsk.js';
import { changeNote } from '../lib/tripAsk.js';

/* Connecting Gmail or Google Calendar from the Assistant's chat. */

const read = (p) => readFileSync(new URL(`../${p}`, import.meta.url), 'utf8');

test('only an app that is not connected can be offered', () => {
  assert.deepEqual(connectTool(['calendar']).parameters.properties.app.enum, ['calendar']);
  assert.equal(connectApp({ app: 'gmail' }, ['gmail', 'calendar']), 'gmail');
  assert.equal(connectApp({ app: 'gmail' }, ['calendar']), '');
  assert.equal(connectApp(null, ['gmail']), '');
  assert.equal(connectRules([]), '');
  assert.doesNotMatch(connectRules(['calendar']), /Their Gmail/);
  assert.match(connectRules(['gmail', 'calendar']), /connect_app with "gmail"[\s\S]*connect_app with "calendar"/);
});

test('a lapsed Gmail puts the button in the chat, for a search and for an attachment', () => {
  const route = read('app/api/trips/ask/route.js');
  assert.equal(route.split("if (e && e.code === 'reconnect') connect = 'gmail';").length - 1, 2);
  assert.equal(route.split('? GMAIL_LAPSED').length - 1, 2);
  assert.match(route, /send\(\{ type: 'connect', app: connect \}\)/);
  // Nothing the model or the page says sends them to Settings to connect.
  assert.match(GMAIL_LAPSED, /never send them to Settings/);
  assert.doesNotMatch(route, /connect[^\n]*in Settings → Connected apps/i);
  for (const p of ['print', 'save']) assert.doesNotMatch(read(`app/api/google/mail/${p}/route.js`), /Settings/);
});

test('the button is kept with the chat and told to later answers', () => {
  assert.equal(changeNote({ connect: 'gmail' }), '[Shown a button to connect Gmail]');
  assert.equal(changeNote({ connect: 'calendar' }), '[Shown a button to connect Google Calendar]');
});
