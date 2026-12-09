const assert = require('node:assert/strict');
const fs = require('node:fs');

const app = fs.readFileSync('app/app.js', 'utf8');
const data = fs.readFileSync('app/data-firestore.js', 'utf8');
const auth = fs.readFileSync('app/auth-firestore.js', 'utf8');
const html = fs.readFileSync('index.html', 'utf8');
const managerFiles = [
  'app/offers-firestore.js',
  'app/jobs-firestore.js',
  'app/events-firestore.js',
  'app/pricing-firestore.js'
];

const externalScripts = [...html.matchAll(/<script\b[^>]*\bsrc=["'][^"']+["'][^>]*>/g)].map(([tag]) => tag);
assert.ok(externalScripts.length > 0, 'index includes external app scripts');
assert.ok(externalScripts.every(tag => /\bdefer\b/.test(tag)), 'all external scripts are deferred to avoid blocking initial HTML parsing');

const preloadCall = app.indexOf('Data.preloadHome()');
const firstRouteRender = app.indexOf('this.handleRoute();', preloadCall);
assert.notEqual(preloadCall, -1, 'initial route awaits the coordinated home snapshot');
assert.ok(firstRouteRender > preloadCall, 'initial route renders after the public home snapshot');
assert.match(app, /_initialDataReady:\s*false/, 'data redraws are gated until first paint');
assert.match(app, /_queueDataRender\(\)[\s\S]*?if \(!this\._initialDataReady\) return/, 'updates do not render before initial data is ready');
assert.match(app, /detailViews\.includes\(this\.currentView\)/, 'live data updates never wipe detail pages');
assert.doesNotMatch(app, /Delayed re-render: ensures ads and other late-loaded data appear/, 'no unconditional delayed redraw remains');
assert.doesNotMatch(app, /}, 3000\);/, 'no three-second full-app redraw timer remains');
assert.match(app, /Data\.preloadAll\(\)\s*\.then\(\(\) => Admin\.refreshUnreadCount/, 'secondary preload stays non-blocking and does not redraw the page');

assert.match(data, /_homePreloadPromise:\s*null/, 'home preload is single-flight per app lifecycle');
assert.match(data, /preloadHome\(\)[\s\S]*?Promise\.allSettled\([\s\S]*?this\.getPlaces\(\)[\s\S]*?Ads\.getAll\(\)[\s\S]*?Offers\.getAll\(\)[\s\S]*?Jobs\.getAll\(\)[\s\S]*?Events\.getAll\(\)[\s\S]*?Pricing\.getAll\(\)/,
  'public home stores are warmed together without blocking on the categories network get');
assert.doesNotMatch(data.slice(data.indexOf('preloadHome()'), data.indexOf('// تحميل مسبق لجميع البيانات')), /loadCategories\(\)/,
  'category reads are excluded from the first-paint gate');
assert.match(data, /categoriesPromise\.then\(\(\) => \{[\s\S]*?categoriesBeforeLoad !== categoryKey\(this\.categories\)[\s\S]*?App\._queueDataRender\?\.\(\)/,
  'background category enrichment only redraws when category data actually differs');
assert.match(data, /_placesSnapshotKey/, 'places snapshots are fingerprinted');
assert.match(data, /hasChanged && typeof App !== 'undefined'\) App\._queueDataRender/, 'places trigger at most a coordinated render after a real change');
assert.match(data, /first cache snapshot is enough to paint the app[\s\S]*?resolve\(this\._placesCache\)/,
  'places preload resolves from cache without waiting for server metadata');
assert.match(data, /error\.code === 'failed-precondition'[\s\S]*?setupListener\(false\)/,
  'places query retries without orderBy when the index is unavailable');

const initStart = auth.indexOf('  init() {');
const initEnd = auth.indexOf('\n  async _handleAuthStateChange', initStart);
const init = auth.slice(initStart, initEnd);
assert.match(init, /settleFirstState\(\);/, 'auth state is settled immediately while profile normalization runs asynchronously');
assert.match(init, /Promise\.race\(\[firstState, safetyTimeout\]\)/, 'app boot is not blocked indefinitely on auth network work');
assert.doesNotMatch(init, /Promise\.all\(\[firstState, redirectResult\]\)/, 'redirect processing does not hold the entire app shell');
assert.match(auth, /App\._initialDataReady && !\[?'place'/, 'late profile enrichment only redraws after the initial data render');

for (const file of managerFiles) {
  const source = fs.readFileSync(file, 'utf8');
  assert.match(source, /_snapshotKey:\s*null/, `${file} keeps a snapshot fingerprint`);
  assert.match(source, /const changed = snapshotKey !== this\._snapshotKey/, `${file} detects actual snapshot changes`);
  assert.match(source, /if \(changed && typeof App !== 'undefined'\) App\._queueDataRender\?\.\(\)/, `${file} uses the shared debounced redraw gate`);
  assert.match(source, /this\._listener = query\.onSnapshot[\s\S]*?resolve\(this\._cache\)/,
    `${file} preload resolves from the first cache or server snapshot`);
  assert.match(source, /this\._listener = retryQuery\.onSnapshot[\s\S]*?resolve\(this\._cache\)/,
    `${file} fallback query also resolves from its first snapshot`);
  assert.doesNotMatch(source, /if \(!?(?:snapshot|snap)\.metadata \|\| !?(?:snapshot|snap)\.metadata\.fromCache\) resolve/,
    `${file} never leaves preload pending solely because Firestore is offline`);
}

console.log('Startup render regression tests passed.');
