// =============================================
// التطبيق الرئيسي - Main App (أيقونات Lucide احترافية)
// =============================================
const App = {
  currentView: 'home', searchQuery: '', selectedCategory: null, selectedSubCategory: null, selectedCity: null, _selectedRating: 0, _initialized: false, _lastRenderedView: null, _scrollPositions: {}, _isRestoringScroll: false,
  _authNavigationTarget: null, _authNavigationTimeout: null, _lastRenderedUserId: null,
  _uiReady: false, _lastNonAuthRoute: null, _authReturnRoute: null, _googleLoginInProgress: false,
  _initialDataReady: false, _dataRenderTimer: null,

  // ====== HTML Sanitization (XSS Prevention) ======
  _escHtml(str) {
    if (str == null) return '';
    return String(str)
      .replace(/&/g, '&amp;')
      .replace(/</g, '&lt;')
      .replace(/>/g, '&gt;')
      .replace(/"/g, '&quot;')
      .replace(/'/g, '&#39;');
  },
  // For use inside template literals: App.h(place.description)
  h(str) { return this._escHtml(str); },

  _isKnownRoute(route) {
    return /^(place|offer|job|event|category|subcategory|city|editplace)\/.+/.test(route) ||
      /^(home|categories|search|offers|jobs|events|pricing|login|signup|profile|favorites|notifications|myplaces|myads|add)$/.test(route);
  },

  getCurrentRoute() {
    let path = window.location.pathname || '/';
    try { path = decodeURIComponent(path); } catch (_) {}
    path = path.replace(/\/$/, '') || '/';
    const pathRoute = path === '/index.html' ? '' : path.replace(/^\//, '');
    const hashRoute = window.location.hash.slice(1);
    if (hashRoute) return hashRoute;
    if (pathRoute && this._isKnownRoute(pathRoute)) return pathRoute;
    return 'home';
  },

  _routeToPath(route) {
    const value = String(route || 'home').replace(/^#/, '');
    if (!value || value === 'home') return '/';
    const queryIndex = value.indexOf('?');
    const routePath = queryIndex < 0 ? value : value.slice(0, queryIndex);
    const query = queryIndex < 0 ? '' : value.slice(queryIndex);
    const encodedPath = routePath.split('/').map(segment => {
      try { return encodeURIComponent(decodeURIComponent(segment)); }
      catch (_) { return encodeURIComponent(segment); }
    }).join('/');
    return `/${encodedPath}${query}`;
  },

  _syncCleanRouteUrl(route = this.getCurrentRoute()) {
    const target = this._routeToPath(route);
    const queryIndex = target.indexOf('?');
    const pathname = queryIndex < 0 ? target : target.slice(0, queryIndex);
    const url = new URL(window.location.href);
    url.searchParams.delete('v');
    const search = queryIndex < 0 ? url.search : target.slice(queryIndex);
    const cleanUrl = `${pathname}${search}`;
    if (window.location.pathname + window.location.search + window.location.hash !== cleanUrl) {
      window.history.replaceState(window.history.state, '', cleanUrl);
    }
  },

  _normalizeRouteLinks(root = document) {
    const links = [];
    if (root.matches?.('a[href^="#"]')) links.push(root);
    if (root.querySelectorAll) links.push(...root.querySelectorAll('a[href^="#"]'));
    links.forEach(link => {
      const route = link.getAttribute('href').slice(1);
      if (this._isKnownRoute(route)) link.setAttribute('href', this._routeToPath(route));
    });
  },

  _navigateToCleanRoute(route, replace = false) {
    const destination = this._routeToPath(route);
    window.history[replace ? 'replaceState' : 'pushState'](window.history.state, '', destination);
    this.handleRoute();
  },

  _bindCleanRouteNavigation() {
    if (this._cleanRouteNavigationBound) return;
    this._cleanRouteNavigationBound = true;
    const appRoot = document.getElementById('app');
    this._normalizeRouteLinks(appRoot || document);
    if (appRoot && typeof MutationObserver !== 'undefined') {
      this._routeLinkObserver = new MutationObserver(records => {
        records.forEach(record => record.addedNodes.forEach(node => {
          if (node.nodeType === 1) this._normalizeRouteLinks(node);
        }));
      });
      this._routeLinkObserver.observe(appRoot, { childList: true, subtree: true });
    }
    document.addEventListener('click', event => {
      const link = event.target.closest?.('a[href]');
      if (!link || (link.target && link.target !== '_self') || link.hasAttribute('download') || event.defaultPrevented) return;
      const url = new URL(link.href, window.location.href);
      if (url.origin !== window.location.origin) return;
      let route = url.pathname.replace(/^\/+/, '');
      if ((!route || route === 'home') && url.hash) route = url.hash.slice(1);
      route = route || 'home';
      try { route = decodeURIComponent(route); } catch (_) {}
      if (!this._isKnownRoute(route)) return;
      event.preventDefault();
      const destination = this._routeToPath(route) + url.search;
      if (destination !== window.location.pathname + window.location.search) {
        window.history.pushState(window.history.state, '', destination);
      }
      this.handleRoute();
    });
  },

  // ====== WhatsApp Number Sanitizer ======
  // Ensures the number works with wa.me links.
  // Strips leading +, spaces, dashes, and redundant 967 prefix.
  _sanitizeWhatsApp(num) {
    if (!num) return '';
    var cleaned = Data.normalizePhone(num); // normalize Arabic, Persian, and Western digits
    // Strip leading 967 if present (Yemen country code)
    if (cleaned.startsWith('967') && cleaned.length > 9) {
      cleaned = cleaned.substring(3);
    }
    // Strip leading 0
    if (cleaned.startsWith('0')) {
      cleaned = cleaned.substring(1);
    }
    return '967' + cleaned;
  },

  _queueDataRender() {
    if (!this._initialDataReady) return;
    const detailViews = ['place', 'offer', 'job', 'event', 'editplace'];
    if (detailViews.includes(this.currentView)) return;
    clearTimeout(this._dataRenderTimer);
    this._dataRenderTimer = setTimeout(() => {
      if (this._initialDataReady && !detailViews.includes(this.currentView)) this.render();
    }, 120);
  },

  async init() {
    if (this._initialized) return;
    this._initialized = true;
    this._bindCleanRouteNavigation();
    try {
      this.initDarkMode();
      this.initLang();

      // Resolve the initial local auth state before showing auth UI; OAuth redirect
      // processing continues independently so a slow result cannot hold the app shell.
      await Auth.init();
      this._uiReady = true;
      window.addEventListener('pageshow', () => this._restoreGoogleAuthButtons());
      
      // Now render with auth state
      // Load the public home snapshot before painting it to avoid a blank/default
      // home followed by several full-page replacements.
      let initHash = this.getCurrentRoute();
      let initView = initHash.split('/')[0];
      if (Auth.currentUser && ['login', 'signup'].includes(initView)) {
        const returnRoute = this._getAuthReturnRoute();
        this._authReturnRoute = null;
        this._navigateToCleanRoute(returnRoute, true);
        initHash = this.getCurrentRoute();
        initView = initHash.split('/')[0];
      }
      const needsHomeData = ['home', 'category', 'subcategory', 'city', 'search'].includes(initView);
      if (needsHomeData && typeof Data.preloadHome === 'function') {
        let preloadTimer;
        await Promise.race([
          Data.preloadHome(),
          new Promise((resolve) => { preloadTimer = setTimeout(resolve, 5000); })
        ]);
        clearTimeout(preloadTimer);
      }
      const loader = document.getElementById('initial-loader');
      if (loader) loader.remove();
      this._initialDataReady = true;
      this.currentView = initView;
      this.handleRoute();
      if (Auth._flushRedirectAuthError) Auth._flushRedirectAuthError();
      window.addEventListener('hashchange', () => this.handleRoute());
      window.addEventListener('popstate', () => this.handleRoute());
      
      // Load remaining data in background
      // Load private/secondary caches without rebuilding the whole page when
      // those requests finish. Live listeners schedule a single render only
      // when their underlying document set actually changes.
      Data.preloadAll()
        .then(() => Admin.refreshUnreadCount().catch(() => {}))
        .catch(e => console.warn('Background data load:', e.message));

      // إخفاء الاقتراحات عند النقر خارجها
      document.addEventListener('click', (e) => {
        if (!e.target.closest('#heroSearch') && !e.target.closest('#headerSearch') && !e.target.closest('#searchSuggestions') && !e.target.closest('#headerSearchSuggestions')) {
          this.hideSuggestions();
        }
      });

      // اختصارات لوحة المفاتيح
      document.addEventListener('keydown', (e) => {
        if (e.key === 'Escape') this.hideSuggestions();
        if (e.key === 'Enter') {
          const active = document.activeElement;
          if (active && ['heroSearch', 'headerSearch', 'mobileSearchInput', 'searchInput'].includes(active.id)) {
            this.doSearch(active.id);
          }
        }
      });
    } catch (e) {
      this._initialized = false;
      throw e;
    }
  },

  handleRoute() {
    const hash = this.getCurrentRoute();
    this._syncCleanRouteUrl(hash);
    const [view, ...params] = hash.split('?')[0].split('/');
    if (!['login', 'signup'].includes(view)) {
      this._lastNonAuthRoute = hash;
    } else if (!this._authReturnRoute && this._lastNonAuthRoute) {
      this._authReturnRoute = this._lastNonAuthRoute;
    }
    if (Auth.currentUser && ['login', 'signup'].includes(view)) {
      this._navigateHomeAfterAuth();
      return;
    }
    if (view === 'search') {
      const searchParams = new URLSearchParams(window.location.search);
      if (searchParams.has('q')) this.searchQuery = searchParams.get('q') || '';
    }
    const previousView = this.currentView;
    this.currentView = view;
    try {
      if (view === 'place' && params[0]) this.showPlace(params[0]);
      else if (view === 'editplace' && params[0]) this.showEditPlace(params[0]);
      else if (view === 'offer' && params[0]) this.showItemDetail(params[0], 'offer');
      else if (view === 'job' && params[0]) this.showItemDetail(params[0], 'job');
      else if (view === 'event' && params[0]) this.showItemDetail(params[0], 'event');
      else if (view === 'category' && params[0]) { this.selectedCategory = params[0]; this.selectedCity = null; this.currentView = 'category'; this.render(); }
      else if (view === 'subcategory' && params[0]) { this.selectedCategory = params[0]; this.selectedSubCategory = params[1]; this.selectedCity = null; this.currentView = 'subcategory'; this.render(); }
      else if (view === 'city' && params[0]) { this.selectedCity = params[0]; this.currentView = 'search'; this.render(); }
      else this.render();
    } catch (e) {
      console.error('Handle route error:', e);
      this.currentView = 'home';
      this.render();
    }
  },

  _beginAuthNavigation() {
    this._authNavigationTarget = this._getAuthReturnRoute();
    clearTimeout(this._authNavigationTimeout);
    this._authNavigationTimeout = setTimeout(() => {
      this._authNavigationTarget = null;
      this._authNavigationTimeout = null;
    }, 10000);
  },

  _cancelAuthNavigation() {
    clearTimeout(this._authNavigationTimeout);
    this._authNavigationTimeout = null;
    this._authNavigationTarget = null;
  },

  _getAuthReturnRoute() {
    const candidate = this._authReturnRoute || this._lastNonAuthRoute || 'home';
    const route = String(candidate).replace(/^#|^\/+/, '');
    const routePath = route.split('?')[0];
    if (!route || ['login', 'signup'].includes(routePath) || !this._isKnownRoute(routePath)) return 'home';
    return route;
  },

  _navigateHomeAfterAuth(destination) {
    const target = destination || this._getAuthReturnRoute();
    const currentRoute = this.getCurrentRoute();
    const userId = Auth.currentUser?.id || null;
    this._authReturnRoute = null;
    this._cancelAuthNavigation();
    if (Auth._clearGoogleRedirectContext) Auth._clearGoogleRedirectContext();
    if (currentRoute !== target) {
      this._navigateToCleanRoute(target, true);
      return;
    }
    if (this.currentView !== target.split('/')[0] || this._lastRenderedUserId !== userId) {
      this.currentView = target.split('/')[0];
      this.render();
    }
  },

  _restoreGoogleAuthButtons() {
    document.querySelectorAll('[data-google-auth-loading="true"]').forEach((button) => {
      button.disabled = false;
      button.innerHTML = button.dataset.originalHtml || 'المتابعة باستخدام Google';
      button.style.opacity = '1';
      button.style.pointerEvents = 'auto';
      button.removeAttribute('aria-busy');
      delete button.dataset.googleAuthLoading;
    });
    this._googleLoginInProgress = false;
  },

  // ====== Notification Badge Updater (Unified) ======
  _notifBadgeUnsub: null,
  _updateNotifBadge() {
    // Unsubscribe from previous listener
    if (this._notifBadgeUnsub) { this._notifBadgeUnsub(); this._notifBadgeUnsub = null; }

    if (!Auth.currentUser) {
      // Hide badges when logged out
      ['desktopNotifBadge', 'mobileNotifBadge'].forEach(id => {
        const el = document.getElementById(id);
        if (el) { el.classList.add('hidden'); el.textContent = ''; }
      });
      return;
    }

    // Subscribe to Auth's unified unread count
    this._notifBadgeUnsub = Auth.onUnreadCountChange((count) => {
      ['desktopNotifBadge', 'mobileNotifBadge'].forEach(id => {
        const el = document.getElementById(id);
        if (!el) return;
        if (count > 0) {
          el.classList.remove('hidden');
          el.textContent = count > 99 ? '99+' : count;
        } else {
          el.classList.add('hidden');
          el.textContent = '';
        }
      });
    });
  },

  // Load notifications when visiting the page (unified system)
  _loadNotifications: async function() {
    if (!Auth.currentUser) return;
    try {
      const snapshot = await db.collection('notifications')
        .where('userId', '==', Auth.currentUser.id)
        .orderBy('createdAt', 'desc')
        .limit(50)
        .get();
      const notifs = snapshot.docs.map(d => ({id: d.id, ...d.data()}));
      const container = document.getElementById('notifsList');
      if (container) {
        if (notifs.length === 0) {
          container.innerHTML = '<div class="text-center py-8 text-gray-400"><i data-lucide="bell-off" class="w-12 h-12 mx-auto mb-2 text-gray-300"></i><br>لا توجد إشعارات</div>';
        } else {
          container.innerHTML = notifs.map(n => {
            const date = n.createdAt?.toDate ? n.createdAt.toDate().toLocaleDateString('ar') : '';
            const icon = n.type === 'review' ? 'star' : n.type === 'comment' ? 'message-circle' : n.type === 'admin' ? 'shield' : 'bell';
            const color = n.read ? 'text-gray-400' : 'text-blue-600';
            return `<div class="flex items-start gap-3 p-3 rounded-xl ${n.read ? 'bg-white' : 'bg-blue-50'} border border-gray-100 cursor-pointer" onclick="App._onNotifClick('${n.id}', ${n.read})">
              <div class="w-9 h-9 rounded-full bg-gray-100 flex items-center justify-center shrink-0"><i data-lucide="${icon}" class="w-4 h-4 ${color}"></i></div>
              <div class="flex-1 min-w-0">
                <p class="text-sm ${n.read ? 'text-gray-600' : 'text-gray-900 font-medium'}">${App.h(n.message || '')}</p>
                <span class="text-[11px] text-gray-400">${date}</span>
              </div>
              ${!n.read ? '<div class="w-2 h-2 rounded-full bg-blue-500 shrink-0 mt-2"></div>' : ''}
            </div>`;
          }).join('');
        }
        try { lucide.createIcons(); } catch(e) {}
      }
    } catch(e) {
      console.error('Load notifications error:', e);
      const container = document.getElementById('notifsList');
      if (container) container.innerHTML = '<div class="text-center py-8 text-gray-400">تعذر تحميل الإشعارات</div>';
    }
  },

  // Handle notification click — mark as read via unified system
  _onNotifClick: async function(notifId, alreadyRead) {
    if (!alreadyRead) {
      try {
        await Auth.markNotificationRead(notifId);
        // Update the visual state of the clicked item
        const container = document.getElementById('notifsList');
        if (container) {
          // Re-render to reflect read state
          this._loadNotifications();
        }
      } catch (e) {
        console.warn('Mark notification read failed:', e.message);
      }
    }
  },

  // Mark all notifications as read
  _markAllRead: async function() {
    try {
      await Auth.markAllNotificationsRead();
      this._loadNotifications();
    } catch (e) {
      console.warn('Mark all notifications read failed:', e.message);
    }
  },

  // Dark mode helper
  C(light, dark) { return document.documentElement.classList.contains('dark') ? dark : light; },

  render() {
    try {
      const app = document.getElementById('app');
      const user = Auth.currentUser;
      if (this.currentView !== 'place' && document.getElementById('placeGalleryViewer')) this.closeGalleryViewer();
      const bg = this.C('bg-gray-50', 'bg-dark-950');
      // Skip rendering main content for detail views (they set innerHTML directly)
      const isDetail = ['place', 'offer', 'job', 'event'].includes(this.currentView);
      const mainContent = isDetail ? '' : (this['render_' + this.currentView]?.() || '');
      if (this.currentView !== 'editplace') {
        if (this._editMapInitTimeout) { clearTimeout(this._editMapInitTimeout); this._editMapInitTimeout = null; }
        this._destroyMapProperty('_editMap');
        this._editMarker = null;
      }
      if (this.currentView !== 'place') {
        if (this._detailMapInitTimeout) { clearTimeout(this._detailMapInitTimeout); this._detailMapInitTimeout = null; }
        this._destroyMapProperty('_detailMap');
      }
      app.innerHTML = `<div class="min-h-screen ${bg}">${this.renderHeader(user)}${Ads.renderPosition('header')}<main class="fade-in pb-20 md:pb-0">${mainContent}</main>${this.renderFooter()}${this.renderBottomNav(user)}</div>`;
      this._normalizeRouteLinks(app);
      this.initIcons();
      this.initAllCustomSelects();
      Ads.initAllSliders();
      // Update notification badge from unified Auth listener
      this._updateNotifBadge();
      // Load notifications when visiting the page
      if (this.currentView === 'notifications' && Auth.currentUser) {
        setTimeout(() => this._loadNotifications(), 100);
      }
      // Initialize add page components
      if (this.currentView === 'add') {
        // Initialize image preview
        setTimeout(() => this.updatePlaceImagePreview(), 100);
        // Destroy old map instance if exists
        if (this.placeMap) {
          try { this.placeMap.remove(); } catch(e) {}
          this.placeMap = null;
          this.placeMarker = null;
        }
        // Initialize map with single retry (prevent race conditions)
        this._mapInitTimeout = setTimeout(() => this.initPlaceMap(), 800);
      } else {
        // Clean up map when leaving add page
        if (this._mapInitTimeout) { clearTimeout(this._mapInitTimeout); this._mapInitTimeout = null; }
        if (this._leafletRetryTimeout) { clearTimeout(this._leafletRetryTimeout); this._leafletRetryTimeout = null; }
        if (this.placeMap) {
          try { this.placeMap.remove(); } catch(e) {}
          this.placeMap = null;
          this.placeMarker = null;
        }
      }
      // Smart scroll: save position of old view, restore new view position
      if (this._lastRenderedView && this._lastRenderedView !== this.currentView) {
        try { this._scrollPositions[this._lastRenderedView] = window.scrollY; } catch(e) {}
      }
      if (this._lastRenderedView !== this.currentView) {
        const savedPos = this._scrollPositions[this.currentView];
        if (savedPos && savedPos > 100) {
          setTimeout(() => window.scrollTo(0, savedPos), 50);
        } else {
          window.scrollTo({ top: 0, behavior: 'instant' });
        }
      }
      this._lastRenderedView = this.currentView;
      this._lastRenderedUserId = user?.id || null;
    } catch (e) {
      console.error('Render error:', e);
      const payload = ErrorTracker.normalize(e, {
        operation: `app.render.${this.currentView || 'unknown'}`,
        code: e.code || 'APP-RENDER-FAILED',
        userMessage: 'تعذر عرض هذه الصفحة حالياً'
      });
      ErrorTracker.writeLog(payload);
      document.getElementById('app').innerHTML = ErrorTracker.buildErrorCard(payload, {
        title: 'تعذر عرض الصفحة',
        message: 'تعذر عرض هذه الصفحة حالياً',
        action: "location.hash='home';location.reload()",
        actionLabel: 'العودة للرئيسية'
      });
    }
  },

  initIcons(container, _retryCount) { 
    _retryCount = _retryCount || 0;
    try { 
      if (typeof lucide === 'undefined' || !lucide.createIcons) {
        // Lucide not loaded yet — retry up to 5 times with increasing delay
        if (_retryCount < 5) {
          var delay = 300 * (_retryCount + 1);
          setTimeout(function() { App.initIcons(container, _retryCount + 1); }, delay);
        } else {
          console.warn('Lucide library failed to load after retries. Showing fallback icons.');
          App._applyIconFallback(container);
        }
        return;
      }
      if (container) {
        lucide.createIcons({ nodes: container.querySelectorAll('[data-lucide]') });
      } else { 
        lucide.createIcons(); 
      }
      // Verify icons were actually created — retry if unprocessed icons remain
      var unprocessed = document.querySelectorAll('i[data-lucide]');
      if (unprocessed.length > 0 && _retryCount < 3) {
        setTimeout(function() { App.initIcons(container, _retryCount + 1); }, 500);
      }
    } catch(e) { 
      console.warn('initIcons error (attempt ' + (_retryCount + 1) + '):', e.message);
      if (_retryCount < 3) {
        setTimeout(function() { App.initIcons(container, _retryCount + 1); }, 500);
      } else {
        App._applyIconFallback(container);
      }
    }
  },

  // Fallback: convert data-lucide attributes to simple placeholder icons
  _applyIconFallback: function(container) {
    var els = container 
      ? container.querySelectorAll('i[data-lucide]') 
      : document.querySelectorAll('i[data-lucide]');
    els.forEach(function(el) {
      if (el.tagName === 'SVG') return; // already processed by Lucide
      var w = el.className.match(/w-(\d+)/);
      var size = w ? (parseInt(w[1]) * 4) + 'px' : '20px';
      var svg = document.createElementNS('http://www.w3.org/2000/svg', 'svg');
      svg.setAttribute('width', size);
      svg.setAttribute('height', size);
      svg.setAttribute('viewBox', '0 0 24 24');
      svg.setAttribute('fill', 'none');
      svg.setAttribute('stroke', 'currentColor');
      svg.setAttribute('stroke-width', '2');
      svg.innerHTML = '<circle cx="12" cy="12" r="10" opacity="0.15"/><circle cx="12" cy="12" r="3" opacity="0.25"/>';
      el.parentNode.replaceChild(svg, el);
    });
  },

  // Mobile Search Toggle
  toggleMobileSearch() {
    const bar = document.getElementById('mobileSearchBar');
    if (bar) {
      bar.classList.toggle('hidden');
      const isOpen = !bar.classList.contains('hidden');
      document.getElementById('mobileSearchToggle')?.setAttribute('aria-expanded', String(isOpen));
      if (!bar.classList.contains('hidden')) {
        const input = document.getElementById('mobileSearchInput');
        if (input) input.focus();
      }
    }
  },

  // Mobile Bottom Navigation
  renderBottomNav(user) {
    const current = this.currentView;
    return `
    <nav class="md:hidden fixed bottom-0 left-0 right-0 z-50 bg-white dark:bg-dark-900 border-t border-gray-200 dark:border-dark-700 safe-area-bottom bottom-nav-shadow">
      <div class="bottom-nav-items flex items-center justify-around px-2 py-1">
        <a href="#home" class="bottom-nav-item ${current === 'home' ? 'active' : ''}">
          <i data-lucide="home" class="bottom-nav-icon"></i>
          <span class="bottom-nav-label">الرئيسية</span>
        </a>
        <a href="#offers" class="bottom-nav-item ${current === 'offers' ? 'active' : ''}">
          <i data-lucide="tag" class="bottom-nav-icon"></i>
          <span class="bottom-nav-label">العروض</span>
        </a>
        <a href="${user ? '#add' : '#signup'}" class="bottom-nav-item-add">
          <div class="bottom-nav-add-btn">
            <i data-lucide="plus" class="w-6 h-6"></i>
          </div>
          <span class="bottom-nav-label">${user ? 'إضافة' : 'سجّل'}</span>
        </a>
        <a href="#pricing" class="bottom-nav-item ${current === 'pricing' ? 'active' : ''}">
          <i data-lucide="trending-up" class="bottom-nav-icon"></i>
          <span class="bottom-nav-label">الأسعار</span>
        </a>
        <a href="${user ? '#profile' : '#login'}" class="bottom-nav-item ${current === 'profile' || current === 'myplaces' || current === 'favorites' || current === 'login' ? 'active' : ''}">
          <i data-lucide="user" class="bottom-nav-icon"></i>
          <span class="bottom-nav-label">${user ? 'حسابي' : 'دخول'}</span>
        </a>
      </div>
    </nav>`;
  },

  // Dark Mode
  initDarkMode() {
    const isDark = localStorage.getItem('dy_dark_mode') === 'true';
    if (isDark) document.documentElement.classList.add('dark');
  },
  toggleDarkMode() {
    const isDark = document.documentElement.classList.toggle('dark');
    localStorage.setItem('dy_dark_mode', isDark);
    this.render();
  },

  // Language
  initLang() {
    const lang = localStorage.getItem('dy_lang') || 'ar';
    Data.setLang(lang);
  },
  toggleLang() {
    Data.toggleLang();
    this.render();
  },

  // Image Upload
  placeImages: [],
  _uploadingImages: false,
  _uploadProgress: {},
  _submittingPlace: false,
  
  async handlePlaceImageUpload(files) {
    if (!files || files.length === 0) return;
    // Check max 5 images
    if (this.placeImages.length + files.length > 5) {
      this.showToast('الحد الأقصى 5 صور للنشاط', 'warning');
      return;
    }
    this._uploadingImages = true;
    this._uploadProgress = {};
    this.updatePlaceImagePreview();
    
    try {
      // Process each file individually with progress
      for (let i = 0; i < files.length; i++) {
        const file = files[i];
        const fileKey = `file_${i}`;
        this._uploadProgress[fileKey] = { status: 'processing', name: file.name };
        this.updatePlaceImagePreview();
        
        try {
          const compressed = await this._compressImageForUpload(file, 800);
          this._uploadProgress[fileKey] = { status: 'done', name: file.name };
          this.placeImages.push(compressed);
        } catch (e) {
          this._uploadProgress[fileKey] = { status: 'error', name: file.name };
          console.error('Image compress error:', e);
        }
        this.updatePlaceImagePreview();
      }
    } catch (error) {
      console.error('Image upload error:', error);
      this.showToast('فشل معالجة الصورة', 'error');
    } finally {
      this._uploadingImages = false;
      this._uploadProgress = {};
      this.updatePlaceImagePreview();
    }
  },
  
  _compressImageForUpload(file, maxWidth) {
    return new Promise((resolve, reject) => {
      const reader = new FileReader();
      reader.onload = (e) => {
        const img = new Image();
        img.onload = () => {
          try {
            const canvas = document.createElement('canvas');
            let w = img.width, h = img.height;
            if (w > maxWidth) { h = (maxWidth / w) * h; w = maxWidth; }
            if (h > maxWidth) { w = (maxWidth / h) * w; h = maxWidth; }
            canvas.width = w; canvas.height = h;
            const context = canvas.getContext('2d');
            if (!context) throw new Error('تعذر تهيئة معالجة الصورة في هذا المتصفح');
            context.drawImage(img, 0, 0, w, h);
            resolve(canvas.toDataURL('image/jpeg', 0.75));
          } catch (error) {
            reject(error);
          }
        };
        img.onerror = () => reject(new Error('Failed to load image'));
        img.src = e.target.result;
      };
      reader.onerror = () => reject(new Error('Failed to read file'));
      reader.readAsDataURL(file);
    });
  },
  
  removePlaceImage(index) {
    this.placeImages.splice(index, 1);
    this.updatePlaceImagePreview();
  },
  
  updatePlaceImagePreview() {
    const preview = document.getElementById('placeImagePreview');
    if (!preview) return;
    
    let html = '';
    
    // Show existing images
    this.placeImages.forEach((img, i) => {
      html += `<div class="relative group">
        <img src="${img}" class="w-20 h-20 object-cover rounded-xl border-2 border-gray-200" loading="lazy" alt="صورة ${i+1}">
        <button onclick="App.removePlaceImage(${i})" class="absolute -top-2 -right-2 w-6 h-6 bg-red-500 text-white rounded-full text-xs flex items-center justify-center opacity-0 group-hover:opacity-100 transition-opacity shadow-lg">
          <i data-lucide="x" class="w-3 h-3"></i>
        </button>
        <div class="absolute bottom-0 left-0 right-0 bg-black/50 text-white text-[10px] text-center py-0.5 rounded-b-xl">${i+1}/5</div>
      </div>`;
    });
    
    // Show upload progress
    Object.values(this._uploadProgress).forEach(p => {
      if (p.status === 'processing') {
        html += `<div class="w-20 h-20 rounded-xl border-2 border-dashed border-blue-300 bg-blue-50 flex flex-col items-center justify-center">
          <div class="w-5 h-5 border-2 border-blue-600 border-t-transparent rounded-full animate-spin mb-1"></div>
          <span class="text-[10px] text-blue-600 truncate max-w-[70px]">${p.name?.substring(0,8) || ''}</span>
        </div>`;
      } else if (p.status === 'error') {
        html += `<div class="w-20 h-20 rounded-xl border-2 border-dashed border-red-300 bg-red-50 flex flex-col items-center justify-center">
          <i data-lucide="alert-circle" class="w-5 h-5 text-red-500 mb-1"></i>
          <span class="text-[10px] text-red-600">خطأ</span>
        </div>`;
      }
    });
    
    // Show add button if less than 5
    if (this.placeImages.length < 5 && !this._uploadingImages) {
      html += `<label class="w-20 h-20 rounded-xl border-2 border-dashed border-gray-300 bg-gray-50 flex flex-col items-center justify-center cursor-pointer hover:border-blue-400 hover:bg-blue-50 transition-colors">
        <i data-lucide="plus" class="w-5 h-5 text-gray-400 mb-1"></i>
        <span class="text-[10px] text-gray-400">إضافة</span>
        <input type="file" accept="image/*" multiple onchange="App.handlePlaceImageUpload(this.files)" class="hidden">
      </label>`;
    }
    
    preview.innerHTML = html;
    this.initIcons();
  },

  // Profile Image Upload
  async handleAvatarUpload(file) {
    try {
      await Auth.uploadAvatar(file);
      this.render();
    } catch (e) {
      console.error('Avatar upload failed:', e.message);
      this.showToast('فشل رفع الصورة', 'error');
    }
  },

  // ====== HEADER ======
  renderHeader(user) {
    const isDark = document.documentElement.classList.contains('dark');
    const isAr = Data.currentLang === 'ar';
    const favCount = user ? (Data.getFavoritesSync ? Data.getFavoritesSync(user.id).length : 0) : 0;
    return `
    <!-- Mobile Top Header -->
    <header class="site-header md:hidden bg-white dark:bg-dark-900 shadow-sm sticky top-0 z-50 border-b border-gray-100 dark:border-dark-700 safe-area-top">
      <div class="mobile-header-inner px-3 py-2 flex items-center justify-between gap-2">
        <a href="#home" class="mobile-brand flex items-center gap-2 shrink-0" aria-label="${isAr ? 'العودة إلى الرئيسية' : 'Go to home'}">
          <picture><source srcset="/assets/branding/logo-transparent-256.webp" type="image/webp"><img src="/assets/branding/logo-transparent.png" alt="${isAr ? 'شعار الدليل اليمني' : 'Yemen Guide'}" class="brand-logo mobile-brand-logo" fetchpriority="high"></picture>
        </a>
        <div class="flex items-center gap-1">
          <button onclick="App.toggleMobileSearch()" class="mobile-header-btn" aria-label="${isAr ? 'فتح البحث' : 'Open search'}" aria-controls="mobileSearchBar" aria-expanded="false" id="mobileSearchToggle">
            <i data-lucide="search" class="w-5 h-5"></i>
          </button>
          ${user ? `<a href="#notifications" class="mobile-header-btn relative" id="mobileNotifBell">
            <i data-lucide="bell" class="w-5 h-5"></i>
            <span id="mobileNotifBadge" class="hidden absolute -top-0.5 -left-0.5 bg-red-500 text-white text-[10px] w-4 h-4 rounded-full flex items-center justify-center font-bold"></span>
          </a>
          <a href="#favorites" class="mobile-header-btn relative">
            <i data-lucide="heart" class="w-5 h-5"></i>
            ${favCount > 0 ? `<span class="absolute -top-0.5 -left-0.5 bg-red-500 text-white text-[10px] w-4 h-4 rounded-full flex items-center justify-center font-bold">${favCount > 9 ? '9+' : favCount}</span>` : ''}
          </a>` : ''}
          <button onclick="App.toggleDarkMode()" class="mobile-header-btn">
            <i data-lucide="${isDark ? 'sun' : 'moon'}" class="w-5 h-5"></i>
          </button>
        </div>
      </div>
      <div id="mobileSearchBar" class="mobile-search-panel hidden px-3 pb-3">
        <div class="mobile-search-field relative">
          <i data-lucide="search" class="mobile-search-icon absolute right-3 top-3 w-4 h-4 text-gray-400"></i>
          <input type="text" id="mobileSearchInput" placeholder="${Data.t('searchPlaceholder')}" class="w-full py-3 pr-10 pl-12 rounded-xl border border-gray-200 dark:border-dark-600 dark:bg-dark-800 dark:text-white focus:outline-none focus:ring-2 focus:ring-blue-500/20 text-sm" oninput="App.onSearchInput(this.value, this.id)" autocomplete="off" aria-label="${Data.t('searchPlaceholder')}">
          <button type="button" onclick="App.doSearch('mobileSearchInput')" class="mobile-search-submit" aria-label="${isAr ? 'تنفيذ البحث' : 'Submit search'}"><i data-lucide="arrow-left" class="w-5 h-5"></i></button>
          <div id="mobileSearchSuggestions" class="search-suggestions hidden"></div>
        </div>
      </div>
    </header>

    <!-- Desktop Header -->
    <header class="site-header hidden md:block bg-white dark:bg-dark-900 shadow-sm sticky top-0 z-50 border-b border-gray-100 dark:border-dark-700">
      <div class="max-w-7xl mx-auto px-4 lg:px-6">
        <div class="site-header-main flex items-center justify-between py-3 gap-6">
          <a href="#home" class="site-brand flex items-center gap-3 shrink-0" aria-label="${isAr ? 'العودة إلى الرئيسية' : 'Go to home'}">
            <picture><source srcset="/assets/branding/logo-transparent-256.webp" type="image/webp"><img src="/assets/branding/logo-transparent.png" alt="${isAr ? 'شعار الدليل اليمني' : 'Yemen Guide'}" class="brand-logo brand-logo-header" width="1024" height="559" fetchpriority="high"></picture>
          </a>
          <div class="site-header-search flex-1 max-w-xl">
            <div class="site-header-search-field relative">
              <input type="text" id="headerSearch" placeholder="${Data.t('searchPlaceholder')}" class="w-full px-4 py-3 pr-11 rounded-xl border border-gray-200 dark:border-dark-600 dark:bg-dark-800 dark:text-white focus:outline-none focus:ring-2 focus:ring-blue-500/20 text-sm" value="${this.searchQuery}" oninput="App.onSearchInput(this.value, this.id)" autocomplete="off" aria-label="${Data.t('searchPlaceholder')}">
              <i data-lucide="search" class="absolute right-3 top-3 w-4 h-4 text-gray-400"></i>
              <div id="headerSearchSuggestions" class="search-suggestions hidden"></div>
            </div>
          </div>
          <div class="flex items-center gap-2">
            <button onclick="App.toggleDarkMode()" class="p-2 rounded-lg text-gray-500 dark:text-gray-400 hover:bg-gray-100 dark:hover:bg-dark-700" title="${Data.t('darkMode')}">
              <i data-lucide="${isDark ? 'sun' : 'moon'}" class="w-4 h-4"></i>
            </button>
            <button onclick="App.toggleLang()" class="p-2 rounded-lg text-gray-500 dark:text-gray-400 hover:bg-gray-100 dark:hover:bg-dark-700 text-xs font-medium" title="${Data.t('language')}">
              ${isAr ? 'EN' : 'عربي'}
            </button>
            ${user ? `
              <a href="#notifications" class="p-2 rounded-lg text-gray-500 dark:text-gray-400 hover:bg-gray-100 dark:hover:bg-dark-700 relative" title="الإشعارات" id="desktopNotifBell">
                <i data-lucide="bell" class="w-4 h-4"></i>
                <span id="desktopNotifBadge" class="hidden absolute top-0.5 left-0.5 bg-red-500 text-white text-[10px] w-3.5 h-3.5 rounded-full flex items-center justify-center font-bold"></span>
              </a>
              <a href="#favorites" class="p-2 rounded-lg text-gray-500 dark:text-gray-400 hover:bg-gray-100 dark:hover:bg-dark-700 relative" title="المفضلة">
                <i data-lucide="heart" class="w-4 h-4"></i>
                ${favCount > 0 ? `<span class="absolute top-0.5 left-0.5 bg-red-500 text-white text-[10px] w-3.5 h-3.5 rounded-full flex items-center justify-center font-bold">${favCount > 9 ? '9+' : favCount}</span>` : ''}
              </a>
              <a href="#add" class="px-4 py-2 rounded-xl text-xs font-semibold text-white bg-blue-600 hover:bg-blue-700 flex items-center gap-1.5 shadow-sm">
                <i data-lucide="plus" class="w-3.5 h-3.5"></i>${isAr ? 'إضافة مكان' : 'Add Place'}
              </a>
              <div class="relative group">
                <button class="flex items-center gap-2 px-2 py-1.5 rounded-xl hover:bg-gray-100 dark:hover:bg-dark-700">
                  <img src="${user.avatar}" class="w-7 h-7 rounded-full" alt="">
                  <i data-lucide="chevron-down" class="w-3 h-3 text-gray-400"></i>
                </button>
                <div class="absolute left-0 top-full mt-1 bg-white dark:bg-dark-800 rounded-xl shadow-lg border border-gray-100 dark:border-dark-700 py-2 w-52 hidden group-hover:block z-50">
                  <div class="px-3 py-2 border-b border-gray-100 dark:border-dark-700">
                    <div class="font-medium text-sm text-gray-900 dark:text-white">${user.name}</div>
                    <div class="text-[12px] text-gray-400">${user.email}</div>
                  </div>
                  ${user.verified ? '<div class="flex items-center gap-1.5 px-3 py-1.5 text-xs text-green-600 bg-green-50 dark:bg-green-900/20"><i data-lucide="badge-check" class="w-3.5 h-3.5"></i>حساب موثّق</div>' : '<div class="flex items-center gap-1.5 px-3 py-1.5 text-xs text-gray-500 bg-gray-50 dark:bg-dark-700"><i data-lucide="clock" class="w-3.5 h-3.5"></i>بانتظار التوثيق</div>'}
                  <hr class="my-1 border-gray-100 dark:border-dark-700">
                  <a href="#profile" class="flex items-center gap-2 px-3 py-2 text-sm text-gray-700 dark:text-gray-300 hover:bg-gray-50 dark:hover:bg-dark-700"><i data-lucide="user" class="w-4 h-4"></i>الملف الشخصي</a>
                  <a href="#myplaces" class="flex items-center gap-2 px-3 py-2 text-sm text-gray-700 dark:text-gray-300 hover:bg-gray-50 dark:hover:bg-dark-700"><i data-lucide="building-2" class="w-4 h-4"></i>مواقعي</a>
                  <a href="#favorites" class="flex items-center gap-2 px-3 py-2 text-sm text-gray-700 dark:text-gray-300 hover:bg-gray-50 dark:hover:bg-dark-700"><i data-lucide="heart" class="w-4 h-4"></i>المفضلة</a>
                  ${Admin.isAdmin() ? `<a href="admin.html" target="_blank" class="flex items-center gap-2 px-3 py-2 text-sm text-red-600 hover:bg-red-50 dark:hover:bg-red-900/20 font-medium"><i data-lucide="shield" class="w-4 h-4"></i>لوحة التحكم</a>` : ''}
                  <hr class="my-1 border-gray-100 dark:border-dark-700">
                  <button onclick="Auth.logout()" class="w-full flex items-center gap-2 text-right px-3 py-2 text-sm text-red-600 hover:bg-red-50 dark:hover:bg-red-900/20"><i data-lucide="log-out" class="w-4 h-4"></i>تسجيل الخروج</button>
                </div>
              </div>
            ` : `
              <a href="#login" class="px-3 py-1.5 rounded-lg text-xs font-medium text-gray-600 dark:text-gray-300 hover:bg-gray-100 dark:hover:bg-dark-700">${isAr ? 'دخول' : 'Login'}</a>
              <a href="#signup" class="px-4 py-2 rounded-xl text-xs font-semibold text-white bg-blue-600 hover:bg-blue-700 shadow-sm">${isAr ? 'حساب جديد' : 'Sign Up'}</a>
            `}
          </div>
        </div>
        <nav class="flex items-center gap-1 pb-2 -mb-px overflow-x-auto">
          <a href="#home" class="desktop-nav-link ${this.currentView === 'home' ? 'active' : ''}"><i data-lucide="home" class="w-3.5 h-3.5"></i>${isAr ? 'الرئيسية' : 'Home'}</a>
          <a href="#offers" class="desktop-nav-link ${this.currentView === 'offers' ? 'active' : ''}"><i data-lucide="tag" class="w-3.5 h-3.5"></i>${isAr ? 'العروض' : 'Offers'}</a>
          <a href="#jobs" class="desktop-nav-link ${this.currentView === 'jobs' ? 'active' : ''}"><i data-lucide="briefcase" class="w-3.5 h-3.5"></i>${isAr ? 'الوظائف' : 'Jobs'}</a>
          <a href="#events" class="desktop-nav-link ${this.currentView === 'events' ? 'active' : ''}"><i data-lucide="calendar" class="w-3.5 h-3.5"></i>${isAr ? 'الفعاليات' : 'Events'}</a>
          <a href="#pricing" class="desktop-nav-link ${this.currentView === 'pricing' ? 'active' : ''}"><i data-lucide="trending-up" class="w-3.5 h-3.5"></i>${isAr ? 'التسعيرات' : 'Pricing'}</a>
          <a href="#categories" class="desktop-nav-link ${this.currentView === 'categories' ? 'active' : ''}"><i data-lucide="layout-grid" class="w-3.5 h-3.5"></i>${isAr ? 'الأقسام' : 'Categories'}</a>
          <a href="#search" class="desktop-nav-link ${this.currentView === 'search' ? 'active' : ''}"><i data-lucide="search" class="w-3.5 h-3.5"></i>${isAr ? 'البحث' : 'Search'}</a>
        </nav>
      </div>
    </header>`;
  },

  // ====== HOME ======
  render_home() {
    const stats = Data.getStatsSync();
    const places = Data.getApprovedPlacesSync();
    const featured = places.filter(p => p.featured || p.verified).slice(0, 8);
    const latest = places.slice(0, 8);
    const offersCount = Offers.getAllSync().length;
    const eventsCount = Events.getAllSync().length;
    const jobsCount = Jobs.getAllSync().length;
    const pricingCount = Pricing.getAllSync().length;
    const latestOffers = Offers.getActiveSync().slice(0, 4);
    const latestJobs = Jobs.getActiveSync().slice(0, 4);
    const latestEvents = Events.getActiveSync().slice(0, 4);
    const homepageCategories = Data.getActiveCategories().map((category, order) => ({
      category,
      order,
      count: places.filter(place => place.category === category.id).length
    })).filter(item => item.count > 0)
      .sort((a, b) => b.count - a.count || a.order - b.order)
      .slice(0, 4);

    return `
    <section class="home-hero hero-section bg-gradient-to-br from-blue-600 via-blue-700 to-blue-900 text-white py-4 md:py-10 relative overflow-hidden">
      <div class="absolute inset-0 opacity-10"><div class="absolute top-10 right-10 w-48 h-48 bg-white rounded-full blur-3xl"></div><div class="absolute bottom-10 left-10 w-64 h-64 bg-yellow-500 rounded-full blur-3xl"></div></div>
      <div class="max-w-7xl mx-auto px-3 md:px-4 text-center relative z-10">
        <span class="home-hero-kicker">دليلك المحلي لاكتشاف الأعمال والخدمات</span>
        <h2 class="text-lg sm:text-2xl md:text-5xl font-bold mb-1.5 md:mb-3 px-2">الدليل اليمني التجاري</h2>
        <p class="home-hero-description text-sm md:text-lg text-blue-100 mb-4 max-w-xl mx-auto px-2">اكتشف أماكن موثوقة وخدمات قريبة منك في جميع أنحاء اليمن</p>
        <div class="hero-search-wrap max-w-xl mx-auto relative px-1">
          <div class="home-search-field flex bg-white rounded-lg md:rounded-xl shadow-2xl overflow-hidden items-stretch w-full">
            <i data-lucide="search" class="home-search-icon"></i>
            <input type="text" id="heroSearch" placeholder="ابحث عن مكان، خدمة، أو نشاط..." class="flex-1 min-w-0 px-3 md:px-4 py-2 md:py-3 text-gray-900 placeholder:text-gray-400 focus:outline-none text-xs md:text-sm" oninput="App.onSearchInput(this.value, this.id)" autocomplete="off" aria-label="ابحث عن مكان أو خدمة">
            <button onclick="App.doSearch('heroSearch')" class="shrink-0 bg-yellow-500 hover:bg-yellow-600 text-white px-3 md:px-5 font-semibold transition-colors text-xs md:text-sm flex items-center gap-1"><i data-lucide="search" class="w-3.5 h-3.5 md:w-4 md:h-4"></i>بحث</button>
          </div>
          <div id="searchSuggestions" class="search-suggestions hidden"></div>
        </div>
      </div>
    </section>

    <!-- Ad: Below Hero -->
    ${Ads.renderPosition('below_hero')}

    <section class="home-stat-section" aria-label="إحصائيات الدليل">
      <div class="home-stat-grid max-w-7xl mx-auto px-3 md:px-4 grid grid-cols-2 sm:grid-cols-4 gap-2 sm:gap-3">
        <a href="#offers" class="home-stat-card home-stat-offers"><span class="home-stat-icon"><i data-lucide="tag"></i></span><span class="home-stat-copy"><strong>${offersCount}</strong><span>عروض متاحة</span></span><i data-lucide="arrow-left" class="home-stat-arrow"></i></a>
        <a href="#events" class="home-stat-card home-stat-events"><span class="home-stat-icon"><i data-lucide="calendar"></i></span><span class="home-stat-copy"><strong>${eventsCount}</strong><span>فعاليات</span></span><i data-lucide="arrow-left" class="home-stat-arrow"></i></a>
        <a href="#jobs" class="home-stat-card home-stat-jobs"><span class="home-stat-icon"><i data-lucide="briefcase"></i></span><span class="home-stat-copy"><strong>${jobsCount}</strong><span>فرص عمل</span></span><i data-lucide="arrow-left" class="home-stat-arrow"></i></a>
        <a href="#pricing" class="home-stat-card home-stat-pricing"><span class="home-stat-icon"><i data-lucide="trending-up"></i></span><span class="home-stat-copy"><strong>${pricingCount}</strong><span>قوائم أسعار</span></span><i data-lucide="arrow-left" class="home-stat-arrow"></i></a>
      </div>
    </section>

    <section class="py-4 md:py-10">
      <div class="max-w-7xl mx-auto px-3">
        <div class="home-section-heading mb-3 md:mb-5"><div><span class="home-section-eyebrow">تصفّح حسب المجال</span><h3 class="text-sm md:text-lg font-bold text-gray-900 flex items-center gap-2"><i data-lucide="layout-grid" class="w-4 h-4 md:w-5 md:h-5 text-blue-600"></i>الأقسام الرئيسية</h3></div><span class="home-section-note">اختر المجال للوصول إلى المنشآت</span></div>
        <div class="home-category-grid grid grid-cols-2 sm:grid-cols-3 md:grid-cols-4 gap-2 md:gap-3">
          ${homepageCategories.map(({ category: c, count }) => {
            return `<a href="#category/${c.id}" class="home-category-card active-scale" style="--category-accent:${c.color}">
              <span class="home-category-icon">${IB(c.icon, c.color, 'icon-lg')}</span>
              <span class="home-category-copy"><span class="home-category-name">${c.name}</span><span class="home-category-meta">${count} ${count === 1 ? 'منشأة' : 'منشآت'}</span></span>
              <span class="home-category-arrow"><i data-lucide="arrow-left"></i></span>
            </a>`;
          }).join('')}
        </div>
        <div class="mt-3 flex justify-center md:justify-start"><a href="#categories" class="directory-browse-all"><span>تصفح جميع الأقسام</span><i data-lucide="arrow-left" class="w-4 h-4"></i></a></div>
      </div>
    </section>

    <!-- Ad: Between Sections -->
    ${Ads.renderPosition('between_sections')}

    <section class="bg-white py-4 md:py-10">
      <div class="max-w-7xl mx-auto px-3">
        <h3 class="text-sm md:text-lg font-bold text-gray-900 mb-2 md:mb-4 flex items-center gap-2"><i data-lucide="star" class="w-4 h-4 md:w-5 md:h-5 text-yellow-500"></i>أماكن مميزة</h3>
        <div class="grid grid-cols-2 sm:grid-cols-3 lg:grid-cols-4 gap-2 md:gap-3">${featured.map(p => this.renderPlaceCard(p)).join('')}</div>
        <!-- Ad: Inside Places Grid -->
        ${Ads.renderPosition('inside_places')}
      </div>
    </section>

    ${latestOffers.length ? `<section class="bg-white py-4 md:py-10">
      <div class="max-w-7xl mx-auto px-3">
        <div class="home-section-heading-row flex items-center justify-between mb-2 md:mb-4"><h3 class="text-sm md:text-lg font-bold text-gray-900 flex items-center gap-2"><i data-lucide="tag" class="w-4 h-4 md:w-5 md:h-5 text-orange-500"></i>أحدث العروض</h3><a href="#offers" class="text-blue-600 text-xs font-medium hover:underline">عرض الكل</a></div>
        <div class="grid grid-cols-2 sm:grid-cols-3 lg:grid-cols-4 gap-2 md:gap-3">${latestOffers.map(o => this.renderSectionCard(o, 'offer', '#f97316', 'tag')).join('')}</div>
      </div>
    </section>` : ''}
    ${latestJobs.length ? `<section class="bg-white py-4 md:py-10">
      <div class="max-w-7xl mx-auto px-3">
        <div class="home-section-heading-row flex items-center justify-between mb-2 md:mb-4"><h3 class="text-sm md:text-lg font-bold text-gray-900 flex items-center gap-2"><i data-lucide="briefcase" class="w-4 h-4 md:w-5 md:h-5 text-blue-500"></i>أحدث الوظائف</h3><a href="#jobs" class="text-blue-600 text-xs font-medium hover:underline">عرض الكل</a></div>
        <div class="grid grid-cols-2 sm:grid-cols-3 lg:grid-cols-4 gap-2 md:gap-3">${latestJobs.map(j => this.renderSectionCard(j, 'job', '#3b82f6', 'briefcase')).join('')}</div>
      </div>
    </section>` : ''}
    ${latestEvents.length ? `<section class="bg-white py-4 md:py-10">
      <div class="max-w-7xl mx-auto px-3">
        <div class="home-section-heading-row flex items-center justify-between mb-2 md:mb-4"><h3 class="text-sm md:text-lg font-bold text-gray-900 flex items-center gap-2"><i data-lucide="calendar" class="w-4 h-4 md:w-5 md:h-5 text-green-500"></i>أحدث الفعاليات</h3><a href="#events" class="text-blue-600 text-xs font-medium hover:underline">عرض الكل</a></div>
        <div class="grid grid-cols-2 sm:grid-cols-3 lg:grid-cols-4 gap-2 md:gap-3">${latestEvents.map(ev => this.renderSectionCard(ev, 'event', '#22c55e', 'calendar')).join('')}</div>
      </div>
    </section>` : ''}

    <section class="bg-white py-4 md:py-10">
      <div class="max-w-7xl mx-auto px-3">
        <h3 class="text-sm md:text-lg font-bold text-gray-900 mb-2 md:mb-4 flex items-center gap-2"><i data-lucide="clock" class="w-4 h-4 md:w-5 md:h-5 text-blue-600"></i>أحدث الأماكن</h3>
        <div class="grid grid-cols-2 sm:grid-cols-3 lg:grid-cols-4 gap-2 md:gap-3">${latest.map(p => this.renderPlaceCard(p)).join('')}</div>
      </div>
    </section>

    <section class="bg-gradient-to-r from-yellow-500 to-yellow-600 py-5 md:py-10">
      <div class="max-w-7xl mx-auto px-4 text-center">
        <h3 class="text-base md:text-2xl font-bold text-white mb-1 md:mb-2 flex items-center justify-center gap-2"><i data-lucide="plus-circle" class="w-5 h-5 md:w-6 md:h-6"></i>أضف مكانك مجاناً</h3>
        <p class="text-yellow-100 mb-3 md:mb-4 text-xs md:text-sm">سجّل عملك في دليل اليمن واحصل على المزيد من العملاء</p>
        <a href="${Auth.currentUser ? '#add' : '#signup'}" class="bg-white text-yellow-600 px-5 md:px-6 py-2 md:py-3 rounded-xl font-bold hover:bg-gray-100 transition-colors shadow-xl inline-block text-xs md:text-sm">ابدأ الآن</a>
      </div>
    </section>

    <!-- Ad: Footer -->
    ${Ads.renderPosition('footer')}
    `;
  },

  // ====== PLACE CARD ======
  renderPlaceCard(p) {
    const cat = Data.categories.find(c => c.id === p.category);
    const sub = p.subcategory ? Data.getSubCategory(p.subcategory) : null;
    const city = Data.cities.find(c => c.id === p.city);
    const isFav = Auth.currentUser && Data.isFavoriteSync(Auth.currentUser.id, p.id);
    const catColor = cat ? cat.color : '#3b82f6';
    const imageUrls = this.getPlaceImageUrls(p);
    const firstImage = imageUrls[0] || '';
    const hasImages = Boolean(firstImage);
    const placeSearchText = [p.name, p.description, p.address, p.area, p.district, city?.name, cat?.name, sub?.name].filter(Boolean).join(' ');
    return `
    <div class="directory-place-card bg-white rounded-xl overflow-hidden border border-gray-100 hover:shadow-md transition-all cursor-pointer active-scale" data-place-search="${App.h(placeSearchText)}" data-place-city="${App.h(p.city || '')}" data-place-name="${App.h(p.name || '')}" data-place-rating="${Number(p.rating || 0)}" data-place-views="${Number(p.views || 0)}" onclick="location.hash='place/${p.id}'">
      <div class="h-28 md:h-36 relative flex items-center justify-center" style="background:linear-gradient(135deg, ${catColor}20, ${catColor}40)">
        ${hasImages ? `<div data-place-image-fallback class="absolute inset-0 flex items-center justify-center" style="color:${catColor};opacity:0.3">${cat ? I(cat.icon, 'w-16 h-16 md:w-20 md:h-20') : I('map-pin', 'w-16 h-16')}</div><img src="${App.h(this._cloudinaryJpegFallback(firstImage) || firstImage)}" data-original-src="${App.h(firstImage)}" alt="${App.h(p.name)}" class="absolute inset-0 w-full h-full object-cover" loading="lazy" onerror="App.handlePlaceCardImageError(this)">` : `<div style="color:${catColor};opacity:0.3">${cat ? I(cat.icon, 'w-16 h-16 md:w-20 md:h-20') : I('map-pin', 'w-16 h-16')}</div>`}
        ${p.verified ? `<div class="absolute top-2 right-2 bg-green-500 text-white px-2 py-0.5 rounded text-[10px] font-medium flex items-center gap-0.5"><i data-lucide="check-circle" class="w-3 h-3"></i>موثّق</div>` : ''}
        ${p.featured ? `<div class="absolute top-2 left-2 bg-yellow-500 text-white px-2 py-0.5 rounded text-[10px] font-medium flex items-center gap-0.5"><i data-lucide="star" class="w-3 h-3"></i></div>` : ''}
        ${imageUrls.length > 1 ? `<div class="absolute bottom-2 right-2 bg-black/50 text-white text-[10px] px-1.5 py-0.5 rounded flex items-center gap-0.5"><i data-lucide="image" class="w-3 h-3"></i>${imageUrls.length}</div>` : ''}
        ${Auth.currentUser ? `<button onclick="event.stopPropagation();App.toggleFav('${p.id}')" class="absolute bottom-2 left-2 w-7 h-7 rounded-full bg-white/80 flex items-center justify-center"><i data-lucide="heart" class="w-4 h-4 ${isFav ? 'text-red-500 fill-red-500' : 'text-gray-400'}"></i></button>` : ''}
      </div>
      <div class="p-2.5 md:p-3">
        <h4 class="font-bold text-gray-900 text-xs md:text-sm mb-1 truncate">${App.h(p.name)}</h4>
        <div class="flex items-center gap-1 text-[11px] md:text-xs text-gray-500 mb-1.5">
          ${sub ? `<span class="bg-gray-100 px-1.5 py-0.5 rounded flex items-center gap-0.5"><i data-lucide="${sub.icon}" class="w-3 h-3"></i>${sub.name}</span>` : (cat ? `<span class="bg-gray-100 px-1.5 py-0.5 rounded flex items-center gap-0.5"><i data-lucide="${cat.icon}" class="w-3 h-3"></i>${cat.name}</span>` : '')}
          ${city ? `<span class="flex items-center gap-0.5"><i data-lucide="map-pin" class="w-3 h-3"></i>${city.name}</span>` : ''}
        </div>
        <div class="flex items-center justify-between">
          <div class="flex items-center gap-1"><i data-lucide="star" class="w-3.5 h-3.5 text-yellow-500 fill-yellow-500"></i><span class="font-bold text-xs">${p.rating || '0'}</span><span class="text-[11px] text-gray-400">(${p.reviews || 0})</span></div>
          <span class="text-[11px] text-gray-400 flex items-center gap-0.5"><i data-lucide="eye" class="w-3 h-3"></i>${p.views || 0}</span>
        </div>
      </div>
    </div>`;
  },

  // ====== COMPLETE CATEGORY DIRECTORY ======
  render_categories() {
    const places = Data.getApprovedPlacesSync();
    const categories = Data.getActiveCategories().map((category, index) => ({
      category,
      count: places.filter(place => place.category === category.id).length,
      originalOrder: index
    })).sort((a, b) => b.count - a.count || a.originalOrder - b.originalOrder);
    const totalBranches = categories.reduce((sum, item) => sum + (item.category.subs || []).length, 0);
    const activeCategories = categories.filter(item => item.count > 0).slice(0, 4);
    return `<section class="directory-categories-page">
      <div class="max-w-7xl mx-auto px-3 md:px-5">
        <div class="directory-catalog-hero">
          <div class="flex items-center gap-2 text-xs text-blue-100/75 mb-5"><a href="#home" class="hover:text-white">الرئيسية</a><i data-lucide="chevron-left" class="w-3 h-3"></i><span class="text-white/90 font-medium">دليل المجالات</span></div>
          <div class="directory-catalog-layout">
            <div class="directory-catalog-copy">
              <span class="directory-catalog-kicker"><i data-lucide="compass"></i> دليلك يبدأ من هنا</span>
              <h2>اعثر على المجال المناسب</h2>
              <p>استكشف قطاعات الأعمال في اليمن وانتقل مباشرةً إلى المنشآت والفروع التي تبحث عنها.</p>
            </div>
            <div class="directory-catalog-search-wrap">
              <label class="directory-search directory-catalog-search relative"><i data-lucide="search" class="w-5 h-5 absolute right-4 top-4"></i><input id="categoryDirectorySearch" type="search" placeholder="ما الذي تبحث عنه؟ اكتب مجالاً أو فرعاً" oninput="App.filterCategoryDirectory(this.value)" aria-label="ابحث عن قسم أو فرع"></label>
              <div class="directory-catalog-metrics">
                <div><strong>${categories.length}</strong><span>مجالاً</span></div>
                <div><strong>${totalBranches}</strong><span>تخصصاً فرعياً</span></div>
                <div><strong>${places.length}</strong><span>منشأة مدرجة</span></div>
              </div>
            </div>
          </div>
          ${activeCategories.length ? `<div class="directory-popular-row"><span>مجالات فيها منشآت الآن</span><div>${activeCategories.map(({ category, count }) => `<a href="#category/${encodeURIComponent(category.id)}"><span>${this.h(category.name)}</span><b>${count}</b></a>`).join('')}</div></div>` : ''}
        </div>
        <div class="directory-catalog-toolbar"><div><span class="directory-catalog-kicker-light"><i data-lucide="layers"></i> فهرس الدليل</span><h3>تصفّح كل المجالات</h3></div><p id="categoryDirectoryCount">${categories.length} مجالاً متاحاً</p></div>
        <div id="categoryDirectoryGrid" class="directory-category-grid">
          ${categories.map(({ category, count }) => `<article class="directory-category-panel" style="--category-accent:${this.h(category.color || '#2563eb')}" data-category-search="${this.h([category.name, ...(category.subs || []).map(sub => sub.name)].join(' '))}">
            <a href="#category/${encodeURIComponent(category.id)}" class="directory-category-heading">
              <span class="directory-category-icon">${IB(category.icon, category.color, 'icon-lg')}</span>
              <span class="directory-category-copy"><strong>${this.h(category.name)}</strong><span>${count ? `${count} ${count === 1 ? 'منشأة' : 'منشآت'}` : 'تصفّح المجال'} <i></i> ${(category.subs || []).length} فرع</span></span>
              <span class="directory-category-arrow"><i data-lucide="arrow-up-left" class="w-4 h-4"></i></span>
            </a>
            ${(category.subs || []).length ? `<details class="directory-subcategory-details"><summary><span>استكشف التخصصات</span><span>${(category.subs || []).length}</span><i data-lucide="chevron-down" class="w-4 h-4"></i></summary><div class="directory-subcategory-list">${category.subs.map(sub => {
              const subCount = places.filter(place => place.subcategory === sub.id).length;
              return `<a href="#subcategory/${encodeURIComponent(category.id)}/${encodeURIComponent(sub.id)}"><span>${this.h(sub.name)}</span><small>${subCount}</small></a>`;
            }).join('')}</div></details>` : '<p class="directory-empty-subcategories">لا توجد فروع مسجلة لهذا القسم بعد</p>'}
          </article>`).join('')}
        </div>
        <div id="categoryDirectoryEmpty" class="directory-search-empty hidden"><i data-lucide="search-x"></i><strong>لم نعثر على المجال المطلوب</strong><span>جرّب كلمة أقصر أو اسماً مختلفاً للفرع.</span></div>
      </div>
    </section>`;
  },

  filterCategoryDirectory(query) {
    const normalized = String(query || '').trim().toLocaleLowerCase();
    const cards = [...document.querySelectorAll('#categoryDirectoryGrid [data-category-search]')];
    let visible = 0;
    cards.forEach(card => {
      const categoryMatches = !normalized || (card.querySelector('.directory-category-heading strong')?.textContent || '').toLocaleLowerCase().includes(normalized);
      const branches = [...card.querySelectorAll('.directory-subcategory-list a')];
      let branchMatches = false;
      branches.forEach(branch => {
        const matches = !normalized || categoryMatches || branch.textContent.toLocaleLowerCase().includes(normalized);
        branch.hidden = !matches;
        branchMatches = branchMatches || (normalized && matches);
      });
      const details = card.querySelector('.directory-subcategory-details');
      if (details) details.open = Boolean(normalized && !categoryMatches && branchMatches);
      const match = categoryMatches || branchMatches;
      card.hidden = !match;
      if (match) visible += 1;
    });
    const count = document.getElementById('categoryDirectoryCount');
    const empty = document.getElementById('categoryDirectoryEmpty');
    if (count) count.textContent = normalized ? `${visible} من ${cards.length} مجال مطابق` : `${cards.length} مجالاً متاحاً`;
    if (empty) empty.classList.toggle('hidden', visible > 0);
  },

  filterCategoryPlaces(query) {
    const normalized = String(query || '').trim().toLocaleLowerCase();
    const cards = document.querySelectorAll('.directory-place-card[data-place-search]');
    let visible = 0;
    cards.forEach(card => {
      const match = (!normalized || card.dataset.placeSearch.toLocaleLowerCase().includes(normalized)) &&
        (!this.selectedCity || card.dataset.placeCity === String(this.selectedCity));
      card.hidden = !match;
      if (match) visible += 1;
    });
    const count = document.getElementById('directoryPlaceResultCount');
    if (count) count.textContent = `${visible} منشأة`;
    const empty = document.getElementById('directoryPlaceEmpty');
    if (empty) empty.classList.toggle('hidden', visible > 0);
  },

  // ====== CATEGORY PAGE ======
  render_category() {
    const cat = Data.categories.find(c => c.id === this.selectedCategory);
    if (!cat) return '<div class="text-center py-12 text-gray-400">القسم غير موجود</div>';
    const places = Data.getApprovedPlacesSync().filter(p => p.category === cat.id);
    return `
    <section class="py-6 md:py-8">
      <div class="max-w-7xl mx-auto px-3">
        <div class="flex items-center gap-2 text-xs text-gray-500 mb-4">
          <a href="#home" class="text-blue-600 hover:underline flex items-center gap-1"><i data-lucide="home" class="w-3 h-3"></i>الرئيسية</a>
          <i data-lucide="chevron-left" class="w-3 h-3"></i>
          <span class="text-gray-700 font-medium">${cat.name}</span>
        </div>
        <div class="flex items-center gap-3 mb-6">
          <div class="cat-icon" style="background:${cat.color}15">${I(cat.icon, 'icon-xl', cat.color)}</div>
          <div>
            <h2 class="text-xl md:text-2xl font-bold text-gray-900">${cat.name}</h2>
            <p class="text-xs text-gray-500">${cat.subs.length} قسم فرعي • ${places.length} مكان</p>
          </div>
        </div>
        <div class="bg-white rounded-xl p-3 md:p-4 mb-6 border border-gray-100">
          <h3 class="text-xs font-bold text-gray-700 mb-3 flex items-center gap-1.5"><i data-lucide="list" class="w-4 h-4 text-blue-600"></i>الأقسام الفرعية</h3>
          <div class="grid grid-cols-3 sm:grid-cols-4 md:grid-cols-6 gap-2">
            ${cat.subs.map(sub => {
              const count = places.filter(p => p.subcategory === sub.id).length;
              return `<a href="#subcategory/${cat.id}/${sub.id}" class="subcategory-grid-item">
                <div class="subcategory-grid-item-icon">${IBS(sub.icon, cat.color)}</div>
                <div class="subcategory-grid-item-name">${sub.name}</div>
                <div class="subcategory-grid-item-count">${count} مكان</div>
              </a>`;
            }).join('')}
          </div>
        </div>
        <h3 class="text-xs font-bold text-gray-700 mb-3 flex items-center gap-1.5"><i data-lucide="map-pin" class="w-4 h-4 text-blue-600"></i>المنشآت</h3>
        <div class="mb-4">
          <label class="directory-search relative block mb-3"><i data-lucide="search" class="w-4 h-4 text-gray-400 absolute right-3 top-3.5"></i><input type="search" class="w-full" placeholder="ابحث باسم المنشأة أو العنوان..." oninput="App.filterCategoryPlaces(this.value)" aria-label="ابحث في منشآت القسم"></label>
          <div class="custom-select-wrapper" style="max-width:280px;">
            <select id="catCityFilter" onchange="App.filterCity(this.value);App.filterCategoryPlaces(document.querySelector('.directory-search input')?.value || '')" style="position:absolute;opacity:0;pointer-events:none;">
              <option value="">جميع المدن</option>
              ${Data.cities.map(c => { const count = places.filter(p => p.city === c.id).length; if (!count) return ''; return `<option value="${c.id}" ${this.selectedCity===c.id?'selected':''}>${c.name} (${count})</option>`; }).join('')}
            </select>
          </div>
        </div>
        ${places.length ? `<div class="directory-results-tools"><p id="directoryPlaceResultCount" class="text-xs text-gray-500">${places.filter(p => !this.selectedCity || p.city === this.selectedCity).length} منشأة</p><label class="directory-sort-label">ترتيب <select class="directory-sort" onchange="App.sortCategoryPlaces(this.value)" aria-label="ترتيب المنشآت"><option value="rating">الأعلى تقييماً</option><option value="views">الأكثر مشاهدة</option><option value="name">الاسم</option></select></label></div><div class="directory-place-results grid grid-cols-2 sm:grid-cols-3 lg:grid-cols-4 gap-3">${places.filter(p => !this.selectedCity || p.city === this.selectedCity).map(p => this.renderPlaceCard(p)).join('')}</div><p id="directoryPlaceEmpty" class="hidden text-center py-8 text-gray-500">لا توجد منشآت تطابق عوامل البحث.</p>` : '<div class="text-center py-8 text-gray-400 bg-white rounded-xl border border-gray-100 text-sm">لا توجد أماكن بعد</div>'}
      </div>
    </section>`;
  },

  // ====== SUBCATEGORY PAGE ======
  render_subcategory() {
    const subInfo = Data.getSubCategory(this.selectedSubCategory);
    if (!subInfo) return '<div class="text-center py-12 text-gray-400">القسم غير موجود</div>';
    const cat = subInfo.parent;
    const places = Data.getApprovedPlacesSync().filter(p => p.subcategory === this.selectedSubCategory);
    return `
    <section class="py-6 md:py-8">
      <div class="max-w-7xl mx-auto px-3">
        <div class="flex items-center gap-2 text-xs text-gray-500 mb-4">
          <a href="#home" class="text-blue-600 hover:underline flex items-center gap-1"><i data-lucide="home" class="w-3 h-3"></i>الرئيسية</a>
          <i data-lucide="chevron-left" class="w-3 h-3"></i>
          <a href="#category/${cat.id}" class="text-blue-600 hover:underline">${cat.name}</a>
          <i data-lucide="chevron-left" class="w-3 h-3"></i>
          <span class="text-gray-700 font-medium">${subInfo.name}</span>
        </div>
        <div class="flex items-center gap-3 mb-6">
          <div class="cat-icon" style="background:${cat.color}15">${I(subInfo.icon, 'icon-xl', cat.color)}</div>
          <div>
            <h2 class="text-xl md:text-2xl font-bold text-gray-900">${subInfo.name}</h2>
            <p class="text-xs text-gray-500">${cat.name} • ${places.length} مكان</p>
          </div>
        </div>
        <div class="mb-4">
          <label class="directory-search relative block mb-3"><i data-lucide="search" class="w-4 h-4 text-gray-400 absolute right-3 top-3.5"></i><input type="search" class="w-full" placeholder="ابحث باسم المنشأة أو العنوان..." oninput="App.filterCategoryPlaces(this.value)" aria-label="ابحث في الفرع"></label>
          <div class="custom-select-wrapper" style="max-width:280px;">
            <select id="subCityFilter" onchange="App.filterCity(this.value);App.filterCategoryPlaces(document.querySelector('.directory-search input')?.value || '')" style="position:absolute;opacity:0;pointer-events:none;">
              <option value="">جميع المدن</option>
              ${Data.cities.map(c => { const count = places.filter(p => p.city === c.id).length; if (!count) return ''; return `<option value="${c.id}" ${this.selectedCity===c.id?'selected':''}>${c.name} (${count})</option>`; }).join('')}
            </select>
          </div>
        </div>
        ${places.length ? `<div class="directory-results-tools"><p id="directoryPlaceResultCount" class="text-xs text-gray-500">${places.filter(p => !this.selectedCity || p.city === this.selectedCity).length} منشأة</p><label class="directory-sort-label">ترتيب <select class="directory-sort" onchange="App.sortCategoryPlaces(this.value)" aria-label="ترتيب المنشآت"><option value="rating">الأعلى تقييماً</option><option value="views">الأكثر مشاهدة</option><option value="name">الاسم</option></select></label></div><div class="directory-place-results grid grid-cols-2 sm:grid-cols-3 lg:grid-cols-4 gap-3">${places.filter(p => !this.selectedCity || p.city === this.selectedCity).map(p => this.renderPlaceCard(p)).join('')}</div><p id="directoryPlaceEmpty" class="hidden text-center py-8 text-gray-500">لا توجد منشآت تطابق عوامل البحث.</p>` : '<div class="text-center py-8 text-gray-400 bg-white rounded-xl border border-gray-100 text-sm">لا توجد أماكن</div>'}
      </div>
    </section>`;
  },

  filterCity(id) { this.selectedCity = id || null; this.render(); },
  scrollToPlaceMap() {
    const map = document.getElementById('placeDetailMap');
    if (!map) {
      this.showToast('لا تتوفر إحداثيات محفوظة لهذا النشاط', 'info');
      return;
    }
    map.scrollIntoView({ behavior: 'smooth', block: 'center' });
  },
  sortCategoryPlaces(sortBy = 'rating') {
    const grid = document.querySelector('.directory-place-results');
    if (!grid) return;
    const cards = [...grid.children];
    cards.sort((a, b) => {
      if (sortBy === 'name') return (a.dataset.placeName || '').localeCompare(b.dataset.placeName || '', 'ar');
      const key = sortBy === 'views' ? 'placeViews' : 'placeRating';
      return Number(b.dataset[key] || 0) - Number(a.dataset[key] || 0);
    }).forEach(card => grid.appendChild(card));
  },

  // ====== SEARCH ======
  render_search() {
    const results = Data.searchSync(this.searchQuery, this.selectedCategory, this.selectedSubCategory, this.selectedCity);
    return `
    <section class="py-6 md:py-8">
      <div class="max-w-7xl mx-auto px-3">
        <div class="bg-white rounded-xl p-3 mb-4 border border-gray-100">
          <div class="flex flex-col gap-2">
            <div class="relative">
              <input type="text" id="searchInput" value="${this.searchQuery}" placeholder="ابحث عن مكان أو خدمة..." class="w-full px-3 py-2.5 pr-9 rounded-lg border border-gray-200 focus:outline-none focus:ring-2 focus:ring-blue-500/20 text-sm" oninput="App.onSearchInput(this.value)" autocomplete="off">
              <i data-lucide="search" class="absolute right-2.5 top-3 w-4 h-4 text-gray-400"></i>
              <div id="searchSuggestions" class="search-suggestions hidden"></div>
            </div>
            <div class="flex flex-col sm:flex-row gap-2">
              <div class="flex-1 custom-select-wrapper"><select id="searchCat" style="position:absolute;opacity:0;pointer-events:none;"><option value="">جميع الأقسام</option>${Data.getActiveCategories().map(c => `<option value="${c.id}" ${this.selectedCategory===c.id?'selected':''}>${c.name}</option>`).join('')}</select></div>
              <div class="flex-1 custom-select-wrapper"><select id="searchCity" style="position:absolute;opacity:0;pointer-events:none;"><option value="">جميع المدن</option>${Data.cities.map(c => `<option value="${c.id}" ${this.selectedCity===c.id?'selected':''}>${c.name}</option>`).join('')}</select></div>
              <button onclick="App.doSearch()" class="bg-blue-600 text-white px-4 py-2 rounded-lg font-semibold text-xs flex items-center gap-1"><i data-lucide="search" class="w-3.5 h-3.5"></i></button>
            </div>
          </div>
        </div>
        <div class="mb-3 text-gray-500 text-xs flex items-center gap-1"><i data-lucide="filter" class="w-3 h-3"></i>${results.length} نتيجة</div>
        <div class="grid grid-cols-2 sm:grid-cols-3 lg:grid-cols-4 gap-3">${results.length ? results.map(p => this.renderPlaceCard(p)).join('') : '<div class="col-span-4 text-center py-12 text-gray-400"><i data-lucide="search-x" class="w-16 h-16 mx-auto mb-3 text-gray-300"></i><p class="text-sm mb-1">لا توجد نتائج</p><p class="text-xs text-gray-300 mb-4">جرّب كلمات بحث مختلفة أو تصفح الأقسام</p><a href="#home" class="inline-flex items-center gap-2 bg-blue-600 text-white px-4 py-2 rounded-lg text-sm font-medium hover:bg-blue-700 transition-colors"><i data-lucide="home" class="w-4 h-4"></i>العودة للرئيسية</a></div>'}</div>
      </div>
    </section>`;
  },

  // ====== PLACE DETAILS ======
  _showPlaceLoadError(pid) {
    const currentRoute = this.getCurrentRoute();
    if (currentRoute.split('?')[0].split('/')[1] !== pid) return;
    const app = document.getElementById('app');
    if (!app) return;
    app.innerHTML = `<div class="min-h-screen bg-gray-50">${this.renderHeader(Auth.currentUser)}
      <section class="py-12 text-center">
        <div class="max-w-md mx-auto">
          <i data-lucide="alert-circle" class="w-12 h-12 text-red-400 mx-auto mb-3"></i>
          <h3 class="text-lg font-bold text-gray-700 mb-2">تعذر تحميل النشاط</h3>
          <p class="text-gray-500 text-sm mb-4">قد يكون النشاط غير متاح أو تعذر الاتصال. تحقق من اتصالك ثم أعد المحاولة.</p>
          <button id="retryPlaceLoad" class="inline-block bg-blue-600 text-white px-4 py-2 rounded-lg text-sm">إعادة المحاولة</button>
          <a href="/" class="inline-block border border-gray-200 bg-white text-gray-700 px-4 py-2 rounded-lg text-sm mr-2">العودة للرئيسية</a>
        </div>
      </section>${this.renderFooter()}${this.renderBottomNav(Auth.currentUser)}</div>`;
    this.initIcons();
    document.getElementById('retryPlaceLoad')?.addEventListener('click', () => this.showPlace(pid));
  },

  showPlace(pid) {
    if (this._mapInitTimeout) { clearTimeout(this._mapInitTimeout); this._mapInitTimeout = null; }
    if (this._leafletRetryTimeout) { clearTimeout(this._leafletRetryTimeout); this._leafletRetryTimeout = null; }
    if (this._editMapInitTimeout) { clearTimeout(this._editMapInitTimeout); this._editMapInitTimeout = null; }
    if (this._detailMapInitTimeout) clearTimeout(this._detailMapInitTimeout);
    this._detailMapInitTimeout = null;
    this._destroyMapProperty('placeMap');
    this._destroyMapProperty('_editMap');
    this._destroyMapProperty('_detailMap');
    this.placeMarker = null;
    this._editMarker = null;
    const place = Data.getPlacesSync().find(p => p.id === pid);
    if (!place) {
      // Data not loaded yet - show loading and wait
      const app = document.getElementById('app');
      app.innerHTML = `<div class="min-h-screen bg-gray-50">${this.renderHeader(Auth.currentUser)}
        <section class="py-12 text-center">
          <div class="max-w-md mx-auto">
            <div class="w-10 h-10 border-3 border-blue-600 border-t-transparent rounded-full animate-spin mx-auto mb-3"></div>
            <p class="text-gray-500 text-sm">جاري تحميل النشاط...</p>
          </div>
        </section>
      ${this.renderFooter()}${this.renderBottomNav(Auth.currentUser)}</div>`;
      this.initIcons();
      // Load only this public record. Bound the wait so offline/missing records
      // never leave a permanent spinner or trigger unrelated full-data reads.
      Promise.race([
        Data.getPlace(pid),
        new Promise((resolve) => setTimeout(() => resolve(null), 10000))
      ]).then((directPlace) => {
        if (directPlace) {
          // Place found directly — add to cache and render
          if (!Data._placesCache) Data._placesCache = [];
          const exists = Data._placesCache.find(p => p.id === pid);
          if (!exists) {
            Data._placesCache.push(directPlace);
          }
          // Check if we're still on this page
          const currentRoute = this.getCurrentRoute();
          if (currentRoute.split('?')[0].split('/')[1] === pid) {
            this.showPlace(pid);
          }
        } else {
          this._showPlaceLoadError(pid);
        }
      }).catch(() => this._showPlaceLoadError(pid));
      return;
    }
    // Save scroll position of previous view
    if (this.currentView !== 'place') {
      try { this._scrollPositions[this.currentView] = window.scrollY; } catch(e) {}
    }
    this._lastRenderedView = 'place';
    place.views = (place.views || 0) + 1; Data.incrementViews(pid);
    const cat = Data.categories.find(c => c.id === place.category);
    const sub = place.subcategory ? Data.getSubCategory(place.subcategory) : null;
    const city = Data.cities.find(c => c.id === place.city);
    const reviews = Data.getReviewsSync(place.id);
    const isFav = Auth.currentUser && Data.isFavoriteSync(Auth.currentUser.id, place.id);
    const isOwner = Auth.currentUser && place.owner === Auth.currentUser.id;
    const catColor = cat ? cat.color : '#3b82f6';
    const placeImages = this.getPlaceImageUrls(place);
    const hasDetailMap = Boolean(this._parseMapCoordinates(place.lat, place.lng));

    const app = document.getElementById('app');
    app.innerHTML = `<div class="min-h-screen bg-gray-50 place-detail-page">${this.renderHeader(Auth.currentUser)}
    <section class="py-4 md:py-8 place-detail-shell">
      <div class="max-w-4xl mx-auto px-3">
        <div class="flex items-center gap-2 text-xs text-gray-500 mb-3">
          <a href="#home" class="text-blue-600 hover:underline flex items-center gap-1"><i data-lucide="home" class="w-3 h-3"></i>الرئيسية</a>
          ${cat ? `<i data-lucide="chevron-left" class="w-3 h-3"></i><a href="#category/${cat.id}" class="text-blue-600 hover:underline">${cat.name}</a>` : ''}
          ${sub ? `<i data-lucide="chevron-left" class="w-3 h-3"></i><a href="#subcategory/${cat.id}/${sub.id}" class="text-blue-600 hover:underline">${sub.name}</a>` : ''}
        </div>
        <div class="bg-white rounded-xl overflow-hidden border border-gray-100 place-detail-card">
          <div class="h-40 md:h-56 relative place-detail-gallery" style="background:linear-gradient(135deg, ${catColor}20, ${catColor}40)">
            ${placeImages.length > 0 ? `
              <div id="placeGallery" class="relative w-full h-full">
                <img src="${App.h(this._cloudinaryJpegFallback(placeImages[0]) || placeImages[0])}" alt="${App.h(place.name)}" class="w-full h-full object-cover cursor-zoom-in" id="placeGalleryImg" data-gallery-index="0" data-gallery-request="0" loading="eager" decoding="async" fetchpriority="high" onclick="App.openGalleryViewer()" onerror="App.handlePlaceGalleryImageError(this)" aria-label="فتح صورة النشاط بالحجم الكامل">
                <div id="placeGalleryFallback" class="hidden absolute inset-0 flex-col items-center justify-center gap-2 bg-gray-50 text-gray-400" role="status" aria-live="polite"><i data-lucide="image-off" class="w-10 h-10"></i><span class="text-xs">تعذر تحميل الصورة</span></div>
                <button type="button" onclick="App.openGalleryViewer()" class="gallery-expand-button" aria-label="عرض الصورة بملء الشاشة"><i data-lucide="maximize-2" class="w-4 h-4"></i></button>
                ${placeImages.length > 1 ? `
                  <button type="button" onclick="App.galleryPrev()" aria-label="الصورة السابقة" class="absolute left-2 top-1/2 -translate-y-1/2 w-9 h-9 rounded-full bg-black/50 text-white flex items-center justify-center hover:bg-black/70 transition-colors z-10"><i data-lucide="chevron-left" class="w-5 h-5"></i></button>
                  <button type="button" onclick="App.galleryNext()" aria-label="الصورة التالية" class="absolute right-2 top-1/2 -translate-y-1/2 w-9 h-9 rounded-full bg-black/50 text-white flex items-center justify-center hover:bg-black/70 transition-colors z-10"><i data-lucide="chevron-right" class="w-5 h-5"></i></button>
                  <div class="absolute bottom-2 left-1/2 -translate-x-1/2 flex gap-1.5 z-10">
                    ${placeImages.map((_, i) => `<button type="button" onclick="App.galleryGoTo(${i})" aria-label="عرض الصورة ${i + 1}" aria-current="${i === 0 ? 'true' : 'false'}" class="w-2.5 h-2.5 rounded-full ${i === 0 ? 'bg-white' : 'bg-white/50'}" data-gallery-dot="${i}"></button>`).join('')}
                  </div>
                  <div class="absolute bottom-3 right-3 bg-black/55 text-white text-xs px-2.5 py-1 rounded-full z-10"><span id="galleryCounter">1</span> / ${placeImages.length}</div>
                ` : ''}
              </div>
            ` : `
              <div class="flex items-center justify-center h-full">
                <div style="color:${catColor};opacity:0.2">${cat ? I(cat.icon, 'w-24 h-24') : I('map-pin', 'w-24 h-24')}</div>
              </div>
            `}
            ${place.verified ? `<div class="absolute top-3 right-3 bg-green-500 text-white px-3 py-1 rounded-full text-xs font-medium flex items-center gap-1 z-10"><i data-lucide="check-circle" class="w-3.5 h-3.5"></i>موثّق</div>` : ''}
          </div>
          <div class="p-4 md:p-6 place-detail-content">
            <div class="flex items-start justify-between mb-3">
              <div>
                <h2 class="text-xl md:text-2xl font-bold text-gray-900 place-detail-title">${App.h(place.name)}</h2>
                <div class="flex flex-wrap items-center gap-2 mt-1.5">
                  ${sub ? `<span class="bg-gray-100 px-2 py-0.5 rounded text-xs flex items-center gap-1"><i data-lucide="${sub.icon}" class="w-3 h-3"></i>${sub.name}</span>` : (cat ? `<span class="bg-gray-100 px-2 py-0.5 rounded text-xs flex items-center gap-1"><i data-lucide="${cat.icon}" class="w-3 h-3"></i>${cat.name}</span>` : '')}
                  ${city ? `<span class="text-xs text-gray-500 flex items-center gap-1"><i data-lucide="map-pin" class="w-3 h-3"></i>${city.name}</span>` : ''}
                </div>
              </div>
              <div class="flex gap-2">
                ${Auth.currentUser ? `<button onclick="App.toggleFav('${place.id}')" class="w-9 h-9 rounded-full bg-gray-100 flex items-center justify-center"><i data-lucide="heart" class="w-5 h-5 ${isFav ? 'text-red-500 fill-red-500' : 'text-gray-400'}"></i></button>` : ''}
                ${isOwner ? `<button onclick="App.deletePlaceConfirm('${place.id}')" class="w-9 h-9 rounded-full bg-red-50 flex items-center justify-center"><i data-lucide="trash-2" class="w-5 h-5 text-red-500"></i></button>` : ''}
              </div>
            </div>
            <div class="flex items-center gap-3 mb-3 text-sm place-detail-stats">
              <span class="flex items-center gap-1"><i data-lucide="star" class="w-4 h-4 text-yellow-500 fill-yellow-500"></i><span class="font-bold">${place.rating || '0'}</span><span class="text-gray-400 text-xs">(${place.reviews || 0})</span></span>
              <span class="text-gray-400 text-xs flex items-center gap-1"><i data-lucide="eye" class="w-3.5 h-3.5"></i>${place.views || 0} مشاهدة</span>
            </div>
            ${place.description ? `<p class="text-gray-600 mb-4 text-sm leading-relaxed">${App.h(place.description)}</p>` : ''}
            <!-- Action Buttons -->
            <div class="grid grid-cols-2 sm:grid-cols-3 gap-2 mb-3 px-1 place-detail-actions">
              ${place.phone ? `<a href="tel:${place.phone}" class="bg-green-500 text-white py-2.5 rounded-lg text-center font-semibold hover:bg-green-600 text-xs flex items-center justify-center gap-1.5"><i data-lucide="phone" class="w-4 h-4"></i>اتصال</a>` : ''}
              ${place.whatsapp ? `<a href="https://wa.me/${App._sanitizeWhatsApp(place.whatsapp)}" target="_blank" class="bg-green-600 text-white py-2.5 rounded-lg text-center font-semibold hover:bg-green-700 text-xs flex items-center justify-center gap-1.5"><i data-lucide="message-circle" class="w-4 h-4"></i>واتساب</a>` : ''}
              ${place.email ? `<a href="mailto:${place.email}" class="bg-blue-500 text-white py-2.5 rounded-lg text-center font-semibold hover:bg-blue-600 text-xs flex items-center justify-center gap-1.5"><i data-lucide="mail" class="w-4 h-4"></i>إيميل</a>` : ''}
              ${(place.address || hasDetailMap) ? `<button onclick="${hasDetailMap ? 'App.scrollToPlaceMap()' : `window.open('https://maps.google.com/?q=${encodeURIComponent(place.address)}','_blank')`}" class="bg-gray-100 text-gray-700 py-2.5 rounded-lg text-center font-semibold hover:bg-gray-200 text-xs flex items-center justify-center gap-1.5"><i data-lucide="map" class="w-4 h-4"></i>${hasDetailMap ? 'عرض الخريطة' : 'خريطة'}</button>` : ''}
              <button onclick="App.sharePlace('${place.id}')" class="bg-blue-600 text-white py-2.5 rounded-lg text-center font-semibold hover:bg-blue-700 text-xs flex items-center justify-center gap-1.5"><i data-lucide="share-2" class="w-4 h-4"></i>مشاركة</button>
              <button onclick="App.copyPlaceLink('${place.id}')" class="bg-gray-100 text-gray-700 py-2.5 rounded-lg text-center font-semibold hover:bg-gray-200 text-xs flex items-center justify-center gap-1.5"><i data-lucide="copy" class="w-4 h-4"></i>نسخ الرابط</button>
            </div>
            <!-- Social Share Links -->
            <div class="flex flex-wrap gap-2 mb-4">
              <span class="text-xs text-gray-400">مشاركة عبر:</span>
              <a href="https://wa.me/?text=${encodeURIComponent(place.name + ' - الدليل اليمني التجاري\n' + App._buildShareUrl('place', place.id))}" target="_blank" class="w-8 h-8 rounded-full bg-green-500 text-white flex items-center justify-center hover:bg-green-600" title="واتساب"><i data-lucide="message-circle" class="w-4 h-4"></i></a>
              <a href="https://t.me/share/url?url=${encodeURIComponent(App._buildShareUrl('place', place.id))}&text=${encodeURIComponent(place.name + ' - الدليل اليمني التجاري')}" target="_blank" class="w-8 h-8 rounded-full bg-blue-500 text-white flex items-center justify-center hover:bg-blue-600" title="تيليجرام"><i data-lucide="send" class="w-4 h-4"></i></a>
              <a href="https://www.facebook.com/sharer/sharer.php?u=${encodeURIComponent(App._buildShareUrl('place', place.id))}" target="_blank" class="w-8 h-8 rounded-full bg-blue-700 text-white flex items-center justify-center hover:bg-blue-800" title="فيسبوك"><i data-lucide="facebook" class="w-4 h-4"></i></a>
              <a href="https://twitter.com/intent/tweet?text=${encodeURIComponent(place.name + ' - الدليل اليمني التجاري')}&url=${encodeURIComponent(App._buildShareUrl('place', place.id))}" target="_blank" class="w-8 h-8 rounded-full bg-sky-500 text-white flex items-center justify-center hover:bg-sky-600" title="تويتر/X"><i data-lucide="twitter" class="w-4 h-4"></i></a>
              <a href="https://www.linkedin.com/sharing/share-offsite/?url=${encodeURIComponent(App._buildShareUrl('place', place.id))}" target="_blank" class="w-8 h-8 rounded-full bg-blue-800 text-white flex items-center justify-center hover:bg-blue-900" title="لينكدإن"><i data-lucide="linkedin" class="w-4 h-4"></i></a>
            </div>
            ${place.address ? `<div class="bg-gray-50 rounded-lg p-3 mb-4 text-sm flex items-start gap-2"><i data-lucide="map-pin" class="w-4 h-4 text-gray-400 mt-0.5 shrink-0"></i><span>${App.h(place.address)}</span></div>` : ''}
            
            <!-- ساعات العمل -->
            ${(place.openTime || place.closeTime || place.workDays) ? `
            <div class="bg-gray-50 rounded-lg p-3 mb-4">
              <h4 class="text-xs font-bold text-gray-700 mb-2 flex items-center gap-1.5"><i data-lucide="clock" class="w-4 h-4 text-gray-500"></i>ساعات العمل</h4>
              <div class="space-y-1.5">
                ${place.openTime && place.closeTime ? `
                <div class="flex items-center gap-2 text-xs">
                  <i data-lucide="sunrise" class="w-3.5 h-3.5 text-orange-500"></i>
                  <span class="text-gray-600">يفتح: <strong>${App.h(place.openTime)}</strong></span>
                  <i data-lucide="sunset" class="w-3.5 h-3.5 text-indigo-500"></i>
                  <span class="text-gray-600">يغلق: <strong>${App.h(place.closeTime)}</strong></span>
                </div>` : ''}
                ${place.workDays && place.workDays.length > 0 ? `
                <div class="flex items-center gap-1.5 text-xs">
                  <i data-lucide="calendar-days" class="w-3.5 h-3.5 text-blue-500"></i>
                  <span class="text-gray-600">${place.workDays.join('، ')}</span>
                </div>` : ''}
              </div>
            </div>` : ''}
            
            <!-- Social Media Links -->
            ${(place.facebook || place.instagram || place.telegram || place.website) ? `
            <div class="flex flex-wrap gap-2 mb-4">
              ${place.facebook ? `<a href="${place.facebook}" target="_blank" class="w-9 h-9 rounded-lg bg-blue-50 text-blue-600 flex items-center justify-center hover:bg-blue-100 transition-colors" title="فيسبوك"><svg class="w-5 h-5" fill="currentColor" viewBox="0 0 24 24"><path d="M24 12.073c0-6.627-5.373-12-12-12s-12 5.373-12 12c0 5.99 4.388 10.954 10.125 11.854v-8.385H7.078v-3.47h3.047V9.43c0-3.007 1.792-4.669 4.533-4.669 1.312 0 2.686.235 2.686.235v2.953H15.83c-1.491 0-1.956.925-1.956 1.874v2.25h3.328l-.532 3.47h-2.796v8.385C19.612 23.027 24 18.062 24 12.073z"/></svg></a>` : ''}
              ${place.instagram ? `<a href="${place.instagram}" target="_blank" class="w-9 h-9 rounded-lg bg-pink-50 text-pink-600 flex items-center justify-center hover:bg-pink-100 transition-colors" title="انستجرام"><svg class="w-5 h-5" fill="currentColor" viewBox="0 0 24 24"><path d="M12 2.163c3.204 0 3.584.012 4.85.07 3.252.148 4.771 1.691 4.919 4.919.058 1.265.069 1.645.069 4.849 0 3.205-.012 3.584-.069 4.849-.149 3.225-1.664 4.771-4.919 4.919-1.266.058-1.644.07-4.85.07-3.204 0-3.584-.012-4.849-.07-3.26-.149-4.771-1.699-4.919-4.92-.058-1.265-.07-1.644-.07-4.849 0-3.204.013-3.583.07-4.849.149-3.227 1.664-4.771 4.919-4.919 1.266-.057 1.645-.069 4.849-.069zM12 0C8.741 0 8.333.014 7.053.072 2.695.272.273 2.69.073 7.052.014 8.333 0 8.741 0 12c0 3.259.014 3.668.072 4.948.2 4.358 2.618 6.78 6.98 6.98C8.333 23.986 8.741 24 12 24c3.259 0 3.668-.014 4.948-.072 4.354-.2 6.782-2.618 6.979-6.98.059-1.28.073-1.689.073-4.948 0-3.259-.014-3.667-.072-4.947-.196-4.354-2.617-6.78-6.979-6.98C15.668.014 15.259 0 12 0zm0 5.838a6.162 6.162 0 100 12.324 6.162 6.162 0 000-12.324zM12 16a4 4 0 110-8 4 4 0 010 8zm6.406-11.845a1.44 1.44 0 100 2.881 1.44 1.44 0 000-2.881z"/></svg></a>` : ''}
              ${place.telegram ? `<a href="${place.telegram}" target="_blank" class="w-9 h-9 rounded-lg bg-sky-50 text-sky-600 flex items-center justify-center hover:bg-sky-100 transition-colors" title="تلجرام"><svg class="w-5 h-5" fill="currentColor" viewBox="0 0 24 24"><path d="M11.944 0A12 12 0 0 0 0 12a12 12 0 0 0 12 12 12 12 0 0 0 12-12A12 12 0 0 0 12 0a12 12 0 0 0-.056 0zm4.962 7.224c.1-.002.321.023.465.14a.506.506 0 0 1 .171.325c.016.093.036.306.02.472-.18 1.898-.96 6.504-1.36 8.627-.168.9-.499 1.201-.82 1.23-.696.065-1.225-.46-1.9-.902-1.056-.693-1.653-1.124-2.678-1.8-1.185-.78-.417-1.21.258-1.91.177-.184 3.247-2.977 3.307-3.23.007-.032.014-.15-.056-.212s-.174-.041-.249-.024c-.106.024-1.793 1.14-5.061 3.345-.479.33-.913.49-1.302.48-.428-.008-1.252-.241-1.865-.44-.752-.245-1.349-.374-1.297-.789.027-.216.325-.437.893-.663 3.498-1.524 5.83-2.529 6.998-3.014 3.332-1.386 4.025-1.627 4.476-1.635z"/></svg></a>` : ''}
              ${place.website ? `<a href="${place.website}" target="_blank" class="w-9 h-9 rounded-lg bg-green-50 text-green-600 flex items-center justify-center hover:bg-green-100 transition-colors" title="الموقع الإلكتروني"><i data-lucide="globe" class="w-5 h-5"></i></a>` : ''}
            </div>` : ''}
            
            <!-- Map Location -->
            ${this._parseMapCoordinates(place.lat, place.lng) ? `
            <div class="mb-4">
              <h4 class="text-sm font-bold text-gray-700 mb-2 flex items-center gap-1.5"><i data-lucide="map" class="w-4 h-4 text-gray-500"></i>الموقع على الخريطة</h4>
              <div class="relative rounded-xl overflow-hidden border border-gray-200" style="height:320px;min-height:280px;">
                <div id="placeDetailMap" style="position:absolute;inset:0;"></div>
                <div id="placeDetailMapLoading" role="status" aria-live="polite" style="position:absolute;inset:0;z-index:800;display:flex;align-items:center;justify-content:center;background:#f9fafb;pointer-events:none;">
                  <div style="text-align:center;color:#64748b;font-size:12px;">جاري تحميل الخريطة...</div>
                </div>
              </div>
            </div>` : ''}
          </div>
        </div>
        <div class="bg-white rounded-xl p-4 md:p-6 mt-3 border border-gray-100 place-detail-reviews">
          <h3 class="text-base font-bold mb-3 flex items-center gap-2"><i data-lucide="star" class="w-5 h-5 text-yellow-500"></i>المراجعات (${reviews.length})</h3>
          ${Auth.currentUser ? `<div class="bg-gray-50 rounded-lg p-3 mb-3">
            <div class="flex items-center gap-1 mb-2"><span class="text-xs font-medium">تقييمك:</span>${[1,2,3,4,5].map(i => `<button onclick="App.setRating(${i})" class="text-xl text-gray-300 hover:text-yellow-500" data-star="${i}"><i data-lucide="star" class="w-5 h-5"></i></button>`).join('')}</div>
            <textarea id="reviewComment" class="w-full px-3 py-2 rounded-lg border border-gray-200 focus:outline-none text-sm" rows="2" placeholder="اكتب مراجعتك..."></textarea>
            <button onclick="App.submitReview('${place.id}')" class="mt-2 bg-blue-600 text-white px-4 py-1.5 rounded-lg text-xs font-semibold hover:bg-blue-700 flex items-center gap-1"><i data-lucide="send" class="w-3.5 h-3.5"></i>إرسال</button>
          </div>` : '<p class="text-gray-400 text-xs mb-3"><a href="#login" class="text-blue-600 font-medium">سجّل دخول</a> لكتابة مراجعة</p>'}
          ${reviews.length ? reviews.map(r => `<div class="border-b border-gray-100 py-2.5 last:border-0">
            <div class="flex items-center justify-between mb-1"><span class="font-semibold text-xs">${App.h(r.userName)}</span><span class="flex">${Array(r.rating).fill(0).map(() => '<i data-lucide="star" class="w-3.5 h-3.5 text-yellow-500 fill-yellow-500"></i>').join('')}</span></div>
            <p class="text-gray-600 text-xs">${App.h(r.comment)}</p>
            <span class="text-[11px] text-gray-400 flex items-center gap-1 mt-1"><i data-lucide="clock" class="w-3 h-3"></i>${r.createdAt?.toDate ? r.createdAt.toDate().toLocaleDateString('ar') : (r.createdAt ? new Date(r.createdAt).toLocaleDateString('ar') : '')}</span>
          </div>`).join('') : '<p class="text-gray-400 text-center py-4 text-xs">لا توجد مراجعات</p>'}
        </div>
      </div>
    </section>${this.renderFooter()}${this.renderBottomNav(Auth.currentUser)}</div>`;
    this.initIcons();
    // Initialize gallery if images exist
    this.initGallery(placeImages);
    const detailCoordinates = this._parseMapCoordinates(place.lat, place.lng);
    if (detailCoordinates) {
      this._detailMapInitTimeout = setTimeout(() => {
        const mapEl = document.getElementById('placeDetailMap');
        if (!mapEl || !mapEl.isConnected || typeof L === 'undefined') {
          this._detailMapInitTimeout = null;
          return;
        }
        try {
          this._detailMap = this._createInteractiveMap('placeDetailMap', detailCoordinates, 16);
          this._watchMapTiles(this._detailMap, 'placeDetailMapLoading', '_detailMap');
          L.marker(detailCoordinates).addTo(this._detailMap).bindPopup(this.h(place.name));
          setTimeout(() => { if (this._detailMap && mapEl.isConnected) this._detailMap.invalidateSize({ pan: false }); }, 150);
        } catch (e) { console.error('Detail map error:', e); }
        this._detailMapInitTimeout = null;
      }, 100);
    }
  },

  // ====== ADD PLACE ======
  render_add() {
    if (!Auth.currentUser) return `<section class="py-12 text-center"><div class="max-w-md mx-auto"><i data-lucide="lock" class="w-12 h-12 text-gray-300 mx-auto mb-3"></i><h3 class="text-lg font-bold mb-3">سجّل دخول أولاً</h3><a href="#login" class="bg-blue-600 text-white px-5 py-2.5 rounded-xl font-semibold inline-block text-sm">تسجيل الدخول</a></div></section>`;
    return `
    <section class="py-6 md:py-8">
      <div class="max-w-2xl mx-auto px-3">
        <h3 class="text-xl font-bold text-gray-900 mb-4 flex items-center gap-2"><i data-lucide="plus-circle" class="w-6 h-6 text-blue-600"></i>إضافة مكان جديد</h3>
        <div class="bg-white rounded-xl p-4 md:p-6 border border-gray-100">
          <div class="space-y-3">
            <div><label class="block text-xs font-medium text-gray-700 mb-1">اسم المكان *</label><input type="text" id="placeName" class="w-full px-3 py-2.5 rounded-lg border border-gray-200 focus:outline-none focus:ring-2 focus:ring-blue-500/20 text-sm" placeholder="مثال: مطعم البركة"></div>
            <div class="grid grid-cols-1 sm:grid-cols-2 gap-3">
              <div><label class="block text-xs font-medium text-gray-700 mb-1">القسم الرئيسي *</label><div class="custom-select-wrapper"><select id="placeCategory" onchange="App.updateSubs()" style="position:absolute;opacity:0;pointer-events:none;"><option value="">اختر القسم</option>${Data.getActiveCategories().map(c => `<option value="${c.id}">${c.name}</option>`).join('')}</select></div></div>
              <div><label class="block text-xs font-medium text-gray-700 mb-1">القسم الفرعي *</label><div class="custom-select-wrapper"><select id="placeSubCategory" style="position:absolute;opacity:0;pointer-events:none;"><option value="">اختر القسم الفرعي</option></select></div></div>
            </div>
            <div><label class="block text-xs font-medium text-gray-700 mb-1">المدينة *</label><div class="custom-select-wrapper"><select id="placeCity" style="position:absolute;opacity:0;pointer-events:none;"><option value="">اختر المدينة</option>${Data.cities.map(c => `<option value="${c.id}">${c.name}</option>`).join('')}</select></div></div>
            <div><label class="block text-xs font-medium text-gray-700 mb-1">الوصف</label><textarea id="placeDesc" class="w-full px-3 py-2.5 rounded-lg border border-gray-200 focus:outline-none text-sm" rows="3" placeholder="وصف المكان..."></textarea></div>
            <div><label class="block text-xs font-medium text-gray-700 mb-1">العنوان</label><input type="text" id="placeAddress" class="w-full px-3 py-2.5 rounded-lg border border-gray-200 focus:outline-none text-sm" placeholder="الشارع، المدينة"></div>
            <div class="grid grid-cols-1 sm:grid-cols-2 gap-3">
              <div><label class="block text-xs font-medium text-gray-700 mb-1">رقم الهاتف</label><input type="tel" id="placePhone" class="w-full px-3 py-2.5 rounded-lg border border-gray-200 focus:outline-none text-sm" placeholder="777123456"></div>
              <div><label class="block text-xs font-medium text-gray-700 mb-1">رقم واتساب</label><input type="tel" id="placeWhatsapp" class="w-full px-3 py-2.5 rounded-lg border border-gray-200 focus:outline-none text-sm" placeholder="777123456"></div>
            </div>
            <div><label class="block text-xs font-medium text-gray-700 mb-1">البريد الإلكتروني</label><input type="email" id="placeEmail" class="w-full px-3 py-2.5 rounded-lg border border-gray-200 focus:outline-none text-sm" placeholder="info@example.com"></div>
            
            <!-- ساعات العمل -->
            <div class="border-t border-gray-100 pt-3">
              <label class="block text-xs font-medium text-gray-700 mb-2 flex items-center gap-1">
                <i data-lucide="clock" class="w-3.5 h-3.5 text-gray-500"></i>ساعات العمل <span class="text-gray-400 font-normal">(اختياري)</span>
              </label>
              <div class="grid grid-cols-1 sm:grid-cols-2 gap-3">
                <div>
                  <label class="block text-[11px] text-gray-500 mb-1">وقت الفتح</label>
                  <input type="time" id="placeOpenTime" class="w-full px-3 py-2 rounded-lg border border-gray-200 focus:outline-none text-sm">
                </div>
                <div>
                  <label class="block text-[11px] text-gray-500 mb-1">وقت الإغلاق</label>
                  <input type="time" id="placeCloseTime" class="w-full px-3 py-2 rounded-lg border border-gray-200 focus:outline-none text-sm">
                </div>
              </div>
              <div class="mt-2">
                <label class="block text-[11px] text-gray-500 mb-1">أيام العمل</label>
                <div class="flex flex-wrap gap-1.5">
                  ${['السبت','الأحد','الاثنين','الثلاثاء','الأربعاء','الخميس','الجمعة'].map((day,i) => `
                    <label class="flex items-center gap-1 cursor-pointer">
                      <input type="checkbox" value="${day}" class="work-day-cb w-3.5 h-3.5 rounded border-gray-300 text-blue-600" ${i < 6 ? 'checked' : ''}>
                      <span class="text-[11px] text-gray-600">${day}</span>
                    </label>
                  `).join('')}
                </div>
              </div>
            </div>
            
            <!-- الموقع على الخريطة -->
            <div>
              <label class="block text-xs font-medium text-gray-700 mb-1 flex items-center gap-1">
                <i data-lucide="map-pin" class="w-3.5 h-3.5 text-gray-500"></i>الموقع على الخريطة <span class="text-gray-400 font-normal">(اختياري)</span>
              </label>
              <div style="position:relative;width:100%;height:280px;border-radius:12px;overflow:hidden;border:1px solid #e5e7eb;">
                <div id="placeMap" style="position:absolute;top:0;left:0;right:0;bottom:0;z-index:1;"></div>
                <div id="placeMapLoading" style="position:absolute;top:0;left:0;right:0;bottom:0;display:flex;align-items:center;justify-content:center;background:#f9fafb;z-index:2;">
                  <div style="text-align:center;">
                    <div style="width:32px;height:32px;border:3px solid #e2e8f0;border-top-color:#3b82f6;border-radius:50%;animation:spin 0.8s linear infinite;margin:0 auto 8px;"></div>
                    <p style="color:#94a3b8;font-size:12px;">جاري تحميل الخريطة...</p>
                  </div>
                </div>
                <input type="hidden" id="placeLat">
                <input type="hidden" id="placeLng">
              </div>
              <p class="text-[11px] text-gray-400 mt-1 flex items-center gap-1"><i data-lucide="info" class="w-3 h-3"></i>انقر على الخريطة لوضع دبوس موقعك</p>
            </div>
            
            <!-- روابط التواصل الاجتماعي -->
            <div class="border-t border-gray-100 pt-3">
              <label class="block text-xs font-medium text-gray-700 mb-2 flex items-center gap-1">
                <i data-lucide="link" class="w-3.5 h-3.5 text-gray-500"></i>روابط التواصل <span class="text-gray-400 font-normal">(اختياري)</span>
              </label>
              <div class="space-y-2">
                <div class="flex items-center gap-2">
                  <div class="w-8 h-8 rounded-lg bg-blue-50 flex items-center justify-center flex-shrink-0"><svg class="w-4 h-4 text-blue-600" fill="currentColor" viewBox="0 0 24 24"><path d="M24 12.073c0-6.627-5.373-12-12-12s-12 5.373-12 12c0 5.99 4.388 10.954 10.125 11.854v-8.385H7.078v-3.47h3.047V9.43c0-3.007 1.792-4.669 4.533-4.669 1.312 0 2.686.235 2.686.235v2.953H15.83c-1.491 0-1.956.925-1.956 1.874v2.25h3.328l-.532 3.47h-2.796v8.385C19.612 23.027 24 18.062 24 12.073z"/></svg></div>
                  <input type="url" id="placeFacebook" class="flex-1 px-3 py-2 rounded-lg border border-gray-200 focus:outline-none text-sm" placeholder="رابط صفحة فيسبوك">
                </div>
                <div class="flex items-center gap-2">
                  <div class="w-8 h-8 rounded-lg bg-pink-50 flex items-center justify-center flex-shrink-0"><svg class="w-4 h-4 text-pink-600" fill="currentColor" viewBox="0 0 24 24"><path d="M12 2.163c3.204 0 3.584.012 4.85.07 3.252.148 4.771 1.691 4.919 4.919.058 1.265.069 1.645.069 4.849 0 3.205-.012 3.584-.069 4.849-.149 3.225-1.664 4.771-4.919 4.919-1.266.058-1.644.07-4.85.07-3.204 0-3.584-.012-4.849-.07-3.26-.149-4.771-1.699-4.919-4.92-.058-1.265-.07-1.644-.07-4.849 0-3.204.013-3.583.07-4.849.149-3.227 1.664-4.771 4.919-4.919 1.266-.057 1.645-.069 4.849-.069zM12 0C8.741 0 8.333.014 7.053.072 2.695.272.273 2.69.073 7.052.014 8.333 0 8.741 0 12c0 3.259.014 3.668.072 4.948.2 4.358 2.618 6.78 6.98 6.98C8.333 23.986 8.741 24 12 24c3.259 0 3.668-.014 4.948-.072 4.354-.2 6.782-2.618 6.979-6.98.059-1.28.073-1.689.073-4.948 0-3.259-.014-3.667-.072-4.947-.196-4.354-2.617-6.78-6.979-6.98C15.668.014 15.259 0 12 0zm0 5.838a6.162 6.162 0 100 12.324 6.162 6.162 0 000-12.324zM12 16a4 4 0 110-8 4 4 0 010 8zm6.406-11.845a1.44 1.44 0 100 2.881 1.44 1.44 0 000-2.881z"/></svg></div>
                  <input type="url" id="placeInstagram" class="flex-1 px-3 py-2 rounded-lg border border-gray-200 focus:outline-none text-sm" placeholder="رابط حساب انستجرام">
                </div>
                <div class="flex items-center gap-2">
                  <div class="w-8 h-8 rounded-lg bg-sky-50 flex items-center justify-center flex-shrink-0"><svg class="w-4 h-4 text-sky-600" fill="currentColor" viewBox="0 0 24 24"><path d="M11.944 0A12 12 0 0 0 0 12a12 12 0 0 0 12 12 12 12 0 0 0 12-12A12 12 0 0 0 12 0a12 12 0 0 0-.056 0zm4.962 7.224c.1-.002.321.023.465.14a.506.506 0 0 1 .171.325c.016.093.036.306.02.472-.18 1.898-.96 6.504-1.36 8.627-.168.9-.499 1.201-.82 1.23-.696.065-1.225-.46-1.9-.902-1.056-.693-1.653-1.124-2.678-1.8-1.185-.78-.417-1.21.258-1.91.177-.184 3.247-2.977 3.307-3.23.007-.032.014-.15-.056-.212s-.174-.041-.249-.024c-.106.024-1.793 1.14-5.061 3.345-.479.33-.913.49-1.302.48-.428-.008-1.252-.241-1.865-.44-.752-.245-1.349-.374-1.297-.789.027-.216.325-.437.893-.663 3.498-1.524 5.83-2.529 6.998-3.014 3.332-1.386 4.025-1.627 4.476-1.635z"/></svg></div>
                  <input type="url" id="placeTelegram" class="flex-1 px-3 py-2 rounded-lg border border-gray-200 focus:outline-none text-sm" placeholder="رابط حساب تلجرام">
                </div>
                <div class="flex items-center gap-2">
                  <div class="w-8 h-8 rounded-lg bg-green-50 flex items-center justify-center flex-shrink-0"><i data-lucide="globe" class="w-4 h-4 text-green-600"></i></div>
                  <input type="url" id="placeWebsite" class="flex-1 px-3 py-2 rounded-lg border border-gray-200 focus:outline-none text-sm" placeholder="رابط الموقع الإلكتروني">
                </div>
              </div>
            </div>
            
            <div>
              <label class="block text-xs font-medium text-gray-700 mb-2 flex items-center gap-1">
                <i data-lucide="image" class="w-3.5 h-3.5 text-gray-500"></i>صور المكان <span class="text-gray-400 font-normal">(حتى 5 صور)</span>
              </label>
              <div id="placeImagePreview" class="flex flex-wrap gap-2"></div>
              <p class="text-[11px] text-gray-400 mt-1">${this.placeImages.length}/5 صور مختارة — تُرفع عند إرسال الطلب</p>
              <div id="placeUploadStatus" class="hidden mt-2 rounded-lg border border-blue-100 bg-blue-50 p-3" role="status" aria-live="polite">
                <div class="flex items-center justify-between gap-2 text-xs text-blue-800">
                  <span id="placeUploadProgressText">جاري تجهيز الصور...</span>
                  <span id="placeUploadProgressPercent" class="font-bold tabular-nums">0%</span>
                </div>
                <div class="mt-2 h-2 overflow-hidden rounded-full bg-blue-100" role="progressbar" aria-label="تقدم رفع الصور" aria-valuemin="0" aria-valuemax="100" aria-valuenow="0">
                  <div id="placeUploadProgressBar" class="h-full rounded-full bg-blue-600 transition-all duration-150" style="width:0%"></div>
                </div>
              </div>
              ${!ImageStorage.isConfigured() ? '<p class="text-[11px] text-orange-500 mt-1 flex items-center gap-1"><i data-lucide="alert-triangle" class="w-3 h-3"></i>رفع الصور غير مُفعّل. يرجى التواصل مع الإدارة.</p>' : ''}
            </div>
            <button id="submitPlaceBtn" onclick="App.submitPlace()" class="w-full bg-blue-600 text-white py-3 rounded-xl font-bold hover:bg-blue-700 transition-colors text-sm flex items-center justify-center gap-2"><i data-lucide="send" class="w-5 h-5"></i>نشر النشاط للمراجعة</button>
          </div>
        </div>
      </div>
    </section>`;
  },

  updateSubs() {
    const catId = document.getElementById('placeCategory').value;
    const sub = document.getElementById('placeSubCategory');
    const cat = Data.getActiveCategories().find(c => c.id === catId);
    sub.innerHTML = '<option value="">اختر القسم الفرعي</option>' + (cat ? cat.subs.filter(s => s.active !== false).map(s => `<option value="${s.id}">${s.name}</option>`).join('') : '');
    // Update custom dropdown if exists
    const subWrapper = sub.closest('.custom-select-wrapper');
    if (subWrapper) {
      const options = subWrapper.querySelector('.custom-select-options');
      const trigger = subWrapper.querySelector('.custom-select-trigger');
      if (options) {
        options.innerHTML = '<div class="custom-select-option" data-value="">اختر القسم الفرعي</div>' + 
          (cat ? cat.subs.filter(s => s.active !== false).map(s => `<div class="custom-select-option" data-value="${s.id}">${s.name}</div>`).join('') : '');
        App.initCustomSelectOptions(subWrapper, sub);
      }
      // Update trigger text to match reset state
      if (trigger) {
        var triggerSpan = trigger.querySelector('span');
        if (triggerSpan) {
          triggerSpan.textContent = 'اختر القسم الفرعي';
          triggerSpan.className = 'placeholder';
        }
      }
    }
  },

  // Custom Select Dropdown Component
  initCustomSelect(wrapper) {
    const select = wrapper.querySelector('select');
    if (!select) return;
    
    // Create trigger
    const trigger = document.createElement('div');
    trigger.className = 'custom-select-trigger';
    const selectedOption = select.options[select.selectedIndex];
    trigger.innerHTML = `<span class="${selectedOption.value ? '' : 'placeholder'}">${selectedOption.text}</span><svg class="arrow" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2"><polyline points="6 9 12 15 18 9"></polyline></svg>`;
    
    // Create options container
    const optionsDiv = document.createElement('div');
    optionsDiv.className = 'custom-select-options';
    
    Array.from(select.options).forEach(opt => {
      const optDiv = document.createElement('div');
      optDiv.className = 'custom-select-option' + (opt.selected ? ' selected' : '');
      optDiv.dataset.value = opt.value;
      optDiv.textContent = opt.text;
      optionsDiv.appendChild(optDiv);
    });
    
    wrapper.appendChild(trigger);
    wrapper.appendChild(optionsDiv);
    
    // Toggle dropdown
    trigger.addEventListener('click', (e) => {
      e.stopPropagation();
      // Close other dropdowns
      document.querySelectorAll('.custom-select-options.show').forEach(d => {
        if (d !== optionsDiv) d.classList.remove('show');
      });
      document.querySelectorAll('.custom-select-trigger.open').forEach(t => {
        if (t !== trigger) t.classList.remove('open');
      });
      optionsDiv.classList.toggle('show');
      trigger.classList.toggle('open');
    });
    
    // Select option
    App.initCustomSelectOptions(wrapper, select);
    
    // Close on outside click
    document.addEventListener('click', () => {
      optionsDiv.classList.remove('show');
      trigger.classList.remove('open');
    });
  },

  initCustomSelectOptions(wrapper, select) {
    const optionsDiv = wrapper.querySelector('.custom-select-options');
    const trigger = wrapper.querySelector('.custom-select-trigger');
    if (!optionsDiv || !trigger) return;
    
    optionsDiv.querySelectorAll('.custom-select-option').forEach(opt => {
      opt.addEventListener('click', (e) => {
        e.stopPropagation();
        const value = opt.dataset.value;
        const text = opt.textContent;
        
        // Update select
        select.value = value;
        
        // Update trigger
        trigger.querySelector('span').textContent = text;
        trigger.querySelector('span').className = value ? '' : 'placeholder';
        
        // Update selected state
        optionsDiv.querySelectorAll('.custom-select-option').forEach(o => o.classList.remove('selected'));
        opt.classList.add('selected');
        
        // Close dropdown
        optionsDiv.classList.remove('show');
        trigger.classList.remove('open');
        
        // Trigger change event
        select.dispatchEvent(new Event('change'));
      });
    });
  },

  initAllCustomSelects() {
    document.querySelectorAll('.custom-select-wrapper').forEach(wrapper => {
      if (!wrapper.querySelector('.custom-select-trigger')) {
        App.initCustomSelect(wrapper);
      }
    });
  },

  // ====== LOGIN ======
  render_login() {
    return `
    <section class="account-auth-page" aria-labelledby="loginHeading">
      <div class="account-auth-layout">
        <aside class="account-auth-aside">
          <div class="account-auth-brand"><span class="account-auth-mark"><i data-lucide="store"></i></span><span>الدليل اليمني التجاري</span></div>
          <div class="account-auth-aside-copy"><span class="account-auth-kicker">حسابك في مكان واحد</span><h2>اكتشف، تواصل، وكن أقرب إلى أعمال اليمن.</h2><p>سجّل الدخول لإدارة أنشطتك ومتابعة ما يهمك بسهولة.</p></div>
          <div class="account-auth-aside-foot"><i data-lucide="shield-check"></i><span>تجربة آمنة ومباشرة</span></div>
        </aside>
        <div class="account-auth-card">
          <div class="account-auth-heading"><span class="account-auth-heading-icon"><i data-lucide="log-in"></i></span><div><h1 id="loginHeading">مرحباً بعودتك</h1><p>سجّل الدخول لمتابعة حسابك</p></div></div>
          <div id="loginError" class="account-form-error hidden" role="alert"><i data-lucide="circle-alert"></i><span></span></div>
          <div class="account-form-fields">
            <label class="account-field"><span>البريد الإلكتروني</span><span class="account-input-frame"><i data-lucide="mail" aria-hidden="true"></i><input type="email" id="loginEmail" dir="ltr" autocomplete="email" placeholder="example@gmail.com"></span></label>
            <label class="account-field"><span>كلمة المرور</span><span class="account-input-frame"><i data-lucide="lock-keyhole" aria-hidden="true"></i><input type="password" id="loginPassword" dir="ltr" autocomplete="current-password" placeholder="أدخل كلمة المرور"></span></label>
            <div class="account-forgot-row"><button type="button" onclick="App.doResetPassword()">نسيت كلمة المرور؟</button></div>
            <div id="resetSuccess" class="account-form-success hidden" role="status"><i data-lucide="circle-check"></i><span></span></div>
            <button type="button" onclick="App.doLogin()" class="account-submit"><i data-lucide="log-in"></i><span>تسجيل الدخول</span></button>
            <div class="account-divider"><span>أو تابع باستخدام</span></div>
            <button type="button" id="googleLoginBtn" onclick="App.doGoogleLogin()" class="account-google-button">
              <svg aria-hidden="true" viewBox="0 0 24 24"><path fill="#4285F4" d="M22.56 12.25c0-.78-.07-1.53-.2-2.25H12v4.26h5.92a5.06 5.06 0 0 1-2.2 3.32v2.77h3.57c2.08-1.92 3.28-4.74 3.28-8.1z"/><path fill="#34A853" d="M12 23c2.97 0 5.46-.98 7.28-2.66l-3.57-2.77c-.98.66-2.23 1.06-3.71 1.06-2.86 0-5.29-1.93-6.16-4.53H2.18v2.84C3.99 20.53 7.7 23 12 23z"/><path fill="#FBBC05" d="M5.84 14.09c-.22-.66-.35-1.36-.35-2.09s.13-1.43.35-2.09V7.07H2.18C1.43 8.55 1 10.22 1 12s.43 3.45 1.18 4.93l2.85-2.22.81-.62z"/><path fill="#EA4335" d="M12 5.38c1.62 0 3.06.56 4.21 1.64l3.15-3.15C17.45 2.09 14.97 1 12 1 7.7 1 3.99 3.47 2.18 7.07l3.66 2.84c.87-2.6 3.3-4.53 6.16-4.53z"/></svg>
              <span>المتابعة باستخدام Google</span>
            </button>
            <p class="account-auth-switch">ليس لديك حساب؟ <a href="#signup">أنشئ حساباً جديداً</a></p>
          </div>
        </div>
      </div>
    </section>`;
  },

  // ====== SIGNUP ======
  render_signup() {
    return `
    <section class="account-auth-page account-auth-page--signup" aria-labelledby="signupHeading">
      <div class="account-auth-layout">
        <aside class="account-auth-aside">
          <div class="account-auth-brand"><span class="account-auth-mark"><i data-lucide="store"></i></span><span>الدليل اليمني التجاري</span></div>
          <div class="account-auth-aside-copy"><span class="account-auth-kicker">خطوة واحدة للانضمام</span><h2>أنشئ حسابك وابدأ رحلتك مع الدليل.</h2><p>احفظ الأماكن التي تهمك، وأدر نشاطك التجاري من حساب واحد.</p></div>
          <div class="account-auth-aside-foot"><i data-lucide="badge-check"></i><span>بياناتك محفوظة ضمن حسابك</span></div>
        </aside>
        <div class="account-auth-card">
          <div class="account-auth-heading"><span class="account-auth-heading-icon"><i data-lucide="user-round-plus"></i></span><div><h1 id="signupHeading">إنشاء حساب جديد</h1><p>أدخل بياناتك الأساسية للبدء</p></div></div>
          <div id="signupError" class="account-form-error hidden" role="alert"><i data-lucide="circle-alert"></i><span></span></div>
          <div class="account-form-fields">
            <label class="account-field"><span>الاسم الكامل <b>*</b></span><span class="account-input-frame"><i data-lucide="user-round" aria-hidden="true"></i><input type="text" id="signupName" autocomplete="name" placeholder="محمد"></span></label>
            <label class="account-field"><span>البريد الإلكتروني <b>*</b></span><span class="account-input-frame"><i data-lucide="mail" aria-hidden="true"></i><input type="email" id="signupEmail" dir="ltr" autocomplete="email" placeholder="example@gmail.com"></span></label>
            <label class="account-field"><span>رقم الهاتف</span><span class="account-input-frame"><i data-lucide="phone" aria-hidden="true"></i><input type="tel" id="signupPhone" dir="ltr" inputmode="tel" autocomplete="tel-national" value="77" placeholder="77"></span><small id="signupPhoneHint">ابدأ بـ 77 ثم أكمل بقية الرقم</small></label>
            <label class="account-field"><span>كلمة المرور <b>*</b></span><span class="account-input-frame"><i data-lucide="lock-keyhole" aria-hidden="true"></i><input type="password" id="signupPassword" dir="ltr" autocomplete="new-password" placeholder="6 أحرف على الأقل"></span></label>
            <button type="button" onclick="App.doSignup()" class="account-submit"><i data-lucide="user-round-plus"></i><span>إنشاء الحساب</span></button>
            <div class="account-divider"><span>أو تابع باستخدام</span></div>
            <button type="button" id="googleSignupBtn" onclick="App.doGoogleLogin()" class="account-google-button">
              <svg aria-hidden="true" viewBox="0 0 24 24"><path fill="#4285F4" d="M22.56 12.25c0-.78-.07-1.53-.2-2.25H12v4.26h5.92a5.06 5.06 0 0 1-2.2 3.32v2.77h3.57c2.08-1.92 3.28-4.74 3.28-8.1z"/><path fill="#34A853" d="M12 23c2.97 0 5.46-.98 7.28-2.66l-3.57-2.77c-.98.66-2.23 1.06-3.71 1.06-2.86 0-5.29-1.93-6.16-4.53H2.18v2.84C3.99 20.53 7.7 23 12 23z"/><path fill="#FBBC05" d="M5.84 14.09c-.22-.66-.35-1.36-.35-2.09s.13-1.43.35-2.09V7.07H2.18C1.43 8.55 1 10.22 1 12s.43 3.45 1.18 4.93l2.85-2.22.81-.62z"/><path fill="#EA4335" d="M12 5.38a6.6 6.6 0 0 1 4.21 1.64l3.15-3.15C17.45 2.09 14.97 1 12 1 7.7 1 3.99 3.47 2.18 7.07l3.66 2.84c.87-2.6 3.3-4.53 6.16-4.53z"/></svg>
              <span>المتابعة باستخدام Google</span>
            </button>
            <p class="account-auth-switch">لديك حساب بالفعل؟ <a href="#login">سجّل الدخول</a></p>
          </div>
        </div>
      </div>
    </section>`;
  },

  // ====== PROFILE ======
  render_profile() {
    if (!Auth.currentUser) return this.render_login();
    const u = Auth.currentUser;
    const myPlaces = Data.getPlacesSync().filter(p => p.owner === u.id);
    const status = u.verified
      ? '<span class="profile-status profile-status--verified"><i data-lucide="badge-check"></i>حساب موثّق</span>'
      : u.active
        ? '<span class="profile-status profile-status--active"><i data-lucide="circle-check"></i>حساب مفعّل</span>'
        : '<span class="profile-status"><i data-lucide="clock-3"></i>بانتظار التفعيل</span>';
    const avatar = u.avatar
      ? `<img src="${App.h(u.avatar)}" class="profile-avatar-image" alt="الصورة الشخصية لـ ${App.h(u.name || 'المستخدم')}" loading="eager">`
      : '<span class="profile-avatar-fallback"><i data-lucide="user-round"></i></span>';
    return `<section class="account-profile-page"><div class="account-profile-layout">
      <article class="account-profile-card">
        <div class="profile-cover">
          ${u.coverImage ? `<img src="${App.h(u.coverImage)}" class="profile-cover-image" alt="صورة غلاف ${App.h(u.name || 'المستخدم')}" loading="eager">` : '<div class="profile-cover-art" aria-hidden="true"><span></span><span></span><span></span></div>'}
          <div class="profile-cover-shade"></div>
          <label class="profile-cover-upload" title="تغيير صورة الغلاف"><i data-lucide="camera"></i><span>تغيير الغلاف</span><input type="file" accept="image/*" aria-label="اختر صورة الغلاف" onchange="Auth.uploadCover(this.files[0]).then(()=>App.render())"></label>
        </div>
        <header class="profile-identity">
          <div class="profile-avatar-wrap">${avatar}<label class="profile-avatar-upload" title="تغيير الصورة الشخصية"><i data-lucide="camera"></i><input type="file" accept="image/*" aria-label="اختر الصورة الشخصية" onchange="App.handleAvatarUpload(this.files[0])"></label></div>
          <div class="profile-identity-copy"><h1>${App.h(u.name || 'مستخدم')}</h1><p>${App.h(u.email || '')}</p>${status}</div>
          <a href="#myplaces" class="profile-header-link"><i data-lucide="building-2"></i><span>إدارة أنشطتي</span></a>
        </header>
        <div class="profile-content-grid">
          <section class="profile-edit-panel" aria-labelledby="profileEditHeading">
            <div class="profile-panel-heading"><span class="profile-panel-icon"><i data-lucide="user-round-pen"></i></span><div><h2 id="profileEditHeading">معلومات الملف الشخصي</h2><p>حدّث بيانات التواصل والتعريف بك</p></div></div>
            <div class="profile-edit-fields">
              <label class="account-field"><span>الاسم</span><span class="account-input-frame"><i data-lucide="user-round" aria-hidden="true"></i><input type="text" id="profileName" autocomplete="name" value="${App.h(u.name || '')}"></span></label>
              <label class="account-field"><span>رقم الهاتف</span><span class="account-input-frame"><i data-lucide="phone" aria-hidden="true"></i><input type="tel" id="profilePhone" dir="ltr" autocomplete="tel" value="${App.h(u.phone || '')}"></span></label>
              <label class="account-field profile-bio-field"><span>نبذة عنك</span><span class="account-input-frame account-textarea-frame"><i data-lucide="align-right" aria-hidden="true"></i><textarea id="profileBio" rows="3" maxlength="300" placeholder="اكتب نبذة قصيرة عنك">${App.h(u.bio || '')}</textarea></span></label>
              <button type="button" onclick="App.updateProfile()" class="account-submit profile-save-button"><i data-lucide="save"></i><span>حفظ التعديلات</span></button>
            </div>
          </section>
          <aside class="profile-shortcuts-panel" aria-labelledby="profileShortcutsHeading">
            <div class="profile-panel-heading"><span class="profile-panel-icon profile-panel-icon--quiet"><i data-lucide="layout-grid"></i></span><div><h2 id="profileShortcutsHeading">إدارة الحساب</h2><p>وصول سريع إلى خدماتك</p></div></div>
            <nav class="profile-shortcuts" aria-label="خيارات الحساب">
              <a href="#myplaces" class="profile-shortcut"><span class="profile-shortcut-icon profile-shortcut-icon--blue"><i data-lucide="building-2"></i></span><span class="profile-shortcut-copy"><strong>مواقعي</strong><small>${myPlaces.length} نشاط</small></span><i data-lucide="chevron-left" class="profile-shortcut-arrow"></i></a>
              <a href="#favorites" class="profile-shortcut"><span class="profile-shortcut-icon profile-shortcut-icon--rose"><i data-lucide="heart"></i></span><span class="profile-shortcut-copy"><strong>المفضلة</strong><small>الأماكن المحفوظة</small></span><i data-lucide="chevron-left" class="profile-shortcut-arrow"></i></a>
              <a href="#notifications" class="profile-shortcut"><span class="profile-shortcut-icon profile-shortcut-icon--amber"><i data-lucide="bell"></i></span><span class="profile-shortcut-copy"><strong>الإشعارات</strong><small>آخر المستجدات</small></span><i data-lucide="chevron-left" class="profile-shortcut-arrow"></i></a>
              <button type="button" onclick="Auth.logout();location.hash='home'" class="profile-shortcut profile-shortcut--logout"><span class="profile-shortcut-icon profile-shortcut-icon--slate"><i data-lucide="log-out"></i></span><span class="profile-shortcut-copy"><strong>تسجيل الخروج</strong><small>الخروج من الحساب</small></span><i data-lucide="chevron-left" class="profile-shortcut-arrow"></i></button>
            </nav>
          </aside>
        </div>
      </article>
    </div></section>`;
  },

  render_myplaces() {
    if (!Auth.currentUser) return this.render_login();
    // Use dedicated my-places cache (includes all statuses: pending, approved, rejected)
    const my = Data.getMyPlacesSync();
    // If cache is empty, ensure listener is started (handles first load + race conditions)
    if (my.length === 0) {
      Data.getMyPlaces(Auth.currentUser.id).then((places) => {
        // Only re-render if we actually got data and still on the same view
        if (places.length > 0 && App.currentView === 'myplaces') App.render();
      });
      // Show loading only if listener hasn't produced data yet
      if (Data._myPlacesCache.length === 0) {
        return `<section class="py-6 md:py-8"><div class="max-w-7xl mx-auto px-3">
          <div class="flex items-center justify-between mb-4">
            <h3 class="text-lg font-bold flex items-center gap-2"><i data-lucide="building-2" class="w-5 h-5 text-blue-600"></i>مواقعي</h3>
            <a href="#add" class="bg-blue-600 text-white px-3 py-1.5 rounded-lg font-semibold text-xs flex items-center gap-1"><i data-lucide="plus" class="w-3.5 h-3.5"></i>إضافة</a>
          </div>
          <div class="text-center py-8"><div class="w-8 h-8 border-2 border-gray-300 border-t-blue-600 rounded-full animate-spin mx-auto mb-3"></div><p class="text-gray-400 text-sm">جاري التحميل...</p></div>
        </div></section>`;
      }
    }

    const statusColors = { pending: 'bg-yellow-50 text-yellow-700 border-yellow-200', approved: 'bg-green-50 text-green-700 border-green-200', rejected: 'bg-red-50 text-red-700 border-red-200' };
    const statusLabels = { pending: '⏳ قيد المراجعة', approved: '✅ معتمد', rejected: '❌ مرفوض' };
    const statusMessages = { pending: 'نشاطك قيد المراجعة من قبل الإدارة. سيظهر للمستخدمين بعد الموافقة.', approved: 'تمت الموافقة على نشاطك وهو ظاهر الآن للجميع.', rejected: 'تم رفض نشاطك. يمكنك مراجعة سبب الرفض أدناه أو إعادة المحاولة.' };

    return `<section class="py-6 md:py-8"><div class="max-w-7xl mx-auto px-3">
      <div class="flex items-center justify-between mb-4">
        <h3 class="text-lg font-bold flex items-center gap-2"><i data-lucide="building-2" class="w-5 h-5 text-blue-600"></i>مواقعي (${my.length})</h3>
        <a href="#add" class="bg-blue-600 text-white px-3 py-1.5 rounded-lg font-semibold text-xs flex items-center gap-1"><i data-lucide="plus" class="w-3.5 h-3.5"></i>إضافة</a>
      </div>
      ${my.length ? `<div class="space-y-3">${my.map(p => {
        const cat = Data.categories.find(c => c.id === p.category);
        const city = Data.cities.find(c => c.id === p.city);
        const status = p.status || 'approved';
        const statusColor = statusColors[status] || statusColors.approved;
        const statusLabel = statusLabels[status] || statusLabels.approved;
        const statusMsg = statusMessages[status] || '';
        const imageUrl = this.getPlaceImageUrls(p)[0] || '';
        const hasImage = Boolean(imageUrl);
        return `<div class="bg-white rounded-xl overflow-hidden border border-gray-100">
          <div class="flex items-center gap-3 p-4">
            ${hasImage ? `<div class="relative w-14 h-14 rounded-lg overflow-hidden shrink-0"><div data-place-image-fallback class="absolute inset-0 bg-gray-100 flex items-center justify-center"><i data-lucide="building-2" class="w-6 h-6 text-gray-300"></i></div><img src="${App.h(this._cloudinaryJpegFallback(imageUrl) || imageUrl)}" data-original-src="${App.h(imageUrl)}" alt="${App.h(p.name)}" class="absolute inset-0 w-full h-full rounded-lg object-cover" loading="lazy" onerror="App.handlePlaceCardImageError(this)"></div>` : `<div class="w-14 h-14 rounded-lg bg-gray-100 flex items-center justify-center shrink-0"><i data-lucide="building-2" class="w-6 h-6 text-gray-300"></i></div>`}
            <div class="flex-1 min-w-0">
              <div class="flex items-center gap-2 mb-1">
                <h4 class="font-bold text-sm text-gray-900 truncate">${App.h(p.name)}</h4>
                <span class="text-[11px] px-2 py-0.5 rounded-full border whitespace-nowrap ${statusColor}">${statusLabel}</span>
              </div>
              <div class="flex items-center gap-2 text-xs text-gray-500 mb-1">
                ${cat ? `<span>${App.h(cat.name)}</span>` : ''}
                ${city ? `<span>• ${App.h(city.name)}</span>` : ''}
              </div>
              ${status === 'pending' ? `<p class="text-[12px] text-amber-600 flex items-center gap-1"><i data-lucide="clock" class="w-3 h-3"></i>${statusMsg}</p>` : ''}
              ${status === 'rejected' ? `<p class="text-[12px] text-red-600 flex items-center gap-1"><i data-lucide="alert-circle" class="w-3 h-3"></i>${statusMsg}</p>` : ''}
              ${status === 'approved' ? `<p class="text-[12px] text-green-600 flex items-center gap-1"><i data-lucide="check-circle" class="w-3 h-3"></i>${statusMsg}</p>` : ''}
              ${p.adminNote ? `<p class="text-[12px] text-gray-500 mt-1 bg-gray-50 rounded px-2 py-1">📝 ${App.h(p.adminNote)}</p>` : ''}
            </div>
            <div class="flex flex-col gap-1.5 shrink-0">
              ${status === 'approved' ? `<a href="#place/${p.id}" class="w-8 h-8 rounded-lg bg-blue-50 text-blue-600 flex items-center justify-center" title="عرض"><i data-lucide="eye" class="w-4 h-4"></i></a>` : ''}
              ${(status === 'approved' || status === 'rejected') ? `<a href="#editplace/${p.id}" class="w-8 h-8 rounded-lg bg-amber-50 text-amber-600 flex items-center justify-center" title="تعديل"><i data-lucide="pencil" class="w-4 h-4"></i></a>` : ''}
              ${status === 'rejected' ? `<button onclick="App.deletePlaceConfirm('${p.id}')" class="w-8 h-8 rounded-lg bg-red-50 text-red-600 flex items-center justify-center" title="حذف"><i data-lucide="trash-2" class="w-4 h-4"></i></button>` : ''}
            </div>
          </div>
        </div>`;
      }).join('')}</div>` : `<div class="text-center py-12">
        <div class="w-16 h-16 rounded-full bg-gray-100 flex items-center justify-center mx-auto mb-3"><i data-lucide="building-2" class="w-8 h-8 text-gray-300"></i></div>
        <p class="text-gray-500 text-sm mb-1">لم تضف أي مكان بعد</p>
        <p class="text-gray-400 text-xs mb-4">أضف نشاطك التجاري ليظهر في الدليل</p>
        <a href="#add" class="inline-flex items-center gap-2 bg-blue-600 text-white px-4 py-2 rounded-lg text-sm font-medium hover:bg-blue-700 transition-colors"><i data-lucide="plus" class="w-4 h-4"></i>أضف مكانك الأول</a>
      </div>`}
    </div></section>`;
  },

  render_favorites() {
    if (!Auth.currentUser) return this.render_login();
    const favs = Data.getFavoritesSync(Auth.currentUser.id);
    return `<section class="py-6 md:py-8"><div class="max-w-7xl mx-auto px-3">
      <h3 class="text-lg font-bold mb-4 flex items-center gap-2"><i data-lucide="heart" class="w-5 h-5 text-red-500"></i>المفضلة (${favs.length})</h3>
      ${favs.length ? `<div class="grid grid-cols-2 sm:grid-cols-3 lg:grid-cols-4 gap-3">${favs.map(p => this.renderPlaceCard(p)).join('')}</div>` : '<div class="text-center py-12 text-gray-400"><i data-lucide="heart" class="w-16 h-16 mx-auto mb-3 text-gray-300"></i><p class="text-sm mb-1">لا توجد مفضلة بعد</p><p class="text-xs text-gray-300 mb-4">أضف أماكنك المفضلة بالضغط على ♥ في أي مكان</p><a href="#home" class="inline-flex items-center gap-2 bg-blue-600 text-white px-4 py-2 rounded-lg text-sm font-medium hover:bg-blue-700 transition-colors"><i data-lucide="home" class="w-4 h-4"></i>تصفح الأماكن</a></div>'}
    </div></section>`;
  },

  // ====== SECTION CARD (Offers/Jobs/Events) ======
  renderSectionCard(item, type, typeColor, typeIcon) {
    const subtitle = type === 'offer' ? (item.agentName || '') : type === 'job' ? (item.companyName || '') : (item.organizer || '');
    const startDate = item.startDate?.toDate ? item.startDate.toDate().toLocaleDateString('ar') : '';
    const endDate = item.endDate?.toDate ? item.endDate.toDate().toLocaleDateString('ar') : '';
    const dateStr = startDate && endDate ? `${startDate} - ${endDate}` : startDate || '';
    return `<div class="bg-white rounded-xl overflow-hidden border border-gray-100 hover:shadow-md transition-all cursor-pointer active-scale" onclick="location.hash='${type}/${item.id}'">
      <div class="h-28 md:h-36 relative flex items-center justify-center" style="background:linear-gradient(135deg, ${typeColor}20, ${typeColor}40)">
        ${(item.image || item.imageUrl) ? `<img src="${item.image || item.imageUrl}" alt="${App.h(item.title || '')}" class="absolute inset-0 w-full h-full object-cover" loading="lazy" onerror="this.style.display='none'">` : `<i data-lucide="${typeIcon}" class="w-12 h-12 md:w-16 md:h-16" style="color:${typeColor};opacity:0.3"></i>`}
        ${item.isActive === false ? `<div class="absolute top-2 right-2 bg-red-500 text-white px-2 py-0.5 rounded text-[10px] font-medium">منتهي</div>` : ''}
      </div>
      <div class="p-2.5 md:p-3">
        <h4 class="font-bold text-gray-900 text-xs md:text-sm mb-1 truncate">${App.h(item.title || 'بدون عنوان')}</h4>
        ${subtitle ? `<p class="text-[11px] md:text-xs text-gray-500 truncate mb-1">${App.h(subtitle)}</p>` : ''}
        ${dateStr ? `<p class="text-[10px] text-gray-400 flex items-center gap-0.5"><i data-lucide="calendar" class="w-2.5 h-2.5"></i>${dateStr}</p>` : ''}
      </div>
    </div>`;
  },

  // ====== OFFERS PAGE ======
  render_offers() {
    const offers = Offers.getActiveSync();
    return `<section class="py-6 md:py-8"><div class="max-w-7xl mx-auto px-3">
      <div class="flex items-center gap-2 text-xs text-gray-500 mb-4">
        <a href="#home" class="text-blue-600 hover:underline flex items-center gap-1"><i data-lucide="home" class="w-3 h-3"></i>الرئيسية</a>
        <i data-lucide="chevron-left" class="w-3 h-3"></i>
        <span class="text-gray-700 font-medium">العروض الترويجية</span>
      </div>
      <h2 class="text-xl md:text-2xl font-bold text-gray-900 mb-4 flex items-center gap-2"><i data-lucide="tag" class="w-6 h-6 text-orange-500"></i>العروض الترويجية</h2>
      ${offers.length ? `<div class="grid grid-cols-2 sm:grid-cols-3 lg:grid-cols-4 gap-3">${offers.map(o => this.renderSectionCard(o, 'offer', '#f97316', 'tag')).join('')}</div>` : '<div class="text-center py-12 text-gray-400"><i data-lucide="tag" class="w-16 h-16 mx-auto mb-3 text-gray-300"></i><br>لا توجد عروض حالياً</div>'}
    </div></section>`;
  },

  // ====== JOBS PAGE ======
  render_jobs() {
    const jobs = Jobs.getActiveSync();
    return `<section class="py-6 md:py-8"><div class="max-w-7xl mx-auto px-3">
      <div class="flex items-center gap-2 text-xs text-gray-500 mb-4">
        <a href="#home" class="text-blue-600 hover:underline flex items-center gap-1"><i data-lucide="home" class="w-3 h-3"></i>الرئيسية</a>
        <i data-lucide="chevron-left" class="w-3 h-3"></i>
        <span class="text-gray-700 font-medium">الوظائف</span>
      </div>
      <h2 class="text-xl md:text-2xl font-bold text-gray-900 mb-4 flex items-center gap-2"><i data-lucide="briefcase" class="w-6 h-6 text-blue-500"></i>الوظائف المتاحة</h2>
      ${jobs.length ? `<div class="grid grid-cols-2 sm:grid-cols-3 lg:grid-cols-4 gap-3">${jobs.map(j => this.renderSectionCard(j, 'job', '#3b82f6', 'briefcase')).join('')}</div>` : '<div class="text-center py-12 text-gray-400"><i data-lucide="briefcase" class="w-16 h-16 mx-auto mb-3 text-gray-300"></i><br>لا توجد وظائف حالياً</div>'}
    </div></section>`;
  },

  // ====== EVENTS PAGE ======
  render_events() {
    const events = Events.getActiveSync();
    return `<section class="py-6 md:py-8"><div class="max-w-7xl mx-auto px-3">
      <div class="flex items-center gap-2 text-xs text-gray-500 mb-4">
        <a href="#home" class="text-blue-600 hover:underline flex items-center gap-1"><i data-lucide="home" class="w-3 h-3"></i>الرئيسية</a>
        <i data-lucide="chevron-left" class="w-3 h-3"></i>
        <span class="text-gray-700 font-medium">الفعاليات</span>
      </div>
      <h2 class="text-xl md:text-2xl font-bold text-gray-900 mb-4 flex items-center gap-2"><i data-lucide="calendar" class="w-6 h-6 text-green-500"></i>الفعاليات</h2>
      ${events.length ? `<div class="grid grid-cols-2 sm:grid-cols-3 lg:grid-cols-4 gap-3">${events.map(ev => this.renderSectionCard(ev, 'event', '#22c55e', 'calendar')).join('')}</div>` : '<div class="text-center py-12 text-gray-400"><i data-lucide="calendar" class="w-16 h-16 mx-auto mb-3 text-gray-300"></i><br>لا توجد فعاليات حالياً</div>'}
    </div></section>`;
  },

  // ====== PRICING PAGE ======
  _pricingTab: 'currencies',
  render_pricing() {
    const categories = Pricing.categories;
    const activeTab = this._pricingTab || 'currencies';
    const items = Pricing.getByCategorySync(activeTab);
    const catInfo = Pricing.getCategoryInfo(activeTab);
    const allPricingItems = Pricing.getAllSync().filter(item => item.isActive !== false);
    const latestPricingDate = allPricingItems.map(item => item.lastUpdated?.toDate?.()).filter(Boolean).sort((a, b) => b - a)[0];

    // Map common currency names to codes for flag lookup
    const NAME_TO_CODE = {
      'الدولار': 'USD', 'دولار': 'USD', 'dollar': 'USD', 'usd': 'USD',
      'اليورو': 'EUR', 'يورو': 'EUR', 'euro': 'EUR', 'eur': 'EUR',
      'الريال السعودي': 'SAR', 'ريال سعودي': 'SAR', 'sar': 'SAR',
      'الريال اليمني': 'YER', 'ريال يمني': 'YER', 'yer': 'YER',
      'الدرهم': 'AED', 'درهم': 'AED', 'aed': 'AED',
      'الدينار الكويتي': 'KWD', 'دينار كويتي': 'KWD', 'kwd': 'KWD',
      'الجنيه المصري': 'EGP', 'جنيه مصري': 'EGP', 'egp': 'EGP',
      'الجنيه الاسترليني': 'GBP', 'استرليني': 'GBP', 'gbp': 'GBP',
      'الليرة التركية': 'TRY', 'ليرة تركية': 'TRY', 'try': 'TRY',
      'الروبل': 'RUB', 'روبل': 'RUB', 'rub': 'RUB',
      'الروبية': 'INR', 'روبية هندية': 'INR', 'inr': 'INR',
      'الين': 'JPY', 'ين ياباني': 'JPY', 'jpy': 'JPY',
      'اليوان': 'CNY', 'يوان صيني': 'CNY', 'cny': 'CNY',
      ' الدينار العراقي': 'IQD', 'دينار عراقي': 'IQD', 'iqd': 'IQD',
      'الليرة اللبنانية': 'LBP', 'ليرة لبنانية': 'LBP', 'lbp': 'LBP'
    };

    // Keep currency codes beside the instrument name, not beneath a price column.
    function getCurrencyCode(item) {
      let code = (item.currencyCode || '').toUpperCase().trim();
      if (!/^[A-Z]{3}$/.test(code)) {
        const nameLower = (item.name || '').toLowerCase();
        for (const [key, val] of Object.entries(NAME_TO_CODE)) {
          if (nameLower.includes(key.toLowerCase())) { code = val; break; }
        }
      }
      return /^[A-Z]{3}$/.test(code) ? code : '';
    }

    // Use a consistent line-icon system; currency codes remain readable text.
    function getItemIcon(item) {
      if (activeTab === 'currencies') {
        return `<span class="pricing-item-icon pricing-currency-icon"><i data-lucide="banknote"></i></span>`;
      }
      if (activeTab === 'metals') {
        return `<span class="pricing-item-icon pricing-item-metals"><i data-lucide="gem"></i></span>`;
      }
      if (activeTab === 'fuel') {
        return `<span class="pricing-item-icon pricing-item-fuel"><i data-lucide="fuel"></i></span>`;
      }
      if (activeTab === 'food') {
        return `<span class="pricing-item-icon pricing-item-food"><i data-lucide="shopping-basket"></i></span>`;
      }
      if (activeTab === 'crypto') {
        return `<span class="pricing-item-icon pricing-item-crypto"><i data-lucide="bitcoin"></i></span>`;
      }
      return `<span class="pricing-item-icon"><i data-lucide="circle"></i></span>`;
    }

    // Price change indicator
    function priceChange(item) {
      const change = item.priceChange || 0;
      if (change > 0) return `<span class="inline-flex items-center gap-0.5 px-1.5 py-0.5 rounded-full bg-green-50 text-green-600 text-[11px] font-bold"><i data-lucide="arrow-up" class="w-2.5 h-2.5"></i>${Math.abs(change).toFixed(2)}</span>`;
      if (change < 0) return `<span class="inline-flex items-center gap-0.5 px-1.5 py-0.5 rounded-full bg-red-50 text-red-500 text-[11px] font-bold"><i data-lucide="arrow-down" class="w-2.5 h-2.5"></i>${Math.abs(change).toFixed(2)}</span>`;
      return `<span class="inline-flex items-center gap-0.5 px-1.5 py-0.5 rounded-full bg-gray-50 text-gray-400 text-[11px] font-bold"><i data-lucide="minus" class="w-2.5 h-2.5"></i>0.00</span>`;
    }

    // Column labels based on category
    const colLabels = {
      currencies: { col1: 'العملة', col2: 'الشراء', col3: 'البيع' },
      metals: { col1: 'النوع', col2: 'الشراء', col3: 'البيع' },
      fuel: { col1: 'الوقود', col2: 'السعر', col3: 'الوحدة' },
      food: { col1: 'السلعة', col2: 'السعر', col3: 'الوحدة' },
      crypto: { col1: 'العملة', col2: 'السعر', col3: 'التغير' }
    };
    const cols = colLabels[activeTab] || colLabels.currencies;

    // Section color
    const sectionColor = catInfo?.color || '#3b82f6';

    return `<section class="pricing-page-shell">
      <div class="max-w-7xl mx-auto px-3 md:px-5">
        <div class="pricing-breadcrumb"><a href="#home"><i data-lucide="home"></i>الرئيسية</a><i data-lucide="chevron-left"></i><span>مؤشرات السوق</span></div>
        <header class="pricing-hero" style="--pricing-accent:${sectionColor}">
          <div class="pricing-hero-copy">
            <span class="pricing-eyebrow"><i data-lucide="activity"></i> متابعة السوق المحلي</span>
            <h2>أسعار اليوم</h2>
            <p>مؤشرات منظمة وواضحة لمتابعة الأسعار المتاحة في الدليل.</p>
            <div class="pricing-hero-meta"><span><i data-lucide="database"></i>${allPricingItems.length} مؤشر منشور</span><span><i data-lucide="clock-3"></i>${latestPricingDate ? `آخر تحديث ${latestPricingDate.toLocaleDateString('ar')}` : 'التحديثات تُدار من فريق الدليل'}</span></div>
          </div>
          <div class="pricing-hero-graphic" aria-hidden="true"><div class="pricing-graphic-orbit pricing-graphic-orbit-one"></div><div class="pricing-graphic-orbit pricing-graphic-orbit-two"></div><span><i data-lucide="bar-chart-3"></i></span><div class="pricing-graphic-bars"><i></i><i></i><i></i><i></i><i></i><i></i><i></i></div></div>
        </header>

        <div class="pricing-section-heading"><div><span>استكشف حسب النوع</span><h3>مؤشرات الأسعار</h3></div><p>${categories.length} فئات للمتابعة</p></div>
        <div class="pricing-category-tabs" role="tablist" aria-label="فئات الأسعار">
          ${categories.map(c => `
            <button onclick="App._pricingTab='${c.id}';App.render()"
              class="pricing-category-tab ${activeTab === c.id ? 'is-active' : ''}"
              style="--tab-accent:${c.color}" role="tab" aria-selected="${activeTab === c.id}">
              <span class="pricing-tab-icon"><i data-lucide="${c.icon}"></i></span><span class="pricing-tab-label">${c.name}</span>
              <small>${Pricing.getByCategorySync(c.id).length}</small>
            </button>
          `).join('')}
        </div>

        ${items.length ? `
        <div class="pricing-data-card">
          <div class="pricing-table-heading">
            <div class="flex items-center gap-2">
              <span class="pricing-heading-icon" style="--tab-accent:${sectionColor}"><i data-lucide="${catInfo?.icon || 'bar-chart-3'}"></i></span>
              <div><h3>${catInfo?.name || 'الأسعار'}</h3><span>${items.length} ${items.length === 1 ? 'سعر متاح' : 'أسعار متاحة'}</span></div>
            </div>
            <span class="pricing-update-stamp">
              <i data-lucide="clock-3"></i>
              ${items[0]?.lastUpdated?.toDate ? `آخر تحديث ${items[0].lastUpdated.toDate().toLocaleDateString('ar')}` : 'تحديثات الدليل'}
            </span>
          </div>

          <div class="overflow-x-auto pricing-table-wrap">
            <table class="pricing-table pricing-table-ledger w-full" aria-label="${App.h(catInfo?.name || 'الأسعار')}">
              <thead>
                <tr class="bg-gray-50/80">
                  <th class="text-[12px] font-bold text-gray-500 text-right px-4 py-2.5">${cols.col1}</th>
                  <th class="text-[12px] font-bold text-gray-500 text-center px-4 py-2.5">${cols.col2}</th>
                  <th class="text-[12px] font-bold text-gray-500 text-center px-4 py-2.5">${cols.col3}</th>
                </tr>
              </thead>
              <tbody class="divide-y divide-gray-50">
                ${items.map((item, i) => `
                  <tr class="pricing-ledger-row">
                    <td class="pricing-name-cell">
                      <div class="pricing-item-wrap">
                        ${getItemIcon(item)}
                        <div class="pricing-item-copy">
                          <div class="pricing-item-title">${App.h(item.name || item.currencyName || '')}${['currencies', 'crypto'].includes(activeTab) && getCurrencyCode(item) ? `<span class="pricing-item-code">${App.h(getCurrencyCode(item))}</span>` : ''}</div>
                          ${item.unit ? `<div class="pricing-item-unit">${App.h(item.unit)}</div>` : ''}
                        </div>
                      </div>
                    </td>
                    <td class="pricing-value-cell" data-label="${App.h(cols.col2)}">
                      <span class="pricing-mobile-label">${App.h(cols.col2)}</span>
                      <span class="pricing-value-main">${App.h(item.buyPrice || '-')}</span>
                    </td>
                    <td class="pricing-value-cell" data-label="${App.h(cols.col3)}">
                      <span class="pricing-mobile-label">${App.h(cols.col3)}</span>
                      <div class="pricing-value-group">
                        <span class="pricing-value-main">${App.h(item.sellPrice || '-')}</span>
                        ${priceChange(item)}
                      </div>
                    </td>
                  </tr>
                `).join('')}
              </tbody>
            </table>
          </div>
        </div>
        ` : `
        <!-- Empty State -->
        <div class="pricing-empty-state" style="--tab-accent:${sectionColor}">
          <div class="pricing-empty-art"><span class="pricing-empty-icon"><i data-lucide="${catInfo?.icon || 'bar-chart-3'}"></i></span><i data-lucide="sparkles" class="pricing-empty-spark"></i><span class="pricing-empty-line"></span></div>
          <div class="pricing-empty-copy"><span class="pricing-eyebrow pricing-eyebrow-light">${catInfo?.name || 'الأسعار'}</span><h3>لا توجد أسعار منشورة حالياً</h3><p>لم تُضف الإدارة بيانات لهذه الفئة بعد. ستظهر المؤشرات هنا عند توفرها، من دون عرض قيم تقديرية.</p><div class="pricing-empty-note"><i data-lucide="shield-check"></i><span>نعرض الأسعار المنشورة فقط حفاظاً على دقة المعلومات.</span></div>
          </div>
        </div>
        `}
        </div>
      </div>
    </section>`;
  },

  // ====== DETAIL PAGE (Offers/Jobs/Events) ======
  showItemDetail(id, type) {
    const store = type === 'offer' ? Offers : type === 'job' ? Jobs : Events;
    const typeName = type === 'offer' ? 'العرض' : type === 'job' ? 'الوظيفة' : 'الفعالية';
    const typeColor = type === 'offer' ? '#f97316' : type === 'job' ? '#3b82f6' : '#22c55e';
    const typeIcon = type === 'offer' ? 'tag' : type === 'job' ? 'briefcase' : 'calendar';
    const backLink = type === 'offer' ? '#offers' : type === 'job' ? '#jobs' : '#events';
    const subtitle = type === 'offer' ? 'الوكيل' : type === 'job' ? 'الشركة' : 'جهة التنظيم';
    const subtitleVal = type === 'offer' ? (store.getAllSync().find(i=>i.id===id)?.agentName) : type === 'job' ? (store.getAllSync().find(i=>i.id===id)?.companyName) : (store.getAllSync().find(i=>i.id===id)?.organizer);

    store.getById(id).then(item => {
      if (!item) { this.showToast('العنصر غير موجود', 'error'); location.hash = backLink; return; }
      const startDate = item.startDate?.toDate ? item.startDate.toDate().toLocaleDateString('ar') : '';
      const endDate = item.endDate?.toDate ? item.endDate.toDate().toLocaleDateString('ar') : '';
      const app = document.getElementById('app');
      app.innerHTML = `<div class="min-h-screen bg-gray-50">${this.renderHeader(Auth.currentUser)}
      <section class="py-4 md:py-8"><div class="max-w-4xl mx-auto px-3">
        <div class="flex items-center gap-2 text-xs text-gray-500 mb-3">
          <a href="#home" class="text-blue-600 hover:underline flex items-center gap-1"><i data-lucide="home" class="w-3 h-3"></i>الرئيسية</a>
          <i data-lucide="chevron-left" class="w-3 h-3"></i>
          <a href="${backLink}" class="text-blue-600 hover:underline">${typeName}</a>
        </div>
        <div class="bg-white rounded-xl overflow-hidden border border-gray-100">
          <div class="h-40 md:h-56 relative" style="background:linear-gradient(135deg, ${typeColor}20, ${typeColor}40)">
            ${(item.image || item.imageUrl) ? `<img src="${item.image || item.imageUrl}" alt="${App.h(item.title)}" class="w-full h-full object-cover">` : `<div class="flex items-center justify-center h-full"><i data-lucide="${typeIcon}" class="w-20 h-20" style="color:${typeColor};opacity:0.3"></i></div>`}
          </div>
          <div class="p-4 md:p-6">
            <h2 class="text-xl md:text-2xl font-bold text-gray-900 mb-2">${App.h(item.title || '')}</h2>
            ${subtitleVal ? `<p class="text-sm text-gray-500 mb-3 flex items-center gap-1"><i data-lucide="user" class="w-4 h-4"></i>${App.h(subtitle)}: <strong>${App.h(subtitleVal)}</strong></p>` : ''}
            ${item.description ? `<p class="text-gray-600 mb-4 text-sm leading-relaxed">${App.h(item.description)}</p>` : ''}
            <div class="grid grid-cols-2 sm:grid-cols-3 gap-2 mb-4">
              ${startDate ? `<div class="bg-gray-50 rounded-lg p-2 text-xs"><span class="text-gray-400">يبدأ:</span> <strong>${startDate}</strong></div>` : ''}
              ${endDate ? `<div class="bg-gray-50 rounded-lg p-2 text-xs"><span class="text-gray-400">ينتهي:</span> <strong>${endDate}</strong></div>` : ''}
              ${item.location ? `<div class="bg-gray-50 rounded-lg p-2 text-xs flex items-center gap-1"><i data-lucide="map-pin" class="w-3 h-3 text-gray-400"></i>${App.h(item.location)}</div>` : ''}
            </div>
            <div class="grid grid-cols-2 sm:grid-cols-3 gap-2 mb-4">
              ${item.phone ? `<a href="tel:${item.phone}" class="bg-green-500 text-white py-2.5 rounded-lg text-center font-semibold hover:bg-green-600 text-xs flex items-center justify-center gap-1.5"><i data-lucide="phone" class="w-4 h-4"></i>اتصال</a>` : ''}
              ${item.whatsapp ? `<a href="https://wa.me/${App._sanitizeWhatsApp(item.whatsapp)}" target="_blank" class="bg-green-600 text-white py-2.5 rounded-lg text-center font-semibold hover:bg-green-700 text-xs flex items-center justify-center gap-1.5"><i data-lucide="message-circle" class="w-4 h-4"></i>واتساب</a>` : ''}
              <button onclick="App.shareItem('${item.id}','${type}')" class="bg-blue-600 text-white py-2.5 rounded-lg text-center font-semibold hover:bg-blue-700 text-xs flex items-center justify-center gap-1.5"><i data-lucide="share-2" class="w-4 h-4"></i>مشاركة</button>
            </div>
            ${(item.facebook || item.instagram || item.telegram || item.website) ? `
            <div class="flex flex-wrap gap-2">
              ${item.facebook ? `<a href="${item.facebook}" target="_blank" class="w-9 h-9 rounded-lg bg-blue-50 text-blue-600 flex items-center justify-center hover:bg-blue-100"><svg class="w-5 h-5" fill="currentColor" viewBox="0 0 24 24"><path d="M24 12.073c0-6.627-5.373-12-12-12s-12 5.373-12 12c0 5.99 4.388 10.954 10.125 11.854v-8.385H7.078v-3.47h3.047V9.43c0-3.007 1.792-4.669 4.533-4.669 1.312 0 2.686.235 2.686.235v2.953H15.83c-1.491 0-1.956.925-1.956 1.874v2.25h3.328l-.532 3.47h-2.796v8.385C19.612 23.027 24 18.062 24 12.073z"/></svg></a>` : ''}
              ${item.instagram ? `<a href="${item.instagram}" target="_blank" class="w-9 h-9 rounded-lg bg-pink-50 text-pink-600 flex items-center justify-center hover:bg-pink-100"><svg class="w-5 h-5" fill="currentColor" viewBox="0 0 24 24"><path d="M12 2.163c3.204 0 3.584.012 4.85.07 3.252.148 4.771 1.691 4.919 4.919.058 1.265.069 1.645.069 4.849 0 3.205-.012 3.584-.069 4.849-.149 3.225-1.664 4.771-4.919 4.919-1.266.058-1.644.07-4.85.07-3.204 0-3.584-.012-4.849-.07-3.26-.149-4.771-1.699-4.919-4.92-.058-1.265-.07-1.644-.07-4.849 0-3.204.013-3.583.07-4.849.149-3.227 1.664-4.771 4.919-4.919 1.266-.057 1.645-.069 4.849-.069zM12 0C8.741 0 8.333.014 7.053.072 2.695.272.273 2.69.073 7.052.014 8.333 0 8.741 0 12c0 3.259.014 3.668.072 4.948.2 4.358 2.618 6.78 6.98 6.98C8.333 23.986 8.741 24 12 24c3.259 0 3.668-.014 4.948-.072 4.354-.2 6.782-2.618 6.979-6.98.059-1.28.073-1.689.073-4.948 0-3.259-.014-3.667-.072-4.947-.196-4.354-2.617-6.78-6.979-6.98C15.668.014 15.259 0 12 0zm0 5.838a6.162 6.162 0 100 12.324 6.162 6.162 0 000-12.324zM12 16a4 4 0 110-8 4 4 0 010 8zm6.406-11.845a1.44 1.44 0 100 2.881 1.44 1.44 0 000-2.881z"/></svg></a>` : ''}
              ${item.telegram ? `<a href="${item.telegram}" target="_blank" class="w-9 h-9 rounded-lg bg-sky-50 text-sky-600 flex items-center justify-center hover:bg-sky-100"><svg class="w-5 h-5" fill="currentColor" viewBox="0 0 24 24"><path d="M11.944 0A12 12 0 0 0 0 12a12 12 0 0 0 12 12 12 12 0 0 0 12-12A12 12 0 0 0 12 0a12 12 0 0 0-.056 0zm4.962 7.224c.1-.002.321.023.465.14a.506.506 0 0 1 .171.325c.016.093.036.306.02.472-.18 1.898-.96 6.504-1.36 8.627-.168.9-.499 1.201-.82 1.23-.696.065-1.225-.46-1.9-.902-1.056-.693-1.653-1.124-2.678-1.8-1.185-.78-.417-1.21.258-1.91.177-.184 3.247-2.977 3.307-3.23.007-.032.014-.15-.056-.212s-.174-.041-.249-.024c-.106.024-1.793 1.14-5.061 3.345-.479.33-.913.49-1.302.48-.428-.008-1.252-.241-1.865-.44-.752-.245-1.349-.374-1.297-.789.027-.216.325-.437.893-.663 3.498-1.524 5.83-2.529 6.998-3.014 3.332-1.386 4.025-1.627 4.476-1.635z"/></svg></a>` : ''}
              ${item.website ? `<a href="${item.website}" target="_blank" class="w-9 h-9 rounded-lg bg-green-50 text-green-600 flex items-center justify-center hover:bg-green-100"><i data-lucide="globe" class="w-5 h-5"></i></a>` : ''}
            </div>` : ''}
          </div>
        </div>
      </div></section>${this.renderFooter()}${this.renderBottomNav(Auth.currentUser)}</div>`;
      this.initIcons();
    }).catch(e => {
      console.error('Show item detail failed:', e.message);
      this.showToast('تعذر تحميل البيانات', 'error');
      location.hash = backLink;
    });
  },

  // Share base URL — set to Cloudflare Worker domain for OG previews
  // After deploying the worker, update this to: https://og-dalil-yemen.YOUR_SUBDOMAIN.workers.dev
  SHARE_BASE: location.origin,

  _buildShareUrl(type, id) {
    // Use clean path URL for social previews (OG proxy supports /type/id)
    return this.SHARE_BASE + '/' + type + '/' + id;
  },

  shareItem(id, type) {
    const store = type === 'offer' ? Offers : type === 'job' ? Jobs : Events;
    const item = store.getAllSync().find(i => i.id === id);
    if (!item) return;
    const shareUrl = this._buildShareUrl(type, id);
    const shareText = `${item.title} - الدليل اليمني التجاري`;
    if (navigator.share) {
      navigator.share({ title: item.title, text: shareText, url: shareUrl }).catch(() => {});
    } else {
      if (navigator.clipboard) {
        navigator.clipboard.writeText(shareUrl).then(() => this.showToast('تم نسخ الرابط', 'success', 2000));
      }
    }
  },

  renderFooter() {
    return `<footer class="hidden md:block bg-gray-900 text-gray-300 py-6 mt-8">
      <div class="max-w-7xl mx-auto px-3">
        <div class="grid grid-cols-1 md:grid-cols-4 gap-6">
          <div><div class="flex items-center gap-2 mb-2"><div class="w-7 h-7 bg-blue-600 rounded-lg flex items-center justify-center"><span class="text-white font-bold text-sm">د</span></div><span class="text-white font-bold text-sm">الدليل اليمني التجاري</span></div><p class="text-xs text-gray-400">الدليل الشامل للأعمال والأماكن في اليمن</p></div>
          <div><h5 class="text-white font-semibold mb-2 text-sm">روابط سريعة</h5><ul class="space-y-1 text-xs"><li><a href="#home" class="hover:text-white text-gray-400 flex items-center gap-1"><i data-lucide="home" class="w-3 h-3"></i>الرئيسية</a></li><li><a href="#search" class="hover:text-white text-gray-400 flex items-center gap-1"><i data-lucide="search" class="w-3 h-3"></i>البحث</a></li><li><a href="#offers" class="hover:text-white text-gray-400 flex items-center gap-1"><i data-lucide="tag" class="w-3 h-3"></i>العروض</a></li><li><a href="#jobs" class="hover:text-white text-gray-400 flex items-center gap-1"><i data-lucide="briefcase" class="w-3 h-3"></i>الوظائف</a></li><li><a href="#events" class="hover:text-white text-gray-400 flex items-center gap-1"><i data-lucide="calendar" class="w-3 h-3"></i>الفعاليات</a></li><li><a href="#pricing" class="hover:text-white text-gray-400 flex items-center gap-1"><i data-lucide="trending-up" class="w-3 h-3"></i>التسعيرات</a></li><li><a href="#add" class="hover:text-white text-gray-400 flex items-center gap-1"><i data-lucide="plus" class="w-3 h-3"></i>أضف مكانك</a></li></ul></div>
          <div><h5 class="text-white font-semibold mb-2 text-sm">معلومات</h5><ul class="space-y-1 text-xs"><li><a href="about.html" class="hover:text-white text-gray-400 flex items-center gap-1"><i data-lucide="info" class="w-3 h-3"></i>من نحن</a></li><li><a href="privacy.html" class="hover:text-white text-gray-400 flex items-center gap-1"><i data-lucide="shield" class="w-3 h-3"></i>سياسة الخصوصية</a></li>${Auth.currentUser&&Auth.currentUser.role==='admin'?'<li><a href="admin.html" class="hover:text-white text-gray-400 flex items-center gap-1"><i data-lucide="settings" class="w-3 h-3"></i>لوحة التحكم</a></li>':''}</ul></div>
          <div><h5 class="text-white font-semibold mb-2 text-sm">تواصل معنا</h5><a href="https://wa.me/967777492635" target="_blank" class="text-xs text-gray-400 flex items-center gap-1 hover:text-green-400 transition-colors"><svg class="w-3 h-3" fill="currentColor" viewBox="0 0 24 24"><path d="M17.472 14.382c-.297-.149-1.758-.867-2.03-.967-.273-.099-.471-.148-.67.15-.197.297-.767.966-.94 1.164-.173.199-.347.223-.644.075-.297-.15-1.255-.463-2.39-1.475-.883-.788-1.48-1.761-1.653-2.059-.173-.297-.018-.458.13-.606.134-.133.298-.347.446-.52.149-.174.198-.298.298-.497.099-.198.05-.371-.025-.52-.075-.149-.669-1.612-.916-2.207-.242-.579-.487-.5-.669-.51-.173-.008-.371-.01-.57-.01-.198 0-.52.074-.792.372-.272.297-1.04 1.016-1.04 2.479 0 1.462 1.065 2.875 1.213 3.074.149.198 2.096 3.2 5.077 4.487.709.306 1.262.489 1.694.625.712.227 1.36.195 1.871.118.571-.085 1.758-.719 2.006-1.413.248-.694.248-1.289.173-1.413-.074-.124-.272-.198-.57-.347m-5.421 7.403h-.004a9.87 9.87 0 01-5.031-1.378l-.361-.214-3.741.982.998-3.648-.235-.374a9.86 9.86 0 01-1.51-5.26c.001-5.45 4.436-9.884 9.888-9.884 2.64 0 5.122 1.03 6.988 2.898a9.825 9.825 0 012.893 6.994c-.003 5.45-4.437 9.884-9.885 9.884m8.413-18.297A11.815 11.815 0 0012.05 0C5.495 0 .16 5.335.157 11.892c0 2.096.547 4.142 1.588 5.945L.057 24l6.305-1.654a11.882 11.882 0 005.683 1.448h.005c6.554 0 11.89-5.335 11.893-11.893a11.821 11.821 0 00-3.48-8.413z"/></svg>واتساب: 777492635</a><p class="text-xs text-gray-400 flex items-center gap-1 mt-1"><i data-lucide="mail" class="w-3 h-3"></i>info@yemendirectory.net</p><p class="text-xs text-gray-400 flex items-center gap-1 mt-1"><i data-lucide="globe" class="w-3 h-3"></i>الدليل اليمني التجاري</p></div>
        </div>
        <div class="border-t border-gray-800 mt-4 pt-4 flex flex-col md:flex-row items-center justify-between gap-2 text-xs text-gray-500">
          <span>© ${new Date().getFullYear()} الدليل اليمني التجاري. جميع الحقوق محفوظة.</span>
          <div class="flex gap-3"><a href="privacy.html" class="hover:text-white">سياسة الخصوصية</a><a href="about.html" class="hover:text-white">من نحن</a></div>
        </div>
      </div>
    </footer>`;
  },

  // ====== NOTIFICATIONS PAGE ======
  render_notifications() {
    if (!Auth.currentUser) return this.render_login();
    const unreadCount = Auth.getUnreadCount();
    return `<section class="py-6 md:py-8"><div class="max-w-2xl mx-auto px-3">
      <div class="flex items-center gap-2 text-xs text-gray-500 mb-4">
        <a href="#home" class="text-blue-600 hover:underline flex items-center gap-1"><i data-lucide="home" class="w-3 h-3"></i>الرئيسية</a>
        <i data-lucide="chevron-left" class="w-3 h-3"></i>
        <span class="text-gray-700 font-medium">الإشعارات</span>
      </div>
      <div class="flex items-center justify-between mb-4">
        <h2 class="text-xl font-bold text-gray-900 flex items-center gap-2"><i data-lucide="bell" class="w-6 h-6 text-yellow-500"></i>الإشعارات${unreadCount > 0 ? ` <span class="text-sm font-normal text-gray-400">(${unreadCount} غير مقروء)</span>` : ''}</h2>
        ${unreadCount > 0 ? `<button onclick="App._markAllRead()" class="text-xs text-blue-600 hover:text-blue-700 font-medium flex items-center gap-1"><i data-lucide="check-check" class="w-3.5 h-3.5"></i>تحديد الكل كمقروء</button>` : ''}
      </div>
      <div id="notifsList" class="space-y-2">
        <div class="text-center py-8 text-gray-400"><div class="w-8 h-8 border-2 border-gray-300 border-t-blue-600 rounded-full animate-spin mx-auto mb-2"></div>جاري التحميل...</div>
      </div>
    </div></section>`;
  },

  // ====== MY ADS PAGE ======
  render_myads() {
    if (!Auth.currentUser) return this.render_login();
    const my = Data.getPlacesSync().filter(p => p.owner === Auth.currentUser.id);
    return `<section class="py-6 md:py-8"><div class="max-w-7xl mx-auto px-3">
      <div class="flex items-center justify-between mb-4">
        <h3 class="text-lg font-bold flex items-center gap-2"><i data-lucide="megaphone" class="w-5 h-5 text-purple-600"></i>إعلاناتي (${my.length})</h3>
        <a href="#add" class="bg-blue-600 text-white px-3 py-1.5 rounded-lg font-semibold text-xs flex items-center gap-1"><i data-lucide="plus" class="w-3.5 h-3.5"></i>إضافة</a>
      </div>
      ${my.length ? `<div class="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-3">${my.map(p => {
        const cat = Data.categories.find(c => c.id === p.category);
        const city = Data.cities.find(c => c.id === p.city);
        const statusColors = { pending: 'bg-yellow-50 text-yellow-700 border-yellow-200', approved: 'bg-green-50 text-green-700 border-green-200', rejected: 'bg-red-50 text-red-700 border-red-200' };
        const statusLabels = { pending: '⏳ قيد المراجعة', approved: '✅ معتمد', rejected: '❌ مرفوض' };
        const status = p.status || 'approved';
        const imageUrl = this.getPlaceImageUrls(p)[0] || '';
        return `<div class="bg-white rounded-xl overflow-hidden border border-gray-100 hover:shadow-md transition-all">
          <div class="h-24 relative" style="background:linear-gradient(135deg, ${cat?.color || '#3b82f6'}20, ${cat?.color || '#3b82f6'}40)">
            <div data-place-image-fallback class="absolute inset-0 flex items-center justify-center text-gray-400"><i data-lucide="image-off" class="w-8 h-8"></i></div>
            ${imageUrl ? `<img src="${App.h(this._cloudinaryJpegFallback(imageUrl) || imageUrl)}" data-original-src="${App.h(imageUrl)}" alt="${App.h(p.name)}" class="absolute inset-0 w-full h-full object-cover" loading="lazy" onerror="App.handlePlaceCardImageError(this)">` : ''}
            <span class="absolute top-2 right-2 z-10 text-[11px] px-2 py-0.5 rounded-full border ${statusColors[status]}">${statusLabels[status]}</span>
          </div>
          <div class="p-3">
            <h4 class="font-bold text-sm text-gray-900 mb-1">${App.h(p.name)}</h4>
            <div class="flex items-center gap-2 text-xs text-gray-500 mb-2">
              ${cat ? `<span>${App.h(cat.name)}</span>` : ''}
              ${city ? `<span>• ${App.h(city.name)}</span>` : ''}
            </div>
            <div class="flex items-center gap-2 text-[11px] text-gray-400">
              <span class="flex items-center gap-0.5"><i data-lucide="eye" class="w-3 h-3"></i>${p.views || 0}</span>
              <span class="flex items-center gap-0.5"><i data-lucide="star" class="w-3 h-3"></i>${p.rating || 0}</span>
              <span class="flex items-center gap-0.5"><i data-lucide="message-circle" class="w-3 h-3"></i>${p.reviews || 0}</span>
            </div>
            ${p.adminNote ? `<p class="text-xs text-gray-500 mt-2 p-2 bg-gray-50 rounded">📝 ${App.h(p.adminNote)}</p>` : ''}
            <div class="flex gap-2 mt-3">
              <a href="#place/${p.id}" class="flex-1 bg-blue-50 text-blue-600 py-2 rounded-lg text-center text-xs font-medium hover:bg-blue-100">عرض</a>
              <button onclick="App.sharePlace('${p.id}')" class="flex-1 bg-gray-50 text-gray-600 py-2 rounded-lg text-center text-xs font-medium hover:bg-gray-100">مشاركة</button>
            </div>
          </div>
        </div>`;
      }).join('')}</div>` : '<div class="text-center py-12 text-gray-400"><i data-lucide="megaphone" class="w-16 h-16 mx-auto mb-3 text-gray-300"></i><br>لم تنشر أي إعلان بعد<br><a href="#add" class="text-blue-600 font-medium">أضف أول إعلان</a></div>'}
    </div></section>`;
  },

  // ====== ACTIONS ======
  doSearch(inputId) {
    const activeInput = inputId ? document.getElementById(inputId) : null;
    const input = activeInput || document.getElementById('searchInput') || document.getElementById('heroSearch') || document.getElementById('headerSearch') || document.getElementById('mobileSearchInput');
    this.searchQuery = input ? input.value : '';
    this.selectedCategory = document.getElementById('searchCat')?.value || null;
    this.selectedCity = document.getElementById('searchCity')?.value || null;
    this.selectedSubCategory = null;
    this.hideSuggestions();
    this.currentView = 'search';
    this.render();
  },

  // معالج إدخال البحث (بحث فوري)
  onSearchInput(value, inputId) {
    const suggestions = Data.quickSearch(value);
    const suggestionBoxIds = {
      heroSearch: 'searchSuggestions',
      headerSearch: 'headerSearchSuggestions',
      mobileSearchInput: 'mobileSearchSuggestions',
      searchInput: 'searchSuggestions'
    };
    const box = document.getElementById(suggestionBoxIds[inputId] || 'searchSuggestions');
    const boxes = box ? [box] : [];

    boxes.forEach(box => {
      if (!value || value.trim().length < 2 || suggestions.length === 0) {
        box.classList.add('hidden');
        box.innerHTML = '';
        return;
      }

      box.classList.remove('hidden');
      box.innerHTML = suggestions.map(s => `
        <button onclick="App.selectSuggestion('${s.type}', '${s.id}', '${s.catId || ''}')" class="suggestion-item">
          <div class="suggestion-icon">
            <i data-lucide="${s.icon}"></i>
          </div>
          <div class="suggestion-text">
            <div class="suggestion-title">${s.name}</div>
            <div class="suggestion-subtitle">${s.subtitle}</div>
          </div>
          <div class="suggestion-arrow">
            <i data-lucide="arrow-left"></i>
          </div>
        </button>
      `).join('');
      this.initIcons();
    });
  },

  // اختيار اقتراح
  selectSuggestion(type, id, catId) {
    this.hideSuggestions();
    if (type === 'place') {
      location.hash = 'place/' + id;
    } else if (type === 'category') {
      location.hash = 'category/' + id;
    } else if (type === 'subcategory') {
      location.hash = 'subcategory/' + catId + '/' + id;
    } else if (type === 'city') {
      this.selectedCity = id;
      this.currentView = 'search';
      this.render();
    }
  },

  // إخفاء الاقتراحات
  hideSuggestions() {
    document.querySelectorAll('.search-suggestions').forEach(el => {
      el.classList.add('hidden');
      el.innerHTML = '';
    });
  },
  async doLogin() {
    const err = document.getElementById('loginError');
    try {
      this._beginAuthNavigation();
      await Auth.login(document.getElementById('loginEmail').value, document.getElementById('loginPassword').value);
      err.classList.add('hidden');
      this._navigateHomeAfterAuth();
    } catch (e) {
      this._cancelAuthNavigation();
      err.querySelector('span').textContent = ErrorTracker.getInlineMessage(e);
      err.classList.remove('hidden');
      this.initIcons();
    }
  },
  async doResetPassword() {
    const email = document.getElementById('loginEmail').value.trim();
    const err = document.getElementById('loginError');
    const success = document.getElementById('resetSuccess');
    if (!email) {
      err.querySelector('span').textContent = 'أدخل بريدك الإلكتروني أولاً';
      err.classList.remove('hidden');
      if (success) success.classList.add('hidden');
      this.initIcons();
      return;
    }
    try {
      await Auth.resetPassword(email);
      err.classList.add('hidden');
      if (success) {
        success.querySelector('span').textContent = 'تم إرسال رابط إعادة تعيين كلمة المرور إلى بريدك الإلكتروني';
        success.classList.remove('hidden');
      }
      this.initIcons();
    } catch (e) {
      err.querySelector('span').textContent = ErrorTracker.getInlineMessage(e);
      err.classList.remove('hidden');
      if (success) success.classList.add('hidden');
      this.initIcons();
    }
  },
  async doSignup() {
    const err = document.getElementById('signupError');
    const n = document.getElementById('signupName').value, e = document.getElementById('signupEmail').value, phoneInput = document.getElementById('signupPhone').value.trim(), p = phoneInput === '77' ? '' : phoneInput, pw = document.getElementById('signupPassword').value;
    if (!n||!e||!pw) { err.querySelector('span').textContent = 'يرجى ملء الحقول المطلوبة'; err.classList.remove('hidden'); this.initIcons(); return; }
    if (pw.length < 6) { err.querySelector('span').textContent = 'كلمة المرور 6 أحرف على الأقل'; err.classList.remove('hidden'); this.initIcons(); return; }
    try {
      this._beginAuthNavigation();
      await Auth.signup(n, e, pw, p);
      err.classList.add('hidden');
      this._navigateHomeAfterAuth();
    } catch (x) {
      this._cancelAuthNavigation();
      err.querySelector('span').textContent = ErrorTracker.getInlineMessage(x);
      err.classList.remove('hidden');
      this.initIcons();
    }
  },
  async doGoogleLogin() {
    if (this._googleLoginInProgress) return;
    if (Auth.currentUser) {
      this._navigateHomeAfterAuth();
      return;
    }

    const btn = document.getElementById('googleLoginBtn') || document.getElementById('googleSignupBtn');
    this._googleLoginInProgress = true;
    if (btn) {
      btn.disabled = true;
      btn.dataset.originalHtml = btn.innerHTML;
      btn.dataset.googleAuthLoading = 'true';
      btn.setAttribute('aria-busy', 'true');
      btn.innerHTML = '<svg class="w-4 h-4 animate-spin" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2"><circle cx="12" cy="12" r="10" stroke-opacity="0.25"/><path d="M12 2a10 10 0 0 1 10 10" stroke-opacity="1"/></svg> جاري تسجيل الدخول...';
      btn.style.opacity = '0.7';
      btn.style.pointerEvents = 'none';
    }
    let redirecting = false;
    try {
      this._beginAuthNavigation();
      const result = await Auth.loginWithGoogle();
      if (result && result.redirecting) { redirecting = true; return; }
      this._navigateHomeAfterAuth();
    } catch (e) {
      this._cancelAuthNavigation();
      const msg = ErrorTracker.getInlineMessage(e);
      if (msg && !msg.includes('تم إغلاق')) {
        const errEl = document.getElementById('loginError') || document.getElementById('signupError');
        if (errEl) {
          const message = errEl.querySelector('span');
          if (message) message.textContent = msg;
          else errEl.textContent = msg;
          errEl.classList.remove('hidden');
        } else {
          App.showToast(msg, 'error');
        }
      }
    } finally {
      if (!redirecting) this._restoreGoogleAuthButtons();
    }
  },
  // ====== IMAGE GALLERY ======
  _galleryImages: [],
  _galleryIndex: 0,
  _galleryBlobUrls: Object.create(null),
  _galleryRequestSequence: 0,
  getPlaceImageUrls(place) {
    const values = Array.isArray(place?.images) ? [...place.images] : [];
    if (place?.image && !values.includes(place.image)) values.push(place.image);
    return [...new Set(values.map(value => typeof value === 'string' ? value.trim() : '')
      .filter(value => value.length > 0))];
  },
  _cloudinaryJpegFallback(url) {
    if (typeof url !== 'string' || !url.startsWith('https://res.cloudinary.com/')) return null;
    const marker = '/image/upload/';
    const markerIndex = url.indexOf(marker);
    if (markerIndex < 0) return null;
    const path = url.slice(markerIndex + marker.length);
    const segments = path.split('/');
    const transformIndex = segments.findIndex(segment => /^(?:f_|q_|c_|w_|h_|e_|fl_|ar_|dpr_|bo_|b_)/.test(segment));
    if (transformIndex < 0) {
      segments.unshift('f_jpg,q_auto');
    } else if (/(?:^|,)f_(?:auto|webp|avif|png|jpeg|jpg)(?:,|$)/.test(segments[transformIndex])) {
      segments[transformIndex] = segments[transformIndex]
        .replace(/(^|,)f_(?:auto|webp|avif|png|jpeg|jpg)(?=,|$)/, '$1f_jpg');
    } else {
      segments[transformIndex] += ',f_jpg';
    }
    return url.slice(0, markerIndex + marker.length) + segments.join('/');
  },
  handlePlaceCardImageError(img) {
    if (!img || !img.isConnected) return;
    const source = img.dataset.originalSrc || img.currentSrc || img.src;
    const jpegSource = this._cloudinaryJpegFallback(source);
    const currentSource = img.currentSrc || img.src;
    if (jpegSource && currentSource !== jpegSource && img.dataset.jpegFallbackTried !== 'true') {
      img.dataset.jpegFallbackTried = 'true';
      img.src = jpegSource;
      return;
    }
    img.style.display = 'none';
    const fallback = img.parentElement?.querySelector('[data-place-image-fallback]');
    if (fallback) fallback.classList.remove('hidden');
    console.warn('تعذر تحميل صورة النشاط في البطاقة:', source);
  },
  initGallery(images) {
    Object.values(this._galleryBlobUrls || {}).forEach(url => URL.revokeObjectURL(url));
    this._galleryBlobUrls = Object.create(null);
    this._galleryImages = images || [];
    this._galleryIndex = 0;
    this._galleryRequestSequence += 1;
    const img = document.getElementById('placeGalleryImg');
    if (img) {
      img.dataset.galleryIndex = '0';
      img.dataset.galleryRequest = String(this._galleryRequestSequence);
      img.dataset.galleryRecoveryAttempted = 'false';
    }
    const gallery = document.getElementById('placeGallery');
    if (gallery && !gallery.dataset.swipeBound) {
      gallery.dataset.swipeBound = 'true';
      let startX = 0;
      let startY = 0;
      gallery.addEventListener('pointerdown', event => {
        if (event.target.closest('button') || event.pointerType === 'mouse') return;
        startX = event.clientX;
        startY = event.clientY;
      }, { passive: true });
      gallery.addEventListener('pointerup', event => {
        if (event.target.closest('button') || event.pointerType === 'mouse' || !this._galleryImages.length) return;
        const dx = event.clientX - startX;
        const dy = event.clientY - startY;
        if (Math.abs(dx) < 48 || Math.abs(dx) < Math.abs(dy) * 1.2) return;
        this._gallerySwipeConsumed = true;
        setTimeout(() => { this._gallerySwipeConsumed = false; }, 350);
        if (dx < 0) this.galleryNext(); else this.galleryPrev();
      }, { passive: true });
    }
  },
  _gallerySwipeConsumed: false,
  _galleryModalZoom: 1,
  _galleryModalPan: { x: 0, y: 0 },
  openGalleryViewer() {
    if (!this._galleryImages.length || this._gallerySwipeConsumed) return;
    this.closeGalleryViewer();
    this._galleryModalZoom = 1;
    this._galleryModalPan = { x: 0, y: 0 };
    const viewer = document.createElement('div');
    viewer.id = 'placeGalleryViewer';
    viewer.className = 'place-gallery-viewer';
    viewer.setAttribute('role', 'dialog');
    viewer.setAttribute('aria-modal', 'true');
    viewer.setAttribute('aria-label', 'عرض صور النشاط');
    viewer.innerHTML = `<div class="gallery-viewer-backdrop" onclick="App.closeGalleryViewer()"></div>
      <div class="gallery-viewer-content" tabindex="-1">
        <button type="button" class="gallery-viewer-close" onclick="App.closeGalleryViewer()" aria-label="إغلاق"><i data-lucide="x"></i></button>
        ${this._galleryImages.length > 1 ? `<button type="button" class="gallery-viewer-nav gallery-viewer-prev" onclick="App.galleryPrev()" aria-label="الصورة السابقة"><i data-lucide="chevron-right"></i></button><button type="button" class="gallery-viewer-nav gallery-viewer-next" onclick="App.galleryNext()" aria-label="الصورة التالية"><i data-lucide="chevron-left"></i></button>` : ''}
        <div class="gallery-viewer-stage"><img id="galleryViewerImg" src="${this.h(this._galleryImages[this._galleryIndex])}" alt="صورة النشاط" draggable="false"></div>
        <div class="gallery-viewer-toolbar"><button type="button" onclick="App.galleryZoom(-0.25)" aria-label="تصغير الصورة"><i data-lucide="minus"></i></button><span id="galleryViewerZoom" aria-live="polite">100%</span><button type="button" onclick="App.galleryZoom(0.25)" aria-label="تكبير الصورة"><i data-lucide="plus"></i></button>${this._galleryImages.length > 1 ? `<span class="gallery-viewer-counter" id="galleryViewerCounter">${this._galleryIndex + 1} / ${this._galleryImages.length}</span>` : ''}</div>
      </div>`;
    document.body.appendChild(viewer);
    this.initIcons(viewer);
    const keyHandler = event => {
      if (!document.getElementById('placeGalleryViewer')) return;
      if (event.key === 'Escape') this.closeGalleryViewer();
      else if (event.key === 'ArrowRight') this.galleryNext();
      else if (event.key === 'ArrowLeft') this.galleryPrev();
      else if (event.key === '+' || event.key === '=') this.galleryZoom(0.25);
      else if (event.key === '-') this.galleryZoom(-0.25);
    };
    this._galleryViewerKeyHandler = keyHandler;
    document.addEventListener('keydown', keyHandler);
    document.body.classList.add('gallery-viewer-open');
    viewer.querySelector('.gallery-viewer-close')?.focus();
  },
  closeGalleryViewer() {
    document.getElementById('placeGalleryViewer')?.remove();
    if (this._galleryViewerKeyHandler) document.removeEventListener('keydown', this._galleryViewerKeyHandler);
    this._galleryViewerKeyHandler = null;
    document.body.classList.remove('gallery-viewer-open');
  },
  galleryZoom(delta) {
    const img = document.getElementById('galleryViewerImg');
    if (!img) return;
    this._galleryModalZoom = Math.max(1, Math.min(4, this._galleryModalZoom + delta));
    if (this._galleryModalZoom === 1) this._galleryModalPan = { x: 0, y: 0 };
    img.style.transform = `translate(${this._galleryModalPan.x}px, ${this._galleryModalPan.y}px) scale(${this._galleryModalZoom})`;
    const label = document.getElementById('galleryViewerZoom');
    if (label) label.textContent = `${Math.round(this._galleryModalZoom * 100)}%`;
  },
  async handlePlaceGalleryImageError(img) {
    if (!img || !img.isConnected) return;
    const index = Number(img.dataset.galleryIndex || this._galleryIndex || 0);
    const request = img.dataset.galleryRequest;
    const showFallback = () => {
      if (!img.isConnected || img.dataset.galleryRequest !== request) return;
      img.style.display = 'none';
      const fallback = document.getElementById('placeGalleryFallback');
      if (fallback) {
        fallback.classList.remove('hidden');
        fallback.classList.add('flex');
      }
      console.warn('تعذر تحميل صورة النشاط بعد تجربة المصدر والبديل بصيغة JPEG.');
    };
    if (img.dataset.galleryRecoveryAttempted === 'true') {
      showFallback();
      return;
    }
    img.dataset.galleryRecoveryAttempted = 'true';
    const source = this._galleryImages[index];
    if (!source) {
      showFallback();
      return;
    }
    const jpegSource = this._cloudinaryJpegFallback(source);
    const candidates = [...new Set([jpegSource, source].filter(Boolean))];
    for (const candidate of candidates) {
      const controller = typeof AbortController !== 'undefined' ? new AbortController() : null;
      const timeout = setTimeout(() => controller?.abort(), 12000);
      try {
        const response = await fetch(candidate, {
          mode: 'cors',
          credentials: 'omit',
          ...(controller ? { signal: controller.signal } : {})
        });
        if (!response.ok) throw new Error(`HTTP ${response.status}`);
        const blob = await response.blob();
        const contentType = (response.headers.get('content-type') || blob.type || '').toLowerCase();
        if (!contentType.startsWith('image/') || !blob.size) throw new Error('استجابة الصورة غير صالحة');
        if (!img.isConnected || img.dataset.galleryRequest !== request || index !== this._galleryIndex) return;
        const objectUrl = URL.createObjectURL(blob);
        if (this._galleryBlobUrls[index]) URL.revokeObjectURL(this._galleryBlobUrls[index]);
        this._galleryBlobUrls[index] = objectUrl;
        img.style.display = 'block';
        img.src = objectUrl;
        return;
      } catch (error) {
        console.warn('تعذرت استعادة صورة النشاط من Cloudinary:', error.message);
      } finally {
        clearTimeout(timeout);
      }
    }
    showFallback();
  },
  galleryGoTo(index) {
    if (!this._galleryImages.length) return;
    if (!Number.isInteger(index) || index < 0 || index >= this._galleryImages.length) return;
    const previousBlob = this._galleryBlobUrls[this._galleryIndex];
    if (previousBlob) {
      URL.revokeObjectURL(previousBlob);
      delete this._galleryBlobUrls[this._galleryIndex];
    }
    this._galleryIndex = index;
    this._galleryRequestSequence += 1;
    const img = document.getElementById('placeGalleryImg');
    const counter = document.getElementById('galleryCounter');
    if (img) {
      img.dataset.galleryIndex = String(index);
      img.dataset.galleryRequest = String(this._galleryRequestSequence);
      img.dataset.galleryRecoveryAttempted = 'false';
      img.style.display = 'block';
      img.src = this._cloudinaryJpegFallback(this._galleryImages[index]) || this._galleryImages[index];
    }
    const fallback = document.getElementById('placeGalleryFallback');
    if (fallback) {
      fallback.classList.add('hidden');
      fallback.classList.remove('flex');
    }
    if (counter) counter.textContent = index + 1;
    document.querySelectorAll('[data-gallery-dot]').forEach((dot, i) => {
      dot.className = `w-2 h-2 rounded-full ${i === index ? 'bg-white' : 'bg-white/50'}`;
      dot.setAttribute('aria-current', i === index ? 'true' : 'false');
    });
    const viewerImg = document.getElementById('galleryViewerImg');
    if (viewerImg) {
      this._galleryModalZoom = 1;
      this._galleryModalPan = { x: 0, y: 0 };
      viewerImg.src = this._cloudinaryJpegFallback(this._galleryImages[index]) || this._galleryImages[index];
      viewerImg.style.transform = 'none';
      const viewerCounter = document.getElementById('galleryViewerCounter');
      const zoomLabel = document.getElementById('galleryViewerZoom');
      if (viewerCounter) viewerCounter.textContent = `${index + 1} / ${this._galleryImages.length}`;
      if (zoomLabel) zoomLabel.textContent = '100%';
    }
  },
  galleryNext() { if (!this._galleryImages.length) return; this.galleryGoTo((this._galleryIndex + 1) % this._galleryImages.length); },
  galleryPrev() { if (!this._galleryImages.length) return; this.galleryGoTo((this._galleryIndex - 1 + this._galleryImages.length) % this._galleryImages.length); },

  // ====== TOAST NOTIFICATION SYSTEM ======
  showToast(message, type = 'success', duration = 3000) {
    document.querySelectorAll('.app-toast').forEach(t => t.remove());
    const colors = { success: { bg: 'bg-green-600', icon: 'check-circle', iconColor: 'text-green-200' }, error: { bg: 'bg-red-600', icon: 'alert-circle', iconColor: 'text-red-200' }, info: { bg: 'bg-blue-600', icon: 'info', iconColor: 'text-blue-200' }, warning: { bg: 'bg-yellow-600', icon: 'alert-triangle', iconColor: 'text-yellow-200' } };
    const config = colors[type] || colors.success;
    const toast = document.createElement('div');
    toast.className = 'app-toast fixed bottom-6 left-1/2 -translate-x-1/2 z-[9999] shadow-2xl';
    toast.style.cssText = 'animation: toastSlideUp 0.3s ease-out;';
    toast.innerHTML = `<div class="${config.bg} text-white px-5 py-3 rounded-2xl flex items-center gap-3 min-w-[280px] max-w-[90vw]" style="font-family:var(--font-arabic);box-shadow:0 20px 60px rgba(0,0,0,0.3);"><i data-lucide="${config.icon}" class="w-5 h-5 ${config.iconColor} shrink-0"></i><span class="text-sm font-medium flex-1">${message}</span><button onclick="this.closest('.app-toast').remove()" class="shrink-0 opacity-70 hover:opacity-100"><i data-lucide="x" class="w-4 h-4"></i></button></div>`;
    if (!document.getElementById('toast-styles')) {
      const style = document.createElement('style');
      style.id = 'toast-styles';
      style.textContent = '@keyframes toastSlideUp{from{opacity:0;transform:translate(-50%,20px)}to{opacity:1;transform:translate(-50%,0)}}';
      document.head.appendChild(style);
    }
    document.body.appendChild(toast);
    try { lucide.createIcons({ nodes: [toast] }); } catch(e) {}
    setTimeout(() => { toast.style.opacity = '0'; setTimeout(() => toast.remove(), 300); }, duration);
  },

  // ====== MAP INITIALIZATION ======
  placeMap: null,
  placeMarker: null,
  _mapInitTimeout: null,
  _leafletRetryTimeout: null,
  _detailMap: null,
  _detailMapInitTimeout: null,
  _editMap: null,
  _editMapInitTimeout: null,

  _parseMapCoordinates(lat, lng) {
    if (lat === null || lat === undefined || lng === null || lng === undefined || String(lat).trim() === '' || String(lng).trim() === '') return null;
    const latitude = Number(lat);
    const longitude = Number(lng);
    if (!Number.isFinite(latitude) || !Number.isFinite(longitude) || latitude < -90 || latitude > 90 || longitude < -180 || longitude > 180) return null;
    return [latitude, longitude];
  },

  _writeMapCoordinates(lat, lng, latInputId, lngInputId) {
    const coordinates = this._parseMapCoordinates(lat, lng);
    if (!coordinates) return null;
    const latInput = document.getElementById(latInputId);
    const lngInput = document.getElementById(lngInputId);
    if (latInput) latInput.value = coordinates[0].toFixed(6);
    if (lngInput) lngInput.value = coordinates[1].toFixed(6);
    return coordinates;
  },

  _createInteractiveMap(containerId, center, zoom) {
    const map = L.map(containerId, { zoomControl: true, scrollWheelZoom: true, attributionControl: true, keyboard: true });
    map.setView(center, zoom);
    map._dalilTileSources = [
      'https://tile.openstreetmap.org/{z}/{x}/{y}.png',
      'https://tile.openstreetmap.de/{z}/{x}/{y}.png'
    ];
    map._dalilTileSourceIndex = 0;
    map._dalilTileLayer = L.tileLayer(map._dalilTileSources[0], {
      maxZoom: 19,
      keepBuffer: 1,
      updateWhenIdle: true,
      attribution: '&copy; <a href="https://www.openstreetmap.org/copyright" target="_blank" rel="noopener noreferrer">OpenStreetMap contributors</a>'
    }).addTo(map);
    return map;
  },

  _destroyMapProperty(property) {
    const map = this[property];
    if (!map) return;
    if (map._dalilTileWatchdog) clearTimeout(map._dalilTileWatchdog);
    if (map._dalilTileLayer && map._dalilTileSuccessHandler) map._dalilTileLayer.off('tileload', map._dalilTileSuccessHandler);
    if (map._dalilTileLayer && map._dalilTileErrorHandler) map._dalilTileLayer.off('tileerror', map._dalilTileErrorHandler);
    try { map.off(); map.remove(); } catch (e) { console.warn('Map cleanup failed:', e); }
    this[property] = null;
  },

  _watchMapTiles(map, statusElementId, mapProperty) {
    const layer = map?._dalilTileLayer;
    if (!layer) return;
    map._dalilStatusElementId = statusElementId;
    if (map._dalilTileWatchdog) clearTimeout(map._dalilTileWatchdog);
    if (map._dalilTileSuccessHandler) layer.off('tileload', map._dalilTileSuccessHandler);
    if (map._dalilTileErrorHandler) layer.off('tileerror', map._dalilTileErrorHandler);
    map._dalilMapTilesLoaded = false;
    map._dalilTileSuccessHandler = () => {
      map._dalilMapTilesLoaded = true;
      if (map._dalilTileWatchdog) { clearTimeout(map._dalilTileWatchdog); map._dalilTileWatchdog = null; }
      const status = document.getElementById(statusElementId);
      if (status) { status.style.display = 'none'; status.style.pointerEvents = 'none'; }
    };
    map._dalilTileErrorHandler = () => { map._dalilTileErrors = (map._dalilTileErrors || 0) + 1; };
    layer.once('tileload', map._dalilTileSuccessHandler);
    layer.on('tileerror', map._dalilTileErrorHandler);
    map._dalilTileWatchdog = setTimeout(() => {
      if (map._dalilMapTilesLoaded || !map._container?.isConnected) return;
      if (map._dalilTileSourceIndex < map._dalilTileSources.length - 1) {
        map._dalilTileSourceIndex += 1;
        map._dalilTileErrors = 0;
        layer.setUrl(map._dalilTileSources[map._dalilTileSourceIndex]);
        this._watchMapTiles(map, statusElementId, mapProperty);
        return;
      }
      const status = document.getElementById(statusElementId);
      if (!status) return;
      status.style.display = 'flex';
      status.style.pointerEvents = 'auto';
      status.innerHTML = `<div style="max-width:260px;text-align:center;padding:14px;color:#475569;font-size:12px;background:rgba(255,255,255,.96);border-radius:12px;box-shadow:0 2px 12px #0002;"><p style="margin:0 0 8px;">تعذر الوصول إلى خوادم الخرائط. تحقق من اتصال الإنترنت أو جرّب مجدداً.</p><button type="button" onclick="App.retryMapTiles('${mapProperty}')" style="padding:7px 12px;border-radius:8px;background:#2563eb;color:white;font-weight:600;">إعادة المحاولة</button></div>`;
    }, 8000);
  },

  retryMapTiles(mapProperty) {
    if (!['_detailMap', '_editMap', 'placeMap'].includes(mapProperty)) return;
    const map = this[mapProperty];
    const layer = map?._dalilTileLayer;
    if (!map || !layer) return;
    const statusElementId = map._dalilStatusElementId;
    const status = statusElementId ? document.getElementById(statusElementId) : null;
    if (status) {
      status.innerHTML = '<div style="text-align:center;color:#64748b;font-size:12px;">جاري تحميل الخريطة...</div>';
      status.style.display = 'flex';
      status.style.pointerEvents = 'none';
    }
    map._dalilMapTilesLoaded = false;
    map._dalilTileSourceIndex = map._dalilTileSourceIndex === 0 ? 1 : 0;
    this._watchMapTiles(map, statusElementId, mapProperty);
    layer.setUrl(map._dalilTileSources[map._dalilTileSourceIndex]);
  },
  
  initPlaceMap() {
    if (this.placeMap) return;
    const mapEl = document.getElementById('placeMap');
    if (!mapEl) return;
    if (typeof L === 'undefined') {
      console.warn('Leaflet not loaded, retrying...');
      if (this._leafletRetryTimeout) clearTimeout(this._leafletRetryTimeout);
      this._leafletRetryTimeout = setTimeout(() => this.initPlaceMap(), 500);
      return;
    }
    try {
      // Ensure container has explicit dimensions
      mapEl.style.width = '100%';
      mapEl.style.height = '100%';
      mapEl.style.minHeight = '280px';
      
      if (this._leafletRetryTimeout) { clearTimeout(this._leafletRetryTimeout); this._leafletRetryTimeout = null; }
      this.placeMap = this._createInteractiveMap('placeMap', [15.3694, 44.191], 7);
      this.placeMap._dalilStatusElementId = 'placeMapLoading';
      this._watchMapTiles(this.placeMap, 'placeMapLoading', 'placeMap');
      
      this.placeMap.on('click', (e) => {
        const { lat, lng } = e.latlng;
        const coordinates = this._writeMapCoordinates(lat, lng, 'placeLat', 'placeLng');
        if (!coordinates) return;
        if (this.placeMarker) { this.placeMarker.setLatLng(coordinates); }
        else {
          this.placeMarker = L.marker(coordinates, { draggable: true }).addTo(this.placeMap).bindPopup('موقع النشاط');
          this.placeMarker.on('dragend', (event) => { const pos = event.target.getLatLng(); this._writeMapCoordinates(pos.lat, pos.lng, 'placeLat', 'placeLng'); });
        }
      });
      
      // Force map to recalculate size
      const fixMap = () => {
        if (this.placeMap) {
          this.placeMap.invalidateSize({ pan: false });
        }
      };
      fixMap();
      setTimeout(fixMap, 300);
    } catch (e) {
      console.error('Map init error:', e);
      const loadingEl = document.getElementById('placeMapLoading');
      if (loadingEl) loadingEl.innerHTML = '<div style="display:flex;align-items:center;justify-content:center;height:100%;background:#fef2f2;color:#dc2626;font-size:13px;padding:16px;text-align:center;"><p>تعذر تحميل الخريطة</p></div>';
    }
  },

  // ====== FORM VALIDATION ======
  validatePlaceForm() {
    let isValid = true;
    const required = ['placeName', 'placeCategory', 'placeSubCategory', 'placeCity'];
    
    // Reset all borders
    document.querySelectorAll('#placeName, #placeCategory, #placeSubCategory, #placeCity').forEach(el => {
      el.style.borderColor = '#e5e7eb';
    });
    document.querySelectorAll('.custom-select-trigger').forEach(el => {
      el.style.borderColor = '#e5e7eb';
    });
    
    required.forEach(id => {
      const el = document.getElementById(id);
      if (!el || !el.value.trim()) {
        isValid = false;
        // Find the custom select trigger if exists
        const wrapper = el?.closest('.custom-select-wrapper');
        if (wrapper) {
          const trigger = wrapper.querySelector('.custom-select-trigger');
          if (trigger) trigger.style.borderColor = '#ef4444';
        } else if (el) {
          el.style.borderColor = '#ef4444';
        }
      }
    });
    
    if (!isValid) {
      // Scroll to first error
      const firstError = document.querySelector('[style*="border-color: rgb(239, 68, 68)"], [style*="border-color: #ef4444"]');
      if (firstError) firstError.scrollIntoView({ behavior: 'smooth', block: 'center' });
    }
    
    return isValid;
  },

  _setPlaceUploadProgress(message, percent, state) {
    const status = document.getElementById('placeUploadStatus');
    if (!status) return;
    status.classList.remove('hidden');
    status.dataset.state = state || 'uploading';
    const text = document.getElementById('placeUploadProgressText');
    const value = document.getElementById('placeUploadProgressPercent');
    const bar = document.getElementById('placeUploadProgressBar');
    const progressbar = status.querySelector('[role="progressbar"]');
    if (text) text.textContent = message;
    if (value) value.textContent = Math.max(0, Math.min(100, Math.round(percent || 0)) ) + '%';
    if (bar) {
      bar.style.width = Math.max(0, Math.min(100, percent || 0)) + '%';
      bar.classList.toggle('bg-red-600', state === 'error');
      bar.classList.toggle('bg-blue-600', state !== 'error');
    }
    if (progressbar) progressbar.setAttribute('aria-valuenow', String(Math.max(0, Math.min(100, Math.round(percent || 0)))));
  },

  async submitPlace() {
    if (this._submittingPlace) return;
    if (!this.validatePlaceForm()) return;
    this._submittingPlace = true;
    
    // Disable button to prevent double-click
    const btn = document.getElementById('submitPlaceBtn');
    if (btn) {
      btn.disabled = true;
      btn.dataset.originalHtml = btn.innerHTML;
      btn.innerHTML = '<svg class="w-4 h-4 animate-spin" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2"><circle cx="12" cy="12" r="10" stroke-opacity="0.25"/><path d="M12 2a10 10 0 0 1 10 10" stroke-opacity="1"/></svg> جاري الإرسال...';
      btn.style.opacity = '0.7';
      btn.style.pointerEvents = 'none';
    }
    
    const n = document.getElementById('placeName').value, c = document.getElementById('placeCategory').value, s = document.getElementById('placeSubCategory').value, ci = document.getElementById('placeCity').value;
    const workDays = Array.from(document.querySelectorAll('.work-day-cb:checked')).map(cb => cb.value);
    try {
      // Upload every selected image before writing the pending place document.
      let imageUrls = [];
      if (this.placeImages && this.placeImages.length > 0) {
        if (!ImageStorage.isConfigured()) {
          throw new Error('رفع الصور غير مُعدّ حالياً. لم يتم إرسال الطلب؛ يرجى المحاولة لاحقاً أو التواصل مع الإدارة.');
        }
        const imageBlobs = this.placeImages.map((dataUrl) => {
          const blob = ImageStorage._dataURLtoBlob(dataUrl);
          if (!blob.size) throw new Error('إحدى الصور المختارة فارغة أو غير صالحة.');
          return blob;
        });
        const totalBytes = imageBlobs.reduce((sum, blob) => sum + blob.size, 0);
        let completedBytes = 0;
        for (let i = 0; i < imageBlobs.length; i++) {
          const blob = imageBlobs[i];
          const imageNumber = i + 1;
          const totalImages = imageBlobs.length;
          const setProgress = (imagePercent, serverConfirmed = false) => {
            const uploadedBytes = completedBytes + blob.size * (imagePercent / 100);
            const totalPercent = totalBytes ? Math.floor((uploadedBytes / totalBytes) * 100) : imagePercent;
            // XHR upload progress measures bytes sent by the browser, not the
            // server's response. Reserve 100% for a successful Cloudinary response.
            const safeTotalPercent = serverConfirmed ? totalPercent : Math.min(99, totalPercent);
            const message = serverConfirmed
              ? `تم رفع الصورة ${imageNumber} من ${totalImages}`
              : `جاري رفع الصورة ${imageNumber} من ${totalImages}`;
            this._setPlaceUploadProgress(message, safeTotalPercent, 'uploading');
            if (btn) btn.innerHTML = `<svg class="w-4 h-4 animate-spin" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2"><circle cx="12" cy="12" r="10" stroke-opacity="0.25"/><path d="M12 2a10 10 0 0 1 10 10" stroke-opacity="1"/></svg> ${message} (${safeTotalPercent}%)`;
          };
          setProgress(0);
          try {
            // A data URL is already base64-encoded; convert directly to a Blob.
            const result = await ImageStorage.upload(blob, 'places/' + (Auth.currentUser?.id || 'anon'), (event) => setProgress(event.percent));
            imageUrls.push(result.url);
            completedBytes += blob.size;
            setProgress(100, true);
          } catch (uploadErr) {
            const error = new Error(`تعذر رفع الصورة ${imageNumber} من ${totalImages}: ${uploadErr.message}`);
            error.cause = uploadErr;
            throw error;
          }
        }
      }

      // Make the transition explicit; otherwise the last upload's spinner and
      // "image N of N" label remain visible while Firestore saves the request.
      const savingMessage = imageUrls.length
        ? 'اكتمل رفع الصور، جاري إرسال النشاط إلى الإدارة...'
        : 'جاري إرسال النشاط إلى الإدارة...';
      this._setPlaceUploadProgress(savingMessage, 100, 'saving');
      if (btn) btn.innerHTML = '<svg class="w-4 h-4 animate-spin" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2"><circle cx="12" cy="12" r="10" stroke-opacity="0.25"/><path d="M12 2a10 10 0 0 1 10 10" stroke-opacity="1"/></svg> جاري إرسال طلبك إلى الإدارة...';

      await Data.addPlace({ 
        name:n, category:c, subcategory:s||null, city:ci, 
        description:document.getElementById('placeDesc').value, 
        address:document.getElementById('placeAddress').value, 
        phone:document.getElementById('placePhone').value, 
        whatsapp:document.getElementById('placeWhatsapp').value, 
        email:document.getElementById('placeEmail').value, 
        facebook:document.getElementById('placeFacebook').value || null,
        instagram:document.getElementById('placeInstagram').value || null,
        telegram:document.getElementById('placeTelegram').value || null,
        website:document.getElementById('placeWebsite').value || null,
        openTime:document.getElementById('placeOpenTime').value || null,
        closeTime:document.getElementById('placeCloseTime').value || null,
        workDays:workDays.length > 0 ? workDays : null,
        lat:document.getElementById('placeLat').value || null,
        lng:document.getElementById('placeLng').value || null,
        images:imageUrls, owner:Auth.currentUser.id, verified:false, featured:false 
      });
      // Notify admin (non-blocking, don't await)
      Admin.notifyNewPlace(n, Auth.currentUser.name).catch(e => console.warn('Admin notification failed:', e.message));
      this.placeImages = [];
      // Re-enable button
      if (btn) {
        btn.disabled = false;
        btn.innerHTML = btn.dataset.originalHtml || btn.innerHTML;
        btn.style.opacity = '1';
        btn.style.pointerEvents = 'auto';
      }
      // Clean up map and pending retries before navigation
      if (this._mapInitTimeout) { clearTimeout(this._mapInitTimeout); this._mapInitTimeout = null; }
      if (this._leafletRetryTimeout) { clearTimeout(this._leafletRetryTimeout); this._leafletRetryTimeout = null; }
      if (this.placeMap) {
        try { this.placeMap.remove(); } catch(e) {}
        this.placeMap = null;
        this.placeMarker = null;
      }
      // Check if user is verified (auto-approve for verified users)
      if (Auth.currentUser.verified) {
        this.showToast('✅ تم نشر نشاطك بنجاح وهو ظاهر الآن للجميع!', 'success', 4000);
      } else {
        this.showToast('تم إرسال طلبك إلى الإدارة للمراجعة بنجاح. ستتلقى إشعاراً بعد مراجعته.', 'info', 6000);
      }
      // Force view switch immediately to avoid relying only on hashchange
      this.currentView = 'myplaces';
      this.render();
      if (location.hash !== '#myplaces') {
        location.hash = 'myplaces';
      } else {
        window.scrollTo({ top: 0, behavior: 'instant' });
      }
    } catch (error) {
      this._setPlaceUploadProgress(error.message || 'تعذر إرسال الطلب. تحقق من الاتصال وحاول مجدداً.', 0, 'error');
      // Re-enable button on error
      if (btn) {
        btn.disabled = false;
        btn.innerHTML = btn.dataset.originalHtml || btn.innerHTML;
        btn.style.opacity = '1';
        btn.style.pointerEvents = 'auto';
      }
      ErrorTracker.capture(error, { operation: 'app.place.submit', source: 'submit_place_form' });
      this.showToast(this.h(error.message || ErrorTracker.getInlineMessage(error)), 'error', 6000);
    } finally {
      this._submittingPlace = false;
      if (btn && btn.isConnected && btn.disabled) {
        btn.disabled = false;
        btn.innerHTML = btn.dataset.originalHtml || '<i data-lucide="send" class="w-5 h-5"></i>نشر النشاط للمراجعة';
        btn.style.opacity = '1';
        btn.style.pointerEvents = 'auto';
      }
    }
  },

  // ====== EDIT PLACE (with review) ======
  _editingPlaceId: null,
  _editingPlaceImages: [],

  async showEditPlace(placeId) {
    if (!Auth.currentUser) { location.hash = 'login'; return; }
    try {
      // Load the place
      const place = await Data.getPlace(placeId);
      if (!place || place.owner !== Auth.currentUser.id) {
        this.showToast('ليس لديك صلاحية تعديل هذا المكان', 'error');
        location.hash = 'myplaces'; return;
      }
      // Check for existing pending edit
      const existingEdits = await Data.getMyPlaceEdits(Auth.currentUser.id);
      const pendingEdit = existingEdits.find(e => e.placeId === placeId && e.status === 'pending');
      if (pendingEdit) {
        this.showToast('يوجد طلب تعديل معلق بالفعل. انتظر موافقة الأدمن أولاً.', 'warning', 4000);
        location.hash = 'myplaces'; return;
      }
      this._editingPlaceId = placeId;
      this._editingPlaceImages = [...(place.images || [])];
      this.currentView = 'editplace';
      this._renderEditPlaceForm(place);
    } catch (e) {
      console.error('Show edit place failed:', e.message);
      this.showToast('تعذر تحميل بيانات النشاط', 'error');
      location.hash = 'myplaces';
    }
  },

  _renderEditPlaceForm(place) {
    if (this._editMapInitTimeout) { clearTimeout(this._editMapInitTimeout); this._editMapInitTimeout = null; }
    this._destroyMapProperty('_editMap');
    this._editMarker = null;
    const app = document.getElementById('app');
    const cat = Data.categories.find(c => c.id === place.category);
    const sub = place.subcategory ? Data.getSubCategory(place.subcategory) : null;
    const workDays = place.workDays || ['السبت','الأحد','الاثنين','الثلاثاء','الأربعاء','الخميس'];
    const allDays = ['السبت','الأحد','الاثنين','الثلاثاء','الأربعاء','الخميس','الجمعة'];

    app.innerHTML = `<div class="min-h-screen bg-gray-50">${this.renderHeader(Auth.currentUser)}
    <section class="py-6 md:py-8"><div class="max-w-2xl mx-auto px-3">
      <div class="flex items-center gap-2 text-xs text-gray-500 mb-4">
        <a href="#myplaces" class="text-blue-600 hover:underline flex items-center gap-1"><i data-lucide="arrow-right" class="w-3 h-3"></i>مواقعي</a>
        <i data-lucide="chevron-left" class="w-3 h-3"></i>
        <span class="text-gray-700 font-medium">تعديل: ${App.h(place.name)}</span>
      </div>
      <div class="bg-amber-50 border border-amber-200 rounded-xl p-3 mb-4">
        <p class="text-amber-800 text-xs flex items-center gap-2"><i data-lucide="info" class="w-4 h-4 shrink-0"></i><span>بعد الحفظ، سيتم إرسال التعديل للمراجعة. <strong>النسخة الحالية ستبقى مرئية</strong> للمستخدمين حتى موافقة الأدمن.</span></p>
      </div>
      <div class="bg-white rounded-xl p-4 md:p-6 border border-gray-100">
        <div class="space-y-3">
          <div><label class="block text-xs font-medium text-gray-700 mb-1">اسم المكان *</label><input type="text" id="editPlaceName" value="${App.h(place.name)}" class="w-full px-3 py-2.5 rounded-lg border border-gray-200 focus:outline-none text-sm"></div>
          <div class="grid grid-cols-1 sm:grid-cols-2 gap-3">
            <div><label class="block text-xs font-medium text-gray-700 mb-1">القسم الرئيسي *</label><div class="custom-select-wrapper"><select id="editPlaceCategory" onchange="App.updateEditSubs()" style="position:absolute;opacity:0;pointer-events:none;">${Data.getActiveCategories().map(c => `<option value="${c.id}" ${c.id === place.category ? 'selected' : ''}>${c.name}</option>`).join('')}</select></div></div>
            <div><label class="block text-xs font-medium text-gray-700 mb-1">القسم الفرعي</label><div class="custom-select-wrapper"><select id="editPlaceSubCategory" style="position:absolute;opacity:0;pointer-events:none;">${cat ? cat.subs.map(s => `<option value="${s.id}" ${s.id === place.subcategory ? 'selected' : ''}>${s.name}</option>`).join('') : ''}</select></div></div>
          </div>
          <div><label class="block text-xs font-medium text-gray-700 mb-1">المدينة *</label><div class="custom-select-wrapper"><select id="editPlaceCity" style="position:absolute;opacity:0;pointer-events:none;">${Data.cities.map(c => `<option value="${c.id}" ${c.id === place.city ? 'selected' : ''}>${c.name}</option>`).join('')}</select></div></div>
          <div><label class="block text-xs font-medium text-gray-700 mb-1">الوصف</label><textarea id="editPlaceDesc" class="w-full px-3 py-2.5 rounded-lg border border-gray-200 focus:outline-none text-sm" rows="3">${App.h(place.description || '')}</textarea></div>
          <div><label class="block text-xs font-medium text-gray-700 mb-1">العنوان</label><input type="text" id="editPlaceAddress" value="${App.h(place.address || '')}" class="w-full px-3 py-2.5 rounded-lg border border-gray-200 focus:outline-none text-sm"></div>
          <div class="grid grid-cols-1 sm:grid-cols-2 gap-3">
            <div><label class="block text-xs font-medium text-gray-700 mb-1">رقم الهاتف</label><input type="tel" id="editPlacePhone" value="${App.h(place.phone || '')}" class="w-full px-3 py-2.5 rounded-lg border border-gray-200 focus:outline-none text-sm"></div>
            <div><label class="block text-xs font-medium text-gray-700 mb-1">رقم واتساب</label><input type="tel" id="editPlaceWhatsapp" value="${App.h(place.whatsapp || '')}" class="w-full px-3 py-2.5 rounded-lg border border-gray-200 focus:outline-none text-sm"></div>
          </div>
          <div><label class="block text-xs font-medium text-gray-700 mb-1">البريد الإلكتروني</label><input type="email" id="editPlaceEmail" value="${App.h(place.email || '')}" class="w-full px-3 py-2.5 rounded-lg border border-gray-200 focus:outline-none text-sm"></div>
          <div class="border-t border-gray-100 pt-3">
            <label class="block text-xs font-medium text-gray-700 mb-2 flex items-center gap-1"><i data-lucide="clock" class="w-3.5 h-3.5 text-gray-500"></i>ساعات العمل</label>
            <div class="grid grid-cols-1 sm:grid-cols-2 gap-3">
              <div><label class="block text-[11px] text-gray-500 mb-1">وقت الفتح</label><input type="time" id="editPlaceOpenTime" value="${place.openTime || ''}" class="w-full px-3 py-2 rounded-lg border border-gray-200 focus:outline-none text-sm"></div>
              <div><label class="block text-[11px] text-gray-500 mb-1">وقت الإغلاق</label><input type="time" id="editPlaceCloseTime" value="${place.closeTime || ''}" class="w-full px-3 py-2 rounded-lg border border-gray-200 focus:outline-none text-sm"></div>
            </div>
            <div class="mt-2">
              <label class="block text-[11px] text-gray-500 mb-1">أيام العمل</label>
              <div class="flex flex-wrap gap-1.5">
                ${allDays.map(day => `
                  <label class="flex items-center gap-1 cursor-pointer">
                    <input type="checkbox" value="${day}" class="edit-work-day-cb w-3.5 h-3.5 rounded border-gray-300 text-blue-600" ${workDays.includes(day) ? 'checked' : ''}>
                    <span class="text-[11px] text-gray-600">${day}</span>
                  </label>
                `).join('')}
              </div>
            </div>
          </div>
          <div class="border-t border-gray-100 pt-3">
            <label class="block text-xs font-medium text-gray-700 mb-2 flex items-center gap-1"><i data-lucide="link" class="w-3.5 h-3.5 text-gray-500"></i>روابط التواصل</label>
            <div class="space-y-2">
              <div class="flex items-center gap-2">
                <div class="w-8 h-8 rounded-lg bg-blue-50 flex items-center justify-center shrink-0"><svg class="w-4 h-4 text-blue-600" fill="currentColor" viewBox="0 0 24 24"><path d="M24 12.073c0-6.627-5.373-12-12-12s-12 5.373-12 12c0 5.99 4.388 10.954 10.125 11.854v-8.385H7.078v-3.47h3.047V9.43c0-3.007 1.792-4.669 4.533-4.669 1.312 0 2.686.235 2.686.235v2.953H15.83c-1.491 0-1.956.925-1.956 1.874v2.25h3.328l-.532 3.47h-2.796v8.385C19.612 23.027 24 18.062 24 12.073z"/></svg></div>
                <input type="url" id="editPlaceFacebook" value="${App.h(place.facebook || '')}" class="flex-1 px-3 py-2 rounded-lg border border-gray-200 focus:outline-none text-sm" placeholder="رابط صفحة فيسبوك">
              </div>
              <div class="flex items-center gap-2">
                <div class="w-8 h-8 rounded-lg bg-pink-50 flex items-center justify-center shrink-0"><svg class="w-4 h-4 text-pink-600" fill="currentColor" viewBox="0 0 24 24"><path d="M12 2.163c3.204 0 3.584.012 4.85.07 3.252.148 4.771 1.691 4.919 4.919.058 1.265.069 1.645.069 4.849 0 3.205-.012 3.584-.069 4.849-.149 3.225-1.664 4.771-4.919 4.919-1.266.058-1.644.07-4.85.07-3.204 0-3.584-.012-4.849-.07-3.26-.149-4.771-1.699-4.919-4.92-.058-1.265-.07-1.644-.07-4.849 0-3.204.013-3.583.07-4.849.149-3.227 1.664-4.771 4.919-4.919 1.266-.057 1.645-.069 4.849-.069zM12 0C8.741 0 8.333.014 7.053.072 2.695.272.273 2.69.073 7.052.014 8.333 0 8.741 0 12c0 3.259.014 3.668.072 4.948.2 4.358 2.618 6.78 6.98 6.98C8.333 23.986 8.741 24 12 24c3.259 0 3.668-.014 4.948-.072 4.354-.2 6.782-2.618 6.979-6.98.059-1.28.073-1.689.073-4.948 0-3.259-.014-3.667-.072-4.947-.196-4.354-2.617-6.78-6.979-6.98C15.668.014 15.259 0 12 0zm0 5.838a6.162 6.162 0 100 12.324 6.162 6.162 0 000-12.324zM12 16a4 4 0 110-8 4 4 0 010 8zm6.406-11.845a1.44 1.44 0 100 2.881 1.44 1.44 0 000-2.881z"/></svg></div>
                <input type="url" id="editPlaceInstagram" value="${App.h(place.instagram || '')}" class="flex-1 px-3 py-2 rounded-lg border border-gray-200 focus:outline-none text-sm" placeholder="رابط حساب انستجرام">
              </div>
              <div class="flex items-center gap-2">
                <div class="w-8 h-8 rounded-lg bg-sky-50 flex items-center justify-center shrink-0"><svg class="w-4 h-4 text-sky-600" fill="currentColor" viewBox="0 0 24 24"><path d="M11.944 0A12 12 0 0 0 0 12a12 12 0 0 0 12 12 12 12 0 0 0 12-12A12 12 0 0 0 12 0a12 12 0 0 0-.056 0zm4.962 7.224c.1-.002.321.023.465.14a.506.506 0 0 1 .171.325c.016.093.036.306.02.472-.18 1.898-.96 6.504-1.36 8.627-.168.9-.499 1.201-.82 1.23-.696.065-1.225-.46-1.9-.902-1.056-.693-1.653-1.124-2.678-1.8-1.185-.78-.417-1.21.258-1.91.177-.184 3.247-2.977 3.307-3.23.007-.032.014-.15-.056-.212s-.174-.041-.249-.024c-.106.024-1.793 1.14-5.061 3.345-.479.33-.913.49-1.302.48-.428-.008-1.252-.241-1.865-.44-.752-.245-1.349-.374-1.297-.789.027-.216.325-.437.893-.663 3.498-1.524 5.83-2.529 6.998-3.014 3.332-1.386 4.025-1.627 4.476-1.635z"/></svg></div>
                <input type="url" id="editPlaceTelegram" value="${App.h(place.telegram || '')}" class="flex-1 px-3 py-2 rounded-lg border border-gray-200 focus:outline-none text-sm" placeholder="رابط حساب تلجرام">
              </div>
              <div class="flex items-center gap-2">
                <div class="w-8 h-8 rounded-lg bg-green-50 flex items-center justify-center shrink-0"><i data-lucide="globe" class="w-4 h-4 text-green-600"></i></div>
                <input type="url" id="editPlaceWebsite" value="${App.h(place.website || '')}" class="flex-1 px-3 py-2 rounded-lg border border-gray-200 focus:outline-none text-sm" placeholder="رابط الموقع الإلكتروني">
              </div>
            </div>
          </div>
          <!-- Map -->
          <div class="border-t border-gray-100 pt-3">
            <label class="block text-xs font-medium text-gray-700 mb-1 flex items-center gap-1"><i data-lucide="map-pin" class="w-3.5 h-3.5 text-gray-500"></i>الموقع على الخريطة</label>
            <div style="position:relative;width:100%;height:220px;border-radius:12px;overflow:hidden;border:1px solid #e5e7eb;">
              <div id="editPlaceMap" style="position:absolute;top:0;left:0;right:0;bottom:0;z-index:1;"></div>
              <div id="editPlaceMapLoading" role="status" aria-live="polite" style="position:absolute;inset:0;z-index:2;display:flex;align-items:center;justify-content:center;background:#f9fafb;pointer-events:none;"><div style="text-align:center;color:#64748b;font-size:12px;">جاري تحميل الخريطة...</div></div>
              <input type="hidden" id="editPlaceLat" value="${place.lat || ''}">
              <input type="hidden" id="editPlaceLng" value="${place.lng || ''}">
            </div>
            <p class="text-[11px] text-gray-400 mt-1">انقر على الخريطة لتحديث الموقع</p>
          </div>
          <div class="border-t border-gray-100 pt-3">
            <label class="block text-xs font-medium text-gray-700 mb-2 flex items-center gap-1"><i data-lucide="image" class="w-3.5 h-3.5 text-gray-500"></i>صور المكان <span class="text-gray-400 font-normal">(حتى 5 صور)</span></label>
            <div id="editPlaceImagePreview" class="flex flex-wrap gap-2"></div>
            <div id="editImageControls" class="mt-2">
              <label class="inline-flex items-center gap-2 bg-gray-50 px-3 py-2 rounded-lg border border-gray-200 cursor-pointer hover:bg-gray-100 transition-colors">
                <i data-lucide="upload" class="w-4 h-4 text-gray-500"></i>
                <span class="text-xs text-gray-600">إضافة صور جديدة</span>
                <input type="file" accept="image/*" multiple onchange="App.handleEditImageUpload(this.files)" class="hidden">
              </label>
            </div>
          </div>
          <div class="flex gap-3 pt-3">
            <button onclick="App.submitPlaceEdit()" class="flex-1 bg-blue-600 text-white py-3 rounded-xl font-bold hover:bg-blue-700 transition-colors text-sm flex items-center justify-center gap-2"><i data-lucide="send" class="w-4 h-4"></i>إرسال التعديل للمراجعة</button>
            <a href="#myplaces" class="px-4 py-3 rounded-xl border border-gray-200 text-gray-600 hover:bg-gray-50 text-sm font-medium">إلغاء</a>
          </div>
        </div>
      </div>
    </div></section>${this.renderFooter()}${this.renderBottomNav(Auth.currentUser)}</div>`;
    this.initIcons();
    this.initAllCustomSelects();
    this._updateEditImagePreview();
    if (this._editMapInitTimeout) clearTimeout(this._editMapInitTimeout);
    this._editMapInitTimeout = setTimeout(() => {
      if (document.getElementById('editPlaceMap')?.isConnected && typeof L !== 'undefined') this._initEditMap(place);
      this._editMapInitTimeout = null;
    }, 150);
  },

  updateEditSubs() {
    const catId = document.getElementById('editPlaceCategory')?.value;
    const sub = document.getElementById('editPlaceSubCategory');
    if (!sub) return;
    const cat = Data.getActiveCategories().find(c => c.id === catId);
    sub.innerHTML = '<option value="">اختر القسم الفرعي</option>' + (cat ? cat.subs.filter(s => s.active !== false).map(s => `<option value="${s.id}">${s.name}</option>`).join('') : '');
    // Update custom dropdown
    const wrapper = sub.closest('.custom-select-wrapper');
    if (wrapper) { wrapper.innerHTML = ''; wrapper.appendChild(sub); this.initAllCustomSelects(); }
  },

  _initEditMap(place) {
    this._destroyMapProperty('_editMap');
    const mapEl = document.getElementById('editPlaceMap');
    if (!mapEl || typeof L === 'undefined') return;
    try {
      const coordinates = this._parseMapCoordinates(place.lat, place.lng);
      this._editMap = this._createInteractiveMap('editPlaceMap', coordinates || [15.3694, 44.191], coordinates ? 16 : 7);
      this._watchMapTiles(this._editMap, 'editPlaceMapLoading', '_editMap');
      if (coordinates) {
        this._editMarker = L.marker(coordinates, { draggable: true }).addTo(this._editMap).bindPopup('موقع النشاط');
        this._editMarker.on('dragend', (event) => { const pos = event.target.getLatLng(); this._writeMapCoordinates(pos.lat, pos.lng, 'editPlaceLat', 'editPlaceLng'); });
      }
      this._editMap.on('click', (e) => {
        const selectedCoordinates = this._writeMapCoordinates(e.latlng.lat, e.latlng.lng, 'editPlaceLat', 'editPlaceLng');
        if (!selectedCoordinates) return;
        if (this._editMarker) this._editMarker.setLatLng(selectedCoordinates);
        else { this._editMarker = L.marker(selectedCoordinates, { draggable: true }).addTo(this._editMap).bindPopup('موقع النشاط'); }
      });
      setTimeout(() => { if (this._editMap && mapEl.isConnected) this._editMap.invalidateSize({ pan: false }); }, 150);
    } catch(e) { console.error('Edit map error:', e); }
  },

  handleEditImageUpload(files) {
    if (!files || files.length === 0) return;
    if (this._editingPlaceImages.length + files.length > 5) { this.showToast('الحد الأقصى 5 صور', 'warning'); return; }
    for (const file of files) {
      const reader = new FileReader();
      reader.onload = (e) => {
        const img = new Image();
        img.onload = () => {
          const canvas = document.createElement('canvas');
          let w = img.width, h = img.height;
          if (w > 800) { h = (800 / w) * h; w = 800; }
          if (h > 800) { w = (800 / h) * w; h = 800; }
          canvas.width = w; canvas.height = h;
          canvas.getContext('2d').drawImage(img, 0, 0, w, h);
          this._editingPlaceImages.push(canvas.toDataURL('image/jpeg', 0.75));
          this._updateEditImagePreview();
        };
        img.src = e.target.result;
      };
      reader.readAsDataURL(file);
    }
  },

  removeEditImage(index) {
    this._editingPlaceImages.splice(index, 1);
    this._updateEditImagePreview();
  },

  _updateEditImagePreview() {
    const preview = document.getElementById('editPlaceImagePreview');
    if (!preview) return;
    let html = '';
    this._editingPlaceImages.forEach((img, i) => {
      const isDataUrl = img.startsWith('data:');
      html += `<div class="relative group">
        <img src="${img}" class="w-20 h-20 object-cover rounded-xl border-2 border-gray-200" loading="lazy">
        <button onclick="App.removeEditImage(${i})" class="absolute -top-2 -right-2 w-6 h-6 bg-red-500 text-white rounded-full text-xs flex items-center justify-center opacity-0 group-hover:opacity-100 transition-opacity shadow-lg"><i data-lucide="x" class="w-3 h-3"></i></button>
        <div class="absolute bottom-0 left-0 right-0 bg-black/50 text-white text-[10px] text-center py-0.5 rounded-b-xl">${i+1}/5</div>
      </div>`;
    });
    preview.innerHTML = html;
    this.initIcons();
  },

  async submitPlaceEdit() {
    if (!this._editingPlaceId) return;
    const name = document.getElementById('editPlaceName')?.value?.trim();
    const category = document.getElementById('editPlaceCategory')?.value;
    const city = document.getElementById('editPlaceCity')?.value;
    if (!name || !category || !city) { this.showToast('يرجى ملء الحقول المطلوبة (الاسم، القسم، المدينة)', 'warning'); return; }

    const workDays = Array.from(document.querySelectorAll('.edit-work-day-cb:checked')).map(cb => cb.value);

    try {
      // Upload any new images (data URLs)
      let finalImages = [];
      for (const img of this._editingPlaceImages) {
        if (img.startsWith('data:')) {
          // New image — upload to Cloudinary
          if (ImageStorage.isConfigured()) {
            try {
              const blob = await fetch(img).then(r => r.blob());
              const result = await ImageStorage.upload(blob, 'places/' + Auth.currentUser.id);
              finalImages.push(result.url);
            } catch (e) {
              this.showToast('فشل رفع صورة: ' + e.message, 'error');
            }
          } else {
            this.showToast('⚠️ رفع الصور غير مُفعّل', 'warning');
          }
        } else {
          // Existing Cloudinary URL — keep it
          finalImages.push(img);
        }
      }

      const proposedData = {
        name, category,
        subcategory: document.getElementById('editPlaceSubCategory')?.value || '',
        city,
        description: document.getElementById('editPlaceDesc')?.value || '',
        address: document.getElementById('editPlaceAddress')?.value || '',
        phone: document.getElementById('editPlacePhone')?.value || '',
        whatsapp: document.getElementById('editPlaceWhatsapp')?.value || '',
        email: document.getElementById('editPlaceEmail')?.value || '',
        facebook: document.getElementById('editPlaceFacebook')?.value || '',
        instagram: document.getElementById('editPlaceInstagram')?.value || '',
        telegram: document.getElementById('editPlaceTelegram')?.value || '',
        website: document.getElementById('editPlaceWebsite')?.value || '',
        openTime: document.getElementById('editPlaceOpenTime')?.value || '',
        closeTime: document.getElementById('editPlaceCloseTime')?.value || '',
        workDays,
        images: finalImages,
        lat: document.getElementById('editPlaceLat')?.value || '',
        lng: document.getElementById('editPlaceLng')?.value || ''
      };

      await Data.submitPlaceEdit(this._editingPlaceId, proposedData);
      this.showToast('✅ تم إرسال التعديل للمراجعة. النسخة الحالية ستبقى مرئية حتى موافقة الأدمن.', 'success', 5000);
      this._editingPlaceId = null;
      this._editingPlaceImages = [];
      this.currentView = 'myplaces';
      this.render();
      if (location.hash !== '#myplaces') location.hash = 'myplaces';
    } catch (error) {
      this.showToast(error.message || 'فشل إرسال التعديل', 'error');
    }
  },

  async toggleFav(pid) { if (!Auth.currentUser) { location.hash = 'login'; return; } try { await Data.toggleFavorite(Auth.currentUser.id, pid); await Data.preloadAll(); this.render(); } catch (e) { console.error('Toggle favorite failed:', e.message); this.showToast('فشل تحديث المفضلة', 'error'); } },
  setRating(s) { document.querySelectorAll('[data-star]').forEach(b => { const v = parseInt(b.dataset.star); b.className = v <= s ? 'text-yellow-500' : 'text-gray-300'; b.querySelector('i')?.classList.toggle('fill-yellow-500', v <= s); }); this._selectedRating = s; },
  async submitReview(pid) { if (!this._selectedRating) { this.showToast('اختر تقييم أولاً', 'warning'); return; } const c = document.getElementById('reviewComment').value; if (!c) { this.showToast('اكتب تعليقك أولاً', 'warning'); return; } try { await Data.addReview(pid, Auth.currentUser.id, Auth.currentUser.name, Auth.currentUser.avatar || '', this._selectedRating, c); this._selectedRating = 0; await Data.preloadAll(); this.showToast('تم إضافة مراجعتك بنجاح', 'success'); setTimeout(() => this.showPlace(pid), 1000); } catch (error) { ErrorTracker.capture(error, { operation: 'app.review.submit', source: 'place_detail_review_form' }); this.showToast(ErrorTracker.getInlineMessage(error), 'error'); } },
  async deletePlaceConfirm(id) { if (confirm('هل أنت متأكد من حذف هذا النشاط؟')) { try { await Data.deletePlace(id); this.showToast('تم حذف النشاط', 'success'); setTimeout(() => { location.hash = 'myplaces'; }, 1000); } catch (e) { console.error('Delete place failed:', e.message); this.showToast('فشل حذف النشاط', 'error'); } } },
  async updateProfile() { try { await Auth.updateProfile({ name:document.getElementById('profileName').value, phone:document.getElementById('profilePhone').value, bio:document.getElementById('profileBio')?.value||'' }); this.showToast('تم تحديث الملف الشخصي', 'success'); setTimeout(() => this.render(), 1000); } catch (e) { console.error('Update profile failed:', e.message); this.showToast('فشل تحديث الملف الشخصي', 'error'); } },

  // ====== مشاركة النشاط التجاري ======
  sharePlace(pid) {
    const place = Data.getPlacesSync().find(p => p.id === pid);
    if (!place) return;
    const cat = Data.categories.find(c => c.id === place.category);
    const city = Data.cities.find(c => c.id === place.city);
    const shareUrl = this._buildShareUrl('place', pid);
    const shareText = `${place.name} - ${cat ? cat.name : ''} ${city ? '- ' + city.name : ''} | الدليل اليمني التجاري`;

    if (navigator.share) {
      navigator.share({
        title: place.name + ' - الدليل اليمني التجاري',
        text: shareText,
        url: shareUrl
      }).catch((shareError) => { ErrorTracker.capture(shareError, { operation: 'app.place.share', source: 'navigator.share' }); });
    } else {
      this.copyPlaceLink(pid);
    }
  },

  copyPlaceLink(pid) {
    if (!Data.getPlacesSync().find(p => p.id === pid)) return;
    const shareUrl = this._buildShareUrl('place', pid);

    if (navigator.clipboard) {
      navigator.clipboard.writeText(shareUrl).then(() => {
        this.showCopyToast();
      }).catch((copyError) => {
        ErrorTracker.capture(copyError, { operation: 'app.place.copy_link', source: 'navigator.clipboard' });
        this.fallbackCopy(shareUrl);
      });
    } else {
      this.fallbackCopy(shareUrl);
    }
  },

  fallbackCopy(text) {
    const textarea = document.createElement('textarea');
    textarea.value = text;
    textarea.style.position = 'fixed';
    textarea.style.opacity = '0';
    document.body.appendChild(textarea);
    textarea.select();
    document.execCommand('copy');
    document.body.removeChild(textarea);
    this.showCopyToast();
  },

  showCopyToast() { this.showToast('تم نسخ الرابط بنجاح', 'success', 2000); },

  // Admin moved to admin.html
  render_admin() { window.location.href = 'admin.html'; return ''; }
};

document.addEventListener('DOMContentLoaded', () => App.init());
