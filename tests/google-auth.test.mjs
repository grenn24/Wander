import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync, readdirSync, statSync } from 'node:fs';

const read = (path) => readFileSync(new URL(`../${path}`, import.meta.url), 'utf8');

function routes(dir = 'app/api') {
  const out = [];
  for (const name of readdirSync(new URL(`../${dir}`, import.meta.url))) {
    const path = `${dir}/${name}`;
    if (statSync(new URL(`../${path}`, import.meta.url)).isDirectory()) out.push(...routes(path));
    else if (name === 'route.js') out.push(path);
  }
  return out;
}

/*
 * Google bills for every call these routes make, and the places and routes
 * ones once answered anyone who found the address. Open only where a reader
 * cannot sign in, and each of those bounded another way.
 */
const OPEN = {
  // An <img> cannot sign in; one address per photograph and size (lib/placePhoto).
  'app/api/places/photo/route.js': /placePhotoURL\(ref, width\)/,
  // Opened by mail apps; fixed sizes, and only a stop's or a trip's own picture.
  'app/api/notify/picture/route.js': /PICTURE_SIZES\[/,
  // A published guide's own places, cached by guide and place.
  'app/api/guides/[slug]/places/[id]/route.js': /unstable_cache\(/,
};

test('every route that calls Google checks who is asking, or is one of the few kept open', () => {
  const google = routes().filter((path) => /from '@\/lib\/(places|routes)'/.test(read(path)));
  for (const known of ['places/search', 'places/autocomplete', 'places/nearby', 'places/reverse', 'places/details',
    'places/resolve', 'routes', 'maps/static', 'airports', 'flights']) {
    assert.ok(google.includes(`app/api/${known}/route.js`), `${known} is found`);
  }
  for (const path of google) {
    const src = read(path);
    if (OPEN[path]) assert.match(src, OPEN[path], `${path} is bounded`);
    else assert.match(src, /userFromRequest\(req\)|asUser\(req\)/, `${path} identifies the caller`);
  }
});

test('the map and search helpers sign their calls', () => {
  const geo = read('lib/geo.js');
  // Every call to a places or routes route goes through signedFetch (post uses it).
  assert.doesNotMatch(geo, /[^d]fetch\(`?'?\/api\/(places|routes)/);
  assert.match(geo, /async function post\(url, body\) \{\n\s+const res = await signedFetch\(/);
});

test('every place photograph is asked for at its one address', () => {
  const files = ['app', 'components', 'lib'].flatMap(function walk(dir) {
    return readdirSync(new URL(`../${dir}`, import.meta.url)).flatMap((name) => {
      const path = `${dir}/${name}`;
      return statSync(new URL(`../${path}`, import.meta.url)).isDirectory() ? walk(path) : /\.(js|jsx|mjs)$/.test(name) ? [path] : [];
    });
  });
  const free = files.filter((path) => path !== 'lib/placePhoto.js' && /\/api\/places\/photo\?ref=\$\{/.test(read(path)));
  assert.deepEqual(free, []);
});
