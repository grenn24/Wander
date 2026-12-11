import test from 'node:test';
import assert from 'node:assert/strict';
import { PHOTO_WIDTHS, photoWidth, placePhotoURL } from '../lib/placePhoto.js';

test('a photograph is asked for at a fixed size no narrower than it is drawn', () => {
  // The sizes the app draws at stay as they are, so pictures already held keep their addresses.
  for (const w of [160, 420, 560, 640, 800, 900, 2400]) assert.equal(photoWidth(w), w);
  assert.equal(photoWidth(88), 160);
  assert.equal(photoWidth(680), 720);
  assert.equal(photoWidth(1920), 2400);
  assert.equal(photoWidth(9000), 4800);
  // No width, or nonsense, is the route's old default, 400, at its size.
  assert.equal(photoWidth(undefined), 420);
  assert.equal(photoWidth('wide'), 420);
  assert.ok(PHOTO_WIDTHS.every((w, i) => i === 0 || w > PHOTO_WIDTHS[i - 1]));
});

test('one photograph at one size has one address', () => {
  // What the route compares a request with: anything else is sent on to this.
  assert.equal(placePhotoURL('places/ChIJ/photos/AV', 401), '/api/places/photo?ref=places%2FChIJ%2Fphotos%2FAV&w=420');
  assert.equal(placePhotoURL('places/ChIJ/photos/AV', '420'), placePhotoURL('places/ChIJ/photos/AV', 420));
  assert.equal(placePhotoURL(null, 160), '/api/places/photo?ref=&w=160');
});
