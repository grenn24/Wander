import test from 'node:test';
import assert from 'node:assert/strict';
import {
  askPath, chatInPath, clearOpenChats, isChatId, openChatOf, setOpenChat,
} from '../lib/askRoute.js';

const trip = '20fa515e-0346-44bc-a77a-11f920f86c18';
const chat = '580fa762-2b2f-4bcd-a228-7357f7489118';

test('a chat has an address under the Assistant, a new chat the bare one', () => {
  assert.equal(askPath(trip, chat), `/trips/${trip}/assistant/${chat}`);
  assert.equal(askPath(trip, null), `/trips/${trip}/assistant`);
});

test('the chat is read back off its address, trailing slash or not', () => {
  assert.equal(chatInPath(askPath(trip, chat)), chat);
  assert.equal(chatInPath(`${askPath(trip, chat)}/`), chat);
  assert.equal(chatInPath(askPath(trip, null)), null);
});

test('only an Assistant address with a real id names a chat', () => {
  assert.equal(chatInPath(`/trips/${trip}/map/${chat}`), null);
  assert.equal(chatInPath(`/trips/${trip}/assistant/not-a-chat`), null);
  assert.equal(chatInPath('/trips'), null);
  assert.equal(chatInPath(''), null);
  assert.equal(isChatId(chat.toUpperCase()), true);
  assert.equal(isChatId(undefined), false);
});

test('the open chat per trip is kept until it is cleared', () => {
  setOpenChat(trip, chat);
  assert.equal(openChatOf(trip), chat);
  assert.equal(openChatOf('another-trip'), null);
  setOpenChat(trip, null);
  assert.equal(openChatOf(trip), null);
  setOpenChat(trip, chat);
  clearOpenChats();
  assert.equal(openChatOf(trip), null);
});
