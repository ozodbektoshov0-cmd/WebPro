/* WebPro — interfeys mantig'i. Native ko'prik yoki dev bridge orqali ishlaydi. */
(function () {
  'use strict';

  var KEYS = {
    sites: 'webpro.sites.v1',
    notes: 'webpro.notes.v1',
    settings: 'webpro.settings.v1',
    history: 'webpro.history.v1'
  };
  var OFFLINE_HOST = 'offline.webpro.local';
  var MONTHS = ['yanv', 'fev', 'mar', 'apr', 'may', 'iyn', 'iyl', 'avg', 'sen', 'okt', 'noy', 'dek'];

  var QUICK_LINKS = [
    { title: 'Kun.uz', url: 'https://kun.uz', letter: 'K', tone: 0, note: 'Yangiliklar' },
    { title: 'Daryo', url: 'https://daryo.uz', letter: 'D', tone: 1, note: 'Yangiliklar' },
    { title: 'MDN Web Docs', url: 'https://developer.mozilla.org', letter: 'M', tone: 2, note: 'Veb hujjatlar' },
    { title: 'web.dev', url: 'https://web.dev', letter: 'W', tone: 3, note: 'Veb ko‘nikmalar' },
    { title: 'Gazeta.uz', url: 'https://www.gazeta.uz', letter: 'G', tone: 4, note: 'Yangiliklar' },
    { title: 'Android Developers', url: 'https://developer.android.com', letter: 'A', tone: 5, note: 'Dasturlash' }
  ];

  // ---------------------------------------------------------------------
  // Holat
  // ---------------------------------------------------------------------
  var state = {
    sites: [],
    notes: [],
    settings: { theme: 'dark', defaultMode: 'phone' },
    history: [],
    view: 'library',
    libraryQuery: '',
    noteQuery: '',
    filePath: '',
    files: { loading: false, error: '', entries: [], forPath: '', token: 0 },
    download: null,
    modal: null,
    info: { version: '1.1.0' },
    highlightSiteId: '',
    highlightNoteId: ''
  };

  var mainEl = document.getElementById('main');
  var mainWrap = document.getElementById('main-wrap');
  var modalRoot = document.getElementById('modal-root');
  var toastRoot = document.getElementById('toast-root');

  // ---------------------------------------------------------------------
  // Ko'prik
  // ---------------------------------------------------------------------
  function createFallbackBridge() {
    var mem = {};
    return {
      kvGet: function (k) {
        try { var v = localStorage.getItem('webpro:' + k); return v == null ? (mem[k] || '') : v; } catch (e) { return mem[k] || ''; }
      },
      kvSet: function (k, v) { mem[k] = v; try { localStorage.setItem('webpro:' + k, v); } catch (e) { /* xotira yo'q */ } },
      getInfo: function () { return JSON.stringify({ version: '1.1.0', package: 'web', bridge: 0 }); },
      openOnline: function (url) { try { window.open(url, '_blank', 'noopener'); return true; } catch (e) { return false; } },
      openSite: function () { return false; },
      deleteSite: function () {},
      restoreDemo: function () { return false; },
      writeTextFile: function () { return false; },
      netFetchText: function (reqId) {
        setTimeout(function () { if (window.__webproNetText) window.__webproNetText(reqId, JSON.stringify({ ok: false, error: 'Yuklab olish faqat WebPro ilovasida ishlaydi.' })); }, 0);
      },
      netDownload: function (reqId) {
        setTimeout(function () { if (window.__webproNetFile) window.__webproNetFile(reqId, JSON.stringify({ ok: false, error: 'Yuklab olish faqat WebPro ilovasida ishlaydi.' })); }, 0);
      },
      cancelJob: function () {},
      finishJob: function () {},
      setKeepAwake: function () {}
    };
  }

  var bridge = window.WebProNative || window.WebProDevBridge || createFallbackBridge();

  function kvGet(key) {
    try { return String(bridge.kvGet(key) || ''); } catch (e) { return ''; }
  }
  function kvSet(key, value) {
    try { bridge.kvSet(key, String(value)); } catch (e) { /* e'tiborsiz */ }
  }
  function parseJSON(raw, fallback) {
    if (!raw) return fallback;
    try { var v = JSON.parse(raw); return v == null ? fallback : v; } catch (e) { return fallback; }
  }

  // ---------------------------------------------------------------------
  // Yordamchilar
  // ---------------------------------------------------------------------
  function icon(name, size, cls) {
    return '<svg class="icon ' + (cls || '') + '" width="' + (size || 18) + '" height="' + (size || 18) + '" aria-hidden="true"><use href="#i-' + name + '"></use></svg>';
  }
  function escapeHtml(s) {
    return String(s == null ? '' : s).replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;').replace(/'/g, '&#39;');
  }
  function makeId(prefix) {
    return prefix + '_' + Date.now().toString(36) + Math.random().toString(36).slice(2, 7);
  }
  function nowIso() { return new Date().toISOString(); }

  function formatBytes(n) {
    n = Number(n) || 0;
    if (n < 1024) return n + ' B';
    if (n < 1024 * 1024) return (n / 1024).toFixed(n < 10240 ? 1 : 0) + ' KB';
    return (n / (1024 * 1024)).toFixed(1) + ' MB';
  }
  function cleanUrl(url) {
    var s = String(url || '').replace(/^https?:\/\//i, '').replace(/^www\./i, '');
    if (s.length > 1 && s.charAt(s.length - 1) === '/') s = s.slice(0, -1);
    return s;
  }
  function hostOf(url) {
    try { return new URL(url).hostname.replace(/^www\./i, ''); } catch (e) { return cleanUrl(url).split('/')[0] || 'sayt'; }
  }
  function stripHash(url) {
    var i = String(url || '').indexOf('#');
    return i >= 0 ? String(url).slice(0, i) : String(url || '');
  }
  function isOfflineUrl(url) {
    try { return new URL(url).hostname === OFFLINE_HOST; } catch (e) { return false; }
  }
  function initialOf(title, url) {
    var text = String(title || '').trim();
    var m = text.match(/[\p{L}\p{N}]/u);
    if (m) return m[0].toUpperCase();
    var h = hostOf(url);
    return (h.charAt(0) || 'W').toUpperCase();
  }
  function accentFor(seed) {
    // FNV-1a: yaqin ID'lar ham turli rang ohangini olishi uchun.
    var s = String(seed || '');
    var h = 0x811c9dc5;
    for (var i = 0; i < s.length; i++) {
      h ^= s.charCodeAt(i);
      h = (h + ((h << 1) + (h << 4) + (h << 7) + (h << 8) + (h << 24))) >>> 0;
    }
    return h % 6;
  }
  function formatDate(iso) {
    var d = new Date(iso);
    if (isNaN(d.getTime())) return '';
    return d.getDate() + ' ' + MONTHS[d.getMonth()] + ' ' + d.getFullYear();
  }
  function timeAgo(iso) {
    var d = new Date(iso);
    if (isNaN(d.getTime())) return '';
    var diff = Date.now() - d.getTime();
    if (diff < 0) return formatDate(iso);
    if (diff < 60000) return 'hozir';
    if (diff < 3600000) return Math.max(1, Math.floor(diff / 60000)) + ' daqiqa oldin';
    if (diff < 86400000) return Math.floor(diff / 3600000) + ' soat oldin';
    if (diff < 172800000) return 'kecha';
    if (diff < 7 * 86400000) return Math.floor(diff / 86400000) + ' kun oldin';
    return formatDate(iso);
  }

  // ---------------------------------------------------------------------
  // Boshlang'ich ma'lumotlar
  // ---------------------------------------------------------------------
  function createDemoSite() {
    return {
      id: 'demo',
      url: 'https://webpro.local/qollanma',
      title: 'WebPro qo‘llanmasi',
      description: 'WebPro imkoniyatlari: oflayn saqlash, telefon va kompyuter ko‘rinishi, fikrlar.',
      entry: 'index.html',
      pageCount: 1,
      assetCount: 2,
      bytes: 24576,
      builtin: true,
      preferredMode: 'phone',
      createdAt: '2026-12-01T09:00:00.000Z',
      lastOpenedAt: null
    };
  }

  function createWelcomeNote() {
    var iso = '2026-12-01T09:00:00.000Z';
    return {
      id: 'welcome',
      title: 'WebPro’ga xush kelibsiz',
      body: 'WebPro saytlarni to‘liq saqlab, internetsiz ochish uchun ilova.\n\n' +
        '## Nimalarni qila oladi?\n' +
        '- Saytning HTML, CSS, skript, rasm va shriftlarini yuklab oladi.\n' +
        '- Saqlangan saytni **Telefon** yoki **Kompyuter** ko‘rinishida ochadi.\n' +
        '- Fikrlarni yozish, tahrirlash va saytlarga bog‘lash imkonini beradi.\n' +
        '- **Fayllar** bo‘limida sayt fayllarini ko‘rish, tahrirlash va yangi fayl yaratish mumkin.\n' +
        '- Onlayn rejimda saytlarni ochib, yoqqanini oflayn saqlaydi.\n\n' +
        '## Birinchi qadam\n' +
        '1. **Kutubxona** bo‘limida sayt manzilini kiriting.\n' +
        '2. **Yuklab olish** tugmasini bosing va tugashini kuting.\n' +
        '3. Sayt kartasidagi **Oflayn ochish** tugmasini bosing.\n\n' +
        '> Eslatma: login talab qiladigan yoki ma’lumotni serverdan oladigan sahifalar oflayn ishlamasligi mumkin.',
      tags: ['qo‘llanma'],
      siteId: 'demo',
      pinned: true,
      createdAt: iso,
      updatedAt: iso
    };
  }

  function loadSettings() {
    var saved = parseJSON(kvGet(KEYS.settings), null);
    state.settings = {
      theme: saved && ['dark', 'light', 'system'].indexOf(saved.theme) >= 0 ? saved.theme : 'dark',
      defaultMode: saved && saved.defaultMode === 'desktop' ? 'desktop' : 'phone'
    };
  }
  function saveSettings() { kvSet(KEYS.settings, JSON.stringify(state.settings)); }
  function saveSites() { kvSet(KEYS.sites, JSON.stringify(state.sites)); }
  function saveNotes() { kvSet(KEYS.notes, JSON.stringify(state.notes)); }
  function saveHistory() { kvSet(KEYS.history, JSON.stringify(state.history)); }

  function loadData() {
    var rawSites = kvGet(KEYS.sites);
    if (rawSites === '') {
      state.sites = [createDemoSite()];
      saveSites();
    } else {
      var parsed = parseJSON(rawSites, []);
      state.sites = Array.isArray(parsed) ? parsed.filter(function (s) { return s && s.id; }) : [];
    }
    var rawNotes = kvGet(KEYS.notes);
    if (rawNotes === '') {
      state.notes = [createWelcomeNote()];
      saveNotes();
    } else {
      var parsedNotes = parseJSON(rawNotes, []);
      state.notes = Array.isArray(parsedNotes) ? parsedNotes.filter(function (n) { return n && n.id; }) : [];
    }
    var hist = parseJSON(kvGet(KEYS.history), []);
    state.history = Array.isArray(hist) ? hist.filter(function (h) { return h && h.url; }) : [];

    try {
      state.info = Object.assign({ version: '1.1.0', package: 'uz.webpro.app' }, JSON.parse(bridge.getInfo()));
    } catch (e) {
      state.info = { version: '1.1.0', package: 'uz.webpro.app' };
    }
    // Qo'llanma fayllari mavjudligini kafolatlaymiz (birinchi ishga tushirishda native nusxalaydi).
    if (state.info.demoReady === false && state.sites.some(function (s) { return s.id === 'demo'; }) && typeof bridge.restoreDemo === 'function') {
      try { bridge.restoreDemo(); } catch (e) { /* keyingi urinishda */ }
    }
  }

  // ---------------------------------------------------------------------
  // Mavzu
  // ---------------------------------------------------------------------
  function effectiveTheme() {
    if (state.settings.theme === 'system') {
      try { return window.matchMedia('(prefers-color-scheme: light)').matches ? 'light' : 'dark'; } catch (e) { return 'dark'; }
    }
    return state.settings.theme === 'light' ? 'light' : 'dark';
  }
  function applyTheme() {
    var t = effectiveTheme();
    document.documentElement.setAttribute('data-theme', t);
    document.documentElement.style.colorScheme = t;
    var meta = document.querySelector('meta[name="theme-color"]');
    if (meta) meta.setAttribute('content', t === 'light' ? '#F3F5EE' : '#0A1012');
  }
  function setTheme(theme) {
    if (['dark', 'light', 'system'].indexOf(theme) < 0) return;
    state.settings.theme = theme;
    saveSettings();
    applyTheme();
    if (state.view === 'settings') renderView();
  }
  function setDefaultMode(mode) {
    state.settings.defaultMode = mode === 'desktop' ? 'desktop' : 'phone';
    saveSettings();
    if (state.view === 'settings') renderView();
    toast('Standart rejim: ' + (state.settings.defaultMode === 'desktop' ? 'Kompyuter' : 'Telefon') + '.', 'info');
  }

  // ---------------------------------------------------------------------
  // Toast va formalar
  // ---------------------------------------------------------------------
  function toast(message, type) {
    if (!toastRoot) return;
    while (toastRoot.children.length >= 3) toastRoot.removeChild(toastRoot.firstChild);
    var el = document.createElement('div');
    el.className = 'toast toast-' + (type || 'info');
    var ic = type === 'error' ? 'warning' : type === 'success' ? 'check' : 'info';
    el.innerHTML = '<span class="toast-icon">' + icon(ic, 16) + '</span><span class="toast-text">' + escapeHtml(message) + '</span>';
    toastRoot.appendChild(el);
    requestAnimationFrame(function () { el.classList.add('show'); });
    setTimeout(function () {
      el.classList.remove('show');
      setTimeout(function () { if (el.parentNode) el.parentNode.removeChild(el); }, 260);
    }, type === 'error' ? 4600 : 3000);
  }
  function showFormError(id, message) {
    var el = document.getElementById(id);
    if (!el) { toast(message, 'error'); return; }
    el.textContent = message;
    el.hidden = false;
  }
  function hideFormError(id) {
    var el = document.getElementById(id);
    if (el) { el.hidden = true; el.textContent = ''; }
  }

  // ---------------------------------------------------------------------
  // Navigatsiya va render
  // ---------------------------------------------------------------------
  function scrollTop() {
    if (mainWrap) mainWrap.scrollTop = 0;
  }
  function setView(view) {
    if (['library', 'online', 'files', 'notes', 'settings'].indexOf(view) < 0) return;
    state.view = view;
    scrollTop();
    renderView();
    if (view === 'files') loadFiles(state.filePath);
  }
  function renderView() {
    var html = '';
    if (state.view === 'library') html = renderLibrary();
    else if (state.view === 'online') html = renderOnline();
    else if (state.view === 'files') html = renderFiles();
    else if (state.view === 'notes') html = renderNotes();
    else html = renderSettings();
    mainEl.innerHTML = html;
    updateChrome();
    if (state.view === 'library') applyLibraryFilter();
    if (state.view === 'notes') applyNotesFilter();
  }
  function updateChrome() {
    var navs = document.querySelectorAll('[data-nav]');
    for (var i = 0; i < navs.length; i++) {
      var n = navs[i];
      var active = n.getAttribute('data-nav') === state.view;
      n.classList.toggle('active', active);
      if (n.classList.contains('side-link') || n.classList.contains('bottom-link')) {
        if (active) n.setAttribute('aria-current', 'page'); else n.removeAttribute('aria-current');
      }
    }
    var totalBytes = 0, totalPages = 0;
    state.sites.forEach(function (s) { totalBytes += Number(s.bytes) || 0; totalPages += Number(s.pageCount) || 0; });
    var map = {
      'nav-badge-sites': String(state.sites.length),
      'nav-badge-notes': String(state.notes.length),
      'side-storage-size': formatBytes(totalBytes),
      'side-stat-sites': String(state.sites.length),
      'side-stat-notes': String(state.notes.length),
      'side-stat-pages': String(totalPages)
    };
    Object.keys(map).forEach(function (id) {
      var el = document.getElementById(id);
      if (el) el.textContent = map[id];
    });
    var meta = document.getElementById('side-storage-meta');
    if (meta) {
      meta.textContent = state.sites.length
        ? state.sites.length + ' ta sayt · ' + state.notes.length + ' ta fikr qurilmada saqlanadi.'
        : 'Hali sayt saqlanmagan. Birinchi saytni qo‘shing.';
    }
  }

  // ---------------------------------------------------------------------
  // Kutubxona
  // ---------------------------------------------------------------------
  function runningDownload() {
    return state.download && state.download.status === 'running' ? state.download : null;
  }
  function phaseText(job) {
    if (job.status === 'error') return 'Yuklab olinmadi';
    if (job.cancelling) return 'Bekor qilinmoqda…';
    switch (job.phase) {
      case 'fetch': return 'Sahifa tekshirilmoqda…';
      case 'page': return 'Sahifalar yuklanmoqda · ' + Math.min((job.pagesDone || 0) + 1, Math.max(job.pagesTotal || 1, 1)) + '-sahifa';
      case 'asset': return 'Fayllar saqlanmoqda · ' + (job.assetsDone || 0) + ' ta';
      case 'done': return 'Tayyorlanmoqda…';
      default: return 'Boshlanmoqda…';
    }
  }
  function metaText(job) {
    if (job.status === 'error') return '';
    return (job.pagesDone || 0) + '/' + Math.max(job.pagesTotal || 1, 1) + ' sahifa · ' + (job.assetsDone || 0) + ' fayl · ' + formatBytes(job.bytes);
  }
  function downloadCardHtml() {
    var job = state.download;
    if (!job) return '';
    var pct = Math.max(0, Math.min(100, Math.round(job.percent || 0)));
    var isError = job.status === 'error';
    var actions = '';
    if (isError) {
      actions = '<button type="button" class="btn btn-secondary btn-sm" data-action="retry-download">' + icon('refresh', 15) + '<span>Qayta urinish</span></button>' +
        '<button type="button" class="icon-btn" data-action="dismiss-download" aria-label="Yopish" title="Yopish">' + icon('x', 18) + '</button>';
    } else if (job.cancelling) {
      actions = '<span class="mini-spinner" aria-hidden="true"></span>';
    } else {
      actions = '<button type="button" class="icon-btn" data-action="cancel-download" aria-label="Bekor qilish" title="Bekor qilish">' + icon('x', 18) + '</button>';
    }
    var orb = isError
      ? icon('warning', 20)
      : '<span class="spinner" aria-hidden="true"></span>' + icon('download', 18);
    return '<div class="download-card' + (isError ? ' is-error' : '') + '" data-job-id="' + escapeHtml(job.id) + '" data-status="' + job.status + '" data-cancelling="' + (job.cancelling ? '1' : '0') + '">' +
      '<div class="download-orb">' + orb + '</div>' +
      '<div class="download-main">' +
        '<div class="download-top"><strong class="download-title">' + escapeHtml(job.title) + '</strong><span class="download-pct">' + pct + '%</span></div>' +
        '<div class="download-url">' + escapeHtml(cleanUrl(job.requestedUrl)) + '</div>' +
        '<div class="progress" role="progressbar" aria-valuemin="0" aria-valuemax="100" aria-valuenow="' + pct + '"><span style="width:' + pct + '%"></span></div>' +
        '<div class="download-info"><span class="download-stage">' + escapeHtml(phaseText(job)) + '</span><span class="download-meta">' + escapeHtml(metaText(job)) + '</span></div>' +
        (isError ? '<p class="download-error-text">' + escapeHtml(job.error || 'Xatolik yuz berdi.') + '</p>' : '') +
      '</div>' +
      '<div class="download-actions">' + actions + '</div>' +
    '</div>';
  }
  function updateDownloadCard() {
    var slot = document.getElementById('download-slot');
    if (!slot) return;
    var job = state.download;
    if (!job) { slot.innerHTML = ''; return; }
    var pct = Math.max(0, Math.min(100, Math.round(job.percent || 0)));
    var card = slot.querySelector('.download-card');
    var sameRunning = card && card.dataset.jobId === job.id && job.status === 'running' &&
      card.dataset.cancelling === (job.cancelling ? '1' : '0');
    if (sameRunning) {
      var fill = card.querySelector('.progress > span');
      var bar = card.querySelector('.progress');
      if (fill) fill.style.width = pct + '%';
      if (bar) bar.setAttribute('aria-valuenow', String(pct));
      var pctEl = card.querySelector('.download-pct');
      if (pctEl) pctEl.textContent = pct + '%';
      var titleEl = card.querySelector('.download-title');
      if (titleEl) titleEl.textContent = job.title;
      var stageEl = card.querySelector('.download-stage');
      if (stageEl) stageEl.textContent = phaseText(job);
      var metaEl = card.querySelector('.download-meta');
      if (metaEl) metaEl.textContent = metaText(job);
      return;
    }
    slot.innerHTML = downloadCardHtml();
  }

  function siteCardHtml(site) {
    var mode = site.preferredMode === 'desktop' ? 'desktop' : 'phone';
    var tone = accentFor(site.id + '|' + site.url);
    var linked = state.notes.filter(function (n) { return n.siteId === site.id; }).length;
    var search = (site.title + ' ' + site.url + ' ' + (site.description || '')).toLowerCase();
    return '<article class="site-card' + (state.highlightSiteId === site.id ? ' just-added' : '') + '" data-site-id="' + escapeHtml(site.id) + '" data-search="' + escapeHtml(search) + '">' +
      '<button type="button" class="site-preview tone-' + tone + '" data-action="open-site" data-site-id="' + escapeHtml(site.id) + '" aria-label="' + escapeHtml(site.title) + ' saytini oflayn ochish">' +
        '<span class="site-preview-top"><span class="site-domain">' + escapeHtml(hostOf(site.url)) + '</span>' + (site.builtin ? '<span class="badge-soft">Namuna</span>' : '<span class="badge-soft">Oflayn</span>') + '</span>' +
        '<span class="site-monogram">' + escapeHtml(initialOf(site.title, site.url)) + '</span>' +
        '<span class="site-preview-lines" aria-hidden="true"><i></i><i></i><i></i></span>' +
        '<span class="site-open-hint">' + icon('play', 16) + ' Oflayn ochish</span>' +
      '</button>' +
      '<div class="site-body">' +
        '<div class="site-title-row">' +
          '<h4 title="' + escapeHtml(site.title) + '">' + escapeHtml(site.title) + '</h4>' +
          '<button type="button" class="icon-btn subtle" data-action="site-menu" data-site-id="' + escapeHtml(site.id) + '" aria-label="Sayt amallari" title="Sayt amallari">' + icon('more', 18) + '</button>' +
        '</div>' +
        '<p class="site-url" title="' + escapeHtml(site.url) + '">' + escapeHtml(cleanUrl(site.url)) + '</p>' +
        '<div class="site-meta">' +
          '<span>' + icon('file', 14) + (Number(site.pageCount) || 0) + ' sahifa</span>' +
          '<span>' + icon('layers', 14) + (Number(site.assetCount) || 0) + ' fayl</span>' +
          '<span>' + icon('drive', 14) + formatBytes(site.bytes) + '</span>' +
        '</div>' +
        '<div class="site-footer">' +
          '<div class="mode-switch" role="group" aria-label="Ochish rejimi">' +
            '<button type="button" class="mode-opt' + (mode === 'phone' ? ' active' : '') + '" data-action="set-site-mode" data-site-id="' + escapeHtml(site.id) + '" data-mode="phone" aria-pressed="' + (mode === 'phone') + '">' + icon('phone', 14) + 'Telefon</button>' +
            '<button type="button" class="mode-opt' + (mode === 'desktop' ? ' active' : '') + '" data-action="set-site-mode" data-site-id="' + escapeHtml(site.id) + '" data-mode="desktop" aria-pressed="' + (mode === 'desktop') + '">' + icon('monitor', 14) + 'Kompyuter</button>' +
          '</div>' +
          '<button type="button" class="btn btn-primary btn-sm" data-action="open-site" data-site-id="' + escapeHtml(site.id) + '">' + icon('play', 15) + '<span>Oflayn ochish</span></button>' +
        '</div>' +
        (linked ? '<div class="site-note-count">' + icon('note', 13) + linked + ' ta fikr bog‘langan</div>' : '') +
      '</div>' +
    '</article>';
  }

  function renderLibrary() {
    var sites = state.sites;
    var job = state.download;
    var cards = sites.map(siteCardHtml).join('');
    var hasSites = sites.length > 0;
    return '<div class="view view-library">' +
      '<header class="view-head">' +
        '<div><p class="eyebrow">Kutubxona</p><h1>Saqlangan saytlaringiz</h1><p class="lead">Internet bor-yo‘qligidan qat’i nazar, kerakli sahifalar yoningizda.</p></div>' +
        '<div class="view-head-actions"><button type="button" class="btn btn-secondary" data-action="open-demo">' + icon('book', 17) + '<span>Qo‘llanmani ochish</span></button></div>' +
      '</header>' +
      '<section class="hero" aria-labelledby="hero-title">' +
        '<div class="hero-glow" aria-hidden="true"></div>' +
        '<div class="hero-grid" aria-hidden="true"></div>' +
        '<div class="hero-copy">' +
          '<span class="hero-pill"><span class="dot"></span> Oflayn birinchi</span>' +
          '<h2 id="hero-title">Saytni to‘liq saqlang.<br><span>Keyin internetsiz oching.</span></h2>' +
          '<p>WebPro sahifalar, uslublar, rasmlar va shriftlarni yuklab oladi. Saqlangan saytni telefon yoki kompyuter ko‘rinishida istalgan payt ishga tushiring.</p>' +
        '</div>' +
        '<div class="hero-art" aria-hidden="true">' +
          '<div class="art-card art-a"><span class="art-dot"></span><span class="art-line w60"></span><span class="art-line w40"></span><span class="art-pill">Oflayn</span></div>' +
          '<div class="art-phone"><div class="art-phone-top"></div><div class="art-phone-block"></div><div class="art-phone-row"><i></i><i></i><i></i></div><div class="art-phone-line"></div><div class="art-phone-line short"></div></div>' +
          '<div class="art-card art-b"><span class="art-check">' + icon('check', 13) + '</span><span class="art-line w70"></span><span class="art-line w50"></span></div>' +
        '</div>' +
        '<form id="download-form" class="url-form" novalidate>' +
          '<div class="url-field">' +
            '<span class="url-icon">' + icon('globe', 19) + '</span>' +
            '<label class="sr-only" for="download-url">Sayt manzili</label>' +
            '<input id="download-url" type="text" inputmode="url" autocomplete="url" autocapitalize="none" spellcheck="false" placeholder="saytmanzili.uz" aria-describedby="download-hint">' +
            '<button type="submit" class="btn btn-primary btn-download" id="download-submit">' + icon('download', 17) + '<span>Yuklab olish</span></button>' +
          '</div>' +
          '<div class="url-foot">' +
            '<span class="url-hint" id="download-hint">' + icon('shield', 14) + 'HTML, CSS, rasm va shriftlar · Sahifa va hajm chegarasi yo‘q</span>' +
            '<div class="quick-row"><span>Tez sinash:</span>' +
              '<button type="button" data-action="quick-site" data-url="https://example.com">example.com</button>' +
              '<button type="button" data-action="quick-site" data-url="https://web.dev">web.dev</button>' +
            '</div>' +
          '</div>' +
          '<p id="download-error" class="form-error" role="alert" hidden></p>' +
        '</form>' +
      '</section>' +
      '<div id="download-slot">' + (job ? downloadCardHtml() : '') + '</div>' +
      '<section class="library-section" aria-labelledby="saved-title">' +
        '<div class="section-head">' +
          '<div><h3 id="saved-title">Saqlangan saytlar <span class="count-badge">' + sites.length + '</span></h3><p>Oflayn ochish uchun kartani tanlang.</p></div>' +
          (hasSites ? '<div class="section-tools"><label class="search-box" for="library-search">' + icon('search', 17) + '<input id="library-search" type="search" placeholder="Sayt qidirish" autocomplete="off" value="' + escapeHtml(state.libraryQuery) + '"></label></div>' : '') +
        '</div>' +
        (hasSites
          ? '<div id="sites-grid" class="sites-grid">' + cards + '</div>' +
            '<div id="sites-no-match" class="empty empty-sm" hidden><div class="empty-icon">' + icon('search', 24) + '</div><h4>Qidiruvga mos sayt topilmadi</h4><p>Boshqa nom yoki manzil bilan qidirib ko‘ring.</p></div>'
          : '<div class="empty"><div class="empty-icon">' + icon('folder', 28) + '</div><h4>Hozircha sayt saqlanmagan</h4><p>Yuqoridagi maydonga sayt manzilini kiriting va «Yuklab olish» tugmasini bosing. Saqlangan saytlar shu yerda paydo bo‘ladi.</p><button type="button" class="btn btn-primary" data-action="focus-download">' + icon('download', 16) + '<span>Birinchi saytni saqlash</span></button></div>') +
      '</section>' +
    '</div>';
  }

  function applyLibraryFilter() {
    var grid = document.getElementById('sites-grid');
    if (!grid) return;
    var q = (state.libraryQuery || '').trim().toLowerCase();
    var cards = grid.querySelectorAll('.site-card');
    var visible = 0;
    for (var i = 0; i < cards.length; i++) {
      var hay = cards[i].getAttribute('data-search') || '';
      var show = !q || hay.indexOf(q) >= 0;
      cards[i].hidden = !show;
      if (show) visible++;
    }
    var none = document.getElementById('sites-no-match');
    if (none) none.hidden = !(q && visible === 0);
  }

  // ---------------------------------------------------------------------
  // Sayt yuklab olish
  // ---------------------------------------------------------------------
  var pendingNet = new Map();
  var reqSeq = 0;

  function handleNetResult(reqId, payload) {
    var item = pendingNet.get(reqId);
    if (!item) return;
    pendingNet.delete(reqId);
    clearTimeout(item.timer);
    var data;
    try { data = JSON.parse(payload); } catch (e) { data = { ok: false, error: 'Server javobi buzilgan.' }; }
    item.resolve(data);
  }
  window.__webproNetText = handleNetResult;
  window.__webproNetFile = handleNetResult;

  function nativeRequest(method, args, timeoutMs) {
    return new Promise(function (resolve) {
      var reqId = 'r' + (++reqSeq) + '_' + Date.now().toString(36);
      // timeoutMs = 0 bo'lsa umumiy vaqt chegarasi qo'llanmaydi (katta fayllar uchun).
      var timer = timeoutMs > 0 ? setTimeout(function () {
        pendingNet.delete(reqId);
        resolve({ ok: false, error: 'Vaqt tugadi' });
      }, timeoutMs) : null;
      pendingNet.set(reqId, { resolve: resolve, timer: timer });
      try {
        if (method === 'netFetchText') {
          bridge.netFetchText(reqId, args[0], args[1], args[2]);
        } else if (method === 'netDownload') {
          bridge.netDownload(reqId, args[0], args[1], args[2], args[3], args[4], args[5]);
        } else {
          throw new Error('Noma’lum so‘rov');
        }
      } catch (err) {
        pendingNet.delete(reqId);
        clearTimeout(timer);
        resolve({ ok: false, error: (err && err.message) || 'So‘rov yuborilmadi.' });
      }
    });
  }

  function makeDownloaderApi(job) {
    return {
      fetchText: function (url, opts) {
        return nativeRequest('netFetchText', [opts.jobId, url, opts.desktop !== false], 0);
      },
      downloadBinary: function (url, siteId, relPath, opts) {
        return nativeRequest('netDownload', [opts.jobId, url, siteId, relPath, opts.desktop !== false, 0], 0);
      },
      writeText: function (siteId, relPath, text) {
        try { return Promise.resolve(bridge.writeTextFile(siteId, relPath, text)).then(function (ok) { return !!ok; }, function () { return false; }); } catch (e) { return Promise.resolve(false); }
      },
      onProgress: function (info) { onDownloadProgress(job, info); }
    };
  }

  function computePercent(job) {
    if (job.phase === 'fetch') return 4;
    var pagesTotal = Math.max(job.pagesTotal || 1, 1);
    var pageRatio = Math.min(1, (job.pagesDone || 0) / pagesTotal);
    var assetRatio = 1 - 1 / (1 + (job.assetsDone || 0) / 16);
    var value = Math.round(6 + pageRatio * 54 + assetRatio * 35);
    return Math.max(job.percent || 0, Math.min(95, value));
  }

  function setAwakeIfNeeded() {
    if (typeof bridge.setKeepAwake !== 'function') return;
    try { bridge.setKeepAwake(!!runningDownload()); } catch (e) { /* e'tiborsiz */ }
  }

  function onDownloadProgress(job, info) {
    if (state.download !== job || job.status !== 'running') return;
    job.phase = info.phase || job.phase;
    job.pagesDone = Number(info.pagesDone) || 0;
    job.pagesTotal = Math.max(Number(info.pagesTotal) || 1, job.pagesDone, 1);
    job.assetsDone = Number(info.assetsDone) || 0;
    job.bytes = Number(info.bytes) || 0;
    if (info.currentUrl) job.currentUrl = info.currentUrl;
    if (info.title) job.title = info.title;
    job.percent = computePercent(job);
    if (state.view === 'library') updateDownloadCard();
  }

  function showDownloadError(message) {
    showFormError('download-error', message);
  }

  async function startDownload(rawUrl, opts) {
    opts = opts || {};
    if (runningDownload()) {
      setView('library');
      toast('Avval joriy yuklab olish tugasin.', 'info');
      return;
    }
    state.libraryQuery = '';
    setView('library');
    hideFormError('download-error');
    var normalized;
    try {
      normalized = WebProDownloader.normalizeStartUrl(rawUrl);
    } catch (err) {
      showDownloadError(err.message || 'Manzil noto‘g‘ri.');
      return;
    }
    var input = document.getElementById('download-url');
    if (input) input.value = normalized;

    var siteId = makeId('s');
    var job = {
      id: siteId,
      requestedUrl: normalized,
      url: normalized,
      title: (opts.presetTitle && String(opts.presetTitle).trim()) || hostOf(normalized),
      status: 'running',
      phase: 'start',
      pagesDone: 0,
      pagesTotal: 1,
      assetsDone: 0,
      assetsFailed: 0,
      bytes: 0,
      percent: 4,
      currentUrl: normalized,
      error: '',
      cancelled: false,
      cancelling: false,
      startedAt: Date.now(),
      downloader: null
    };
    state.download = job;
    updateDownloadCard();
    setAwakeIfNeeded();
    var downloader = WebProDownloader.createDownloader(makeDownloaderApi(job));
    job.downloader = downloader;

    try {
      var result = await downloader.download(siteId, normalized);
      if (job.cancelled) {
        var cErr = new Error('Yuklab olish bekor qilindi.');
        cErr.cancelled = true;
        throw cErr;
      }
      var now = nowIso();
      var site = {
        id: siteId,
        url: result.url || normalized,
        title: result.title || job.title,
        description: result.description || '',
        entry: result.entry || 'index.html',
        pageCount: Number(result.pageCount) || 1,
        assetCount: Number(result.assetCount) || 0,
        assetsFailed: Number(result.assetsFailed) || 0,
        pagesFailed: Number(result.pagesFailed) || 0,
        bytes: Number(result.bytes) || 0,
        builtin: false,
        preferredMode: state.settings.defaultMode === 'desktop' ? 'desktop' : 'phone',
        createdAt: now,
        lastOpenedAt: null
      };
      state.sites.unshift(site);
      saveSites();
      state.download = null;
      state.highlightSiteId = siteId;
      hideFormError('download-error');
      updateChrome();
      if (state.view === 'library') {
        renderView();
        var added = mainEl.querySelector('.site-card.just-added');
        if (added && added.scrollIntoView) {
          setTimeout(function () {
            try { added.scrollIntoView({ behavior: 'smooth', block: 'nearest' }); } catch (e) { /* eski WebView */ }
          }, 80);
        }
      }
      toast('«' + site.title + '» oflayn saqlandi.', 'success');
      setTimeout(function () {
        if (state.highlightSiteId === siteId) {
          state.highlightSiteId = '';
          var card = mainEl.querySelector('.site-card.just-added');
          if (card) card.classList.remove('just-added');
        }
      }, 2800);
    } catch (err) {
      if (job.cancelled || (err && err.cancelled)) {
        try { bridge.deleteSite(siteId); } catch (e) { /* e'tiborsiz */ }
        if (state.download === job) state.download = null;
        updateChrome();
        if (state.view === 'library') renderView();
        toast('Yuklab olish bekor qilindi.', 'info');
      } else {
        try { bridge.deleteSite(siteId); } catch (e) { /* e'tiborsiz */ }
        job.status = 'error';
        job.cancelling = false;
        job.error = (err && err.message) || 'Yuklab olishda xatolik yuz berdi.';
        if (state.view === 'library') updateDownloadCard();
        updateChrome();
        toast('Yuklab bo‘lmadi: ' + job.error, 'error');
      }
    } finally {
      try { bridge.finishJob(siteId); } catch (e) { /* e'tiborsiz */ }
      setAwakeIfNeeded();
    }
  }

  function cancelDownload() {
    var job = runningDownload();
    if (!job || job.cancelling) return;
    job.cancelled = true;
    job.cancelling = true;
    try { if (job.downloader) job.downloader.cancel(); } catch (e) { /* e'tiborsiz */ }
    try { bridge.cancelJob(job.id); } catch (e) { /* e'tiborsiz */ }
    updateDownloadCard();
  }
  function dismissDownload() {
    if (state.download && state.download.status === 'error') {
      state.download = null;
      updateDownloadCard();
      updateChrome();
    }
  }
  function retryDownload() {
    var job = state.download;
    if (!job || job.status !== 'error') return;
    var url = job.requestedUrl || job.url;
    state.download = null;
    startDownload(url, { presetTitle: job.title });
  }

  // ---------------------------------------------------------------------
  // Sayt amallari
  // ---------------------------------------------------------------------
  function openSite(site) {
    if (!site) return;
    var mode = site.preferredMode === 'desktop' ? 'desktop' : 'phone';
    var ok = false;
    try { ok = bridge.openSite(site.id, site.title || '', site.entry || 'index.html', mode); } catch (e) { ok = false; }
    if (!ok) {
      toast('Saytni ochib bo‘lmadi. Qayta urinib ko‘ring.', 'error');
      return;
    }
    site.lastOpenedAt = nowIso();
    saveSites();
  }
  function openSiteById(id) {
    openSite(state.sites.filter(function (s) { return s.id === id; })[0]);
  }
  function setSiteMode(id, mode) {
    var site = state.sites.filter(function (s) { return s.id === id; })[0];
    if (!site) return;
    site.preferredMode = mode === 'desktop' ? 'desktop' : 'phone';
    saveSites();
    if (state.view === 'library') renderView();
  }
  function openDemo() {
    var demo = state.sites.filter(function (s) { return s.id === 'demo'; })[0];
    if (!demo) {
      var ok = false;
      try { ok = typeof bridge.restoreDemo === 'function' ? !!bridge.restoreDemo() : false; } catch (e) { ok = false; }
      if (!ok) { toast('Qo‘llanmani tiklab bo‘lmadi.', 'error'); return; }
      demo = createDemoSite();
      state.sites.unshift(demo);
      saveSites();
      updateChrome();
    }
    if (state.view === 'library') renderView();
    openSite(demo);
  }
  function restoreDemoAction(openAfter) {
    var ok = false;
    try { ok = typeof bridge.restoreDemo === 'function' ? !!bridge.restoreDemo() : false; } catch (e) { ok = false; }
    if (!ok) { toast('Qo‘llanmani tiklab bo‘lmadi.', 'error'); return; }
    var demo = state.sites.filter(function (s) { return s.id === 'demo'; })[0];
    if (!demo) {
      demo = createDemoSite();
      state.sites.unshift(demo);
      saveSites();
    }
    toast('Namuna qo‘llanma tiklandi.', 'success');
    if (openAfter) { updateChrome(); setView('library'); openSite(demo); }
    else { updateChrome(); renderView(); }
  }
  function confirmDeleteSite(id) {
    var site = state.sites.filter(function (s) { return s.id === id; })[0];
    if (!site) { closeModal(); return; }
    openConfirm({
      title: 'Saytni o‘chirasizmi?',
      body: '«' + site.title + '» va uning barcha oflayn fayllari qurilmadan o‘chiriladi. Saytga bog‘langan fikrlar saqlanib qoladi.',
      confirmLabel: 'O‘chirish',
      danger: true,
      onConfirm: function () {
        try { bridge.deleteSite(site.id); } catch (e) { /* e'tiborsiz */ }
        state.sites = state.sites.filter(function (s) { return s.id !== site.id; });
        saveSites();
        closeModal();
        if (state.view === 'library') renderView(); else updateChrome();
        toast('Sayt o‘chirildi.', 'info');
      }
    });
  }
  function confirmDeleteAllSites() {
    if (!state.sites.length) { toast('O‘chirish uchun sayt yo‘q.', 'info'); return; }
    openConfirm({
      title: 'Barcha saytlarni o‘chirasizmi?',
      body: 'Saqlangan barcha saytlar va ularning oflayn fayllari qurilmadan o‘chiriladi. Fikrlaringiz saqlanib qoladi.',
      confirmLabel: 'Hammasini o‘chirish',
      danger: true,
      onConfirm: function () {
        state.sites.forEach(function (s) { try { bridge.deleteSite(s.id); } catch (e) { /* e'tiborsiz */ } });
        state.sites = [];
        state.libraryQuery = '';
        saveSites();
        closeModal();
        renderView();
        toast('Barcha saytlar o‘chirildi.', 'info');
      }
    });
  }
  function openSiteMenu(id) {
    var site = state.sites.filter(function (s) { return s.id === id; })[0];
    if (!site) return;
    setModal({ type: 'site-menu', siteId: id });
  }
  async function copyText(text) {
    try {
      if (navigator.clipboard && navigator.clipboard.writeText) {
        await navigator.clipboard.writeText(text);
        return true;
      }
    } catch (e) { /* fallback */ }
    try {
      var ta = document.createElement('textarea');
      ta.value = text;
      ta.setAttribute('readonly', '');
      ta.style.position = 'fixed';
      ta.style.left = '-9999px';
      ta.style.opacity = '0';
      document.body.appendChild(ta);
      ta.select();
      var ok = document.execCommand('copy');
      document.body.removeChild(ta);
      return ok;
    } catch (e) { return false; }
  }

  // ---------------------------------------------------------------------
  // Onlayn rejim
  // ---------------------------------------------------------------------
  function addHistory(url, title) {
    url = stripHash(url);
    var item = { url: url, title: title || hostOf(url), openedAt: nowIso() };
    state.history = [item].concat(state.history.filter(function (h) { return h.url !== url; })).slice(0, 12);
    saveHistory();
  }
  function openOnline(rawUrl, title, opts) {
    opts = opts || {};
    var normalized;
    try {
      normalized = WebProDownloader.normalizeStartUrl(rawUrl);
    } catch (err) {
      if (opts.fromForm) showFormError('online-error', err.message || 'Manzil noto‘g‘ri.');
      else toast(err.message || 'Manzil noto‘g‘ri.', 'error');
      return false;
    }
    hideFormError('online-error');
    var input = document.getElementById('online-url');
    if (input) input.value = normalized;
    var mode = state.settings.defaultMode === 'desktop' ? 'desktop' : 'phone';
    var ok = false;
    try { ok = bridge.openOnline(normalized, title || '', mode); } catch (e) { ok = false; }
    if (!ok) {
      if (opts.fromForm) showFormError('online-error', 'Saytni ochib bo‘lmadi. Manzilni tekshiring.');
      else toast('Saytni ochib bo‘lmadi. Manzilni tekshiring.', 'error');
      return false;
    }
    addHistory(normalized, title || hostOf(normalized));
    if (state.view === 'online') renderView();
    return true;
  }
  function clearHistoryAction() {
    if (!state.history.length) return;
    state.history = [];
    saveHistory();
    if (state.view === 'online' || state.view === 'settings') renderView();
    toast('Onlayn tarix tozalandi.', 'info');
  }

  function historyRowHtml(h) {
    var title = h.title || hostOf(h.url);
    return '<div class="history-row">' +
      '<button type="button" class="history-main" data-action="open-online" data-url="' + escapeHtml(h.url) + '" data-title="' + escapeHtml(title) + '">' +
        '<span class="history-dot">' + icon('globe', 16) + '</span>' +
        '<span class="history-text"><strong>' + escapeHtml(title) + '</strong><small>' + escapeHtml(cleanUrl(h.url)) + '</small></span>' +
      '</button>' +
      '<span class="history-time">' + escapeHtml(timeAgo(h.openedAt)) + '</span>' +
      '<button type="button" class="icon-btn" data-action="download-url" data-url="' + escapeHtml(h.url) + '" aria-label="Oflayn saqlash" title="Oflayn saqlash">' + icon('download', 17) + '</button>' +
      '<button type="button" class="icon-btn" data-action="open-online" data-url="' + escapeHtml(h.url) + '" data-title="' + escapeHtml(title) + '" aria-label="Ochish" title="Ochish">' + icon('external', 17) + '</button>' +
    '</div>';
  }

  function renderOnline() {
    var quick = QUICK_LINKS.map(function (q) {
      return '<button type="button" class="quick-card" data-action="open-online" data-url="' + escapeHtml(q.url) + '" data-title="' + escapeHtml(q.title) + '">' +
        '<span class="quick-mono tone-' + q.tone + '">' + escapeHtml(q.letter) + '</span>' +
        '<span class="quick-text"><strong>' + escapeHtml(q.title) + '</strong><small>' + escapeHtml(q.note) + ' · ' + escapeHtml(hostOf(q.url)) + '</small></span>' +
        icon('external', 16) +
      '</button>';
    }).join('');
    var history = state.history.length
      ? '<section class="online-section" aria-labelledby="history-title">' +
          '<div class="section-head"><div><h3 id="history-title">Oxirgi ochilganlar</h3><p>Onlayn ko‘rgan sahifalaringiz.</p></div><button type="button" class="link-btn" data-action="clear-history">Tarixni tozalash</button></div>' +
          '<div class="history-list">' + state.history.map(historyRowHtml).join('') + '</div>' +
        '</section>'
      : '';
    return '<div class="view view-online">' +
      '<header class="view-head"><div><p class="eyebrow">Onlayn</p><h1>Internetda oching</h1><p class="lead">Saytlarni to‘g‘ridan-to‘g‘ri ko‘ring. Yoqqanini bir bosishda oflayn saqlab qo‘ying.</p></div></header>' +
      '<section class="online-panel">' +
        '<form id="online-form" class="online-form" novalidate>' +
          '<div class="url-field url-field-light">' +
            '<span class="url-icon">' + icon('globe', 19) + '</span>' +
            '<label class="sr-only" for="online-url">Onlayn ochish uchun manzil</label>' +
            '<input id="online-url" type="text" inputmode="url" autocomplete="url" autocapitalize="none" spellcheck="false" placeholder="https://sayt.uz" aria-describedby="online-note">' +
            '<button type="submit" class="btn btn-primary" id="online-submit">' + icon('arrow-right', 17) + '<span>Ochish</span></button>' +
          '</div>' +
          '<p id="online-error" class="form-error" role="alert" hidden></p>' +
          '<p class="online-note" id="online-note">' + icon('info', 15) + '<span>Onlayn sahifada yuqoridagi <strong>Saqlash</strong> tugmasini bossangiz, WebPro saytning oflayn nusxasini tayyorlaydi.</span></p>' +
        '</form>' +
      '</section>' +
      '<section class="feature-row" aria-label="Onlayn rejim imkoniyatlari">' +
        '<div class="feature-card"><span class="feature-icon teal">' + icon('wifi', 20) + '</span><h4>Darhol oching</h4><p>Internetga ulanganingizda har qanday ochiq saytni WebPro ichida ko‘ring.</p></div>' +
        '<div class="feature-card"><span class="feature-icon lime">' + icon('download', 20) + '</span><h4>Bir bosishda saqlang</h4><p>Yoqqan sahifani oflayn nusxaga aylantiring — keyin internetsiz o‘qing.</p></div>' +
        '<div class="feature-card"><span class="feature-icon blue">' + icon('monitor', 20) + '</span><h4>Istalgan ko‘rinish</h4><p>Telefon yoki kompyuter versiyasini tanlang. Ko‘rinishni istalgan payt almashtiring.</p></div>' +
      '</section>' +
      '<section class="online-section" aria-labelledby="quick-title">' +
        '<div class="section-head"><div><h3 id="quick-title">Tez havolalar</h3><p>Ko‘p ochiladigan saytlar.</p></div></div>' +
        '<div class="quick-grid">' + quick + '</div>' +
      '</section>' +
      history +
    '</div>';
  }

  // ---------------------------------------------------------------------
  // Fikrlar
  // ---------------------------------------------------------------------
  function sortedNotes() {
    return state.notes.slice().sort(function (a, b) {
      var pinDiff = (b.pinned ? 1 : 0) - (a.pinned ? 1 : 0);
      if (pinDiff !== 0) return pinDiff;
      return String(b.updatedAt || '').localeCompare(String(a.updatedAt || ''));
    });
  }
  function parseTags(raw) {
    var out = [];
    String(raw || '').split(',').forEach(function (part) {
      var t = part.trim().replace(/^#+/, '').trim();
      if (!t) return;
      t = t.slice(0, 24);
      var exists = out.some(function (x) { return x.toLowerCase() === t.toLowerCase(); });
      if (!exists && out.length < 6) out.push(t);
    });
    return out;
  }
  function tagsHtml(tags) {
    if (!Array.isArray(tags) || !tags.length) return '';
    return tags.map(function (t) { return '<span class="tag">#' + escapeHtml(t) + '</span>'; }).join('');
  }
  function noteSnippet(body) {
    var s = String(body || '')
      .replace(/```[\s\S]*?```/g, ' ')
      .replace(/[#>*_`~]/g, ' ')
      .replace(/\[([^\]]+)\]\([^)]*\)/g, '$1')
      .replace(/\s+/g, ' ')
      .trim();
    return s.length > 150 ? s.slice(0, 150).trim() + '…' : (s || 'Matn kiritilmagan.');
  }
  function noteSiteHtml(note) {
    var site = note.siteId ? state.sites.filter(function (s) { return s.id === note.siteId; })[0] : null;
    if (site) return '<span class="site-chip">' + icon('globe', 13) + escapeHtml(site.title) + '</span>';
    if (note.siteId) return '<span class="site-chip muted">' + icon('globe', 13) + 'Sayt o‘chirilgan</span>';
    return '';
  }
  function noteCardHtml(note) {
    var site = note.siteId ? state.sites.filter(function (s) { return s.id === note.siteId; })[0] : null;
    var hay = [note.title, note.body, (note.tags || []).join(' '), site ? site.title : ''].join(' ').toLowerCase();
    return '<article class="note-card' + (note.pinned ? ' is-pinned' : '') + (state.highlightNoteId === note.id ? ' just-added' : '') + '" data-note-id="' + escapeHtml(note.id) + '" data-search="' + escapeHtml(hay) + '">' +
      '<button type="button" class="note-main" data-action="open-note" data-note-id="' + escapeHtml(note.id) + '" aria-label="' + escapeHtml(note.title) + ' fikrini o‘qish">' +
        '<span class="note-top">' +
          '<span class="note-type">' + icon('note', 14) + (note.pinned ? 'Qadalgan fikr' : 'Fikr') + '</span>' +
          '<span class="note-date">' + escapeHtml(timeAgo(note.updatedAt)) + '</span>' +
        '</span>' +
        '<strong class="note-title">' + escapeHtml(note.title || 'Nomsiz fikr') + '</strong>' +
        '<span class="note-snippet">' + escapeHtml(noteSnippet(note.body)) + '</span>' +
        '<span class="note-tags">' + tagsHtml(note.tags) + noteSiteHtml(note) + '</span>' +
      '</button>' +
      '<div class="note-side">' +
        '<button type="button" class="icon-btn note-pin' + (note.pinned ? ' active' : '') + '" data-action="toggle-pin" data-note-id="' + escapeHtml(note.id) + '" aria-label="' + (note.pinned ? 'Qadaldan olish' : 'Qadash') + '" title="' + (note.pinned ? 'Qadaldan olish' : 'Qadash') + '">' + icon('pin', 16) + '</button>' +
        '<button type="button" class="icon-btn" data-action="edit-note" data-note-id="' + escapeHtml(note.id) + '" aria-label="Tahrirlash" title="Tahrirlash">' + icon('pencil', 16) + '</button>' +
      '</div>' +
    '</article>';
  }
  function renderNotes() {
    var notes = sortedNotes();
    var has = notes.length > 0;
    return '<div class="view view-notes">' +
      '<header class="view-head">' +
        '<div><p class="eyebrow">Fikrlar</p><h1>Fikrlar va g‘oyalar</h1><p class="lead">O‘qiganlaringizdan tug‘ilgan fikrlarni yozing, tahrirlang va saytlarga bog‘lang.</p></div>' +
        '<div class="view-head-actions"><button type="button" class="btn btn-primary" data-action="new-note">' + icon('plus', 17) + '<span>Yangi fikr</span></button></div>' +
      '</header>' +
      (has
        ? '<div class="notes-toolbar"><label class="search-box" for="notes-search">' + icon('search', 17) + '<input id="notes-search" type="search" placeholder="Fikrlar ichidan qidirish" autocomplete="off" value="' + escapeHtml(state.noteQuery) + '"></label><span class="notes-total">' + notes.length + ' ta fikr</span></div>' +
          '<div id="notes-list" class="notes-grid">' + notes.map(noteCardHtml).join('') + '</div>' +
          '<div id="notes-no-match" class="empty empty-sm" hidden><div class="empty-icon">' + icon('search', 24) + '</div><h4>Qidiruvga mos fikr topilmadi</h4><p>Boshqa so‘z bilan qidirib ko‘ring yoki yangi fikr yozing.</p></div>'
        : '<div class="empty"><div class="empty-icon">' + icon('note', 28) + '</div><h4>Hali fikr yozilmagan</h4><p>Birinchi fikringizni yozing: kitobdan parcha, ish g‘oyasi yoki saytdan muhim ma’lumot. Keyin uni tahrirlashingiz mumkin.</p><button type="button" class="btn btn-primary" data-action="new-note">' + icon('plus', 16) + '<span>Birinchi fikrni yozish</span></button></div>') +
    '</div>';
  }
  function applyNotesFilter() {
    var grid = document.getElementById('notes-list');
    if (!grid) return;
    var q = (state.noteQuery || '').trim().toLowerCase();
    var cards = grid.querySelectorAll('.note-card');
    var visible = 0;
    for (var i = 0; i < cards.length; i++) {
      var hay = cards[i].getAttribute('data-search') || '';
      var show = !q || hay.indexOf(q) >= 0;
      cards[i].hidden = !show;
      if (show) visible++;
    }
    var none = document.getElementById('notes-no-match');
    if (none) none.hidden = !(q && visible === 0);
  }

  function inlineMd(text) {
    var t = escapeHtml(text);
    t = t.replace(/`([^`]+)`/g, '<code>$1</code>');
    t = t.replace(/\*\*([^*]+)\*\*/g, '<strong>$1</strong>');
    t = t.replace(/(^|[^*])\*([^*\n]+)\*/g, '$1<em>$2</em>');
    t = t.replace(/\[([^\]]+)\]\((https?:\/\/[^\s)]+)\)/g, '<a href="$2" data-note-link="1">$1</a>');
    return t;
  }
  function renderMarkdown(src) {
    var lines = String(src || '').replace(/\r\n/g, '\n').split('\n');
    var html = '';
    var para = [], list = null, quote = [], code = [], inCode = false;
    function flushPara() { if (para.length) { html += '<p>' + para.map(inlineMd).join('<br>') + '</p>'; para = []; } }
    function flushList() { if (list) { html += '</' + list + '>'; list = null; } }
    function flushQuote() { if (quote.length) { html += '<blockquote>' + quote.map(inlineMd).join('<br>') + '</blockquote>'; quote = []; } }
    function flushAll() { flushPara(); flushList(); flushQuote(); }
    for (var i = 0; i < lines.length; i++) {
      var line = lines[i];
      if (/^```/.test(line.trim())) {
        if (inCode) { html += '<pre><code>' + escapeHtml(code.join('\n')) + '</code></pre>'; code = []; inCode = false; }
        else { flushAll(); inCode = true; }
        continue;
      }
      if (inCode) { code.push(line); continue; }
      if (/^\s*$/.test(line)) { flushAll(); continue; }
      var m;
      if ((m = line.match(/^(#{1,3})\s+(.*)$/))) {
        flushAll();
        var lvl = Math.min(3, m[1].length) + 2;
        html += '<h' + lvl + '>' + inlineMd(m[2]) + '</h' + lvl + '>';
        continue;
      }
      if ((m = line.match(/^\s*[-*]\s+(.*)$/))) {
        flushPara(); flushQuote();
        if (list !== 'ul') { flushList(); html += '<ul>'; list = 'ul'; }
        html += '<li>' + inlineMd(m[1]) + '</li>';
        continue;
      }
      if ((m = line.match(/^\s*\d+[.)]\s+(.*)$/))) {
        flushPara(); flushQuote();
        if (list !== 'ol') { flushList(); html += '<ol>'; list = 'ol'; }
        html += '<li>' + inlineMd(m[1]) + '</li>';
        continue;
      }
      if ((m = line.match(/^>\s?(.*)$/))) {
        flushPara(); flushList();
        quote.push(m[1]);
        continue;
      }
      flushList(); flushQuote();
      para.push(line);
    }
    if (inCode) html += '<pre><code>' + escapeHtml(code.join('\n')) + '</code></pre>';
    flushAll();
    return html || '<p class="muted">Matn kiritilmagan.</p>';
  }

  function openNoteView(id) {
    var note = state.notes.filter(function (n) { return n.id === id; })[0];
    if (!note) return;
    setModal({ type: 'note-view', noteId: id });
  }
  function siteOptionsHtml(selectedId) {
    var opts = '<option value="">Umumiy (saytsiz)</option>';
    state.sites.forEach(function (s) {
      opts += '<option value="' + escapeHtml(s.id) + '"' + (s.id === selectedId ? ' selected' : '') + '>' + escapeHtml(s.title) + '</option>';
    });
    return opts;
  }
  function openNoteEditor(noteId, opts) {
    opts = opts || {};
    var existing = noteId ? state.notes.filter(function (n) { return n.id === noteId; })[0] : null;
    var draft = existing
      ? { id: existing.id, title: existing.title || '', body: existing.body || '', tags: (existing.tags || []).join(', '), siteId: existing.siteId || '' }
      : { id: null, title: opts.presetTitle || '', body: opts.presetBody || '', tags: '', siteId: opts.presetSiteId || '' };
    setModal({ type: 'note-edit', noteId: existing ? existing.id : null, draft: draft });
  }
  function renderNoteView(note) {
    var isPinned = !!note.pinned;
    return '<div class="modal-panel note-panel" role="dialog" aria-modal="true" aria-labelledby="modal-note-title">' +
      '<div class="modal-head">' +
        '<div><p class="eyebrow">Fikr</p><h2 id="modal-note-title">' + escapeHtml(note.title || 'Nomsiz fikr') + '</h2></div>' +
        '<button type="button" class="icon-btn" data-action="close-modal" aria-label="Yopish">' + icon('x', 20) + '</button>' +
      '</div>' +
      '<div class="note-meta">' + tagsHtml(note.tags) + noteSiteHtml(note) + '<span class="meta-time">' + icon('clock', 14) + escapeHtml(timeAgo(note.updatedAt)) + '</span></div>' +
      '<div class="note-content">' + renderMarkdown(note.body) + '</div>' +
      '<div class="modal-foot">' +
        '<button type="button" class="btn btn-ghost danger" data-action="delete-note" data-note-id="' + escapeHtml(note.id) + '">' + icon('trash', 16) + '<span>O‘chirish</span></button>' +
        '<div class="foot-right">' +
          '<button type="button" class="btn btn-secondary" data-action="toggle-pin" data-note-id="' + escapeHtml(note.id) + '">' + icon('pin', 16) + '<span>' + (isPinned ? 'Qadaldan olish' : 'Qadash') + '</span></button>' +
          '<button type="button" class="btn btn-primary" data-action="edit-note" data-note-id="' + escapeHtml(note.id) + '">' + icon('pencil', 16) + '<span>Tahrirlash</span></button>' +
        '</div>' +
      '</div>' +
    '</div>';
  }
  function renderNoteEditor(draft) {
    return '<div class="modal-panel note-panel editor-panel" role="dialog" aria-modal="true" aria-labelledby="modal-note-title">' +
      '<div class="modal-head">' +
        '<div><p class="eyebrow">' + (draft.id ? 'Tahrirlash' : 'Yangi fikr') + '</p><h2 id="modal-note-title">' + (draft.id ? 'Fikrni tahrirlang' : 'Yangi fikr yozing') + '</h2></div>' +
        '<button type="button" class="icon-btn" data-action="close-modal" aria-label="Yopish">' + icon('x', 20) + '</button>' +
      '</div>' +
      '<form id="note-form" class="note-form" novalidate>' +
        '<label class="field"><span>Sarlavha</span><input id="note-title" name="title" type="text" maxlength="120" autocomplete="off" placeholder="Masalan: Kitobdan muhim fikrlar" value="' + escapeHtml(draft.title) + '" data-autofocus></label>' +
        '<div class="field-row">' +
          '<label class="field"><span>Bog‘langan sayt <small>(ixtiyoriy)</small></span><select id="note-site" name="site">' + siteOptionsHtml(draft.siteId) + '</select></label>' +
          '<label class="field"><span>Yorliqlar <small>(vergul bilan)</small></span><input id="note-tags" name="tags" type="text" maxlength="120" autocomplete="off" placeholder="g‘oya, ish, o‘qish" value="' + escapeHtml(draft.tags) + '"></label>' +
        '</div>' +
        '<div class="field">' +
          '<div class="field-head"><span>Matn</span><span class="field-hint">Markdown: **qalin**, ## sarlavha, - ro‘yxat</span></div>' +
          '<div class="md-tools" role="toolbar" aria-label="Matn formatlash">' +
            '<button type="button" data-md="h2">Sarlavha</button>' +
            '<button type="button" data-md="bold"><strong>Qalin</strong></button>' +
            '<button type="button" data-md="list">Ro‘yxat</button>' +
            '<button type="button" data-md="quote">Iqtibos</button>' +
            '<button type="button" data-md="code">Kod</button>' +
            '<button type="button" data-md="link">Havola</button>' +
          '</div>' +
          '<textarea id="note-body" name="body" rows="9" placeholder="Fikringizni shu yerga yozing...">' + escapeHtml(draft.body) + '</textarea>' +
        '</div>' +
        '<p class="form-error" id="note-error" role="alert" hidden></p>' +
        '<div class="modal-foot">' +
          '<button type="button" class="btn btn-ghost" data-action="close-modal">Bekor qilish</button>' +
          '<button type="submit" class="btn btn-primary">' + icon('check', 17) + '<span>Saqlash</span></button>' +
        '</div>' +
      '</form>' +
    '</div>';
  }
  function applyMdFormat(type) {
    var ta = document.getElementById('note-body');
    if (!ta) return;
    var start = ta.selectionStart || 0;
    var end = ta.selectionEnd || 0;
    var value = ta.value;
    var selected = value.slice(start, end);
    var insert = '', selStart = 0, selEnd = 0;
    var lineStart = value.lastIndexOf('\n', start - 1) + 1;
    function prefixLines(prefix) {
      var block = value.slice(lineStart, end);
      var newBlock = block.split('\n').map(function (l) { return prefix + l; }).join('\n');
      var before = value.slice(0, lineStart);
      var after = value.slice(end);
      ta.value = before + newBlock + after;
      ta.selectionStart = lineStart;
      ta.selectionEnd = lineStart + newBlock.length;
      ta.focus();
    }
    if (type === 'h2') { prefixLines('## '); return; }
    if (type === 'list') { prefixLines('- '); return; }
    if (type === 'quote') { prefixLines('> '); return; }
    if (type === 'bold') {
      insert = '**' + (selected || 'qalin matn') + '**';
      selStart = start + 2; selEnd = selStart + (selected || 'qalin matn').length;
    } else if (type === 'code') {
      insert = selected.indexOf('\n') >= 0 ? '```\n' + selected + '\n```' : '`' + (selected || 'kod') + '`';
      selStart = start + (selected.indexOf('\n') >= 0 ? 4 : 1);
      selEnd = selStart + (selected || 'kod').length;
    } else if (type === 'link') {
      var label = selected || 'havola matni';
      insert = '[' + label + '](https://)';
      selStart = start + label.length + 3; selEnd = selStart + 8;
    }
    ta.value = value.slice(0, start) + insert + value.slice(end);
    ta.focus();
    try { ta.setSelectionRange(selStart, selEnd); } catch (e) { /* e'tiborsiz */ }
  }
  function saveNoteFromForm() {
    var titleEl = document.getElementById('note-title');
    var bodyEl = document.getElementById('note-body');
    var siteEl = document.getElementById('note-site');
    var tagsEl = document.getElementById('note-tags');
    if (!titleEl || !bodyEl) return;
    var title = titleEl.value.trim();
    var body = bodyEl.value;
    if (!title) { showFormError('note-error', 'Fikrga sarlavha yozing.'); titleEl.focus(); return; }
    if (!body.trim()) { showFormError('note-error', 'Fikr matnini yozing.'); bodyEl.focus(); return; }
    hideFormError('note-error');
    var siteId = siteEl ? siteEl.value : '';
    if (siteId && !state.sites.some(function (s) { return s.id === siteId; })) siteId = '';
    var tags = parseTags(tagsEl ? tagsEl.value : '');
    var now = nowIso();
    var wasNew = !(state.modal && state.modal.noteId);
    var note;
    if (!wasNew) {
      note = state.notes.filter(function (n) { return n.id === state.modal.noteId; })[0];
      if (!note) { closeModal(); return; }
      note.title = title; note.body = body; note.siteId = siteId; note.tags = tags; note.updatedAt = now;
    } else {
      note = { id: makeId('n'), title: title, body: body, siteId: siteId, tags: tags, pinned: false, createdAt: now, updatedAt: now };
      state.notes.unshift(note);
    }
    saveNotes();
    closeModal();
    state.view = 'notes';
    state.highlightNoteId = note.id;
    renderView();
    scrollTop();
    toast(wasNew ? 'Fikr saqlandi.' : 'Fikr yangilandi.', 'success');
    setTimeout(function () {
      if (state.highlightNoteId === note.id) {
        state.highlightNoteId = '';
        var card = mainEl.querySelector('.note-card.just-added');
        if (card) card.classList.remove('just-added');
      }
    }, 2600);
  }
  function togglePin(id) {
    var note = state.notes.filter(function (n) { return n.id === id; })[0];
    if (!note) return;
    note.pinned = !note.pinned;
    saveNotes();
    if (state.view === 'notes') renderView();
    updateChrome();
    if (state.modal && state.modal.type === 'note-view') renderModal();
    toast(note.pinned ? 'Fikr qadaldi.' : 'Fikr qadaldan olindi.', 'info');
  }
  function confirmDeleteNote(id) {
    var note = state.notes.filter(function (n) { return n.id === id; })[0];
    if (!note) { closeModal(); return; }
    openConfirm({
      title: 'Fikrni o‘chirasizmi?',
      body: '«' + (note.title || 'Nomsiz fikr') + '» butunlay o‘chiriladi. Bu amalni ortga qaytarib bo‘lmaydi.',
      confirmLabel: 'O‘chirish',
      danger: true,
      onConfirm: function () {
        state.notes = state.notes.filter(function (n) { return n.id !== id; });
        saveNotes();
        closeModal();
        if (state.view === 'notes') renderView(); else updateChrome();
        toast('Fikr o‘chirildi.', 'info');
      }
    });
  }

  // ---------------------------------------------------------------------
  // Fayl menejeri
  // ---------------------------------------------------------------------
  var IMAGE_EXT = { png: 1, jpg: 1, jpeg: 1, gif: 1, webp: 1, avif: 1, bmp: 1, ico: 1 };
  var TEXT_EXT = { html: 1, htm: 1, xhtml: 1, css: 1, js: 1, mjs: 1, json: 1, txt: 1, md: 1, markdown: 1, xml: 1, svg: 1, csv: 1, tsv: 1, yml: 1, yaml: 1, ini: 1, conf: 1, log: 1, map: 1, webmanifest: 1, ts: 1, tsx: 1, jsx: 1, py: 1, java: 1, c: 1, h: 1, cpp: 1, sh: 1, bat: 1 };
  var FONT_EXT = { woff: 1, woff2: 1, ttf: 1, otf: 1, eot: 1 };
  var MEDIA_EXT = { mp4: 1, webm: 1, mp3: 1, ogg: 1, wav: 1, m4a: 1, mov: 1 };

  function fsCall(name, args) {
    return new Promise(function (resolve) {
      if (!bridge || typeof bridge[name] !== 'function') {
        resolve({ ok: false, error: 'Bu amal bu muhitda mavjud emas.' });
        return;
      }
      var result;
      try {
        result = bridge[name].apply(bridge, args || []);
      } catch (err) {
        resolve({ ok: false, error: (err && err.message) || 'Amal bajarilmadi.' });
        return;
      }
      Promise.resolve(result).then(function (raw) {
        var data = raw;
        if (typeof raw === 'string') {
          try { data = JSON.parse(raw); } catch (e) { data = { ok: false, error: 'Server javobi buzilgan.' }; }
        }
        resolve(data && typeof data === 'object' ? data : { ok: false, error: 'Bo‘sh javob.' });
      }, function (err) {
        resolve({ ok: false, error: (err && err.message) || 'Amal bajarilmadi.' });
      });
    });
  }

  function validateEntryName(raw) {
    var name = String(raw == null ? '' : raw).trim();
    if (!name) return 'Nom kiriting.';
    if (name === '.' || name === '..') return 'Bu nomdan foydalanib bo‘lmaydi.';
    if (name.indexOf('/') >= 0 || name.indexOf('\\') >= 0) return 'Nomda / yoki \\ belgisi bo‘lmasin.';
    if (/[\u0000-\u001f\u007f]/.test(name)) return 'Nomda boshqaruv belgilari bo‘lmasin.';
    return '';
  }

  function extOf(name) {
    var s = String(name || '').toLowerCase();
    var i = s.lastIndexOf('.');
    return i > 0 ? s.slice(i + 1) : '';
  }
  function fileKind(name, isDir) {
    if (isDir) return 'folder';
    var ext = extOf(name);
    if (IMAGE_EXT[ext]) return 'image';
    if (TEXT_EXT[ext]) return 'text';
    if (FONT_EXT[ext]) return 'font';
    if (MEDIA_EXT[ext]) return 'media';
    return 'other';
  }
  function fileKindLabel(kind) {
    return { folder: 'Papka', image: 'Rasm', text: 'Matn', font: 'Shrift', media: 'Media', other: 'Fayl' }[kind] || 'Fayl';
  }
  function fileIconFor(kind) {
    if (kind === 'folder') return 'folder';
    if (kind === 'image') return 'image';
    if (kind === 'media') return 'play';
    return 'file';
  }
  function joinFsPath(dir, name) { return dir ? dir + '/' + name : name; }
  function baseName(path) {
    var p = String(path || '');
    var i = p.lastIndexOf('/');
    return i >= 0 ? p.slice(i + 1) : p;
  }
  function parentFsPath(path) {
    var p = String(path || '');
    var i = p.lastIndexOf('/');
    return i >= 0 ? p.slice(0, i) : '';
  }
  function siteById(id) {
    return state.sites.filter(function (s) { return s.id === id; })[0];
  }

  function loadFiles(path) {
    path = path || '';
    var token = ((state.files && state.files.token) || 0) + 1;
    state.filePath = path;
    state.files = { loading: true, error: '', entries: [], forPath: path, token: token };
    if (state.view === 'files') renderView();
    fsCall('fsList', [path]).then(function (res) {
      if (state.view !== 'files' || state.filePath !== path || !state.files || state.files.token !== token) return;
      if (!res || !res.ok) {
        state.files = { loading: false, error: (res && res.error) || 'Papkani o‘qib bo‘lmadi.', entries: [], forPath: path, token: token };
      } else {
        state.files = { loading: false, error: '', entries: Array.isArray(res.entries) ? res.entries : [], forPath: path, token: token };
      }
      renderView();
    });
  }
  function openFilesPath(path) {
    state.filePath = path || '';
    scrollTop();
    loadFiles(state.filePath);
  }
  function openFilesAt(path) {
    state.filePath = path || '';
    state.view = 'files';
    scrollTop();
    renderView();
    loadFiles(state.filePath);
  }

  function breadcrumbsHtml() {
    var path = state.filePath || '';
    var parts = path ? path.split('/') : [];
    if (!parts.length) {
      return '<span class="crumb current" aria-current="page">' + icon('folder', 14) + '<span>Fayllar</span></span>';
    }
    var html = '<button type="button" class="crumb" data-action="fs-goto" data-path="">' + icon('folder', 14) + '<span>Fayllar</span></button>';
    var acc = '';
    for (var i = 0; i < parts.length; i++) {
      acc = acc ? acc + '/' + parts[i] : parts[i];
      var label = parts[i];
      if (i === 0) {
        var s = siteById(parts[i]);
        if (s) label = s.title;
      }
      html += '<span class="crumb-sep" aria-hidden="true">' + icon('chevron', 12) + '</span>';
      if (i === parts.length - 1) html += '<span class="crumb current" aria-current="page">' + escapeHtml(label) + '</span>';
      else html += '<button type="button" class="crumb" data-action="fs-goto" data-path="' + escapeHtml(acc) + '">' + escapeHtml(label) + '</button>';
    }
    return html;
  }

  function fileRowHtml(entry, isRoot) {
    var isDir = !!entry.dir;
    var kind = fileKind(entry.name, isDir);
    var topSite = isDir && isRoot ? siteById(entry.name) : null;
    var title = topSite ? topSite.title : entry.name;
    var meta = isDir
      ? (topSite ? 'Sayt papkasi · ' + entry.name : 'Papka')
      : fileKindLabel(kind) + ' · ' + formatBytes(entry.size || 0);
    var canModify = !(isDir && isRoot);
    return '<div class="file-row" role="listitem">' +
      '<button type="button" class="file-main" data-action="fs-open" data-path="' + escapeHtml(entry.path) + '" data-dir="' + (isDir ? '1' : '0') + '" aria-label="' + escapeHtml((isDir ? 'Papkani ochish: ' : 'Faylni ochish: ') + title) + '">' +
        '<span class="file-ic kind-' + kind + '">' + icon(fileIconFor(kind), 19) + '</span>' +
        '<span class="file-info"><strong>' + escapeHtml(title) + '</strong><small>' + escapeHtml(meta) + '</small></span>' +
        (isDir ? '<span class="file-chev">' + icon('chevron', 16) + '</span>' : '') +
      '</button>' +
      (canModify
        ? '<div class="file-actions">' +
            '<button type="button" class="icon-btn" data-action="fs-rename" data-path="' + escapeHtml(entry.path) + '" aria-label="Nomini o‘zgartirish" title="Nomini o‘zgartirish">' + icon('pencil', 16) + '</button>' +
            '<button type="button" class="icon-btn" data-action="fs-delete" data-path="' + escapeHtml(entry.path) + '" aria-label="O‘chirish" title="O‘chirish">' + icon('trash', 16) + '</button>' +
          '</div>'
        : '') +
    '</div>';
  }

  function renderFiles() {
    var path = state.filePath || '';
    var isRoot = !path;
    var site = !isRoot ? siteById(path.split('/')[0]) : null;
    var current = state.files && state.files.forPath === path ? state.files : null;
    var loading = !current || current.loading;
    var err = (!loading && current) ? current.error : '';
    var entries = (!loading && !err && current) ? current.entries : [];
    var tools = '<div class="files-actions">' +
      (isRoot ? '' : '<button type="button" class="btn btn-primary btn-sm" data-action="fs-new-file">' + icon('plus', 15) + '<span>Yangi fayl</span></button>' +
        '<button type="button" class="btn btn-secondary btn-sm" data-action="fs-new-folder">' + icon('folder', 15) + '<span>Yangi papka</span></button>') +
      '<button type="button" class="icon-btn" data-action="fs-refresh" aria-label="Yangilash" title="Yangilash">' + icon('refresh', 17) + '</button>' +
      '</div>';
    var body = '';
    if (loading) {
      body = '<div class="files-state"><span class="spinner light" aria-hidden="true"></span><span>Fayllar yuklanmoqda…</span></div>';
    } else if (err) {
      body = '<div class="files-state files-state-error">' + icon('warning', 22) + '<strong>' + escapeHtml(err) + '</strong><button type="button" class="btn btn-secondary btn-sm" data-action="fs-retry">' + icon('refresh', 15) + '<span>Qayta urinish</span></button></div>';
    } else if (!entries.length) {
      body = '<div class="empty empty-sm"><div class="empty-icon">' + icon('folder', 24) + '</div><h4>' + (isRoot ? 'Hali sayt papkasi yo‘q' : 'Bu papka bo‘sh') + '</h4><p>' + (isRoot ? 'Kutubxonada sayt yuklab olsangiz, uning fayllari shu yerda paydo bo‘ladi.' : 'Yangi fayl yoki papka yarating.') + '</p>' + (isRoot ? '<button type="button" class="btn btn-primary" data-nav="library"><span>Kutubxonaga o‘tish</span></button>' : '') + '</div>';
    } else {
      body = '<div class="file-list" role="list">' + entries.map(function (e) { return fileRowHtml(e, isRoot); }).join('') + '</div>';
    }
    var summary = loading || err ? '' : (isRoot ? entries.length + ' ta sayt papkasi' : entries.length + ' ta element' + (site ? ' · ' + site.title : ''));
    return '<div class="view view-files">' +
      '<header class="view-head"><div><p class="eyebrow">Fayllar</p><h1>Fayl menejeri</h1><p class="lead">Saqlangan saytlarning fayllarini ko‘ring, tahrirlang, yangi fayl va papka yarating.</p></div></header>' +
      '<section class="files-panel" aria-label="Fayllar">' +
        '<div class="files-toolbar">' +
          '<nav class="breadcrumbs" aria-label="Joriy papka">' + breadcrumbsHtml() + '</nav>' +
          tools +
        '</div>' +
        (summary ? '<p class="files-summary">' + escapeHtml(summary) + '</p>' : '') +
        body +
      '</section>' +
    '</div>';
  }

  function siteIdFromFsPath(path) {
    var p = String(path || '');
    var slash = p.indexOf('/');
    var id = slash >= 0 ? p.slice(0, slash) : p;
    return siteById(id) ? id : '';
  }

  // Fayl o‘zgargach kutubxona kartasidagi hajm/sahifa sonini yangilaymiz.
  async function refreshSiteStats(siteId) {
    if (!siteId) return;
    var totals = { bytes: 0, pages: 0, assets: 0 };
    async function walk(dir) {
      var res = await fsCall('fsList', [dir]);
      if (!res || !res.ok) return;
      var entries = Array.isArray(res.entries) ? res.entries : [];
      for (var i = 0; i < entries.length; i++) {
        var e = entries[i];
        if (e.dir) {
          await walk(e.path);
        } else {
          totals.bytes += Number(e.size) || 0;
          if (/\.(?:html?|xhtml)$/i.test(String(e.name || ''))) totals.pages++;
          else totals.assets++;
        }
      }
    }
    await walk(siteId);
    var site = siteById(siteId);
    if (!site) return;
    site.bytes = totals.bytes;
    site.pageCount = totals.pages;
    site.assetCount = totals.assets;
    saveSites();
    updateChrome();
  }

  function openFileEntry(path, isDir) {
    if (isDir) { openFilesPath(path); return; }
    var entry = null;
    var list = (state.files && state.files.entries) || [];
    for (var i = 0; i < list.length; i++) {
      if (list[i].path === path) { entry = list[i]; break; }
    }
    openFilePreview(path, entry ? entry.name : baseName(path), entry ? entry.size : 0);
  }

  async function openFilePreview(path, name, size) {
    var kind = fileKind(name, false);
    if (kind === 'image') {
      var imgRes = await fsCall('fsReadBase64', [path]);
      if (!imgRes || !imgRes.ok) { toast((imgRes && imgRes.error) || 'Rasmni ochib bo‘lmadi.', 'error'); return; }
      setModal({ type: 'file-image', path: path, name: name, dataUrl: imgRes.dataUrl || '', size: Number(imgRes.size) || 0, mime: imgRes.mime || '' });
      return;
    }
    var res = await fsCall('fsReadText', [path]);
    if (res && res.ok) {
      setModal({ type: 'file-edit', path: path, name: name, content: res.text || '', size: Number(res.size) || 0 });
      return;
    }
    if (res && res.binary) {
      setModal({ type: 'file-binary', path: path, name: name, size: Number(res.size) || Number(size) || 0 });
      return;
    }
    toast((res && res.error) || 'Faylni ochib bo‘lmadi.', 'error');
  }

  function renderFileEditorModal(modal) {
    return '<div class="modal-panel file-panel" role="dialog" aria-modal="true" aria-labelledby="file-modal-title">' +
      '<div class="modal-head"><div><p class="eyebrow">Faylni tahrirlash</p><h2 id="file-modal-title">' + escapeHtml(modal.name) + '</h2><p class="file-path">' + escapeHtml(modal.path) + '</p></div>' +
        '<button type="button" class="icon-btn" data-action="close-modal" aria-label="Yopish">' + icon('x', 20) + '</button></div>' +
      '<form id="file-form" class="file-form" novalidate>' +
        '<label class="sr-only" for="file-editor">Fayl matni</label>' +
        '<textarea id="file-editor" class="code-editor" name="content" spellcheck="false" autocapitalize="off" autocomplete="off" wrap="off">' + escapeHtml(modal.content || '') + '</textarea>' +
        '<p class="form-error" id="file-error" role="alert" hidden></p>' +
        '<div class="modal-foot">' +
          '<span class="file-meta-line">' + icon('file', 14) + '<span>' + escapeHtml(fileKindLabel(fileKind(modal.name, false))) + ' · ' + escapeHtml(formatBytes(modal.size || 0)) + '</span></span>' +
          '<div class="foot-right"><button type="button" class="btn btn-secondary" data-action="close-modal">Yopish</button>' +
          '<button type="submit" class="btn btn-primary">' + icon('check', 17) + '<span>Saqlash</span></button></div>' +
        '</div>' +
      '</form>' +
    '</div>';
  }
  function renderFileImageModal(modal) {
    return '<div class="modal-panel file-panel" role="dialog" aria-modal="true" aria-labelledby="file-modal-title">' +
      '<div class="modal-head"><div><p class="eyebrow">Rasm ko‘rinishi</p><h2 id="file-modal-title">' + escapeHtml(modal.name) + '</h2><p class="file-path">' + escapeHtml(modal.path) + '</p></div>' +
        '<button type="button" class="icon-btn" data-action="close-modal" aria-label="Yopish">' + icon('x', 20) + '</button></div>' +
      '<div class="file-preview"><img src="' + escapeHtml(modal.dataUrl || '') + '" alt="' + escapeHtml(modal.name) + '"></div>' +
      '<div class="modal-foot">' +
        '<span class="file-meta-line">' + icon('image', 14) + '<span>Rasm · ' + escapeHtml(formatBytes(modal.size || 0)) + '</span></span>' +
        '<div class="foot-right"><button type="button" class="btn btn-secondary" data-action="close-modal">Yopish</button></div>' +
      '</div>' +
    '</div>';
  }
  function renderFileBinaryModal(modal) {
    return '<div class="modal-panel file-panel" role="dialog" aria-modal="true" aria-labelledby="file-modal-title">' +
      '<div class="modal-head"><div><p class="eyebrow">Fayl ma’lumoti</p><h2 id="file-modal-title">' + escapeHtml(modal.name) + '</h2><p class="file-path">' + escapeHtml(modal.path) + '</p></div>' +
        '<button type="button" class="icon-btn" data-action="close-modal" aria-label="Yopish">' + icon('x', 20) + '</button></div>' +
      '<div class="file-binary-note"><span class="file-ic kind-other">' + icon('file', 22) + '</span><div><strong>' + escapeHtml(formatBytes(modal.size || 0)) + '</strong><p>Bu ikkilik fayl. Uni matn muharririda tahrirlab bo‘lmaydi.</p></div></div>' +
      '<div class="modal-foot"><span class="file-meta-line">' + icon('info', 14) + '<span>' + escapeHtml(fileKindLabel(fileKind(modal.name, false))) + '</span></span>' +
        '<div class="foot-right"><button type="button" class="btn btn-secondary" data-action="close-modal">Yopish</button></div></div>' +
    '</div>';
  }
  function renderFileNewModal(modal) {
    return '<div class="modal-panel file-panel" role="dialog" aria-modal="true" aria-labelledby="file-modal-title">' +
      '<div class="modal-head"><div><p class="eyebrow">Yangi fayl</p><h2 id="file-modal-title">Fayl yarating</h2><p class="file-path">' + escapeHtml(modal.dir) + '/</p></div>' +
        '<button type="button" class="icon-btn" data-action="close-modal" aria-label="Yopish">' + icon('x', 20) + '</button></div>' +
      '<form id="file-new-form" novalidate>' +
        '<label class="field"><span>Fayl nomi</span><input id="file-new-name" name="name" type="text" autocomplete="off" autocapitalize="none" spellcheck="false" placeholder="masalan: yangi-sahifa.html" data-autofocus></label>' +
        '<p class="field-hint">Kengaytma fayl turini belgilaydi: .html, .css, .js, .txt va boshqalar. Fayl yaratilgach, muharrir ochiladi.</p>' +
        '<p class="form-error" id="file-new-error" role="alert" hidden></p>' +
        '<div class="modal-foot"><button type="button" class="btn btn-ghost" data-action="close-modal">Bekor qilish</button>' +
          '<button type="submit" class="btn btn-primary">' + icon('plus', 17) + '<span>Yaratish</span></button></div>' +
      '</form>' +
    '</div>';
  }
  function renderFolderNewModal(modal) {
    return '<div class="modal-panel file-panel" role="dialog" aria-modal="true" aria-labelledby="file-modal-title">' +
      '<div class="modal-head"><div><p class="eyebrow">Yangi papka</p><h2 id="file-modal-title">Papka yarating</h2><p class="file-path">' + escapeHtml(modal.dir) + '/</p></div>' +
        '<button type="button" class="icon-btn" data-action="close-modal" aria-label="Yopish">' + icon('x', 20) + '</button></div>' +
      '<form id="folder-new-form" novalidate>' +
        '<label class="field"><span>Papka nomi</span><input id="folder-new-name" name="name" type="text" autocomplete="off" autocapitalize="none" spellcheck="false" placeholder="masalan: rasmlar" data-autofocus></label>' +
        '<p class="field-hint">Papka joriy sayt papkasi ichida yaratiladi.</p>' +
        '<p class="form-error" id="folder-new-error" role="alert" hidden></p>' +
        '<div class="modal-foot"><button type="button" class="btn btn-ghost" data-action="close-modal">Bekor qilish</button>' +
          '<button type="submit" class="btn btn-primary">' + icon('folder', 17) + '<span>Yaratish</span></button></div>' +
      '</form>' +
    '</div>';
  }
  function renderFileRenameModal(modal) {
    return '<div class="modal-panel file-panel" role="dialog" aria-modal="true" aria-labelledby="file-modal-title">' +
      '<div class="modal-head"><div><p class="eyebrow">Nomni o‘zgartirish</p><h2 id="file-modal-title">' + escapeHtml(modal.name) + '</h2><p class="file-path">' + escapeHtml(modal.path) + '</p></div>' +
        '<button type="button" class="icon-btn" data-action="close-modal" aria-label="Yopish">' + icon('x', 20) + '</button></div>' +
      '<form id="file-rename-form" novalidate>' +
        '<label class="field"><span>Yangi nom</span><input id="file-rename-name" name="name" type="text" autocomplete="off" autocapitalize="none" spellcheck="false" value="' + escapeHtml(modal.name) + '" data-autofocus></label>' +
        '<p class="form-error" id="file-rename-error" role="alert" hidden></p>' +
        '<div class="modal-foot"><button type="button" class="btn btn-ghost" data-action="close-modal">Bekor qilish</button>' +
          '<button type="submit" class="btn btn-primary">' + icon('check', 17) + '<span>Saqlash</span></button></div>' +
      '</form>' +
    '</div>';
  }

  function openNewFileModal() {
    if (!state.filePath) { toast('Avval sayt papkasiga kiring.', 'info'); return; }
    setModal({ type: 'file-new', dir: state.filePath });
  }
  function openNewFolderModal() {
    if (!state.filePath) { toast('Avval sayt papkasiga kiring.', 'info'); return; }
    setModal({ type: 'folder-new', dir: state.filePath });
  }
  function openRenameModal(path) {
    if (!path) return;
    setModal({ type: 'file-rename', path: path, name: baseName(path) });
  }
  function confirmDeleteFs(path) {
    var name = baseName(path);
    var entry = null;
    var list = (state.files && state.files.entries) || [];
    for (var i = 0; i < list.length; i++) {
      if (list[i].path === path) { entry = list[i]; break; }
    }
    var isDir = !!(entry && entry.dir);
    openConfirm({
      title: isDir ? 'Papkani o‘chirasizmi?' : 'Faylni o‘chirasizmi?',
      body: '«' + name + '»' + (isDir ? ' va uning ichidagi barcha fayllar' : '') + ' butunlay o‘chiriladi. Bu amalni ortga qaytarib bo‘lmaydi.',
      confirmLabel: 'O‘chirish',
      danger: true,
      onConfirm: function () {
        closeModal();
        var currentDir = state.filePath;
        fsCall('fsDelete', [path]).then(function (res) {
          if (!res || !res.ok) { toast((res && res.error) || 'O‘chirib bo‘lmadi.', 'error'); return; }
          toast(isDir ? 'Papka o‘chirildi.' : 'Fayl o‘chirildi.', 'info');
          loadFiles(currentDir);
          refreshSiteStats(siteIdFromFsPath(currentDir));
        });
      }
    });
  }

  async function submitNewFile() {
    var modal = state.modal;
    if (!modal || modal.type !== 'file-new') return;
    var input = document.getElementById('file-new-name');
    var name = input ? input.value.trim() : '';
    var err = validateEntryName(name);
    if (err) { showFormError('file-new-error', err); if (input) input.focus(); return; }
    var dir = modal.dir || '';
    var path = joinFsPath(dir, name);
    if (state.files && state.files.forPath === dir && state.files.entries.some(function (e) { return e.name === name; })) {
      showFormError('file-new-error', 'Bu nomdagi fayl yoki papka allaqachon bor.');
      if (input) input.focus();
      return;
    }
    var btn = modalRoot.querySelector('#file-new-form button[type="submit"]');
    if (btn) btn.disabled = true;
    var res = await fsCall('fsWriteText', [path, '']);
    if (btn) btn.disabled = false;
    if (!res || !res.ok) {
      showFormError('file-new-error', (res && res.error) || 'Fayl yaratib bo‘lmadi.');
      if (input) input.focus();
      return;
    }
    hideFormError('file-new-error');
    setModal({ type: 'file-edit', path: path, name: name, content: '', size: 0 });
    toast('Fayl yaratildi. Endi tahrirlashingiz mumkin.', 'success');
    loadFiles(dir);
  }

  async function submitNewFolder() {
    var modal = state.modal;
    if (!modal || modal.type !== 'folder-new') return;
    var input = document.getElementById('folder-new-name');
    var name = input ? input.value.trim() : '';
    var err = validateEntryName(name);
    if (err) { showFormError('folder-new-error', err); if (input) input.focus(); return; }
    var dir = modal.dir || '';
    var path = joinFsPath(dir, name);
    if (state.files && state.files.forPath === dir && state.files.entries.some(function (e) { return e.name === name; })) {
      showFormError('folder-new-error', 'Bu nomdagi fayl yoki papka allaqachon bor.');
      if (input) input.focus();
      return;
    }
    var btn = modalRoot.querySelector('#folder-new-form button[type="submit"]');
    if (btn) btn.disabled = true;
    var res = await fsCall('fsMkdir', [path]);
    if (btn) btn.disabled = false;
    if (!res || !res.ok) {
      showFormError('folder-new-error', (res && res.error) || 'Papkani yaratib bo‘lmadi.');
      if (input) input.focus();
      return;
    }
    closeModal();
    toast('Papka yaratildi.', 'success');
    loadFiles(dir);
  }

  async function submitRename() {
    var modal = state.modal;
    if (!modal || modal.type !== 'file-rename') return;
    var input = document.getElementById('file-rename-name');
    var newName = input ? input.value.trim() : '';
    var err = validateEntryName(newName);
    if (err) { showFormError('file-rename-error', err); if (input) input.focus(); return; }
    if (newName === modal.name) { closeModal(); return; }
    var parent = parentFsPath(modal.path);
    if (state.files && state.files.forPath === parent && state.files.entries.some(function (e) { return e.name === newName && e.path !== modal.path; })) {
      showFormError('file-rename-error', 'Bu nom allaqachon band.');
      if (input) input.focus();
      return;
    }
    var btn = modalRoot.querySelector('#file-rename-form button[type="submit"]');
    if (btn) btn.disabled = true;
    var res = await fsCall('fsRename', [modal.path, newName]);
    if (btn) btn.disabled = false;
    if (!res || !res.ok) {
      showFormError('file-rename-error', (res && res.error) || 'Nomni o‘zgartirib bo‘lmadi.');
      if (input) input.focus();
      return;
    }
    closeModal();
    toast('Nom o‘zgartirildi.', 'success');
    loadFiles(parent);
    refreshSiteStats(siteIdFromFsPath(modal.path));
  }

  async function saveFileFromForm() {
    var modal = state.modal;
    if (!modal || modal.type !== 'file-edit') return;
    var ta = document.getElementById('file-editor');
    if (!ta) return;
    var btn = modalRoot.querySelector('#file-form button[type="submit"]');
    if (btn) { if (btn.disabled) return; btn.disabled = true; }
    hideFormError('file-error');
    var res = await fsCall('fsWriteText', [modal.path, ta.value == null ? '' : String(ta.value)]);
    if (!res || !res.ok) {
      if (btn) btn.disabled = false;
      showFormError('file-error', (res && res.error) || 'Faylni saqlab bo‘lmadi.');
      return;
    }
    closeModal();
    toast('Fayl saqlandi.', 'success');
    loadFiles(state.filePath);
    refreshSiteStats(siteIdFromFsPath(modal.path));
  }

  // ---------------------------------------------------------------------
  // Modallar
  // ---------------------------------------------------------------------
  function setModal(modal) {
    state.modal = modal;
    renderModal();
    document.body.classList.add('modal-open');
  }
  function closeModal() {
    state.modal = null;
    modalRoot.innerHTML = '';
    document.body.classList.remove('modal-open');
  }
  function renderModal() {
    var modal = state.modal;
    if (!modal) { closeModal(); return; }
    var panel = '';
    if (modal.type === 'note-view') {
      var note = state.notes.filter(function (n) { return n.id === modal.noteId; })[0];
      if (!note) { closeModal(); return; }
      panel = renderNoteView(note);
    } else if (modal.type === 'note-edit') {
      panel = renderNoteEditor(modal.draft || { id: null, title: '', body: '', tags: '', siteId: '' });
    } else if (modal.type === 'file-edit') {
      panel = renderFileEditorModal(modal);
    } else if (modal.type === 'file-image') {
      panel = renderFileImageModal(modal);
    } else if (modal.type === 'file-binary') {
      panel = renderFileBinaryModal(modal);
    } else if (modal.type === 'file-new') {
      panel = renderFileNewModal(modal);
    } else if (modal.type === 'folder-new') {
      panel = renderFolderNewModal(modal);
    } else if (modal.type === 'file-rename') {
      panel = renderFileRenameModal(modal);
    } else if (modal.type === 'confirm') {
      panel = '<div class="modal-panel confirm-panel" role="alertdialog" aria-modal="true" aria-labelledby="modal-confirm-title">' +
        '<div class="confirm-icon' + (modal.danger ? ' danger' : '') + '">' + icon('warning', 24) + '</div>' +
        '<h2 id="modal-confirm-title">' + escapeHtml(modal.title) + '</h2>' +
        '<p class="confirm-text">' + escapeHtml(modal.body) + '</p>' +
        '<div class="modal-foot center">' +
          '<button type="button" class="btn btn-secondary" data-action="close-modal">Bekor qilish</button>' +
          '<button type="button" class="btn ' + (modal.danger ? 'btn-danger' : 'btn-primary') + '" data-action="confirm-ok" data-autofocus>' + escapeHtml(modal.confirmLabel || 'Tasdiqlash') + '</button>' +
        '</div>' +
      '</div>';
    } else if (modal.type === 'site-menu') {
      var site = state.sites.filter(function (s) { return s.id === modal.siteId; })[0];
      if (!site) { closeModal(); return; }
      panel = '<div class="modal-panel sheet-panel" role="dialog" aria-modal="true" aria-labelledby="sheet-title">' +
        '<div class="sheet-head">' +
          '<span class="sheet-mono tone-' + accentFor(site.id + '|' + site.url) + '">' + escapeHtml(initialOf(site.title, site.url)) + '</span>' +
          '<div><p class="eyebrow">Sayt amallari</p><h2 id="sheet-title">' + escapeHtml(site.title) + '</h2></div>' +
          '<button type="button" class="icon-btn" data-action="close-modal" aria-label="Yopish">' + icon('x', 20) + '</button>' +
        '</div>' +
        '<div class="sheet-actions">' +
          '<button type="button" class="sheet-action" data-action="site-menu-note" data-site-id="' + escapeHtml(site.id) + '"><span class="sheet-action-icon">' + icon('note', 18) + '</span><span><strong>Fikr qo‘shish</strong><small>Shu saytga bog‘langan yangi fikr yozing</small></span>' + icon('chevron', 17) + '</button>' +
          '<button type="button" class="sheet-action" data-action="site-menu-files" data-site-id="' + escapeHtml(site.id) + '"><span class="sheet-action-icon">' + icon('folder', 18) + '</span><span><strong>Fayllarini ko‘rish</strong><small>Sayt fayllarini oching, tahrirlang yoki yangi fayl qo‘shing</small></span>' + icon('chevron', 17) + '</button>' +
          '<button type="button" class="sheet-action" data-action="site-menu-copy" data-site-id="' + escapeHtml(site.id) + '"><span class="sheet-action-icon">' + icon('copy', 18) + '</span><span><strong>Havolani nusxalash</strong><small>' + escapeHtml(cleanUrl(site.url)) + '</small></span>' + icon('chevron', 17) + '</button>' +
          (site.builtin ? '' : '<button type="button" class="sheet-action" data-action="site-menu-redownload" data-site-id="' + escapeHtml(site.id) + '"><span class="sheet-action-icon">' + icon('refresh', 18) + '</span><span><strong>Yangi nusxa yuklab olish</strong><small>Saytning yangilangan nusxasini saqlang</small></span>' + icon('chevron', 17) + '</button>') +
          '<button type="button" class="sheet-action danger" data-action="site-menu-delete" data-site-id="' + escapeHtml(site.id) + '"><span class="sheet-action-icon">' + icon('trash', 18) + '</span><span><strong>O‘chirish</strong><small>Oflayn fayllarni qurilmadan olib tashlang</small></span>' + icon('chevron', 17) + '</button>' +
        '</div>' +
      '</div>';
    } else {
      closeModal();
      return;
    }
    var wide = modal.type === 'file-edit' || modal.type === 'file-image';
    modalRoot.innerHTML = '<div class="modal-backdrop" data-action="modal-backdrop"><div class="modal-shell' + (wide ? ' modal-shell-wide' : '') + '">' + panel + '</div></div>';
    if (modal.type === 'note-edit') {
      var tools = modalRoot.querySelectorAll('.md-tools button');
      for (var i = 0; i < tools.length; i++) {
        tools[i].addEventListener('click', function (ev) {
          ev.preventDefault();
          applyMdFormat(this.getAttribute('data-md'));
        });
      }
    }
    var focusEl = modalRoot.querySelector('[data-autofocus]');
    if (focusEl) {
      setTimeout(function () {
        try { focusEl.focus({ preventScroll: true }); } catch (e) { try { focusEl.focus(); } catch (e2) { /* e'tiborsiz */ } }
      }, 60);
    }
  }
  function openConfirm(cfg) {
    setModal({
      type: 'confirm',
      title: cfg.title || 'Tasdiqlaysizmi?',
      body: cfg.body || '',
      confirmLabel: cfg.confirmLabel || 'Tasdiqlash',
      danger: !!cfg.danger,
      onConfirm: cfg.onConfirm || function () { closeModal(); }
    });
  }

  // ---------------------------------------------------------------------
  // Sozlamalar
  // ---------------------------------------------------------------------
  function segmentedHtml(action, options, current) {
    return '<div class="segmented" role="group">' + options.map(function (o) {
      return '<button type="button" class="' + (o.value === current ? 'active' : '') + '" data-action="' + action + '" data-value="' + o.value + '" aria-pressed="' + (o.value === current) + '">' + o.label + '</button>';
    }).join('') + '</div>';
  }
  function renderSettings() {
    var totalBytes = 0;
    state.sites.forEach(function (s) { totalBytes += Number(s.bytes) || 0; });
    var version = escapeHtml(state.info.version || '1.1.0');
    var pkg = escapeHtml(state.info.package || 'uz.webpro.app');
    var isNative = !!window.WebProNative;
    var themeOpts = [{ value: 'dark', label: 'Tungi' }, { value: 'light', label: 'Kunduzgi' }, { value: 'system', label: 'Tizim' }];
    var modeOpts = [{ value: 'phone', label: 'Telefon' }, { value: 'desktop', label: 'Kompyuter' }];
    return '<div class="view view-settings">' +
      '<header class="view-head"><div><p class="eyebrow">Sozlamalar</p><h1>WebPro’ni o‘zingizga moslang</h1><p class="lead">Ko‘rinish, saqlash va ilova haqidagi ma’lumotlar.</p></div></header>' +
      '<div class="settings-grid">' +
        '<section class="panel">' +
          '<div class="panel-head"><span class="panel-icon lime">' + icon('spark', 19) + '</span><div><h3>Ko‘rinish</h3><p>Ilova qanday ko‘rinishda va rejimda ochilsin.</p></div></div>' +
          '<div class="setting-row"><div><strong>Mavzu</strong><small>Tungi, kunduzgi yoki tizim sozlamasi.</small></div>' + segmentedHtml('theme-set', themeOpts, state.settings.theme) + '</div>' +
          '<div class="setting-row"><div><strong>Standart rejim</strong><small>Saytlar va onlayn sahifalar qaysi ko‘rinishda ochilsin.</small></div>' + segmentedHtml('default-mode-set', modeOpts, state.settings.defaultMode) + '</div>' +
        '</section>' +
        '<section class="panel">' +
          '<div class="panel-head"><span class="panel-icon teal">' + icon('drive', 19) + '</span><div><h3>Saqlash</h3><p>Qurilmadagi oflayn nusxalar va tarix.</p></div></div>' +
          '<div class="stat-tiles"><div><strong>' + state.sites.length + '</strong><span>Sayt</span></div><div><strong>' + state.notes.length + '</strong><span>Fikr</span></div><div><strong>' + formatBytes(totalBytes) + '</strong><span>Hajm</span></div></div>' +
          '<div class="setting-actions">' +
            '<button type="button" class="btn btn-secondary" data-action="restore-demo">' + icon('refresh', 16) + '<span>Namunani tiklash</span></button>' +
            '<button type="button" class="btn btn-secondary" data-action="clear-history"' + (state.history.length ? '' : ' disabled') + '>' + icon('clock', 16) + '<span>Tarixni tozalash</span></button>' +
            '<button type="button" class="btn btn-ghost danger" data-action="clear-all-sites">' + icon('trash', 16) + '<span>Barcha saytlarni o‘chirish</span></button>' +
          '</div>' +
        '</section>' +
        '<section class="panel">' +
          '<div class="panel-head"><span class="panel-icon blue">' + icon('shield', 19) + '</span><div><h3>Nimalar saqlanadi?</h3><p>WebPro imkoniyatlari.</p></div></div>' +
          '<ul class="check-list">' +
            '<li><span class="check-ic ok">' + icon('check', 14) + '</span><span>HTML sahifalar, CSS, JavaScript, rasmlar, shriftlar, audio va video fayllar.</span></li>' +
            '<li><span class="check-ic ok">' + icon('check', 14) + '</span><span>Sahifalar soni, havola chuqurligi va fayllar soni bo‘yicha sun’iy chegara yo‘q.</span></li>' +
            '<li><span class="check-ic ok">' + icon('check', 14) + '</span><span>Hajm cheklanmagan: qurilma xotirasi yetguncha saqlanadi. Har bir sayt telefon yoki kompyuter ko‘rinishida ochiladi.</span></li>' +
            '<li><span class="check-ic ok">' + icon('check', 14) + '</span><span>Fayllar bo‘limida oflayn fayllarni ko‘rish, tahrirlash, yangi fayl va papka yaratish mumkin.</span></li>' +
            '<li><span class="check-ic warn">' + icon('warning', 14) + '</span><span>Login talab qiladigan yoki ma’lumotni serverdan oladigan sahifalar saytning o‘ziga bog‘liq. Shuning uchun ular oflayn nusxada to‘liq ishlamasligi mumkin.</span></li>' +
            '<li><span class="check-ic warn">' + icon('warning', 14) + '</span><span>Saqlangan nusxa saytdagi keyingi o‘zgarishlarni aks ettirmaydi. Yangilash uchun saytni qayta yuklab oling.</span></li>' +
          '</ul>' +
        '</section>' +
        '<section class="panel about-panel">' +
          '<div class="about-brand"><span class="brand-mark big"><svg viewBox="0 0 32 32" aria-hidden="true"><use href="#i-logo"></use></svg></span><div><h3>WebPro <span>' + version + '</span></h3><p>Saytlarni saqlang. Fikrlarni bir joyda tuting.</p></div></div>' +
          '<dl class="about-facts">' +
            '<div><dt>Versiya</dt><dd>' + version + '</dd></div>' +
            '<div><dt>Paket</dt><dd>' + pkg + '</dd></div>' +
            '<div><dt>Ish rejimi</dt><dd>Oflayn + onlayn</dd></div>' +
            '<div><dt>Interfeys</dt><dd>O‘zbekcha' + (isNative ? '' : ' · Preview') + '</dd></div>' +
          '</dl>' +
        '</section>' +
      '</div>' +
    '</div>';
  }

  // ---------------------------------------------------------------------
  // Hodisalar
  // ---------------------------------------------------------------------
  var actions = {
    'focus-download': function () {
      var input = document.getElementById('download-url');
      if (input) { input.focus(); if (input.scrollIntoView) input.scrollIntoView({ behavior: 'smooth', block: 'center' }); }
    },
    'quick-site': function (el) { startDownload(el.getAttribute('data-url')); },
    'cancel-download': function () { cancelDownload(); },
    'dismiss-download': function () { dismissDownload(); },
    'retry-download': function () { retryDownload(); },
    'open-demo': function () { openDemo(); },
    'open-site': function (el) { openSiteById(el.getAttribute('data-site-id')); },
    'set-site-mode': function (el) { setSiteMode(el.getAttribute('data-site-id'), el.getAttribute('data-mode')); },
    'site-menu': function (el) { openSiteMenu(el.getAttribute('data-site-id')); },
    'open-online': function (el) { openOnline(el.getAttribute('data-url'), el.getAttribute('data-title') || ''); },
    'download-url': function (el) { startDownload(el.getAttribute('data-url')); },
    'clear-history': function () { clearHistoryAction(); },
    'new-note': function () { openNoteEditor(null); },
    'open-note': function (el) { openNoteView(el.getAttribute('data-note-id')); },
    'edit-note': function (el) { openNoteEditor(el.getAttribute('data-note-id')); },
    'delete-note': function (el) { confirmDeleteNote(el.getAttribute('data-note-id')); },
    'toggle-pin': function (el) { togglePin(el.getAttribute('data-note-id')); },
    'close-modal': function () { closeModal(); },
    'modal-backdrop': function (el, e) { if (e.target === el) closeModal(); },
    'confirm-ok': function () {
      var modal = state.modal;
      if (modal && typeof modal.onConfirm === 'function') {
        var fn = modal.onConfirm;
        fn();
      } else {
        closeModal();
      }
    },
    'site-menu-note': function (el) {
      var id = el.getAttribute('data-site-id');
      closeModal();
      setView('notes');
      openNoteEditor(null, { presetSiteId: id });
    },
    'site-menu-copy': async function (el) {
      var id = el.getAttribute('data-site-id');
      var site = state.sites.filter(function (s) { return s.id === id; })[0];
      if (!site) return;
      var ok = await copyText(site.url);
      closeModal();
      toast(ok ? 'Havola nusxalandi.' : 'Havolani nusxalab bo‘lmadi.', ok ? 'success' : 'error');
    },
    'site-menu-redownload': function (el) {
      var id = el.getAttribute('data-site-id');
      var site = state.sites.filter(function (s) { return s.id === id; })[0];
      closeModal();
      if (site && !site.builtin) startDownload(site.url, { presetTitle: site.title });
    },
    'site-menu-files': function (el) {
      var id = el.getAttribute('data-site-id');
      closeModal();
      openFilesAt(id);
    },
    'site-menu-delete': function (el) { confirmDeleteSite(el.getAttribute('data-site-id')); },
    'fs-open': function (el) { openFileEntry(el.getAttribute('data-path'), el.getAttribute('data-dir') === '1'); },
    'fs-goto': function (el) { openFilesPath(el.getAttribute('data-path') || ''); },
    'fs-new-file': function () { openNewFileModal(); },
    'fs-new-folder': function () { openNewFolderModal(); },
    'fs-rename': function (el) { openRenameModal(el.getAttribute('data-path')); },
    'fs-delete': function (el) { confirmDeleteFs(el.getAttribute('data-path')); },
    'fs-refresh': function () { loadFiles(state.filePath); },
    'fs-retry': function () { loadFiles(state.filePath); },
    'theme-set': function (el) { setTheme(el.getAttribute('data-value')); },
    'default-mode-set': function (el) { setDefaultMode(el.getAttribute('data-value')); },
    'restore-demo': function () { restoreDemoAction(false); },
    'clear-all-sites': function () { confirmDeleteAllSites(); }
  };

  function onClick(e) {
    // Fikr matnidagi havolalar ilova ichida onlayn ochiladi.
    var noteLink = e.target.closest ? e.target.closest('.note-content a[data-note-link]') : null;
    if (noteLink) {
      e.preventDefault();
      openOnline(noteLink.getAttribute('href'), '');
      return;
    }
    var navEl = e.target.closest ? e.target.closest('[data-nav]') : null;
    if (navEl) {
      e.preventDefault();
      var view = navEl.getAttribute('data-nav');
      if (!view) return;
      if (state.modal) closeModal();
      if (state.view !== view) {
        setView(view);
      } else {
        updateChrome();
      }
      if (navEl.getAttribute('data-focus-url')) {
        setTimeout(function () {
          var input = document.getElementById('download-url');
          if (input) {
            try { input.focus({ preventScroll: true }); input.scrollIntoView({ behavior: 'smooth', block: 'center' }); } catch (err) { input.focus(); }
          }
        }, 70);
      }
      return;
    }
    var el = e.target.closest ? e.target.closest('[data-action]') : null;
    if (!el) return;
    var action = el.getAttribute('data-action');
    if (Object.prototype.hasOwnProperty.call(actions, action)) {
      if (el.tagName === 'A') e.preventDefault();
      actions[action](el, e);
    }
  }

  function onInput(e) {
    var t = e.target;
    if (!t || !t.id) return;
    if (t.id === 'library-search') {
      state.libraryQuery = t.value || '';
      applyLibraryFilter();
    } else if (t.id === 'notes-search') {
      state.noteQuery = t.value || '';
      applyNotesFilter();
    } else if (t.id === 'download-url') {
      hideFormError('download-error');
    } else if (t.id === 'online-url') {
      hideFormError('online-error');
    } else if (t.id === 'file-new-name') {
      hideFormError('file-new-error');
    } else if (t.id === 'folder-new-name') {
      hideFormError('folder-new-error');
    } else if (t.id === 'file-rename-name') {
      hideFormError('file-rename-error');
    }
  }

  function onSubmit(e) {
    var form = e.target;
    if (!form || !form.id) return;
    if (form.id === 'download-form') {
      e.preventDefault();
      var input = document.getElementById('download-url');
      startDownload(input ? input.value : '');
    } else if (form.id === 'online-form') {
      e.preventDefault();
      var oinput = document.getElementById('online-url');
      openOnline(oinput ? oinput.value : '', '', { fromForm: true });
    } else if (form.id === 'note-form') {
      e.preventDefault();
      saveNoteFromForm();
    } else if (form.id === 'file-form') {
      e.preventDefault();
      saveFileFromForm();
    } else if (form.id === 'file-new-form') {
      e.preventDefault();
      submitNewFile();
    } else if (form.id === 'folder-new-form') {
      e.preventDefault();
      submitNewFolder();
    } else if (form.id === 'file-rename-form') {
      e.preventDefault();
      submitRename();
    }
  }

  function onKeydown(e) {
    if (e.key === 'Escape' || e.key === 'Esc') {
      if (state.modal) {
        e.preventDefault();
        closeModal();
      }
    }
  }

  function bindEvents() {
    document.addEventListener('click', onClick);
    document.addEventListener('input', onInput);
    document.addEventListener('submit', onSubmit);
    document.addEventListener('keydown', onKeydown);
    try {
      var mq = window.matchMedia('(prefers-color-scheme: light)');
      var onChange = function () {
        if (state.settings.theme === 'system') {
          applyTheme();
          if (state.view === 'settings') renderView();
        }
      };
      if (mq.addEventListener) mq.addEventListener('change', onChange);
      else if (mq.addListener) mq.addListener(onChange);
    } catch (e) { /* e'tiborsiz */ }
  }

  // ---------------------------------------------------------------------
  // Native viewer -> shell callbacks
  // ---------------------------------------------------------------------
  window.WebPro = {
    onViewerClosed: function (url, title) {
      if (url && /^https?:/i.test(url) && !isOfflineUrl(url)) {
        var key = stripHash(url);
        var idx = -1;
        for (var i = 0; i < state.history.length; i++) {
          if (state.history[i].url === key) { idx = i; break; }
        }
        if (idx >= 0) {
          if (title) state.history[idx].title = title;
          state.history[idx].url = key;
          state.history[idx].openedAt = nowIso();
          var item = state.history.splice(idx, 1)[0];
          state.history.unshift(item);
        } else if (title) {
          addHistory(key, title);
        }
        state.history = state.history.slice(0, 12);
        saveHistory();
      }
      if (!state.modal) {
        if (state.view === 'library' || state.view === 'online') renderView();
        else updateChrome();
      }
    },
    handleViewerNote: function (siteId, url, title) {
      var site = siteId ? state.sites.filter(function (s) { return s.id === siteId; })[0] : null;
      var presetBody = '';
      if (!site && url && /^https?:/i.test(url)) presetBody = 'Manba: ' + stripHash(url) + '\n\n';
      setView('notes');
      openNoteEditor(null, {
        presetSiteId: site ? site.id : '',
        presetBody: presetBody,
        presetTitle: ''
      });
    },
    handleViewerSave: function (url, title) {
      if (!url || isOfflineUrl(url)) return;
      startDownload(url, { presetTitle: title || '' });
    }
  };

  // ---------------------------------------------------------------------
  // Ishga tushirish
  // ---------------------------------------------------------------------
  function init() {
    loadSettings();
    loadData();
    bindEvents();
    applyTheme();
    updateChrome();
    renderView();
  }

  if (document.readyState === 'loading') {
    document.addEventListener('DOMContentLoaded', init);
  } else {
    init();
  }
})();
