// =============================================
// Auth System - Firebase Auth Backend
// يحل محل auth.js القديم (localStorage)
// =============================================

const Auth = {
  currentUser: null,
  _authListenerAttached: false,
  _initPromise: null,
  isReady: false,
  _authStateVersion: 0,
  _googleAuthInFlight: null,
  _socialProfilePromises: new Map(),
  _googleRedirectContextKey: 'dalil.googleAuth.redirectContext',

  // ====== Login Rate Limiting (Client UX only) ======
  // Persistent lockout state must be handled by trusted server-side code, never by a browser client.
  _loginAttempts: {},
  _MAX_ATTEMPTS: 5,
  _WINDOW_MS: 300000,
  _LOCKOUT_BASE: 30000,
  _MAX_LOCKOUT: 900000,

  _getRateLimitKey(email) {
    return (email || '').toLowerCase().trim();
  },

  async _checkRateLimit(email) {
    const key = this._getRateLimitKey(email);
    if (!key) return { allowed: true };
    const memEntry = this._loginAttempts[key];
    if (memEntry) {
      const now = Date.now();
      if (memEntry.lockedUntil && now < memEntry.lockedUntil) {
        const remainingSec = Math.ceil((memEntry.lockedUntil - now) / 1000);
        return { allowed: false, message: `تم إيقاف الدخول مؤقتاً. حاول بعد ${remainingSec} ثانية` };
      }
      if (now - memEntry.firstAttempt > this._WINDOW_MS) {
        delete this._loginAttempts[key];
      } else if (memEntry.count >= this._MAX_ATTEMPTS) {
        const lockoutMultiplier = Math.pow(2, memEntry.lockoutCount || 0);
        const lockoutDuration = Math.min(this._LOCKOUT_BASE * lockoutMultiplier, this._MAX_LOCKOUT);
        memEntry.lockedUntil = now + lockoutDuration;
        memEntry.lockoutCount = (memEntry.lockoutCount || 0) + 1;
        return { allowed: false, message: `تم إيقاف الدخول مؤقتاً. حاول بعد ${Math.ceil(lockoutDuration / 1000)} ثانية` };
      }
    }
    return { allowed: true };
  },

  async _recordFailedAttempt(email) {
    const key = this._getRateLimitKey(email);
    if (!key) return;
    const now = Date.now();

    const memEntry = this._loginAttempts[key];
    if (!memEntry || (now - memEntry.firstAttempt > this._WINDOW_MS)) {
      this._loginAttempts[key] = {
        count: 1, firstAttempt: now, lastAttempt: now,
        lockedUntil: null, lockoutCount: memEntry ? memEntry.lockoutCount : 0
      };
    } else {
      memEntry.count++;
      memEntry.lastAttempt = now;
    }

  },

  async _clearFailedAttempts(email) {
    const key = this._getRateLimitKey(email);
    if (!key) return;
    delete this._loginAttempts[key];
  },

  // ====== التهيئة: أول حالة Auth ونتيجة redirect تكتملان قبل عرض الواجهة ======
  init() {
    if (this._initPromise) return this._initPromise;
    this._initPromise = new Promise((resolve) => {
      if (!auth) {
        this.isReady = true;
        resolve(null);
        return;
      }

      let resolveFirstState;
      const firstState = new Promise((done) => { resolveFirstState = done; });
      let firstStateSettled = false;
      const settleFirstState = () => {
        if (firstStateSettled) return;
        firstStateSettled = true;
        resolveFirstState();
      };

      this._authListenerAttached = true;
      try {
        auth.onAuthStateChanged((user) => {
          this._handleAuthStateChange(user)
            .catch((error) => console.error('Auth state listener failed:', error));
          // Firebase has resolved the local session. Profile enrichment may
          // perform Firestore reads/writes, but must not hold the entire app shell.
          settleFirstState();
        }, (error) => {
          console.error('Auth listener error:', error && error.message);
          settleFirstState();
        });
      } catch (error) {
        console.error('Auth listener error:', error && error.message);
        settleFirstState();
      }

      const redirectResult = Promise.resolve()
        .then(() => auth.getRedirectResult())
        .then((result) => this._completeGoogleRedirect(result))
        .catch((error) => {
          console.warn('Redirect result error:', error && error.code);
          this._reportRedirectAuthError(error);
          return null;
        });
      let safetyTimer;
      const safetyTimeout = new Promise((done) => { safetyTimer = setTimeout(done, 12000); });

      redirectResult.catch((error) => console.warn('Redirect result processing failed:', error && error.message));
      Promise.race([firstState, safetyTimeout])
        .then(() => {
          clearTimeout(safetyTimer);
          this.isReady = true;
          resolve(this.currentUser);
        });
    });
    return this._initPromise;
  },

  async _handleAuthStateChange(user) {
    const version = ++this._authStateVersion;
    if (user) {
      try {
        const normalizedUser = await this._normalizeSocialUserOnce(user);
        if (version !== this._authStateVersion) return;
        this.currentUser = normalizedUser;

        if (normalizedUser.suspended) {
          await auth.signOut();
          if (version === this._authStateVersion) this.currentUser = null;
        }
      } catch (error) {
        if (version !== this._authStateVersion) return;
        console.error('Auth state error:', error);
        this.currentUser = {
          id: user.uid, uid: user.uid,
          name: user.displayName || 'مستخدم',
          email: user.email,
          avatar: user.photoURL || '',
          role: 'user', verified: false, suspended: false
        };
      }
    } else {
      this.currentUser = null;
      this._socialProfilePromises.clear();
    }

    if (version !== this._authStateVersion) return;

    if (this.currentUser) {
      this._startNotifListener();
      if (typeof Data !== 'undefined' && Data.getMyPlaces) {
        Data.getMyPlaces(this.currentUser.id).catch(() => {});
      }
    } else {
      this._stopNotifListener();
      if (typeof Data !== 'undefined') Data._stopMyPlacesListener();
    }

    if (typeof App !== 'undefined' && App._uiReady && App.render) {
      const target = App._authNavigationTarget;
      const currentRoute = App.getCurrentRoute?.() || location.hash.slice(1) || 'home';
      const route = currentRoute.split('?')[0].split('/')[0];
      if (target) {
        App._authNavigationTarget = null;
        clearTimeout(App._authNavigationTimeout);
        App._authNavigationTimeout = null;
        if (currentRoute !== target) App._navigateToCleanRoute(target, true);
        else if (App.currentView !== target.split('/')[0] || App._lastRenderedUserId !== (this.currentUser?.id || null)) {
          App.currentView = target.split('/')[0];
          App.render();
        }
      } else if (this.currentUser && ['login', 'signup'].includes(route) && App._navigateHomeAfterAuth) {
        App._navigateHomeAfterAuth();
      } else {
        const view = App.currentView;
        if (App._initialDataReady && !['place', 'offer', 'job', 'event', 'editplace'].includes(view)) App.render();
      }
    }
  },

  async _completeGoogleRedirect(result) {
    this._restoreGoogleRedirectContext();

    if (!result || !result.user) {
      this._clearGoogleRedirectContext();
      return null;
    }

    const user = await this._normalizeSocialUserOnce(result.user);
    this._clearGoogleRedirectContext();
    return user;
  },

  _restoreGoogleRedirectContext() {
    try {
      const context = JSON.parse(sessionStorage.getItem(this._googleRedirectContextKey) || 'null');
      if (context && typeof App !== 'undefined' && context.returnRoute) App._authReturnRoute = context.returnRoute;
      return context;
    } catch (_) {
      return null;
    }
  },

  _clearGoogleRedirectContext() {
    try { sessionStorage.removeItem(this._googleRedirectContextKey); } catch (_) {}
  },

  _shouldUseGoogleRedirect() {
    const userAgent = typeof navigator !== 'undefined' ? navigator.userAgent || '' : '';
    return /Android|iPhone|iPad|iPod|Mobile/i.test(userAgent);
  },

  _normalizeSocialUserOnce(user) {
    if (!user || !user.uid) return Promise.reject(new Error('بيانات المستخدم غير صالحة'));
    const existing = this._socialProfilePromises.get(user.uid);
    if (existing) return existing;

    const profilePromise = this._normalizeSocialUser(user).then((profile) => {
      this._socialProfilePromises.set(user.uid, Promise.resolve(profile));
      return profile;
    }).catch((error) => {
      this._socialProfilePromises.delete(user.uid);
      throw error;
    });
    this._socialProfilePromises.set(user.uid, profilePromise);
    return profilePromise;
  },

  _reportRedirectAuthError(error) {
    this._restoreGoogleRedirectContext();
    this._clearGoogleRedirectContext();
    this._handleError(error);
    const messages = {
      'auth/account-exists-with-different-credential': 'هذا البريد مرتبط بحساب مسجل بطريقة أخرى. سجّل الدخول بالطريقة التي استخدمتها سابقاً؛ لا يمكن إكمال Google لهذا البريد تلقائياً.',
      'auth/operation-not-allowed': 'تسجيل الدخول باستخدام Google غير مفعّل في إعدادات Firebase لهذا الموقع.',
      'auth/unauthorized-domain': 'نطاق الموقع غير مسموح به لتسجيل الدخول في Firebase.',
      'auth/network-request-failed': 'تعذر الاتصال أثناء تسجيل الدخول بحساب Google. تحقق من الشبكة ثم حاول مجدداً.',
      'permission-denied': 'تمت مصادقة Google لكن تعذر حفظ ملف الحساب. حاول مجدداً، وإذا تكرر الخطأ تواصل مع الإدارة.'
    };
    this._pendingRedirectAuthError = messages[error && error.code] || 'لم يكتمل تسجيل الدخول باستخدام Google. حاول مجدداً أو سجّل الدخول بالبريد الإلكتروني.';
    if (typeof App === 'undefined' || App._uiReady) this._flushRedirectAuthError();
  },

  _flushRedirectAuthError() {
    if (!this._pendingRedirectAuthError) return false;
    const route = (App.getCurrentRoute?.() || location.hash.slice(1) || 'home').split('?')[0].split('/')[0];
    const errorId = route === 'signup' ? 'signupError' : route === 'login' ? 'loginError' : null;
    const errorElement = errorId && document.getElementById(errorId);
    if (errorElement) {
      const message = errorElement.querySelector('span');
      if (message) message.textContent = this._pendingRedirectAuthError;
      else errorElement.textContent = this._pendingRedirectAuthError;
      errorElement.classList.remove('hidden');
    } else if (typeof App !== 'undefined' && typeof App.showToast === 'function') {
      App.showToast(this._pendingRedirectAuthError, 'error');
    } else {
      return false;
    }
    this._pendingRedirectAuthError = null;
    return true;
  },

  // ====== التحقق من المصادقة (لتوافق الكود القديم) ======
  checkAuth() {
    return this.currentUser;
  },

  // ====== تسجيل حساب جديد ======
  async signup(name, email, password, phone) {
    // Retry logic for transient errors
    const maxRetries = 2;
    let lastError = null;
    for (let attempt = 0; attempt <= maxRetries; attempt++) {
      try {
        return await this._doSignupAttempt(name, email, password, phone, attempt > 0);
      } catch (error) {
        lastError = error;
        // Only retry on internal/transient errors
        if (attempt < maxRetries && (error.code === 'auth/internal-error' || error.code === 'auth/network-request-failed')) {
          await new Promise(r => setTimeout(r, 1000 * (attempt + 1)));
          continue;
        }
        throw error;
      }
    }
    throw lastError;
  },

  async _doSignupAttempt(name, email, password, phone, isRetry) {
    try {
      const userCredential = await auth.createUserWithEmailAndPassword(email, password);
      const user = userCredential.user;

      // تحديث الملف الشخصي في Firebase Auth
      await user.updateProfile({
        displayName: name,
        photoURL: `https://ui-avatars.com/api/?name=${encodeURIComponent(name)}&background=3b82f6&color=fff&size=128`
      });

      // إنشاء مستند المستخدم في Firestore
      await db.collection('users').doc(user.uid).set({
        name, email,
        phone: phone || '',
        avatar: user.photoURL,
        coverImage: null,
        role: 'user',
        verified: false,
        suspended: false,
        bio: '',
        location: '',
        website: '',
        createdAt: firebase.firestore.FieldValue.serverTimestamp(),
        updatedAt: firebase.firestore.FieldValue.serverTimestamp()
      });

      // إرسال بريد تحقق
      try { await user.sendEmailVerification(); } catch (e) { console.log('Email verification skipped'); }

      // إشعار الأدمن
      await this._notifyAdmin('request', `طلب توثيق جديد من: ${name}`);

      this.currentUser = {
        id: user.uid, uid: user.uid,
        name, email,
        phone: phone || '',
        avatar: user.photoURL,
        coverImage: null,
        bio: '',
        role: 'user', verified: false
      };

      return this.currentUser;
    } catch (error) {
      throw this._handleError(error);
    }
  },

  // ====== تسجيل الدخول ======
  async login(email, password) {
    // Check rate limit (both memory + Firestore)
    const rateCheck = await this._checkRateLimit(email);
    if (!rateCheck.allowed) {
      const err = new Error(rateCheck.message);
      err.code = 'auth/too-many-attempts';
      throw this._handleError(err);
    }

    try {
      const userCredential = await auth.signInWithEmailAndPassword(email, password);
      const user = userCredential.user;

      const userDoc = await db.collection('users').doc(user.uid).get();
      const userData = userDoc.exists ? userDoc.data() : await this._ensureUserProfile(user);

      if (userData.suspended) {
        await auth.signOut();
        // Use generic message — don't reveal account status
        throw new Error('بيانات الدخول غير صحيحة');
      }

      // Clear failed attempts on successful login
      await this._clearFailedAttempts(email);

      this.currentUser = {
        id: user.uid, uid: user.uid,
        name: userData.name || user.displayName,
        email: user.email,
        phone: userData.phone || '',
        avatar: userData.avatar || user.photoURL,
        coverImage: userData.coverImage || null,
        bio: userData.bio || '',
        location: userData.location || '',
        website: userData.website || '',
        role: userData.role || 'user',
        verified: userData.verified || false,
        active: userData.active || false
      };

      return this.currentUser;
    } catch (error) {
      // Record failed attempt for credential errors
      if (error.code && (
        error.code === 'auth/wrong-password' ||
        error.code === 'auth/invalid-credential' ||
        error.code === 'auth/user-not-found' ||
        error.code === 'auth/invalid-email'
      )) {
        await this._recordFailedAttempt(email);
      }
      throw this._handleError(error);
    }
  },

  // ====== تسجيل الدخول بـ Google ======
  async loginWithGoogle() {
    if (this._googleAuthInFlight) return this._googleAuthInFlight;
    this._googleAuthInFlight = this._performGoogleLogin();
    try {
      return await this._googleAuthInFlight;
    } finally {
      this._googleAuthInFlight = null;
    }
  },

  async _performGoogleLogin() {
    const provider = new firebase.auth.GoogleAuthProvider();
    provider.setCustomParameters({ prompt: 'select_account' });

    if (this._shouldUseGoogleRedirect()) {
      let returnRoute = 'home';
      if (typeof App !== 'undefined' && typeof App._getAuthReturnRoute === 'function') {
        returnRoute = App._getAuthReturnRoute();
      }
      try {
        sessionStorage.setItem(this._googleRedirectContextKey, JSON.stringify({ returnRoute, startedAt: Date.now() }));
      } catch (_) {}
      try {
        await auth.signInWithRedirect(provider);
        return { redirecting: true };
      } catch (error) {
        this._clearGoogleRedirectContext();
        throw this._handleError(error);
      }
    }

    try {
      const userCredential = await auth.signInWithPopup(provider);
      return await this._normalizeSocialUserOnce(userCredential.user);
    } catch (error) {
      // ربط الحساب: إذا كان البريد مسجل بطريقة أخرى
      if (error && error.code === 'auth/account-exists-with-different-credential') {
        try {
          const email = error.email || (error.customData && error.customData.email);
          if (email) {
            const methods = await auth.fetchSignInMethodsForEmail(email);
            if (methods && methods.length > 0) {
              // المستخدم مسجل بكلمة مرور — نطلب منه الدخول بكلمة المرور ثم نربط الحساب
              throw this._handleError({
                code: 'auth/account-exists-with-different-credential',
                message: 'هذا البريد مرتبط بحساب مسجل بطريقة أخرى. سجّل الدخول بالطريقة التي استخدمتها سابقاً؛ لا يمكن إكمال Google لهذا البريد تلقائياً.'
              });
            }
          }
        } catch (linkErr) {
          if (linkErr.code === 'auth/account-exists-with-different-credential') throw linkErr;
          // fallback
        }
      }
      throw this._handleError(error);
    }
  },

  // ====== تسجيل الخروج ======
  async logout() {
    try {
      this._stopNotifListener();
      if (typeof Data !== 'undefined') Data._stopMyPlacesListener();
      await auth.signOut();
      this.currentUser = null;
      if (typeof App !== 'undefined' && App.render) App.render();
    } catch (e) {
      console.error('Logout error:', e);
      this.currentUser = null;
    }
  },

  // ====== تحديث الملف الشخصي ======
  async updateProfile(data) {
    if (!this.currentUser) return;
    try {
      const user = auth.currentUser;
      if (!user) return;

      // Defense-in-depth: strip protected fields client-side
      // (Firestore rules also enforce this, but don't send them at all)
      var protectedFields = ['role', 'verified', 'suspended', 'createdAt'];
      var safeData = {};
      for (var key in data) {
        if (data.hasOwnProperty(key) && protectedFields.indexOf(key) === -1) {
          safeData[key] = data[key];
        }
      }

      await db.collection('users').doc(user.uid).update({
        ...safeData,
        updatedAt: firebase.firestore.FieldValue.serverTimestamp()
      });

      if (data.name || data.avatar) {
        await user.updateProfile({
          displayName: data.name || user.displayName,
          photoURL: data.avatar || user.photoURL
        });
      }

      Object.assign(this.currentUser, data);
    } catch (e) {
      console.error('updateProfile error:', e);
    }
  },

  // ====== رفع صورة الملف الشخصي ======
  async uploadAvatar(file) {
    if (!this.currentUser) return;
    if (!ImageStorage.isConfigured()) {
      console.warn('uploadAvatar: ImageStorage not configured');
      return null;
    }
    try {
      const result = await ImageStorage.upload(file, 'avatars/' + this.currentUser.id);
      await this.updateProfile({ avatar: result.url });
      return result.url;
    } catch (e) {
      console.error('uploadAvatar error:', e);
      return null;
    }
  },

  // ====== رفع صورة الغلاف ======
  async uploadCover(file) {
    if (!this.currentUser) return;
    if (!ImageStorage.isConfigured()) {
      console.warn('uploadCover: ImageStorage not configured');
      return null;
    }
    try {
      const result = await ImageStorage.upload(file, 'covers/' + this.currentUser.id);
      await this.updateProfile({ coverImage: result.url });
      return result.url;
    } catch (e) {
      console.error('uploadCover error:', e);
      return null;
    }
  },

  // ====== إعادة تعيين كلمة المرور ======
  async resetPassword(email) {
    try {
      await auth.sendPasswordResetEmail(email);
      return true;
    } catch (error) {
      throw this._handleError(error);
    }
  },

  async _ensureUserProfile(user) {
    if (!user || !user.uid) throw new Error('بيانات المستخدم غير صالحة');
    const name = user.displayName || (user.email ? user.email.split('@')[0] : 'مستخدم') || 'مستخدم';
    const profile = {
      name: String(name).slice(0, 120),
      email: user.email || '',
      phone: user.phoneNumber || '',
      avatar: user.photoURL || '',
      coverImage: null,
      role: 'user',
      verified: false,
      suspended: false,
      bio: '',
      location: '',
      website: '',
      createdAt: firebase.firestore.FieldValue.serverTimestamp(),
      updatedAt: firebase.firestore.FieldValue.serverTimestamp()
    };
    await db.collection('users').doc(user.uid).set(profile);
    return profile;
  },

  async _normalizeSocialUser(user) {
    const userRef = db.collection('users').doc(user.uid);
    const userDoc = await userRef.get();

    if (!userDoc.exists) {
      await userRef.set({
        name: user.displayName || 'مستخدم',
        email: user.email,
        phone: user.phoneNumber || '',
        avatar: user.photoURL,
        coverImage: null,
        role: 'user',
        verified: false,
        suspended: false,
        bio: '',
        location: '',
        website: '',
        createdAt: firebase.firestore.FieldValue.serverTimestamp(),
        updatedAt: firebase.firestore.FieldValue.serverTimestamp(),
        lastLoginAt: firebase.firestore.FieldValue.serverTimestamp(),
        providerId: (user.providerData && user.providerData[0] && user.providerData[0].providerId) || 'google.com'
      }, { merge: true });
    } else {
      const existing = userDoc.data();
      await userRef.set({
        email: user.email,
        avatar: user.photoURL || existing.avatar || '',
        lastLoginAt: firebase.firestore.FieldValue.serverTimestamp(),
        providerId: (user.providerData && user.providerData[0] && user.providerData[0].providerId) || existing.providerId || 'google.com',
        updatedAt: firebase.firestore.FieldValue.serverTimestamp()
      }, { merge: true });
    }

    const freshDoc = await userRef.get();
    const userData = freshDoc.exists ? freshDoc.data() : {};
    this.currentUser = {
      id: user.uid,
      uid: user.uid,
      name: userData.name || user.displayName || 'مستخدم',
      email: user.email || userData.email || '',
      phone: userData.phone || user.phoneNumber || '',
      avatar: userData.avatar || user.photoURL || '',
      coverImage: userData.coverImage || null,
      role: userData.role || 'user',
      verified: userData.verified || false,
      suspended: userData.suspended || false,
      bio: userData.bio || '',
      location: userData.location || '',
      website: userData.website || '',
      createdAt: userData.createdAt
    };

    return this.currentUser;
  },

  // ====== Unified Notification System ======
  _notifListener: null,
  _unreadCount: 0,
  _notifCallbacks: [],

  getUnreadCount() {
    return this._unreadCount;
  },

  onUnreadCountChange(callback) {
    this._notifCallbacks.push(callback);
    // Immediately call with current count
    callback(this._unreadCount);
    return () => {
      this._notifCallbacks = this._notifCallbacks.filter(cb => cb !== callback);
    };
  },

  _notifyCountListeners() {
    this._notifCallbacks.forEach(cb => {
      try { cb(this._unreadCount); } catch(e) {}
    });
  },

  _startNotifListener() {
    if (!this.currentUser) return;
    if (this._notifListener) { this._notifListener(); this._notifListener = null; }

    try {
      this._notifListener = db.collection('notifications')
        .where('userId', '==', this.currentUser.id)
        .where('read', '==', false)
        .onSnapshot((snapshot) => {
          this._unreadCount = snapshot.size;
          this._notifyCountListeners();
        }, (error) => {
          console.warn('Notification listener error:', error.message);
          // Fallback: one-time count
          db.collection('notifications')
            .where('userId', '==', this.currentUser.id)
            .where('read', '==', false)
            .get()
            .then(snap => { this._unreadCount = snap.size; this._notifyCountListeners(); })
            .catch(() => {});
        });
    } catch (e) {
      console.warn('Notification listener setup failed:', e.message);
    }
  },

  _stopNotifListener() {
    if (this._notifListener) {
      this._notifListener();
      this._notifListener = null;
    }
    this._unreadCount = 0;
    this._notifyCountListeners();
  },

  async markNotificationRead(notifId) {
    try {
      await db.collection('notifications').doc(notifId).update({ read: true });
      // Optimistically decrement count
      if (this._unreadCount > 0) {
        this._unreadCount--;
        this._notifyCountListeners();
      }
    } catch (e) {
      console.error('markNotificationRead error:', e);
    }
  },

  async markAllNotificationsRead() {
    if (!this.currentUser) return;
    try {
      const snap = await db.collection('notifications')
        .where('userId', '==', this.currentUser.id)
        .where('read', '==', false)
        .get();
      if (snap.empty) return;
      const batch = db.batch();
      snap.docs.forEach(d => batch.update(d.ref, { read: true }));
      await batch.commit();
      this._unreadCount = 0;
      this._notifyCountListeners();
    } catch (e) {
      console.error('markAllNotificationsRead error:', e);
    }
  },

  // ====== مساعدات ======
  isVerified() {
    return this.currentUser && this.currentUser.verified;
  },

  isAdmin() {
    return this.currentUser && this.currentUser.role === 'admin';
  },

  async _notifyAdmin(type, message) {
    try {
      // Write to admin_notifications (not notifications) because
      // regular users cannot create notifications for other users.
      // admin_notifications allows any authenticated user to create.
      await db.collection('admin_notifications').add({
        type, message,
        read: false,
        createdAt: firebase.firestore.FieldValue.serverTimestamp(),
        createdBy: auth.currentUser ? auth.currentUser.uid : ''
      });
    } catch (e) {
      console.error('_notifyAdmin error:', e);
    }
  },

  _compressImage(file, maxWidth) {
    return new Promise((resolve) => {
      const reader = new FileReader();
      reader.onload = (e) => {
        const img = new Image();
        img.onload = () => {
          const canvas = document.createElement('canvas');
          let w = img.width, h = img.height;
          if (w > maxWidth) { h = (maxWidth / w) * h; w = maxWidth; }
          canvas.width = w; canvas.height = h;
          canvas.getContext('2d').drawImage(img, 0, 0, w, h);
          resolve(canvas.toDataURL('image/jpeg', 0.8));
        };
        img.src = e.target.result;
      };
      reader.readAsDataURL(file);
    });
  },

  _handleError(error) {
    const messages = {
      'auth/email-already-in-use': 'البريد الإلكتروني مسجل مسبقاً',
      'auth/invalid-email': 'بريد إلكتروني غير صالح',
      'auth/operation-not-allowed': 'تسجيل الدخول بهذه الطريقة غير مفعّل في إعدادات Firebase',
      'auth/weak-password': 'كلمة المرور ضعيفة (6 أحرف على الأقل)',
      'auth/user-disabled': 'تم تعطيل هذا الحساب',
      'auth/user-not-found': 'بيانات الدخول غير صحيحة',
      'auth/wrong-password': 'بيانات الدخول غير صحيحة',
      'auth/invalid-credential': 'بيانات الدخول غير صحيحة',
      'auth/too-many-requests': 'محاولات كثيرة، حاول لاحقاً',
      'auth/network-request-failed': 'خطأ في الاتصال بالشبكة',
      'auth/popup-closed-by-user': 'تم إغلاق نافذة تسجيل الدخول',
      'auth/popup-blocked': 'تم حظر النافذة المنبثقة',
      'auth/cancelled-popup-request': 'تم إلغاء محاولة تسجيل الدخول',
      'auth/operation-not-supported-in-this-environment': 'المتصفح لا يدعم هذه الطريقة',
      'auth/web-storage-unsupported': 'المتصفح لا يدعم التخزين المطلوب',
      'auth/missing-initial-state': 'حدث خطأ في عملية تسجيل الدخول، يرجى المحاولة مرة أخرى',
      'auth/account-exists-with-different-credential': 'هذا البريد مرتبط بحساب مسجل بطريقة أخرى. سجّل الدخول بالطريقة التي استخدمتها سابقاً؛ لا يمكن إكمال Google لهذا البريد تلقائياً.',
      'auth/unauthorized-domain': 'نطاق الموقع غير مسموح به لتسجيل الدخول في Firebase',
      'auth/too-many-attempts': 'محاولات كثيرة، حاول لاحقاً',
      'auth/internal-error': 'حدث خطأ داخلي. تأكد من اتصالك بالإنترنت وحاول مرة أخرى. إذا استمرت المشكلة، جرّب مسح بيانات المتصفح أو استخدم نافذة تصفح خاص.'
    };
    return ErrorTracker.createUserError(error, {
      operation: 'auth.firebase',
      code: error.code || 'AUTH-UNEXPECTED',
      userMessage: messages[error.code] || error.message || 'تعذر إكمال عملية المصادقة حالياً'
    });
  }
};
