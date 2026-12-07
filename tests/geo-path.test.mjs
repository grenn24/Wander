import test from 'node:test';
import assert from 'node:assert/strict';
import { thinPath, haversine } from '../lib/geo.js';

test('a route keeps its shape with the points a map cannot show taken out', () => {
  // A kilometre of road sampled every 5 m, as Google returns a drive.
  const dense = Array.from({ length: 200 }, (_, i) => ({ lat: 35.68 + i * 0.000045, lng: 139.76 }));
  const thin = thinPath(dense, 15);
  assert.ok(thin.length < dense.length / 2, `kept ${thin.length} of ${dense.length}`);
  // The ends are where they were, so the line still meets its stops.
  assert.deepEqual(thin[0], dense[0]);
  assert.deepEqual(thin[thin.length - 1], dense[dense.length - 1]);
  // And nothing kept is nearer than asked, so nothing is drawn twice.
  for (let i = 1; i < thin.length - 1; i += 1) {
    assert.ok(haversine(thin[i - 1].lat, thin[i - 1].lng, thin[i].lat, thin[i].lng) * 1000 >= 15);
  }
});

test('a corner is kept, and a short way is left alone', () => {
  // Three points far apart: nothing to drop.
  const corner = [{ lat: 0, lng: 0 }, { lat: 0, lng: 0.01 }, { lat: 0.01, lng: 0.01 }];
  assert.deepEqual(thinPath(corner, 15), corner);
  assert.deepEqual(thinPath([{ lat: 1, lng: 1 }], 15), [{ lat: 1, lng: 1 }]);
  assert.deepEqual(thinPath(null), []);
  // Anything without coordinates is not a point on a route.
  assert.deepEqual(thinPath([{ lat: 1, lng: 1 }, { lat: null, lng: 2 }, { lat: 3, lng: 3 }], 15),
    [{ lat: 1, lng: 1 }, { lat: 3, lng: 3 }]);
});

test('a flight follows the shortest way over the globe', async () => {
  const { greatCircle, haversine } = await import('../lib/geo.js');
  const sin = { lat: 1.3644, lng: 103.9915 };
  const hnd = { lat: 35.5494, lng: 139.7798 };
  const arc = greatCircle(sin, hnd, 32);
  assert.equal(arc.length, 33);
  assert.ok(Math.abs(arc[0].lat - sin.lat) < 1e-9 && Math.abs(arc[0].lng - sin.lng) < 1e-9, 'starts at the departure');
  assert.ok(Math.abs(arc[32].lat - hnd.lat) < 1e-9 && Math.abs(arc[32].lng - hnd.lng) < 1e-9, 'ends at the arrival');
  const whole = haversine(sin.lat, sin.lng, hnd.lat, hnd.lng);
  const along = arc.slice(1).reduce((km, p, i) => km + haversine(arc[i].lat, arc[i].lng, p.lat, p.lng), 0);
  assert.ok(Math.abs(along - whole) < 0.5, `no longer than the straight way over the globe (${along} vs ${whole})`);

  // Tokyo to Los Angeles goes over the Pacific, across the date line, and bows north.
  const lax = { lat: 33.9416, lng: -118.4085 };
  const pacific = greatCircle(hnd, lax, 20);
  const middle = pacific[10];
  assert.ok(Math.abs(middle.lng) > 150, `mid-Pacific, not over Europe (${middle.lng})`);
  assert.ok(middle.lat > 45, `north of both ends (${middle.lat})`);

  assert.deepEqual(greatCircle(sin, sin), [sin, sin], 'one place: just the two');
});
