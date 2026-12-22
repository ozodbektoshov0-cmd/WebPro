/*
 * WebPro — sayt yuklab olish yadrosi.
 *
 * Bu modul ataylab platformadan mustaqil yozilgan: tarmoq va fayl amallarini
 * tashqi `api` obyekti bajaradi. Android'da bu native ko'prik, brauzerda
 * (dev preview) esa Node server. Shu sababli bir xil mantiq ikkala joyda ishlaydi.
 *
 * api = {
 *   fetchText(url, {desktop, jobId}) -> Promise<{ok, status, finalUrl, contentType, text, error}>,
 *   downloadBinary(url, siteId, relPath, {desktop, jobId}) -> Promise<{ok, size, ...}>,
 *   writeText(siteId, relPath, text) -> Promise<boolean>|boolean,
 *   onProgress(info) -> void,
 *   parseHtml(html) -> Document (ixtiyoriy; bo'lmasa DOMParser ishlatiladi),
 *   isCancelled() -> boolean (ixtiyoriy)
 * }
 */
(function (global) {
  'use strict';

  // Sun'iy chegaralar yo'q: sahifalar soni, havola chuqurligi, fayllar soni va
  // hajm faqat qurilma xotirasi va foydalanuvchi "Bekor qilish" tugmasi bilan cheklanadi.
  var LIMITS = {
    pages: Infinity,
    depth: Infinity,
    assets: Infinity,
    totalBytes: Infinity,
    singleAsset: Infinity
  };

  var ALLOWED_ASSET_EXT = {
    css: 1, js: 1, mjs: 1, png: 1, jpg: 1, jpeg: 1, gif: 1, webp: 1, avif: 1,
    svg: 1, ico: 1, bmp: 1, woff: 1, woff2: 1, ttf: 1, otf: 1, eot: 1,
    mp4: 1, webm: 1, mp3: 1, ogg: 1, wav: 1, json: 1, xml: 1, wasm: 1,
    pdf: 1, bin: 1, img: 1, webmanifest: 1, map: 1
  };

  var HINT_EXT = {
    css: 'css', js: 'js', ico: 'ico', img: 'img', media: 'bin', font: 'bin', bin: 'bin'
  };

  var SKIP_PAGE_EXT = /\.(?:pdf|zip|rar|7z|tar|gz|tgz|bz2|xz|exe|dmg|msi|apk|ipa|iso|docx?|xlsx?|pptx?|csv|txt|rtf|mp3|mp4|m4a|avi|mov|mkv|wav|ogg|webm|webp|png|jpe?g|gif|svg|ico|woff2?|ttf|otf|eot|json|xml|rss|atom|css|js|mjs|wasm|map)$/i;
  var SKIP_PAGE_PATTERN = /(?:^|\/)(?:wp-admin|wp-login\.php|wp-json|xmlrpc\.php|logout|signout|checkout|cart|add-to-cart|replytocom)(?:\/|$|\?)|[?&](?:add-to-cart|replytocom|logout|share|print)=/i;

  function stripHash(url) {
    var i = url.indexOf('#');
    return i >= 0 ? url.slice(0, i) : url;
  }

  function hashString(str) {
    // FNV-1a 32-bit
    var h = 0x811c9dc5;
    for (var i = 0; i < str.length; i++) {
      h ^= str.charCodeAt(i);
      h = (h + ((h << 1) + (h << 4) + (h << 7) + (h << 8) + (h << 24))) >>> 0;
    }
    return h.toString(36);
  }

  function normalizeStartUrl(raw) {
    var s = String(raw == null ? '' : raw).trim();
    if (!s) throw new Error('Sayt manzilini kiriting.');
    if (!/^[a-z][a-z0-9+.-]*:\/\//i.test(s)) s = 'https://' + s;
    var u;
    try {
      u = new URL(s);
    } catch (e) {
      throw new Error('Manzil noto‘g‘ri. Masalan: example.com');
    }
    if (u.protocol !== 'http:' && u.protocol !== 'https:') {
      throw new Error('Faqat http yoki https manzil qo‘llanadi.');
    }
    if (!u.hostname || (!u.hostname.includes('.') && u.hostname !== 'localhost' && !/^[\d.]+$/.test(u.hostname))) {
      throw new Error('Manzil noto‘g‘ri. Masalan: example.com');
    }
    u.hash = '';
    return u.href;
  }

  function resolveHttp(ref, baseUrl) {
    if (ref == null) return null;
    var s = String(ref).trim();
    if (!s || s.charAt(0) === '#') return null;
    if (/^(?:data|blob|javascript|mailto|tel|sms|about|ftp):/i.test(s)) return null;
    try {
      var u = new URL(s, baseUrl);
      if (u.protocol !== 'http:' && u.protocol !== 'https:') return null;
      u.hash = '';
      return u.href;
    } catch (e) {
      return null;
    }
  }

  function relPath(fromFile, toFile) {
    var fromDir = fromFile.split('/').slice(0, -1);
    var toParts = toFile.split('/');
    var i = 0;
    while (i < fromDir.length && i < toParts.length - 1 && fromDir[i] === toParts[i]) i++;
    return '../'.repeat(fromDir.length - i) + toParts.slice(i).join('/');
  }

  function friendlyFetchError(res) {
    var err = (res && res.error) ? String(res.error) : 'Noma’lum xatolik';
    if (/HTTP 401/.test(err)) return 'Sayt kirishni talab qiladi (HTTP 401).';
    if (/HTTP 403/.test(err)) return 'Sayt yuklab olishga ruxsat bermadi (HTTP 403).';
    if (/HTTP 404/.test(err)) return 'Sahifa topilmadi (HTTP 404).';
    if (/HTTP 429/.test(err)) return 'Sayt vaqtincha so‘rovlarni chekladi (HTTP 429).';
    if (/HTTP 5\d\d/.test(err)) return 'Sayt serverida xatolik yuz berdi (' + err + ').';
    if (/ENOTFOUND|EAI_AGAIN|Manzil topilmadi|UnknownHost/i.test(err)) return 'Sayt manzili topilmadi. Manzilni tekshiring.';
    if (/Vaqt tugadi|timeout/i.test(err)) return 'Sayt javob bermadi. Vaqt tugadi.';
    if (/qo‘llanadi|Faqat http/.test(err)) return err;
    return err;
  }

  function looksLikeHtml(text, contentType) {
    var ct = (contentType || '').toLowerCase();
    if (ct.indexOf('text/html') >= 0 || ct.indexOf('application/xhtml') >= 0) return true;
    if (ct && ct.indexOf('text/') === 0) {
      // Ba'zi serverlar HTML'ni text/plain bilan beradi; mazmuniga qaraymiz.
    }
    var head = (text || '').slice(0, 600).trim().toLowerCase();
    return head.indexOf('<!doctype html') === 0 || head.indexOf('<html') === 0 || head.indexOf('<head') >= 0 || head.indexOf('<body') >= 0;
  }

  function sanitizeSlug(input, fallback) {
    var s = String(input || '').toLowerCase()
      .replace(/\.[a-z0-9]{1,6}$/i, '')
      .replace(/[^a-z0-9]+/g, '-')
      .replace(/^-+|-+$/g, '')
      .slice(0, 30);
    return s || fallback;
  }

  function getPathBasename(url) {
    try {
      var u = new URL(url);
      var segs = u.pathname.split('/').filter(Boolean);
      if (!segs.length) return '';
      var last = segs[segs.length - 1];
      try { last = decodeURIComponent(last); } catch (e) { /* raw */ }
      return last;
    } catch (e) {
      return '';
    }
  }

  function byteLength(str) {
    try {
      if (typeof TextEncoder !== 'undefined') return new TextEncoder().encode(str).length;
    } catch (e) { /* fallback */ }
    return String(str).length;
  }

  function createDownloader(api) {
    if (!api || typeof api.fetchText !== 'function' || typeof api.downloadBinary !== 'function'
        || typeof api.writeText !== 'function') {
      throw new Error('WebProDownloader: api to‘liq emas.');
    }

    var currentCancel = null;

    async function download(siteId, rawUrl) {
      var cancelled = false;
      var cancel = function () { cancelled = true; };
      currentCancel = cancel;

      function isCancelled() {
        return cancelled || (typeof api.isCancelled === 'function' && api.isCancelled());
      }

      function checkCancelled() {
        if (isCancelled()) {
          var err = new Error('Yuklab olish bekor qilindi.');
          err.cancelled = true;
          throw err;
        }
      }

      var stats = {
        pagesDone: 0,
        pagesTotal: 0,
        assetsDone: 0,
        assetsFailed: 0,
        pagesFailed: 0,
        bytes: 0,
        title: '',
        currentUrl: '',
        phase: 'start'
      };

      function emit(phase, extra) {
        if (phase) stats.phase = phase;
        var payload = {
          phase: stats.phase,
          pagesDone: stats.pagesDone,
          pagesTotal: stats.pagesTotal,
          assetsDone: stats.assetsDone,
          assetsFailed: stats.assetsFailed,
          pagesFailed: stats.pagesFailed,
          bytes: stats.bytes,
          title: stats.title,
          currentUrl: stats.currentUrl
        };
        if (extra) {
          for (var k in extra) {
            if (Object.prototype.hasOwnProperty.call(extra, k)) payload[k] = extra[k];
          }
        }
        if (typeof api.onProgress === 'function') {
          try { api.onProgress(payload); } catch (e) { /* progress xatosi yuklashni to'xtatmaydi */ }
        }
      }

      function makeParser() {
        if (typeof api.parseHtml === 'function') return api.parseHtml.bind(api);
        if (typeof DOMParser === 'undefined') throw new Error('HTML tahlilchisi mavjud emas.');
        return function (html) { return new DOMParser().parseFromString(html, 'text/html'); };
      }

      var startUrl = normalizeStartUrl(rawUrl);
      var parseHtml = makeParser();

      var pageMap = new Map();
      var pageQueue = [];
      var usedPageNames = { 'index.html': 1 };
      var assets = new Map();
      var usedAssetPaths = {};
      var scannedAssets = {};
      var totalAssetsSeen = 0;

      var origin = '';
      var rootPage = null;
      var rootRes = null;

      function pathFromUrl(u, prefixHost) {
        var parts = (u.pathname || '/').split('/').filter(function (x) { return !!x; });
        var clean = [];
        for (var i = 0; i < parts.length; i++) {
          var part = parts[i];
          if (part === '.') continue;
          if (part === '..') { clean.pop(); continue; }
          clean.push(part);
        }
        if (prefixHost) clean.unshift('external', u.host);
        return clean;
      }

      function makePageName(key) {
        var u = new URL(key);
        var parts = pathFromUrl(u, false);
        var last = parts.length ? parts[parts.length - 1] : '';
        var hasExt = last.indexOf('.') >= 0;
        var name;
        if (!parts.length) name = 'index.html';
        else if (!hasExt) name = parts.join('/') + '/index.html';
        else name = parts.join('/');
        if (usedPageNames[name]) {
          var dot = name.lastIndexOf('.');
          var stem = dot > 0 ? name.slice(0, dot) : name;
          var ext = dot > 0 ? name.slice(dot) : '.html';
          var h = hashString(key).slice(0, 6);
          name = stem + '-' + h + ext;
          var n = 2;
          while (usedPageNames[name]) {
            name = stem + '-' + h + '-' + n + ext;
            n++;
          }
        }
        usedPageNames[name] = 1;
        return name;
      }

      function enqueuePage(url, depth, isRoot) {
        var key = stripHash(url);
        if (pageMap.has(key)) return pageMap.get(key);
        if (!isRoot) {
          if (!isPageCandidate(key)) return null;
        }
        var page = {
          key: key,
          url: key,
          depth: depth,
          localPath: isRoot ? 'index.html' : makePageName(key),
          record: null,
          failed: false
        };
        pageMap.set(key, page);
        pageQueue.push(page);
        return page;
      }

      function isPageCandidate(absUrl) {
        var u;
        try { u = new URL(absUrl); } catch (e) { return false; }
        if (u.origin !== origin) return false;
        if (u.protocol !== 'http:' && u.protocol !== 'https:') return false;
        var lower = (u.pathname + u.search).toLowerCase();
        if (SKIP_PAGE_PATTERN.test(lower)) return false;
        var last = u.pathname.split('/').filter(Boolean).pop() || '';
        if (last && last.indexOf('.') >= 0) {
          var ext = last.slice(last.lastIndexOf('.') + 1).toLowerCase();
          if (['html', 'htm', 'xhtml', 'php', 'asp', 'aspx', 'jsp', 'shtml', 'cfm'].indexOf(ext) >= 0) return true;
          return false;
        }
        return true;
      }

      function makeAssetPath(url, hint) {
        var u = new URL(url);
        var prefixHost = false;
        try { prefixHost = (u.origin !== origin); } catch (e) { prefixHost = false; }
        var parts = pathFromUrl(u, prefixHost);
        var last = parts.length ? parts[parts.length - 1] : '';
        var hasExt = last.indexOf('.') >= 0;
        if (!parts.length || !hasExt) {
          var ext = HINT_EXT[hint] || 'bin';
          if (last && last.indexOf('.') >= 0) {
            var cand = last.slice(last.lastIndexOf('.') + 1).toLowerCase();
            if (ALLOWED_ASSET_EXT[cand]) ext = cand;
          }
          parts.push('index.' + ext);
        }
        var path = parts.join('/');
        if (usedAssetPaths[path]) {
          var dot = path.lastIndexOf('.');
          var stem = dot > 0 ? path.slice(0, dot) : path;
          var ext = dot > 0 ? path.slice(dot) : '';
          var h = hashString(url).slice(0, 6);
          path = stem + '-' + h + ext;
          var n = 2;
          while (usedAssetPaths[path]) {
            path = stem + '-' + h + '-' + n + ext;
            n++;
          }
        }
        usedAssetPaths[path] = 1;
        return path;
      }

      function registerAsset(absUrl, hint) {
        var key = stripHash(absUrl);
        if (assets.has(key)) return assets.get(key);
        var info = {
          key: key,
          url: key,
          localPath: makeAssetPath(key, hint),
          hint: hint || 'bin',
          kind: hint === 'css' ? 'css' : 'binary',
          state: 'pending',
          promise: null,
          bytes: 0,
          contentType: '',
          finalUrl: key,
          error: ''
        };
        assets.set(key, info);
        totalAssetsSeen++;
        return info;
      }

      function guessHint(ext) {
        ext = String(ext || '').toLowerCase();
        if (ext === 'css') return 'css';
        if (ext === 'js' || ext === 'mjs') return 'js';
        if (/^(png|jpg|jpeg|gif|webp|avif|svg|ico|bmp)$/.test(ext)) return 'img';
        if (/^(woff2?|ttf|otf|eot)$/.test(ext)) return 'font';
        return 'bin';
      }

      var URL_PATTERNS = [
        /(?:src|href|poster|data-src|data-href|data-original)\s*=\s*["']([^"']+)["']/gi,
        /url\(\s*["']?([^"')]+)["']?\s*\)/gi,
        /@import\s+(?:url\()?["']([^"']+)["']/gi,
        /import\(\s*["']([^"']+)["']\s*\)/gi,
        /(?:import|export)\s+[^"'\n]*?["']([^"']+)["']/gi,
        /require\(\s*["']([^"']+)["']\s*\)/gi,
        /new\s+URL\(\s*["']([^"']+)["']/gi,
        /(?:fetch|XMLHttpRequest|open)\(\s*["']([^"']+)["']/gi
      ];
      function extractUrlsFromText(text) {
        var out = [];
        var seen = {};
        var src = String(text || '');
        // Remove sourceMappingURL comments so source maps are not scanned for URLs.
        src = src.replace(/\/\/#\s*sourceMappingURL=.*$/gm, '');
        for (var pi = 0; pi < URL_PATTERNS.length; pi++) {
          var re = URL_PATTERNS[pi];
          re.lastIndex = 0;
          var m;
          while ((m = re.exec(src)) !== null) {
            var raw = (m[1] || '').trim();
            if (!raw || !/[\/]/.test(raw)) continue;
            raw = raw.replace(/[),;]+$/, '');
            if (seen[raw]) continue;
            seen[raw] = 1;
            out.push(raw);
          }
        }
        return out;
      }

      function registerUrlsFromText(text, baseAbsUrl) {
        var cands = extractUrlsFromText(text);
        for (var i = 0; i < cands.length; i++) {
          var abs = resolveHttp(cands[i], baseAbsUrl);
          if (!abs) continue;
          var key = stripHash(abs);
          if (assets.has(key)) continue;
          try { if (new URL(abs).origin !== origin) continue; } catch (e) { continue; }
          var u = new URL(abs);
          var last = (u.pathname.split('/').pop() || '');
          var ext = last.indexOf('.') >= 0 ? last.slice(last.lastIndexOf('.') + 1).toLowerCase() : '';
          if (!ALLOWED_ASSET_EXT[ext]) continue;
          if (!ext) continue;
          // Skip obvious source/dev paths that are not real built assets.
          if (/\/(src|node_modules|@vite|@fs)\//i.test(u.pathname)) continue;
          if (u.pathname.indexOf('..') !== -1) continue;
          var hint = ext ? guessHint(ext) : 'bin';
          var info = registerAsset(abs, hint);
          if (info && !info.promise) {
            ensureAsset(info);
          }
        }
      }

      var activeDownloads = 0;
      var downloadQueue = [];
      function pumpQueue() {
        while (activeDownloads < 4 && downloadQueue.length) {
          var item = downloadQueue.shift();
          activeDownloads++;
          item.fn().then(item.resolve, item.reject).finally(function () {
            activeDownloads--;
            pumpQueue();
          });
        }
      }
      function enqueue(fn) {
        return new Promise(function (resolve, reject) {
          downloadQueue.push({ fn: fn, resolve: resolve, reject: reject });
          pumpQueue();
        });
      }

      function ensureAsset(info) {
        if (info.promise) return info.promise;
        info.promise = enqueue(async function () {
          try {
            checkCancelled();
            if (info.kind === 'css') {
              var res = await api.fetchText(info.url, { desktop: true, jobId: siteId });
              checkCancelled();
              if (!res || !res.ok) throw new Error(friendlyFetchError(res));
              if (res.contentType && String(res.contentType).toLowerCase().indexOf('text/html') !== -1) throw new Error('HTML fallback');
              var finalUrl = res.finalUrl || info.url;
              registerUrlsFromText(res.text || '', finalUrl);
              var originalCss = res.text || '';
              var written = await Promise.resolve(api.writeText(siteId, info.localPath, originalCss));
              if (!written) throw new Error('CSS faylini yozib bo‘lmadi');
              info.state = 'ok';
              info.finalUrl = finalUrl;
              info.contentType = res.contentType || 'text/css';
              info.bytes = byteLength(originalCss);
              stats.assetsDone++;
              stats.bytes += info.bytes;
              emit('asset');
              return true;
            }
            var isJs = info.hint === 'js' || /\.(?:js|mjs)$/i.test(info.key);
            if (isJs) {
              var jsRes = await api.fetchText(info.url, { desktop: true, jobId: siteId });
              checkCancelled();
              if (!jsRes || !jsRes.ok) throw new Error(friendlyFetchError(jsRes));
              if (jsRes.contentType && String(jsRes.contentType).toLowerCase().indexOf('text/html') !== -1) throw new Error('HTML fallback');
              var finalUrl = jsRes.finalUrl || info.url;
              if (!scannedAssets[info.key]) {
                scannedAssets[info.key] = true;
                registerUrlsFromText(jsRes.text || '', finalUrl);
              }
              var rewrittenJs = jsRes.text || '';
              var writtenJs = await Promise.resolve(api.writeText(siteId, info.localPath, rewrittenJs));
              if (!writtenJs) throw new Error('JS faylini yozib bo\u2018lmadi');
              info.state = 'ok';
              info.finalUrl = finalUrl;
              info.contentType = jsRes.contentType || 'application/javascript';
              info.bytes = byteLength(rewrittenJs);
              stats.assetsDone++;
              stats.bytes += info.bytes;
              emit('asset');
              return true;
            }
            var bin = await api.downloadBinary(info.url, siteId, info.localPath, {
              desktop: true,
              jobId: siteId
            });
            checkCancelled();
            if (!bin || !bin.ok) throw new Error(friendlyFetchError(bin));
            info.state = 'ok';
            info.finalUrl = bin.finalUrl || info.url;
            info.contentType = bin.contentType || '';
            info.bytes = Number(bin.size) || 0;
            stats.assetsDone++;
            stats.bytes += info.bytes;
            emit('asset');
            return true;
          } catch (e) {
            if (e && e.cancelled) {
              info.state = 'failed';
              info.error = 'Bekor qilindi';
              return false;
            }
            info.state = 'failed';
            info.error = (e && e.message) || 'Xatolik';
            stats.assetsFailed++;
            emit('asset');
            return false;
          }
        });
        return info.promise;
      }

      async function waitForAllAssets() {
        // @import orqali topilgan CSS fayllar darhol emas, fonda yuklanadi.
        // Sikl bo'lmasligi uchun CSS assetlar importlarni kutmaydi; shuning uchun
        // barcha jarayon tugagach, yangi asset qo'shilmayotganiga ishonch hosil qilamiz.
        var seen = 0;
        while (seen < assets.size) {
          var snapshot = Array.from(assets.values());
          seen = snapshot.length;
          await Promise.all(snapshot.map(function (info) {
            return info.promise ? info.promise : Promise.resolve(false);
          }));
        }
      }

      /**
       * CSS matnidagi url(...) va @import manzillarini lokal fayllarga almashtiradi.
       * @import darhol ro'yxatga olinadi (sikl bo'lmasligi uchun kutilmaydi), url(...) esa kutiladi.
       */
      async function rewriteCssText(css, baseAbsUrl, ownerLocalPath, importGuard) {
        if (!css) return css;
        var out = css;
        // @import natijalari vaqtincha markerlar bilan yopiladi, keyin oddiy url()
        // regex ularni qayta ishlamaydi va noto'g'ri onlayn manzilga aylantirmaydi.
        var protectedImports = [];

        // 1) @import qoidalari
        var importRe = /@import\s+(?:url\(\s*(?:"([^"]*)"|'([^']*)'|([^)'"\s]+))\s*\)|"([^"]*)"|'([^']*)')([^;]*;?)/gi;
        out = out.replace(importRe, function (full, d1, d2, d3, s1, s2, rest) {
          var raw = d1 != null ? d1 : d2 != null ? d2 : d3 != null ? d3 : s1 != null ? s1 : s2;
          var abs = resolveHttp(raw, baseAbsUrl);
          if (!abs) return full;
          if (importGuard && importGuard.has(abs)) return full;
          var info = registerAsset(abs, 'css');
          if (!info) return full;
          // Importni darhol boshlaymiz, lekin sikl xavfi tufayli kutilmaydi.
          ensureAsset(info);
          var local = relPath(ownerLocalPath, info.localPath);
          var marker = '\u0001WPI' + protectedImports.length + '\u0001';
          protectedImports.push('@import url("' + local + '")' + (rest || ';'));
          return marker;
        });

        function restoreImports(text) {
          for (var k = 0; k < protectedImports.length; k++) {
            text = text.replace('\u0001WPI' + k + '\u0001', function () { return protectedImports[k]; });
          }
          return text;
        }

        // 2) Oddiy url(...) havolalari
        var urlRe = /url\(\s*(?:"([^"]*)"|'([^']*)'|([^)'"\s]+))\s*\)/gi;
        var matches = [];
        var m;
        while ((m = urlRe.exec(out)) !== null) {
          matches.push({
            start: m.index,
            end: urlRe.lastIndex,
            full: m[0],
            raw: m[1] != null ? m[1] : m[2] != null ? m[2] : m[3]
          });
        }
        if (!matches.length) return restoreImports(out);

        var results = await Promise.all(matches.map(async function (item) {
          var abs = resolveHttp(item.raw, baseAbsUrl);
          if (!abs) return item.full;
          var hint = 'bin';
          if (importGuard && /\.css(?:$|\?)/i.test(abs)) hint = 'css';
          var info = registerAsset(abs, hint === 'css' ? 'css' : hint);
          if (!info) return 'url("' + abs + '")';
          var ok = await ensureAsset(info);
          if (ok) {
            return 'url("' + relPath(ownerLocalPath, info.localPath) + '")';
          }
          return 'url("' + abs + '")';
        }));

        var result = '';
        var last = 0;
        for (var i = 0; i < matches.length; i++) {
          result += out.slice(last, matches[i].start) + results[i];
          last = matches[i].end;
        }
        result += out.slice(last);
        return restoreImports(result);
      }

      async function processHtmlPage(page, html, res, depth) {
        checkCancelled();
        var finalUrl = res.finalUrl || page.url;
        var doc = parseHtml(html);

        // <base href> ni hisobga olamiz va olib tashlaymiz.
        var baseUrl = finalUrl;
        var baseEl = doc.querySelector('base[href]');
        if (baseEl) {
          var resolvedBase = resolveHttp(baseEl.getAttribute('href'), finalUrl);
          if (resolvedBase) baseUrl = resolvedBase;
        }
        var bases = doc.querySelectorAll('base');
        for (var bi = 0; bi < bases.length; bi++) bases[bi].parentNode.removeChild(bases[bi]);

        // CSP va eski charset meta'lari oflayn ishlashga xalaqit beradi.
        var metas = doc.querySelectorAll('meta');
        for (var mi = 0; mi < metas.length; mi++) {
          var meta = metas[mi];
          var equiv = (meta.getAttribute('http-equiv') || '').toLowerCase();
          if (equiv === 'content-security-policy' || equiv === 'content-security-policy-report-only') {
            meta.parentNode.removeChild(meta);
            continue;
          }
          if (equiv === 'content-type') {
            meta.setAttribute('content', 'text/html; charset=utf-8');
          }
          if (meta.hasAttribute('charset')) meta.setAttribute('charset', 'utf-8');
        }

        var pageTitle = '';
        var titleEl = doc.querySelector('title');
        if (titleEl) pageTitle = (titleEl.textContent || '').trim();
        if (!pageTitle) {
          var h1 = doc.querySelector('h1');
          if (h1) pageTitle = (h1.textContent || '').trim();
        }
        var desc = '';
        var descEl = doc.querySelector('meta[name="description"]');
        if (descEl) desc = (descEl.getAttribute('content') || '').trim();

        var tasks = [];

        function queueTask(fn) {
          var p = (async function () { try { await fn(); } catch (e) { /* bitta element xatosi sahifani buzmaydi */ } })();
          tasks.push(p);
          return p;
        }

        async function localizeResource(rawRef, hint) {
          var abs = resolveHttp(rawRef, baseUrl);
          if (!abs) return null;
          var info = registerAsset(abs, hint);
          if (!info) return { failed: true, abs: abs };
          var ok = await ensureAsset(info);
          if (!ok) return { failed: true, abs: abs };
          return { local: relPath(page.localPath, info.localPath), abs: abs };
        }

        function queueAttr(el, attr, hint) {
          var raw = el.getAttribute(attr);
          if (!raw) return;
          queueTask(async function () {
            var r = await localizeResource(raw, hint);
            if (!r) return;
            if (r.failed) {
              if (/^https?:/i.test(r.abs)) el.setAttribute(attr, r.abs);
              return;
            }
            el.setAttribute(attr, r.local);
            el.removeAttribute('integrity');
            el.removeAttribute('crossorigin');
          });
        }

        function queueSrcset(el, attr, hint) {
          var raw = el.getAttribute(attr);
          if (!raw || /^\s*data:/i.test(raw)) return;
          queueTask(async function () {
            var candidates = raw.split(',').map(function (part) { return part.trim(); }).filter(Boolean);
            var changed = false;
            var outParts = [];
            for (var i = 0; i < candidates.length; i++) {
              var pieces = candidates[i].split(/\s+/);
              var ref = pieces[0];
              var descriptor = pieces.slice(1).join(' ');
              var r = await localizeResource(ref, hint);
              if (r && !r.failed) {
                changed = true;
                outParts.push(r.local + (descriptor ? ' ' + descriptor : ''));
              } else if (r && r.failed) {
                outParts.push(r.abs + (descriptor ? ' ' + descriptor : ''));
                changed = true;
              } else {
                outParts.push(candidates[i]);
              }
            }
            if (changed) {
              el.setAttribute(attr, outParts.join(', '));
              el.removeAttribute('integrity');
              el.removeAttribute('crossorigin');
            }
          });
        }

        // --- Havolalar (a[href]): ichki sahifalarni navbatga qo'shamiz ---
        var anchors = doc.querySelectorAll('a[href]');
        for (var ai = 0; ai < anchors.length; ai++) {
          var a = anchors[ai];
          var href = a.getAttribute('href');
          if (!href) continue;
          var trimmed = href.trim();
          if (!trimmed || trimmed.charAt(0) === '#') continue;
          if (/^(?:javascript|mailto|tel|sms|data|blob):/i.test(trimmed)) continue;
          var absAnchor;
          try {
            absAnchor = new URL(trimmed, baseUrl);
          } catch (e) {
            continue;
          }
          if (absAnchor.protocol !== 'http:' && absAnchor.protocol !== 'https:') continue;
          var anchorKey = stripHash(absAnchor.href);
          var targetPage = pageMap.get(anchorKey);
          if (!targetPage && !a.hasAttribute('download')) {
            targetPage = enqueuePage(absAnchor.href, depth + 1, false);
          }
          if (targetPage) {
            a.setAttribute('href', targetPage.localPath + (absAnchor.hash || ''));
          } else {
            // Saqlanmagan havola onlayn manzilga aylanadi.
            a.setAttribute('href', absAnchor.href);
          }
        }

        // --- <link> ---
        var links = doc.querySelectorAll('link[href]');
        for (var li = 0; li < links.length; li++) {
          var link = links[li];
          var rel = (link.getAttribute('rel') || '').toLowerCase();
          if (rel.indexOf('stylesheet') >= 0) {
            queueAttr(link, 'href', 'css');
          } else if (rel.indexOf('icon') >= 0) {
            queueAttr(link, 'href', 'ico');
          } else if (rel.indexOf('preload') >= 0 || rel.indexOf('modulepreload') >= 0) {
            var as = (link.getAttribute('as') || '').toLowerCase();
            var hint = as === 'style' ? 'css' : as === 'script' ? 'js' : as === 'font' ? 'font' : as === 'image' ? 'img' : 'bin';
            queueAttr(link, 'href', hint);
          }
        }

        // --- Skriptlar ---
        var scripts = doc.querySelectorAll('script[src]');
        for (var si = 0; si < scripts.length; si++) queueAttr(scripts[si], 'src', 'js');

        // --- Rasmlar ---
        var imgs = doc.querySelectorAll('img');
        for (var ii = 0; ii < imgs.length; ii++) {
          var img = imgs[ii];
          if (img.hasAttribute('src')) queueAttr(img, 'src', 'img');
          if (img.hasAttribute('srcset')) queueSrcset(img, 'srcset', 'img');
          var lazyAttrs = ['data-src', 'data-original', 'data-lazy-src', 'data-url', 'data-echo'];
          for (var la = 0; la < lazyAttrs.length; la++) {
            if (img.hasAttribute(lazyAttrs[la])) queueAttr(img, lazyAttrs[la], 'img');
          }
          if (img.hasAttribute('data-srcset')) queueSrcset(img, 'data-srcset', 'img');
        }

        // --- Media va boshqa resurslar ---
        var sources = doc.querySelectorAll('source');
        for (var sri = 0; sri < sources.length; sri++) {
          if (sources[sri].hasAttribute('src')) queueAttr(sources[sri], 'src', 'media');
          if (sources[sri].hasAttribute('srcset')) queueSrcset(sources[sri], 'srcset', 'img');
        }
        var videos = doc.querySelectorAll('video');
        for (var vi = 0; vi < videos.length; vi++) {
          if (videos[vi].hasAttribute('src')) queueAttr(videos[vi], 'src', 'media');
          if (videos[vi].hasAttribute('poster')) queueAttr(videos[vi], 'poster', 'img');
        }
        var audios = doc.querySelectorAll('audio[src]');
        for (var aui = 0; aui < audios.length; aui++) queueAttr(audios[aui], 'src', 'media');
        var tracks = doc.querySelectorAll('track[src]');
        for (var ti = 0; ti < tracks.length; ti++) queueAttr(tracks[ti], 'src', 'bin');
        var objects = doc.querySelectorAll('object[data]');
        for (var oi = 0; oi < objects.length; oi++) queueAttr(objects[oi], 'data', 'bin');
        var embeds = doc.querySelectorAll('embed[src]');
        for (var ei = 0; ei < embeds.length; ei++) queueAttr(embeds[ei], 'src', 'bin');
        var inputs = doc.querySelectorAll('input[type="image"][src]');
        for (var ini = 0; ini < inputs.length; ini++) queueAttr(inputs[ini], 'src', 'img');

        // --- Inline style atributlari ---
        var styled = doc.querySelectorAll('[style]');
        for (var sti = 0; sti < styled.length; sti++) {
          (function (el) {
            var style = el.getAttribute('style');
            if (!style || !/url\(/i.test(style)) return;
            queueTask(async function () {
              var rewritten = await rewriteCssText(style, baseUrl, page.localPath, new Set());
              if (rewritten !== style) el.setAttribute('style', rewritten);
            });
          })(styled[sti]);
        }

        // --- <style> bloklari ---
        var styleEls = doc.querySelectorAll('style');
        for (var stj = 0; stj < styleEls.length; stj++) {
          (function (el) {
            var css = el.textContent || '';
            if (!/url\(|@import/i.test(css)) return;
            queueTask(async function () {
              var rewritten = await rewriteCssText(css, baseUrl, page.localPath, new Set());
              if (rewritten !== css) el.textContent = rewritten;
            });
          })(styleEls[stj]);
        }

        // Inline script va HTML matnidagi yashirin havolalarni ham ro'yxatga olamiz.
        registerUrlsFromText(html, baseUrl);
        var inlineScripts = doc.querySelectorAll('script:not([src])');
        for (var isi = 0; isi < inlineScripts.length; isi++) {
          registerUrlsFromText(inlineScripts[isi].textContent || '', baseUrl);
        }
        await Promise.all(tasks);
        checkCancelled();

        var output = html;
        var written = await Promise.resolve(api.writeText(siteId, page.localPath, output));
        if (!written) throw new Error('Sahifani yozib bo‘lmadi');

        page.record = {
          url: page.url,
          finalUrl: finalUrl,
          localPath: page.localPath,
          title: pageTitle,
          description: desc,
          depth: depth,
          bytes: byteLength(output)
        };
        stats.bytes += page.record.bytes;
        if (page === rootPage) {
          stats.title = pageTitle;
        }
        return page.record;
      }

      try {
        emit('fetch', { currentUrl: startUrl, pagesTotal: 1 });

        // Boshlang'ich sahifani avval yuklab ko'ramiz: xato bo'lsa darhol xabar beramiz.
        var firstRes = await api.fetchText(startUrl, { desktop: true, jobId: siteId });
        checkCancelled();
        if (!firstRes || !firstRes.ok) throw new Error(friendlyFetchError(firstRes));
        if (!looksLikeHtml(firstRes.text || '', firstRes.contentType)) {
          throw new Error('Bu manzil HTML sahifa emas. WebPro sahifa va uning fayllarini saqlaydi.');
        }
        rootRes = firstRes;

        var finalStart = firstRes.finalUrl || startUrl;
        try { origin = new URL(finalStart).origin; } catch (e) { origin = new URL(startUrl).origin; }

        rootPage = enqueuePage(startUrl, 0, true);
        var finalKey = stripHash(finalStart);
        if (finalKey !== rootPage.key && !pageMap.has(finalKey)) {
          pageMap.set(finalKey, rootPage);
        }
        stats.title = '';

        // BFS: sahifalarni navbat bilan qayta ishlaymiz.
        while (pageQueue.length > 0) {
          checkCancelled();
          var page = pageQueue.shift();
          stats.pagesTotal = Math.max(pageMap.size, stats.pagesDone + 1);
          stats.currentUrl = page.url;
          emit('page');

          var res = page === rootPage ? rootRes : null;
          if (!res) {
            res = await api.fetchText(page.url, { desktop: true, jobId: siteId });
            checkCancelled();
          }
          if (!res || !res.ok) {
            if (page === rootPage) throw new Error(friendlyFetchError(res));
            page.failed = true;
            stats.pagesFailed++;
            emit('page', { pagesFailed: stats.pagesFailed });
            continue;
          }
          if (!looksLikeHtml(res.text || '', res.contentType)) {
            if (page === rootPage) throw new Error('Bu manzil HTML sahifa emas.');
            page.failed = true;
            stats.pagesFailed++;
            continue;
          }
          await processHtmlPage(page, res.text || '', res, page.depth);
          stats.pagesDone++;
          emit('page');
        }

        if (stats.pagesDone === 0) throw new Error('Saqlanadigan sahifa topilmadi.');

        // Import qilingan CSS va ularning ichidagi fayllar ham yozilishini kutamiz.
        await waitForAllAssets();
        checkCancelled();

        var pages = [];
        var rootRecord = rootPage.record;
        pageMap.forEach(function (pg) {
          if (!pg.record) return;
          if (pg === rootPage) pages.unshift(pg.record);
          else pages.push(pg.record);
        });
        if (rootRecord && pages.indexOf(rootRecord) !== 0) {
          pages = [rootRecord].concat(pages.filter(function (r) { return r !== rootRecord; }));
        }

        var title = (rootRecord && rootRecord.title) || (new URL(finalStart)).hostname;
        emit('done', { pagesTotal: stats.pagesTotal, title: title });

        return {
          siteId: siteId,
          requestedUrl: startUrl,
          url: finalStart,
          title: title,
          description: (rootRecord && rootRecord.description) || '',
          entry: 'index.html',
          pages: pages,
          pageCount: pages.length,
          assetCount: stats.assetsDone,
          assetsFailed: stats.assetsFailed,
          pagesFailed: stats.pagesFailed,
          bytes: stats.bytes,
          title0: title
        };
      } finally {
        if (currentCancel === cancel) currentCancel = null;
      }
    }

    function cancel() {
      if (currentCancel) currentCancel();
    }

    return { download: download, cancel: cancel, limits: LIMITS };
  }

  global.WebProDownloader = {
    createDownloader: createDownloader,
    normalizeStartUrl: normalizeStartUrl,
    LIMITS: LIMITS
  };
})(typeof window !== 'undefined' ? window : globalThis);
