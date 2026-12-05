const assert = require('node:assert/strict');
const fs = require('node:fs');

const appSource = fs.readFileSync('app/app.js', 'utf8');
const indexSource = fs.readFileSync('index.html', 'utf8');
const hosting = JSON.parse(fs.readFileSync('firebase.json', 'utf8'));
const serviceWorkerSource = fs.readFileSync('sw.js', 'utf8');
const vendorDir = 'assets/vendor/leaflet-1.9.4';

function methodBody(name) {
  const escaped = name.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
  const match = appSource.match(new RegExp(`${escaped}\\([^)]*\\)\\s*\\{([\\s\\S]*?)\\n  \\},`));
  assert.ok(match, `${name} method exists`);
  return match[1];
}

assert.match(indexSource, /href="\/assets\/vendor\/leaflet-1\.9\.4\/leaflet\.css"/,
  'Leaflet styles are served locally rather than depending on an external CDN');
assert.match(indexSource, /src="\/assets\/vendor\/leaflet-1\.9\.4\/leaflet\.js"/,
  'Leaflet JavaScript is served locally rather than depending on an external CDN');
assert.doesNotMatch(indexSource, /unpkg\.com\/leaflet/i, 'Leaflet no longer depends on unpkg');
assert.ok(fs.existsSync(`${vendorDir}/leaflet.js`), 'vendored Leaflet JavaScript exists');
assert.ok(fs.existsSync(`${vendorDir}/leaflet.css`), 'vendored Leaflet stylesheet exists');
assert.ok(fs.existsSync(`${vendorDir}/LICENSE`), 'vendored Leaflet license is included');
assert.ok(fs.existsSync(`${vendorDir}/images/marker-icon.png`), 'Leaflet marker icon is served locally');

const mainPolicy = hosting.hosting.headers.find(entry => entry.source === '**')
  .headers.find(header => header.key === 'Content-Security-Policy').value;
const imgSrc = mainPolicy.split(';').find(directive => directive.trim().startsWith('img-src'));
assert.match(imgSrc, /https:\/\/tile\.openstreetmap\.org/, 'CSP allows the exact OSM tile host');
assert.match(imgSrc, /https:\/\/tile\.openstreetmap\.de/, 'CSP allows the automatic OSM fallback tile host');
assert.match(serviceWorkerSource, /host === 'tile\.openstreetmap\.org' \|\| host\.endsWith\('\.tile\.openstreetmap\.org'\) \|\| host === 'tile\.openstreetmap\.de'\) return;/,
  'service worker leaves OSM tile requests to the browser instead of intercepting opaque image responses');
assert.match(serviceWorkerSource, /host === 'tile\.openstreetmap\.de'/,
  'service worker leaves fallback OSM tile requests to the browser');
assert.doesNotMatch(appSource, /basemaps\.cartocdn\.com|cartoraster|openfreemap/i,
  'app no longer requests a map source that is blocked or too slow in measured tests');

const mapFactory = methodBody('_createInteractiveMap');
assert.match(mapFactory, /https:\/\/tile\.openstreetmap\.org\/\{z\}\/\{x\}\/\{y\}\.png/,
  'all map screens use the same live OSM raster tile endpoint');
assert.match(mapFactory, /https:\/\/tile\.openstreetmap\.de\/\{z\}\/\{x\}\/\{y\}\.png/,
  'all map screens configure an alternative OSM raster tile source');
assert.match(methodBody('_watchMapTiles'), /_dalilTileSourceIndex < map\._dalilTileSources\.length - 1/,
  'maps switch automatically to the alternative source when no tile arrives');
assert.match(methodBody('retryMapTiles'), /layer\.setUrl\(map\._dalilTileSources\[map\._dalilTileSourceIndex\]\)/,
  'manual retry alternates between the available map tile sources');
assert.match(mapFactory, /OpenStreetMap contributors/, 'visible OSM attribution is configured');
assert.match(mapFactory, /attributionControl:\s*true/, 'map attribution control is enabled');
assert.match(mapFactory, /scrollWheelZoom:\s*true/, 'desktop wheel zoom is enabled');
assert.match(mapFactory, /zoomControl:\s*true/, 'interactive zoom controls are enabled');

const parseBody = methodBody('_parseMapCoordinates');
const parseCoordinates = new Function('lat', 'lng', parseBody);
assert.deepEqual(parseCoordinates('15.3694', '44.191'), [15.3694, 44.191],
  'stored string coordinates are converted without changing their location');
