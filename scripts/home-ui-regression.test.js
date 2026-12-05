const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');

const root = path.resolve(__dirname, '..');
const app = fs.readFileSync(path.join(root, 'app/app.js'), 'utf8');
const styles = fs.readFileSync(path.join(root, 'app/styles.css'), 'utf8');

assert.match(app, /id="mobileSearchInput"[\s\S]*?oninput="App\.onSearchInput\(this\.value, this\.id\)"/,
  'mobile input must identify itself when producing suggestions');
assert.match(app, /id="mobileSearchSuggestions" class="search-suggestions hidden"/,
  'mobile search must own a distinct suggestion panel');
assert.match(app, /aria-expanded="false" id="mobileSearchToggle"/,
  'mobile search toggle must expose its collapsed state');
assert.match(app, /doSearch\('mobileSearchInput'\)/,
  'mobile search submit button must submit the mobile field');
assert.match(app, /doSearch\(inputId\)[\s\S]*?const activeInput = inputId \? document\.getElementById\(inputId\) : null/,
  'search submission must prefer the field that initiated it');
assert.match(app, /mobileSearchInput: 'mobileSearchSuggestions'/,
  'mobile suggestions must be routed to their own panel');
assert.match(app, /document\.querySelectorAll\('\.search-suggestions'\)/,
  'all suggestion panels must close after selection or submission');
assert.match(app, /class="home-stat-card home-stat-(?:offers|events|jobs|pricing)"/,
  'the home page must retain distinct linked statistic cards');
assert.match(app, /class="home-category-card active-scale"/,
  'home categories must remain interactive anchors');
assert.match(app, /home-category-icon[\s\S]*?IB\(c\.icon, c\.color, 'icon-lg'\)/,
  'category cards must continue using the existing SVG icon helper');
assert.match(styles, /\.mobile-search-field \.search-suggestions\s*\{[\s\S]*?position:\s*absolute\s*!important;[\s\S]*?top:\s*calc\(100% \+ 8px\)/,
  'mobile suggestions must open below, not over, the submit control');
assert.match(styles, /\.home-category-icon svg,[\s\S]*?stroke-width:\s*var\(--directory-icon-stroke\)/,
  'category SVGs must share the icon stroke system');

console.log('PASS homepage UI regression checks: mobile search, suggestion panel, stats, categories, and SVG system');
