const assert = require('node:assert/strict');
const fs = require('node:fs');
const vm = require('node:vm');

const authSource = fs.readFileSync('app/auth-firestore.js', 'utf8');
const appSource = fs.readFileSync('app/app.js', 'utf8');
const firebaseConfigSource = fs.readFileSync('app/firebase-config.js', 'utf8');
const swSource = fs.readFileSync('sw.js', 'utf8');

function extractMethod(source, name) {
  const marker = `  ${name}(`;
  const asyncMarker = `  async ${name}(`;
  const start = source.indexOf(asyncMarker) !== -1 ? source.indexOf(asyncMarker) : source.indexOf(marker);
  assert.notEqual(start, -1, `method exists: ${name}`);
  const open = source.indexOf('{', start);
  assert.notEqual(open, -1, `method body exists: ${name}`);
  let depth = 0;
  for (let i = open; i < source.length; i++) {
    if (source[i] === '{') depth++;
    if (source[i] === '}') depth--;
    if (depth === 0) return source.slice(start, i + 1);
  }
  assert.fail(`method closes: ${name}`);
}

function loadMethod(source, name, globals = {}) {
  return vm.runInNewContext(`({${extractMethod(source, name)}}).${name}`, globals);
}

async function main() {
  function readFirebaseConfig(hostname) {
    let capturedConfig = null;
    const database = { settings() {}, enablePersistence() { return Promise.resolve(); } };
    const authInstance = { setPersistence() { return Promise.resolve(); }, useDeviceLanguage() {} };
    const authFactory = Object.assign(() => authInstance, { Auth: { Persistence: { LOCAL: 'local', NONE: 'none' } } });
    const firebase = {
      apps: [],
      initializeApp(config) { capturedConfig = config; this.apps.push({}); },
      auth: authFactory,
      firestore() { return database; }
    };
    vm.runInNewContext(firebaseConfigSource, {
      firebase,
      window: { location: { hostname }, ErrorTracker: null },
      console: { log() {}, error() {} },
      Promise
    });
    return capturedConfig;
  }

  assert.equal(readFirebaseConfig('dalil-yemen-deel.web.app').authDomain, 'dalil-yemen-deel.web.app',
    'production hosting uses a same-domain auth helper on web.app');
  assert.equal(readFirebaseConfig('deel-39f2e.web.app').authDomain, 'deel-39f2e.web.app',
    'the Firebase default Hosting alias also uses same-domain auth');
  assert.equal(readFirebaseConfig('localhost').authDomain, 'deel-39f2e.firebaseapp.com',
    'non-production hosts retain the existing Firebase auth domain');

  const googleAssetBypass = swSource.search(
    /if \(host === 'apis\.google\.com' \|\| host === 'googleusercontent\.com' \|\|\s*host\.endsWith\('\.googleusercontent\.com'\)\) return;/
  );
  const genericExternalFallback = swSource.indexOf(
    'event.respondWith(networkFirst(event.request).catch(() => caches.match(event.request)))'
  );
  assert.ok(googleAssetBypass !== -1 && googleAssetBypass < genericExternalFallback,
    'Google Auth scripts and profile avatars bypass the generic external Service Worker fallback');

  assert.match(authSource, /if \(this\._initPromise\) return this\._initPromise/,
    'auth initialization is a single shared promise');
  assert.match(authSource, /Promise\.race\(\[firstState, safetyTimeout\]\)/,
    'app readiness follows the first auth state without waiting on network profile enrichment');
  assert.match(authSource, /auth\.getRedirectResult\(\)[\s\S]*?_completeGoogleRedirect\(result\)/,
    'Google redirect completion remains active independently of app-shell readiness');
  assert.match(authSource, /this\._reportRedirectAuthError\(error\)/,
    'redirect failures are surfaced instead of leaving the app waiting');
  assert.match(authSource, /version !== this\._authStateVersion/,
    'stale asynchronous auth-state reads cannot override a newer sign-in or sign-out');
  assert.match(authSource,
    /this\.currentUser && \['login', 'signup'\]\.includes\(route\) && App\._navigateHomeAfterAuth/,
    'a restored signed-in user is not left on login/signup');
  assert.match(appSource,
    /Auth\.currentUser && \['login', 'signup'\]\.includes\(initView\)/,
    'initial rendering redirects an already-authenticated visitor from auth pages');
  assert.match(appSource, /await Auth\.init\(\);\s*this\._uiReady = true/,
    'the login UI does not render until Firebase resolves its initial auth state');
  assert.match(appSource, /_getAuthReturnRoute\(\)/,
    'the auth flow retains the route that was active before login');
  assert.match(authSource, /userDoc\.exists \? userDoc\.data\(\) : await this\._ensureUserProfile\(user\)/,
    'email sign-in and restored sessions recreate a fresh profile after Firestore deletion');

  const shouldRedirectAndroid = loadMethod(authSource, '_shouldUseGoogleRedirect', {
    navigator: { userAgent: 'Mozilla/5.0 (Linux; Android 15; Pixel 8) Mobile Chrome/130' }
  });
  const shouldRedirectDesktop = loadMethod(authSource, '_shouldUseGoogleRedirect', {
    navigator: { userAgent: 'Mozilla/5.0 (X11; Linux x86_64) Chrome/130' }
  });
  assert.equal(shouldRedirectAndroid.call({}), true, 'Android uses the full-page redirect flow');
  assert.equal(shouldRedirectDesktop.call({}), false, 'desktop keeps the click-initiated popup flow');

  const authCalls = [];
  let redirectContext = '';
  function GoogleProvider() { this.setCustomParameters = () => {}; }
  const performGoogleLogin = loadMethod(authSource, '_performGoogleLogin', {
    firebase: { auth: { GoogleAuthProvider: GoogleProvider } },
    auth: {
      async signInWithRedirect() { authCalls.push('redirect'); },
      async signInWithPopup() { authCalls.push('popup'); return { user: { uid: 'desktop-user' } }; }
    },
    sessionStorage: { setItem(key, value) { redirectContext = value; }, removeItem() {} },
    Date,
    App: { _getAuthReturnRoute() { return 'place/example-id'; } }
  });
  const mobileAuth = {
    _shouldUseGoogleRedirect: () => true,
    _googleRedirectContextKey: 'redirect-context',
    _clearGoogleRedirectContext() {},
    _handleError(error) { return error; }
  };
  const redirectStarted = await performGoogleLogin.call(mobileAuth);
  assert.deepEqual(authCalls, ['redirect'], 'mobile starts only one redirect operation, never popup then redirect');
  assert.equal(redirectStarted.redirecting, true, 'mobile flow reports that browser navigation is expected');
  assert.equal(JSON.parse(redirectContext).returnRoute, 'place/example-id', 'mobile redirect preserves the intended route');

  let popupRedirectCalls = 0;
  const popupError = { code: 'auth/popup-blocked' };
  const popupFailure = loadMethod(authSource, '_performGoogleLogin', {
    firebase: { auth: { GoogleAuthProvider: GoogleProvider } },
    auth: {
      async signInWithPopup() { throw popupError; },
      async signInWithRedirect() { popupRedirectCalls++; }
    },
    App: { _getAuthReturnRoute() { return 'home'; } }
  });
  await assert.rejects(() => popupFailure.call({
    _shouldUseGoogleRedirect: () => false,
    _handleError(error) { return error; }
  }), (error) => error === popupError);
  assert.equal(popupRedirectCalls, 0, 'a popup error is reported and does not silently start a second OAuth flow');

  let authOperationCount = 0;
  let finishAuthOperation;
  const sharedOperation = new Promise((resolve) => { finishAuthOperation = resolve; });
  const loginWithGoogle = loadMethod(authSource, 'loginWithGoogle');
  const lockContext = {
    _googleAuthInFlight: null,
    _performGoogleLogin() { authOperationCount++; return sharedOperation; }
  };
  const firstGoogleLogin = loginWithGoogle.call(lockContext);
  const secondGoogleLogin = loginWithGoogle.call(lockContext);
  assert.equal(authOperationCount, 1, 'repeated clicks share one in-flight Google operation');
  finishAuthOperation({ id: 'desktop-user' });
  await Promise.all([firstGoogleLogin, secondGoogleLogin]);

  const createdProfiles = [];
  const ensureProfile = loadMethod(authSource, '_ensureUserProfile', {
    firebase: { firestore: { FieldValue: { serverTimestamp: () => 'SERVER_TIMESTAMP' } } },
    db: { collection(name) {
      assert.equal(name, 'users');
      return { doc(id) { return { async set(profile) { createdProfiles.push({ id, profile }); } }; } };
    } }
  });
  const freshProfile = await ensureProfile.call({}, {
    uid: 'deleted-user', email: 'returning@example.com', displayName: 'مستخدم عائد',
    phoneNumber: '', photoURL: null
  });
  assert.equal(createdProfiles[0].id, 'deleted-user', 'fresh profile is created for the authenticated UID');
  assert.equal(freshProfile.role, 'user', 'recreated profile receives only the ordinary user role');
  assert.equal(freshProfile.suspended, false, 'recreated profile is not suspended');
  assert.equal(freshProfile.verified, false, 'recreated profile is not privileged or verified');

  const navigation = [];
  const app = {
    _navigateHomeAfterAuth() { navigation.push('home'); },
    render() { navigation.push('render'); }
  };
  const complete = loadMethod(authSource, '_completeGoogleRedirect', {
    App: app,
    sessionStorage: { getItem() { return null; }, removeItem() {} }
  });
  let normalized = null;
  const authContext = {
    _googleRedirectContextKey: 'redirect-context',
    _restoreGoogleRedirectContext() {},
    _clearGoogleRedirectContext() {},
    async _normalizeSocialUserOnce(user) {
      navigation.push('profile-saved');
      normalized = user;
      return { id: user.uid };
    }
  };
  assert.equal(await complete.call(authContext, null), null, 'no redirect result is a no-op');
  assert.deepEqual(navigation, [], 'no redirect result does not navigate');

  const redirectUser = { uid: 'google-user-1' };
  const result = await complete.call(authContext, { user: redirectUser });
  assert.equal(normalized, redirectUser, 'redirect user profile is normalized');
  assert.equal(result.id, 'google-user-1', 'normalized user is returned');
  assert.deepEqual(navigation, ['profile-saved'], 'redirect completion updates the account without forcing navigation to home');

  let errorText = '';
  let revealed = false;
  const errorElement = {
    querySelector() { return { set textContent(value) { errorText = value; } }; },
    classList: { remove(name) { if (name === 'hidden') revealed = true; } }
  };
  const globals = {
    location: { hash: '#signup' },
    document: { getElementById(id) { return id === 'signupError' ? errorElement : null; } },
    App: { _uiReady: true, showToast() { assert.fail('signup error should appear inline'); } }
  };
  const flush = loadMethod(authSource, '_flushRedirectAuthError', globals);
  const report = loadMethod(authSource, '_reportRedirectAuthError', globals);
  const reported = [];
  const errorContext = {
    _pendingRedirectAuthError: null,
    _handleError(error) { reported.push(error); },
    _restoreGoogleRedirectContext() {},
    _clearGoogleRedirectContext() {},
    _flushRedirectAuthError: flush
  };
  const providerConflict = { code: 'auth/account-exists-with-different-credential' };
  report.call(errorContext, providerConflict);
  assert.equal(reported[0], providerConflict, 'redirect errors are recorded');
  assert.match(errorText, /حساب مسجل/, 'account/provider conflict has an actionable Arabic message');
  assert.doesNotMatch(errorText, /اربط Google من إعدادات حسابك/, 'error does not promise an unavailable account-linking flow');
  assert.equal(revealed, true, 'redirect failure is visible on the signup form');
  assert.equal(errorContext._pendingRedirectAuthError, null, 'displayed errors are cleared from pending state');

  console.log('PASS Google redirect regression checks');
}

main().catch((error) => {
  console.error(error);
  process.exitCode = 1;
});