assert.deepEqual(parseCoordinates(0, 0), [0, 0], 'zero is a valid coordinate');
assert.equal(parseCoordinates('', ''), null, 'blank hidden fields do not become a false [0,0] location');
assert.equal(parseCoordinates('NaN', 44), null, 'non-numeric coordinates are rejected');
assert.equal(parseCoordinates(91, 44), null, 'latitude outside Earth bounds is rejected');
assert.equal(parseCoordinates(15, 181), null, 'longitude outside Earth bounds is rejected');

const writeBody = methodBody('_writeMapCoordinates');
const writeCoordinates = new Function('lat', 'lng', 'latInputId', 'lngInputId', writeBody);
const originalDocument = global.document;
const inputs = { lat: { value: '' }, lng: { value: '' } };
global.document = { getElementById: id => inputs[id] || null };
try {
  const context = { _parseMapCoordinates: parseCoordinates };
  assert.deepEqual(writeCoordinates.call(context, 15.3694499, 44.1911234, 'lat', 'lng'), [15.3694499, 44.1911234]);
  assert.equal(inputs.lat.value, '15.369450', 'selected latitude is saved to six decimal places');
  assert.equal(inputs.lng.value, '44.191123', 'selected longitude is saved to six decimal places');
  assert.equal(writeCoordinates.call(context, 95, 44, 'lat', 'lng'), null, 'invalid selections are not written');
  assert.equal(inputs.lat.value, '15.369450', 'invalid selections do not overwrite the previous value');
} finally {
  if (originalDocument === undefined) delete global.document;
  else global.document = originalDocument;
}

assert.match(appSource, /this\._writeMapCoordinates\(lat, lng, 'placeLat', 'placeLng'\)/,
  'adding a place by map click updates the latitude and longitude fields');
assert.match(appSource, /this\._writeMapCoordinates\(pos\.lat, pos\.lng, 'placeLat', 'placeLng'\)/,
  'dragging the add-place marker updates the saved coordinates');
assert.match(appSource, /this\._writeMapCoordinates\(e\.latlng\.lat, e\.latlng\.lng, 'editPlaceLat', 'editPlaceLng'\)/,
  'editing a place by map click updates the saved coordinates');
assert.match(appSource, /this\._writeMapCoordinates\(pos\.lat, pos\.lng, 'editPlaceLat', 'editPlaceLng'\)/,
  'dragging the edit-place marker updates the saved coordinates');
assert.match(appSource, /coordinates \|\| \[15\.3694, 44\.191\], coordinates \? 16 : 7/,
  'the edit map remains selectable even when an activity has no existing coordinates');
assert.match(appSource, /id="editPlaceLat" value="\$\{place\.lat \|\| ''\}"/,
  'existing latitude values remain in the edit form unless changed by the user');
assert.match(appSource, /id="editPlaceLng" value="\$\{place\.lng \|\| ''\}"/,
  'existing longitude values remain in the edit form unless changed by the user');
assert.match(appSource, /lat:\s*document\.getElementById\('placeLat'\)\.value \|\| null/,
  'new activity submission persists the selected latitude');
assert.match(appSource, /lng:\s*document\.getElementById\('placeLng'\)\.value \|\| null/,
  'new activity submission persists the selected longitude');
assert.match(appSource, /lat:\s*document\.getElementById\('editPlaceLat'\)\?\.value \|\| ''/,
  'edit submission persists the existing or newly selected latitude');
assert.match(appSource, /lng:\s*document\.getElementById\('editPlaceLng'\)\?\.value \|\| ''/,
  'edit submission persists the existing or newly selected longitude');
assert.match(appSource, /L\.marker\(detailCoordinates\)\.addTo\(this\._detailMap\)/,
  'saved coordinates become a marker on the activity details map');
assert.match(appSource, /placeDetailMapLoading/, 'details map exposes a responsive loading and retry state');
assert.match(appSource, /_destroyMapProperty\('_detailMap'\)/, 'detail map instances are cleaned up on SPA navigation');
assert.doesNotMatch(appSource, /google\.com\/maps\?q=/,
  'activity details no longer send visitors away to an external map site');

console.log('PASS interactive maps, OSM tile CSP, local Leaflet, coordinate persistence, attribution, and SPA lifecycle');
