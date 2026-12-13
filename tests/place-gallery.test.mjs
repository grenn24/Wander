import test from 'node:test';
import assert from 'node:assert/strict';
import { galleryOf, GALLERY } from '../lib/placeGallery.js';

const ref = (n) => `places/P1/photos/${n}`;
const shots = (...names) => names.map((n) => ({ ref: ref(n), author: `by ${n}`, authorUri: '' }));
const details = { photos: shots('d0', 'd1', 'd2', 'd3', 'd4', 'd5') };

test('a stop opens on its own lead, with the rest of the gallery held for Details', () => {
  const g = galleryOf({ place: { photo_ref: ref('lead') }, loading: true });
  assert.deepEqual(g.photos.map((p) => p.ref), [ref('lead')]);
  assert.equal(g.under, '');
  assert.equal(g.waiting, GALLERY - 1);
});

test("once Details answers, a stop's lead stays under Details' first", () => {
  const g = galleryOf({ place: { photo_ref: ref('lead') }, details });
  assert.equal(g.photos[0].ref, ref('d0'));
  assert.equal(g.photos[0].author, 'by d0'); // the viewer credits who took it
  assert.equal(g.under, ref('lead'));
  assert.equal(g.waiting, 0);
});

test("a search's photographs are kept when Details names its own", () => {
  const place = { photo_ref: ref('s0'), photos: shots('s0', 's1', 's2') };
  for (const d of [null, details]) {
    const g = galleryOf({ place, details: d, loading: !d });
    assert.deepEqual(g.photos.map((p) => p.ref), [ref('s0'), ref('s1'), ref('s2')]);
    assert.equal(g.under, '');
    assert.equal(g.waiting, 0, 'nothing more is coming for them');
  }
});

test('a place known only by its id holds the whole gallery while Details is out', () => {
  const g = galleryOf({ place: { place_id: 'P1' }, loading: true });
  assert.deepEqual(g.photos, []);
  assert.equal(g.waiting, GALLERY);
  assert.equal(galleryOf({ place: { place_id: 'P1' }, details }).photos.length, 6);
});

test('Details failing leaves the lead alone, the held places gone', () => {
  const g = galleryOf({ place: { photo_ref: ref('lead') }, details: null, loading: false });
  assert.deepEqual(g.photos.map((p) => p.ref), [ref('lead')]);
  assert.equal(g.waiting, 0);
});

test('pictures that will not load leave instead of showing as holes', () => {
  const place = { photo_ref: ref('lead') };
  const leadGone = galleryOf({ place, details, broken: { [ref('lead')]: true } });
  assert.equal(leadGone.under, '', 'nothing broken is kept underneath');
  assert.equal(leadGone.photos[0].ref, ref('d0'));

  const firstGone = galleryOf({ place, details, broken: { [ref('d0')]: true } });
  assert.equal(firstGone.photos[0].ref, ref('d1'));
  assert.equal(firstGone.under, ref('lead'));

  assert.deepEqual(galleryOf({ place, loading: false, broken: { [ref('lead')]: true } }).photos, []);
});
