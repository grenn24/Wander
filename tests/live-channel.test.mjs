import test from 'node:test';
import assert from 'node:assert/strict';
import { keepLive } from '../lib/liveChannel.js';

const tick = (ms = 5) => new Promise((resolve) => setTimeout(resolve, ms));

/*
 * Enough of a Supabase client for keepLive: channels it hands out, which
 * channels are listed, and setAuth. Closing a channel unlists it, as the SDK
 * does; `status(ch, s)` plays the server's answer.
 */
function clientFixture() {
  const channels = [];
  const made = [];
  const calls = { setAuth: 0, removed: 0 };
  const client = {
    realtime: { async setAuth() { calls.setAuth += 1; } },
    getChannels: () => channels,
    channel(topic, params) {
      const existing = channels.find((c) => c.topic === `realtime:${topic}`);
      if (existing) return existing;
      const ch = {
        topic: `realtime:${topic}`, params, state: 'closed', listeners: 0, callback: null,
        on() { this.listeners += 1; return this; },
        subscribe(cb) { this.state = 'joining'; this.callback = cb; return this; },
      };
      channels.push(ch);
      made.push(ch);
      return ch;
    },
    async removeChannel(ch) {
      calls.removed += 1;
      const i = channels.indexOf(ch);
      if (i >= 0) channels.splice(i, 1);
      if (ch.state !== 'closed') { ch.state = 'closed'; ch.callback?.('CLOSED'); }
      return 'ok';
    },
  };
  const status = (ch, s) => {
    if (s === 'SUBSCRIBED') ch.state = 'joined';
    if (s === 'CHANNEL_ERROR') ch.state = 'errored';
    if (s === 'CLOSED') {
      ch.state = 'closed';
      const i = channels.indexOf(ch);
      if (i >= 0) channels.splice(i, 1);
    }
    ch.callback(s);
  };
  return { client, made, calls, status };
}

function watch(client, extra = {}) {
  const seen = { joins: 0, resyncs: 0 };
  const live = keepLive(client, 'trip-1', {
    config: { presence: { key: 'me' } },
    bind: (ch) => ch.on('postgres_changes').on('presence'),
    onJoin: () => { seen.joins += 1; },
    onResync: () => { seen.resyncs += 1; },
    retryMs: [10, 20],
    windowTarget: null,
    documentTarget: null,
    ...extra,
  });
  return { live, seen };
}

test('opens a channel with a fresh token and its listeners', async () => {
  const { client, made, calls, status } = clientFixture();
  const { live, seen } = watch(client);
  await tick();
  assert.equal(calls.setAuth, 1);
  assert.equal(made.length, 1);
  assert.equal(made[0].listeners, 2);
  assert.deepEqual(made[0].params, { config: { presence: { key: 'me' } } });
  status(made[0], 'SUBSCRIBED');
  assert.deepEqual(seen, { joins: 1, resyncs: 0 }, 'the first join is not a resync');
  assert.equal(live.channel(), made[0]);
  live.stop();
});

test('a channel the server closes (expired token) is opened again and read again', async () => {
  const { client, made, calls, status } = clientFixture();
  const { live, seen } = watch(client);
  await tick();
  status(made[0], 'SUBSCRIBED');
  status(made[0], 'CLOSED'); // "Token has expired"
  assert.equal(live.channel(), null);
  await tick(30);
  assert.equal(made.length, 2, 'a new channel, not the dead one');
  assert.equal(calls.setAuth, 2, 'asks for a token again before joining');
  assert.equal(made[1].listeners, 2);
  status(made[1], 'SUBSCRIBED');
  assert.deepEqual(seen, { joins: 2, resyncs: 1 });
  live.stop();
});

test('a socket drop is left to the SDK, and its rejoin reads again', async () => {
  const { client, made, status } = clientFixture();
  const { live, seen } = watch(client);
  await tick();
  status(made[0], 'SUBSCRIBED');
  status(made[0], 'CHANNEL_ERROR');
  await tick(30);
  assert.equal(made.length, 1, 'no second channel racing the SDK');
  status(made[0], 'SUBSCRIBED');
  assert.deepEqual(seen, { joins: 2, resyncs: 1 });
  live.stop();
});

test('a join that times out is replaced', async () => {
  const { client, made, status } = clientFixture();
  const { live } = watch(client);
  await tick();
  status(made[0], 'TIMED_OUT');
  await tick(30);
  assert.equal(made.length, 2);
  assert.equal(client.getChannels().length, 1, 'the timed-out one was removed');
  live.stop();
});

test('stopping closes the channel and never opens another', async () => {
  const { client, made, calls, status } = clientFixture();
  const { live } = watch(client);
  await tick();
  status(made[0], 'SUBSCRIBED');
  live.stop();
  await tick(30);
  assert.equal(calls.removed, 1);
  assert.equal(made.length, 1, 'its own CLOSED is not a reason to reopen');
  assert.equal(client.getChannels().length, 0);
});

test('stopping while a reopen is waiting cancels it', async () => {
  const { client, made, status } = clientFixture();
  const { live } = watch(client);
  await tick();
  status(made[0], 'CLOSED');
  live.stop();
  await tick(40);
  assert.equal(made.length, 1);
});

test('waits for a channel still listed under the same name instead of reusing it', async () => {
  const { client, made, status } = clientFixture();
  const other = client.channel('trip-1'); // someone else's, not yet gone
  const { live } = watch(client);
  await tick();
  assert.equal(made.length, 1);
  assert.equal(other.listeners, 0, 'no listeners added to a channel it does not own');
  client.getChannels().splice(0, 1);
  await tick(30);
  assert.equal(made.length, 2);
  status(made[1], 'SUBSCRIBED');
  assert.equal(live.channel(), made[1]);
  live.stop();
});

test('coming back to the tab cuts a retry wait short', async () => {
  const listeners = {};
  const target = {
    visibilityState: 'visible',
    addEventListener: (event, fn) => { listeners[event] = fn; },
    removeEventListener: (event) => { delete listeners[event]; },
  };
  const { client, made, status } = clientFixture();
  const { live } = watch(client, { retryMs: [5000], documentTarget: target, windowTarget: target });
  await tick();
  status(made[0], 'SUBSCRIBED');
  status(made[0], 'CLOSED');
  await tick(20);
  assert.equal(made.length, 1, 'still waiting out the retry');
  listeners.visibilitychange();
  await tick(20);
  assert.equal(made.length, 2);
  live.stop();
  assert.deepEqual(Object.keys(listeners), []);
});
