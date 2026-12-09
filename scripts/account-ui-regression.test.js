const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');

const root = path.resolve(__dirname, '..');
const app = fs.readFileSync(path.join(root, 'app/app.js'), 'utf8');
const auth = fs.readFileSync(path.join(root, 'app/auth-firestore.js'), 'utf8');
const css = fs.readFileSync(path.join(root, 'app/styles.css'), 'utf8');

const signup = app.slice(app.indexOf('render_signup() {'), app.indexOf('render_profile() {'));
const profile = app.slice(app.indexOf('render_profile() {'), app.indexOf('render_myplaces() {'));
const login = app.slice(app.indexOf('render_login() {'), app.indexOf('render_signup() {'));

assert.ok(signup.includes('placeholder="محمد"'), 'signup name placeholder must be محمد');
assert.ok(signup.includes('id="signupPhone"') && signup.includes('value="77"'), 'signup phone starts with 77');
assert.ok(signup.includes('id="signupEmail"') && signup.includes('id="signupPassword"'), 'signup fields remain available');
assert.ok(app.includes("phoneInput === '77' ? '' : phoneInput"), 'a bare phone prefix must not be saved as a phone number');
assert.ok(login.includes('id="loginEmail"') && login.includes('id="loginPassword"') && login.includes('id="loginError"'), 'email/password login flow remains');
assert.ok(login.includes('App.doResetPassword()') && login.includes('id="googleLoginBtn"'), 'password reset and Google login remain');

const coverAt = profile.indexOf('class="profile-cover"');
const identityAt = profile.indexOf('class="profile-identity"');
const editAt = profile.indexOf('class="profile-edit-panel"');
const shortcutsAt = profile.indexOf('class="profile-shortcuts-panel"');
assert.ok(coverAt >= 0 && coverAt < identityAt && identityAt < editAt && editAt < shortcutsAt, 'profile cover, identity, details, and shortcuts follow a clear hierarchy');
assert.ok(profile.includes('Auth.uploadCover(this.files[0])') && profile.includes('App.handleAvatarUpload(this.files[0])'), 'cover and avatar uploads remain wired');
assert.ok(profile.includes('App.updateProfile()') && profile.includes('id="profileName"') && profile.includes('id="profilePhone"') && profile.includes('id="profileBio"'), 'profile editing remains wired');
for (const route of ['#myplaces', '#favorites', '#notifications']) assert.ok(profile.includes(`href="${route}"`), `${route} shortcut remains`);
assert.ok(auth.includes('coverImage: userData.coverImage || null') && auth.includes("bio: userData.bio || ''"), 'existing cover and bio fields are mapped into the view model');

for (const rule of ['.account-auth-page', '.account-profile-page', '.profile-identity', '.profile-cover', '.profile-shortcuts']) assert.ok(css.includes(rule), `missing account UI styles: ${rule}`);
assert.ok(css.includes('@media (max-width: 760px)') && css.includes('@media (max-width: 420px)'), 'tablet/mobile responsive breakpoints remain');
assert.ok(app.includes('class="bottom-nav-items flex items-center justify-around px-2 py-1"') && css.includes('.bottom-nav-items > .bottom-nav-item') && css.includes('flex: 1 1 0;'), 'bottom navigation items shrink evenly on very narrow screens');
assert.ok(app.includes('logo-transparent-256.webp') && app.includes('type="image/webp"') && app.includes('logo-transparent.png'), 'headers use an optimized logo with a PNG fallback');
assert.ok(css.includes('.profile-avatar-upload { width: 44px; height: 44px; }') && css.includes('min-height: 44px; padding: .45rem .6rem;'), 'mobile profile upload controls preserve touch-friendly target sizes');
assert.ok(css.includes('.dark .account-auth-page') && css.includes('.dark .account-profile-card'), 'dark mode is supported');

console.log('Account UI regression tests passed (static markup/styles; no Firebase writes).');
