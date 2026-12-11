import test from 'node:test';
import assert from 'node:assert/strict';
import { holdSession } from '../lib/supabase.js';
import { searchPlaces, guidePlace } from '../lib/geo.js';

test('a place search carries the session AppProvider holds, without asking the SDK', async (t) => {
  const seen = [];
  t.mock.method(globalThis, 'fetch', async (url, init = {}) => {
    seen.push([url, (init.headers || {}).Authorization]);
    return Response.json({ places: [{ place_id: 'p', name: 'Found' }] });
  });
  holdSession({ access_token: 'held-token' });
  const found = await searchPlaces('ramen near the station');
  assert.equal(found[0].name, 'Found');
  assert.deepEqual(seen, [['/api/places/search', 'Bearer held-token']]);
  holdSession(null);
});

test('refused, with no fresh session to try, a lookup says why rather than hanging', async (t) => {
  t.mock.method(globalThis, 'fetch', async () => Response.json({ error: 'Sign in first.' }, { status: 401 }));
  holdSession(null);
  await assert.rejects(searchPlaces('somewhere nobody has searched'), /Sign in first/);
});

test("a guide's place is asked for by the guide and the place, and asked once", async (t) => {
  const asked = [];
  t.mock.method(globalThis, 'fetch', async (url, init = {}) => {
    asked.push([url, (init.headers || {}).Authorization]);
    return Response.json({ photos: [{ ref: 'places/A/photos/B' }], mapsUri: 'https://maps.example/a' });
  });
  const [a, b] = await Promise.all([guidePlace('kyoto-blossom', 'p1'), guidePlace('kyoto-blossom', 'p1')]);
  assert.equal(a, b);
  assert.equal(a.photos.length, 1);
  // No token: a guide is read by people with no account.
  assert.deepEqual(asked, [['/api/guides/kyoto-blossom/places/p1', undefined]]);
});
