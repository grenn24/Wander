/*
 * A realtime channel that stays live for as long as the page is open.
 *
 * Supabase leaves two holes that a plain `.subscribe()` falls into:
 *
 * - The server closes a channel the moment its access token expires ("Token
 *   has expired"), and the SDK forgets it. The SDK stops renewing the token
 *   while the tab is hidden, so a trip left in a background tab or on a
 *   sleeping laptop for the rest of the hour went deaf for good: a token
 *   renewed later brings nothing back, only a reload did.
 * - When the socket drops (a network blip, a locked phone) the SDK rejoins by
 *   itself, but anything changed in the gap never arrives.
 *
 * So a closed channel is opened again under the same name, with a token asked
 * for afresh (the client renews an expired one there), and every join after
 * the first says so through `onResync`, for the caller to fetch again.
 *
 * keepLive(client, topic, { config, bind, onJoin, onResync }) → { channel(), stop() }
 *   config    the channel's config (presence key and so on)
 *   bind      adds the `.on(...)` listeners to each new channel
 *   onJoin    after every join, the first included (presence is tracked here)
 *   onResync  after every join but the first: changes may have been missed
 */

// Waits before opening again, by attempt; the last one repeats.
const RETRY_MS = [1000, 2000, 5000, 10000, 30000];

export function keepLive(client, topic, {
  config,
  bind,
  onJoin,
  onResync,
  retryMs = RETRY_MS,
  windowTarget = typeof window === 'undefined' ? null : window,
  documentTarget = typeof document === 'undefined' ? null : document,
} = {}) {
  const name = `realtime:${topic}`;
  let stopped = false;
  let current = null; // the channel being joined or joined, null between them
  let joinedBefore = false;
  let attempt = 0;
  let timer = null;
  let opening = false;

  function later(ms) {
    if (stopped) return;
    if (timer) clearTimeout(timer);
    timer = setTimeout(() => { timer = null; open(); }, ms);
  }

  // Lets go of the channel in hand (whatever its state) and opens another.
  function reopen(now) {
    if (stopped) return;
    const old = current;
    current = null;
    // Already gone from the client when it closed; removing it again is harmless.
    if (old) Promise.resolve(client.removeChannel(old)).catch(() => {});
    const wait = now ? 0 : retryMs[Math.min(attempt, retryMs.length - 1)];
    attempt += 1;
    later(wait);
  }

  async function open() {
    if (stopped || opening || current) return;
    opening = true;
    try {
      // The join carries the token; an expired one is turned away at the door.
      try { await client.realtime.setAuth(); } catch { /* the join will say */ }
      if (stopped) return;
      // channel() hands back whatever is still listed under this name, so wait
      // until the old one has gone rather than adding listeners to it.
      if (client.getChannels().some((c) => c.topic === name)) {
        attempt += 1;
        later(retryMs[0]);
        return;
      }
      const mine = client.channel(topic, config ? { config } : undefined);
      current = mine;
      bind(mine);
      mine.subscribe((status) => {
        if (stopped || current !== mine) return; // our own teardown, or an old channel
        if (status === 'SUBSCRIBED') {
          attempt = 0;
          if (onJoin) onJoin(mine);
          if (joinedBefore && onResync) onResync();
          joinedBefore = true;
        } else if (status === 'CLOSED' || status === 'TIMED_OUT') {
          reopen(false);
        }
        // CHANNEL_ERROR (the socket dropped): the SDK rejoins by itself, and
        // that join comes back here as SUBSCRIBED.
      });
    } finally {
      opening = false;
    }
  }

  // Back on the tab, or back online: waiting out a retry helps nobody, and a
  // channel the SDK is rejoining needs a token that is still good.
  function wake() {
    if (stopped || documentTarget?.visibilityState === 'hidden') return;
    if (timer) { attempt = 0; later(0); return; }
    if (current && current.state === 'errored') {
      Promise.resolve(client.realtime.setAuth()).catch(() => {});
    }
  }
  documentTarget?.addEventListener('visibilitychange', wake);
  windowTarget?.addEventListener('online', wake);
  windowTarget?.addEventListener('focus', wake);

  open();

  return {
    /** The channel as it is now: null while one is being opened again. */
    channel: () => current,
    stop() {
      stopped = true;
      if (timer) clearTimeout(timer);
      timer = null;
      documentTarget?.removeEventListener('visibilitychange', wake);
      windowTarget?.removeEventListener('online', wake);
      windowTarget?.removeEventListener('focus', wake);
      const old = current;
      current = null;
      if (old) Promise.resolve(client.removeChannel(old)).catch(() => {});
    },
  };
}
