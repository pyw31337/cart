/* 렛츠카트 핫딜 — 피드·필터·상세(가격 추이·중고 시세)·좋아요(♥)·알림.
   데이터는 정적 JSON(data/hotdeals/latest.json)만 읽는다.
   좋아요(♥)·알림은 브라우저에 먼저 저장하고, 로그인하면 렛츠 통합 계정(/me/likes)에도 남긴다. */
(function () {
  'use strict';

  var LETS = 'https://lets-account.pages.dev';
  var LIKES_KEY = 'lc.hotdeal.likes';
  var ALARMS_KEY = 'lc.hotdeal.alarms';
  var TOKEN_KEY = 'lc.lets.token';
  var USER_KEY = 'lc.lets.user';

  var S = {
    data: null,
    deals: [],
    group: 'all',
    source: 'all',
    q: '',
    sort: 'new',
    likes: new Set(),
    alarms: [],
    user: null,
    token: null,
    isHub: false,
    battery: null,
    sidecar: null,
    sidecarPromise: null,
    detailId: null,
    intel: null,
    clusterByDealId: {},
    viewMode: 'cluster',
    intelFilter: 'all'
  };

  function $(sel, root) { return (root || document).querySelector(sel); }
  function $$(sel, root) { return Array.prototype.slice.call((root || document).querySelectorAll(sel)); }
  function esc(s) {
    return String(s == null ? '' : s).replace(/[&<>"']/g, function (c) {
      return { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c];
    });
  }
  function won(n) { return n == null ? '—' : Number(n).toLocaleString('ko-KR') + '원'; }
  function wonShort(n) {
    if (n == null) return '—';
    if (n >= 100000000) return (n / 100000000).toFixed(n % 100000000 ? 1 : 0) + '억';
    if (n >= 10000) return Math.round(n / 1000) / 10 + '만';
    return Number(n).toLocaleString('ko-KR');
  }
  function ago(iso) {
    if (!iso) return '';
    var t = new Date(iso).getTime();
    if (isNaN(t)) return '';
    var d = Math.max(0, Date.now() - t) / 1000;
    if (d < 60) return '방금';
    if (d < 3600) return Math.floor(d / 60) + '분 전';
    if (d < 86400) return Math.floor(d / 3600) + '시간 전';
    if (d < 86400 * 7) return Math.floor(d / 86400) + '일 전';
    return iso.slice(5, 10).replace('-', '/');
  }
  function hm(iso) {
    if (!iso) return '—';
    var d = new Date(iso);
    if (isNaN(d.getTime())) return '—';
    var p = function (x) { return String(x).padStart(2, '0'); };
    return p(d.getHours()) + ':' + p(d.getMinutes());
  }
  function readLS(key, dflt) {
    try { var v = JSON.parse(localStorage.getItem(key)); return v == null ? dflt : v; } catch (e) { return dflt; }
  }
  function writeLS(key, v) { try { localStorage.setItem(key, JSON.stringify(v)); } catch (e) {} }

  var HEART = '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" aria-hidden="true"><path d="M12 20.5 4.6 13a4.6 4.6 0 0 1 6.5-6.5l.9.9.9-.9A4.6 4.6 0 0 1 19.4 13Z"/></svg>';
  var HEART_ON = '<svg viewBox="0 0 24 24" fill="currentColor" aria-hidden="true"><path d="M12 20.5 4.6 13a4.6 4.6 0 0 1 6.5-6.5l.9.9.9-.9A4.6 4.6 0 0 1 19.4 13Z"/></svg>';
  var LINKICON = '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.9" aria-hidden="true"><path d="M10 13.5a4.8 4.8 0 0 0 6.8 0l2-2a4.8 4.8 0 0 0-6.8-6.8l-1 1"/><path d="M14 10.5a4.8 4.8 0 0 0-6.8 0l-2 2a4.8 4.8 0 0 0 6.8 6.8l1-1"/></svg>';
  var BELL = '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.9" aria-hidden="true"><path d="M12 3.2a5.6 5.6 0 0 0-5.6 5.6v3.3L4.6 15.2h14.8L17.6 12.1V8.8A5.6 5.6 0 0 0 12 3.2Z"/><path d="M9.8 18a2.2 2.2 0 0 0 4.4 0"/></svg>';

  /* ------------------------------------------------------------ 계정 */
  function loadAccount() {
    S.token = readLS(TOKEN_KEY, null);
    S.user = readLS(USER_KEY, null);
    S.isHub = /(^|\.)letscart\.pages\.dev$/.test(location.hostname);
  }
  function apiBase() { return S.isHub ? '' : null; }

  function apiGet(path) {
    var base = apiBase();
    if (base == null || !S.token) return Promise.resolve(null);
    return fetch(base + path, { headers: { Authorization: 'Bearer ' + S.token }, credentials: 'omit' })
      .then(function (r) { return r.ok ? r.json() : null; }).catch(function () { return null; });
  }
  function apiSend(path, method, body) {
    var base = apiBase();
    if (base == null || !S.token) return Promise.resolve(null);
    return fetch(base + path, {
      method: method,
      headers: { Authorization: 'Bearer ' + S.token, 'Content-Type': 'application/json' },
      credentials: 'omit',
      body: body ? JSON.stringify(body) : undefined
    }).then(function (r) { return r.ok ? r.json() : null; }).catch(function () { return null; });
  }

  function login(email, pw) {
    return fetch(LETS + '/auth/login', {
      method: 'POST', credentials: 'omit',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ email: email, password: pw })
    }).then(function (r) { return r.json().then(function (j) { return { ok: r.ok, status: r.status, body: j }; }); });
  }

  function loadLikesLocal() { S.likes = new Set(readLS(LIKES_KEY, [])); }
  function saveLikesLocal() { writeLS(LIKES_KEY, Array.from(S.likes)); }
  function loadAlarmsLocal() { S.alarms = readLS(ALARMS_KEY, []); }
  function saveAlarmsLocal() { writeLS(ALARMS_KEY, S.alarms); }

  /* ------------------------------------------------------------ 데이터 */
  function dataPath() {
    var b = document.body.getAttribute('data-hd-base');
    if (b != null) return b + 'data/hotdeals/latest.json';
    return location.pathname.indexOf('/hotdeal/') >= 0 ? '../data/hotdeals/latest.json' : 'data/hotdeals/latest.json';
  }

  function dataUrl() {
    // 허브(letscart.pages.dev)는 배포 시점의 정적 사본을 갖는다 → 공개 정본(GitHub Pages)을 직접 읽어 늘 최신으로.
    if (/(^|\.)letscart\.pages\.dev$/.test(location.hostname)) {
      return 'https://pyw31337.github.io/cart/data/hotdeals/latest.json?t=' + Date.now();
    }
    return dataPath();
  }

  function intelUrl() {
    if (/(^|\.)letscart\.pages\.dev$/.test(location.hostname)) {
      return 'https://pyw31337.github.io/cart/data/hotdeals/intel.json?t=' + Date.now();
    }
    var b = document.body.getAttribute('data-hd-base');
    if (b != null) return b + 'data/hotdeals/intel.json';
    return location.pathname.indexOf('/hotdeal/') >= 0 ? '../data/hotdeals/intel.json' : 'data/hotdeals/intel.json';
  }

  function load() {
    var pLatest = fetch(dataUrl(), { cache: 'no-cache' })
      .then(function (r) { if (!r.ok) throw new Error('HTTP ' + r.status); return r.json(); });
    var pIntel = fetch(intelUrl(), { cache: 'no-cache' })
      .then(function (r) { return r.ok ? r.json() : null; })
      .catch(function () { return null; });
    return Promise.all([pLatest, pIntel]).then(function (res) {
      var j = res[0], intel = res[1];
      S.data = j;
      S.deals = (j.deals || []).filter(function (d) { return d && d.title; });
      S.intel = intel && Array.isArray(intel.clusters) ? intel : null;
      S.clusterByDealId = {};
      if (S.intel) {
        S.intel.clusters.forEach(function (c) {
          (c.memberDealIds || []).forEach(function (id) { S.clusterByDealId[id] = c; });
          if (c.latestDealId) S.clusterByDealId[c.latestDealId] = c;
        });
      }
      return j;
    });
  }

  /* ------------------------------------------------------------ 필터 */
  function groups() {
    var counts = {};
    S.deals.forEach(function (d) { if (d.group) counts[d.group.slug] = (counts[d.group.slug] || 0) + 1; });
    return Object.keys(counts).map(function (k) {
      var g = S.deals.filter(function (d) { return d.group && d.group.slug === k; })[0].group;
      return { slug: k, label: g.label, emoji: g.emoji, n: counts[k] };
    }).sort(function (a, b) { return b.n - a.n; });
  }
  function sources() {
    var counts = {};
    S.deals.forEach(function (d) { (d.sources || []).forEach(function (s) { counts[s.label] = (counts[s.label] || 0) + 1; }); });
    return Object.keys(counts).map(function (k) { return { label: k, n: counts[k] }; }).sort(function (a, b) { return b.n - a.n; });
  }
  function visible() {
    var q = S.q.trim().toLowerCase();
    var list = S.deals.filter(function (d) {
      if (S.group !== 'all' && (!d.group || d.group.slug !== S.group)) return false;
      if (S.source !== 'all' && !(d.sources || []).some(function (s) { return s.label === S.source; })) return false;
      if (q) {
        var hay = (d.title + ' ' + (d.marketLabel || '') + ' ' + (d.group ? d.group.label : '')).toLowerCase();
        if (hay.indexOf(q) < 0) return false;
      }
      return true;
    });
    if (S.sort === 'price-asc') list.sort(function (a, b) { return (a.price || 1e12) - (b.price || 1e12); });
    else if (S.sort === 'discount') list.sort(function (a, b) { return (b.discountPct || 0) - (a.discountPct || 0); });
    else list.sort(function (a, b) {
      var pa = a.price == null ? 1 : 0, pb = b.price == null ? 1 : 0;   // 가격 없는 딜은 뒤로
      if (pa !== pb) return pa - pb;
      return String(b.postedAt || b.firstSeen || '').localeCompare(String(a.postedAt || a.firstSeen || ''));
    });
    return list;
  }

  /* ------------------------------------------------------------ 렌더 */
  function srcBadges(d) {
    var srcs = d.sources || [];
    if (!srcs.length) srcs = [{ label: d.sourceLabel || d.source }];
    return srcs.map(function (s) {
      var multi = srcs.length > 1;
      var mark = window.LCBrand ? window.LCBrand.symbol(s.key || s.label, 14, 'hd-src-mark') : '';
      return '<span class="hd-src-badge' + (multi ? '' : ' hd-src-badge--solo') + '">' + mark + esc(s.label) + '</span>';
    }).join('');
  }

  /* 외부 쇼핑몰은 항상 [심볼 이미지 + 텍스트] — 텍스트만 두지 않는다(디자인 규칙). */
  function marketBadge(d, big) {
    if (!d.marketLabel || d.marketLabel === '기타') return '';
    var mark = window.LCBrand ? window.LCBrand.symbol(d.market || d.marketLabel, big ? 16 : 14, 'hd-mkt-mark') : '';
    return '<span class="hd-market' + (big ? ' hd-market--lg' : '') + '" data-m="' + esc(d.market || 'etc') + '">' +
      mark + '<span>' + esc(d.marketLabel) + '</span></span>';
  }

  /* 핫링크를 막는 호스트(CORP: same-origin) — 요청해도 브라우저가 버리므로 사진 없음으로 그린다.
     원문 링크는 그대로 남으므로 사진은 원문에서 본다. */
  var IMG_BLOCKED = /^https?:\/\/([a-z0-9-]+\.)?quasarzone\.com\//i;
  function imgOk(u) { return !!u && !IMG_BLOCKED.test(u); }

  /* 썸네일 — 사진이 없으면 품목군 아이콘 카드(빈 칸을 만들지 않는다). */
  function thumbHTML(d, size) {
    var g = d.group || {};
    var cls = 'hd-thumb' + (size === 'lg' ? ' hd-thumb--lg' : '');
    if (imgOk(d.image)) {
      return '<span class="' + cls + '"><img src="' + esc(d.image) + '" alt="' + esc(d.imageAlt || '') +
        '" loading="lazy" decoding="async" referrerpolicy="no-referrer" data-lds-blur data-emoji="' + esc(g.emoji || '🛒') +
        '" onerror="window.__hdThumbFail(this)"></span>';
    }
    return '<span class="' + cls + ' hd-thumb--ph" role="img" aria-label="' + esc((g.label || '상품') + ' 사진 없음') + '">' +
      '<span class="hd-thumb-emoji" aria-hidden="true">' + esc(g.emoji || '🛒') + '</span></span>';
  }

  /* 수량·단가 — `1.5kg · 100g당 1,127원` */
  function specHTML(d) {
    var s = d.spec || {};
    var parts = [];
    if (s.totalText) parts.push('<span class="hd-spec-t">' + esc(s.totalText) + '</span>');
    if (d.unitText) parts.push('<b class="hd-spec-u">' + esc(d.unitText) + '</b>');
    if (!parts.length) return '';
    return '<div class="hd-spec">' + parts.join('<i>·</i>') + '</div>';
  }

  function rowHTML(d, compact) {
    var liked = S.likes.has(d.id);
    var meta = [];
    if (d.group) meta.push('<span class="hd-group">' + esc(d.group.emoji || '') + ' ' + esc(d.group.label) + '</span>');
    meta.push(srcBadges(d));
    if (d.postedAt) meta.push('<span>' + ago(d.postedAt) + '</span>');
    if (d.baseline && d.baseline.label) meta.push('<span class="hd-d-badge">' + esc(d.baseline.label) + '</span>');
    var price = d.price != null ? '<b>' + won(d.price) + '</b>' : '<b>가격 확인</b>';
    var was = d.listPrice && d.listPrice > d.price ? '<span class="was">' + won(d.listPrice) + '</span>' : '';
    var off = d.discountPct ? '<span class="off">' + d.discountPct + '% 할인</span>' : '';
    return '' +
      '<article class="hd-row" data-id="' + esc(d.id) + '" tabindex="0" role="button" aria-label="' + esc(d.title) + ' 상세 보기">' +
        thumbHTML(d) +
        '<div class="hd-row-main">' +
          '<div class="hd-row-top">' +
            marketBadge(d) +
            (compact ? '' : '<span class="hd-row-meta">' + meta.join('') + '</span>') +
          '</div>' +
          '<h3 class="hd-row-title">' + esc(d.title) + '</h3>' +
          specHTML(d) +
          (compact ? '<div class="hd-row-meta">' + meta.join('') + '</div>' : '') +
        '</div>' +
        '<div class="hd-row-right">' +
          '<div class="hd-price">' + price + was + off + '</div>' +
          '<button type="button" class="hd-like" data-like="' + esc(d.id) + '" aria-pressed="' + (liked ? 'true' : 'false') + '" aria-label="좋아요" title="좋아요 — 마이페이지에 모읍니다">' + (liked ? HEART_ON : HEART) + '</button>' +
        '</div>' +
      '</article>';
  }

  function trendGraphSVG(history, ps) {
    var pts = (history || []).filter(function (h) { return h && h.price != null && isFinite(Number(h.price)); });
    if (pts.length < 2) return '';
    var W = 228, H = 66, PL = 8, PR = 8, PT = 10, PB = 10;
    var iw = W - PL - PR, ih = H - PT - PB;
    var vals = pts.map(function (h) { return Number(h.price); });
    var lo = Math.min.apply(null, vals), hi = Math.max.apply(null, vals);
    var span = Math.max(1, hi - lo);
    var yLo = lo - span * 0.08, yHi = hi + span * 0.08;
    var coords = pts.map(function (h, i) {
      var x = PL + (i / (pts.length - 1)) * iw;
      var y = PT + ih - ((Number(h.price) - yLo) / Math.max(1, yHi - yLo)) * ih;
      return [x, y, Number(h.price)];
    });
    var d = coords.map(function (c, i) { return (i ? 'L' : 'M') + c[0].toFixed(1) + ',' + c[1].toFixed(1); }).join(' ');
    var area = d + ' L' + coords[coords.length - 1][0].toFixed(1) + ',' + (PT + ih).toFixed(1) +
      ' L' + coords[0][0].toFixed(1) + ',' + (PT + ih).toFixed(1) + ' Z';
    var first = coords[0], last = coords[coords.length - 1];
    var stroke = vals[vals.length - 1] < vals[0] ? '#3f7400' : vals[vals.length - 1] > vals[0] ? '#c9382b' : '#4b5563';
    var avgLine = '';
    if (ps && ps.avg != null && isFinite(Number(ps.avg))) {
      var ay = PT + ih - ((Number(ps.avg) - yLo) / Math.max(1, yHi - yLo)) * ih;
      avgLine = '<line x1="' + PL + '" x2="' + (W - PR) + '" y1="' + ay.toFixed(1) + '" y2="' + ay.toFixed(1) + '" stroke="#cbd5e1" stroke-width="1" stroke-dasharray="3 3"/>';
    }
    var gid = 'hdg' + Math.random().toString(36).slice(2, 7);
    var dots = coords.length <= 14 ? coords.slice(0, -1).map(function (c) {
      return '<circle cx="' + c[0].toFixed(1) + '" cy="' + c[1].toFixed(1) + '" r="2.2" fill="#fff" stroke="' + stroke + '" stroke-width="1.5"/>';
    }).join('') : '<circle cx="' + first[0].toFixed(1) + '" cy="' + first[1].toFixed(1) + '" r="2.5" fill="#fff" stroke="' + stroke + '" stroke-width="1.5"/>';
    return '<svg class="hd-spark-lg" width="' + W + '" height="' + H + '" viewBox="0 0 ' + W + ' ' + H + '" role="img" aria-label="가격 추이 그래프">' +
      '<defs><linearGradient id="' + gid + '" x1="0" y1="0" x2="0" y2="1">' +
        '<stop offset="0%" stop-color="' + stroke + '" stop-opacity="0.20"/>' +
        '<stop offset="100%" stop-color="' + stroke + '" stop-opacity="0.01"/>' +
      '</linearGradient></defs>' +
      avgLine +
      '<path d="' + area + '" fill="url(#' + gid + ')"/>' +
      '<path d="' + d + '" fill="none" stroke="' + stroke + '" stroke-width="2.2" stroke-linecap="round" stroke-linejoin="round"/>' +
      dots +
      '<circle cx="' + last[0].toFixed(1) + '" cy="' + last[1].toFixed(1) + '" r="3.8" fill="' + stroke + '" stroke="#fff" stroke-width="1.5"/>' +
      '</svg>';
  }

  function visibleClusters() {
    if (!S.intel) return [];
    var q = S.q.trim().toLowerCase();
    var list = S.intel.clusters.filter(function (c) {
      if (S.group !== 'all' && (!c.group || c.group.slug !== S.group)) return false;
      if (S.source !== 'all' && !(c.sources || []).some(function (s) { return s.label === S.source; })) return false;
      if (S.intelFilter === 'multi' && c.sourceCount < 2) return false;
      if (S.intelFilter === 'history' && c.dayCount < 2) return false;
      if (S.intelFilter === 'channel' && (c.channels || []).length < 2) return false;
      if (S.intelFilter === 'comp' && !c.compositionDiff) return false;
      if (S.intelFilter === 'atl' && !(c.priceStats && c.priceStats.isAllTimeLow)) return false;
      if (q) {
        var hay = (c.canonicalTitle + ' ' + (c.latestMarketLabel || '') + ' ' + (c.group ? c.group.label : '') + ' ' + (c.channels || []).map(function (ch) { return ch.marketLabel; }).join(' ')).toLowerCase();
        if (hay.indexOf(q) < 0) return false;
      }
      return true;
    });
    if (S.sort === 'price-asc') list.sort(function (a, b) { return (a.latestPrice || 1e12) - (b.latestPrice || 1e12); });
    else if (S.sort === 'discount') list.sort(function (a, b) { return (b.discountPct || 0) - (a.discountPct || 0); });
    return list;
  }

  function clusterRowHTML(c) {
    var dealId = c.latestDealId || '';
    var liked = dealId && S.likes.has(dealId);
    var ps = c.priceStats || {};
    var g = c.group || { emoji: '🛒', label: '기타' };

    var thumb = thumbHTML({ image: c.image, group: g, imageAlt: c.canonicalTitle });
    var mkt = c.latestMarketLabel && c.latestMarketLabel !== '기타'
      ? marketBadge({ market: c.latestMarket, marketLabel: c.latestMarketLabel })
      : '';

    var commBadges = (c.sources || []).slice(0, 4).map(function (s) {
      var mark = window.LCBrand ? window.LCBrand.symbol(s.source || s.label, 14, 'hd-src-mark') : '';
      return '<span class="hd-src-badge' + (c.sourceCount > 1 ? '' : ' hd-src-badge--solo') + '">' + mark + esc(s.label) + (s.count > 1 ? ' ×' + s.count : '') + '</span>';
    }).join('');
    var multiTag = c.sourceCount > 1
      ? '<span class="hd-intel-pill hd-intel-pill--comm">' + c.sourceCount + '개 커뮤니티 · ' + c.postCount + '건</span>'
      : (c.postCount > 1 ? '<span class="hd-intel-pill hd-intel-pill--comm">' + c.dayCount + '일간 ' + c.postCount + '건</span>' : '');

    var deltaTag = '';
    if (ps.isAllTimeLow) {
      deltaTag += '<span class="hd-intel-pill hd-intel-pill--atl">역대가</span>';
    }
    if (ps.delta != null && ps.delta !== 0) {
      var down = ps.delta < 0;
      deltaTag += '<span class="hd-intel-pill ' + (down ? 'hd-intel-pill--down' : 'hd-intel-pill--up') + '">' +
        '직전 대비 ' + (down ? '▼' : '▲') + won(Math.abs(ps.delta)) +
        (ps.deltaPct != null ? ' (' + (ps.deltaPct > 0 ? '+' : '') + ps.deltaPct + '%)' : '') + '</span>';
    }

    var compBox = c.compositionDiff
      ? '<div class="hd-comp-diff"><span class="hd-comp-ico" aria-hidden="true">📦</span><b>구성 변화</b><span>' + esc(c.compositionDiff.summary) + '</span></div>'
      : '';

    var chanBox = '';
    if (c.channels && c.channels.length >= 2) {
      chanBox = '<div class="hd-chan-bar">' +
        '<span class="hd-chan-lbl">판매채널 비교' + (c.channelSpread > 0 ? ' <em>최대 ' + won(c.channelSpread) + ' 차이</em>' : '') + '</span>' +
        '<div class="hd-chan-list">' +
        c.channels.map(function (ch) {
          var sym = window.LCBrand ? window.LCBrand.symbol(ch.market || ch.marketLabel, 14) : '';
          var cls = 'hd-chan-pill' + (ch.isLowest ? ' is-low' : '');
          var inner = sym + '<span>' + esc(ch.marketLabel) + '</span><b>' + won(ch.latestPrice) + '</b>' +
            (ch.unitLabel ? '<small style="opacity:.72;font-weight:500">(' + esc(ch.unitLabel) + ')</small>' : '') +
            (ch.isLowest ? '<i>' + (ch.unitLabel ? '단가 최저' : '최저') + '</i>' : '');
          return ch.url
            ? '<a class="' + cls + '" href="' + esc(ch.url) + '" target="_blank" rel="noopener" onclick="event.stopPropagation()">' + inner + '</a>'
            : '<span class="' + cls + '">' + inner + '</span>';
        }).join('') +
        '</div></div>';
    }

    var cmpBtn = window.LCCompare ? window.LCCompare.btnHtml({
      id: 'hd:' + (c.clusterId || dealId),
      rawId: c.clusterId || dealId,
      src: 'hotdeal',
      name: c.canonicalTitle,
      image: c.image || '',
      emoji: g.emoji || '🛒',
      group: g.label || '',
      price: c.latestPrice,
      unitLabel: c.latestUnitLabel || '',
      mall: c.latestMarketLabel || '',
      url: c.latestUrl || '',
      points: (c.history || []).map(function (h) { return [h.date, h.price]; }),
      priceMin: ps.min,
      priceAvg: ps.avg,
      priceMax: ps.max,
      specs: [
        c.latestComposition ? { k: '구성 · 용량', v: c.latestComposition } : null,
        c.latestUnitLabel ? { k: '단위가격', v: c.latestUnitLabel } : null,
        c.latestMarketLabel ? { k: '판매처', v: c.latestMarketLabel } : null,
        g.label ? { k: '카테고리', v: g.label } : null,
        c.compositionDiff ? { k: '구성 변화', v: c.compositionDiff.summary } : null
      ].filter(Boolean)
    }, { compact: true }) : '';

    var specRow = (window.LC && LC.specLinksHtml)
      ? '<div class="hd-card-foot" onclick="event.stopPropagation()">' + LC.specLinksHtml(c.canonicalTitle, '', { compact: true }) + cmpBtn + '</div>'
      : (cmpBtn ? '<div class="hd-card-foot" onclick="event.stopPropagation()">' + cmpBtn + '</div>' : '');

    var price = c.latestPrice != null ? '<b>' + won(c.latestPrice) + '</b>' : '<b>가격 확인</b>';
    var was = c.listPrice && c.latestPrice && c.listPrice > c.latestPrice ? '<span class="was">' + won(c.listPrice) + '</span>' : '';
    var off = c.discountPct ? '<span class="off">' + c.discountPct + '% 할인</span>' : '';
    var specParts = [];
    if (c.latestComposition) specParts.push('<span class="hd-spec-t">' + esc(c.latestComposition) + '</span>');
    if (c.latestUnitLabel) specParts.push('<b class="hd-spec-u">' + esc(c.latestUnitLabel) + '</b>');

    // Right-side prominent price trend graph block
    var rightGraph = '';
    if (ps.observations >= 2 && ps.min != null && ps.max != null) {
      rightGraph = '<div class="hd-right-graph">' +
        '<div class="hd-right-graph-top"><span>' + c.dayCount + '일 · ' + ps.observations + '회 관측</span><b>평균 ' + won(ps.avg) + '</b></div>' +
        trendGraphSVG(c.history, ps) +
        '<div class="hd-right-graph-range"><span>최저 ' + won(ps.min) + '</span><span>최고 ' + won(ps.max) + '</span></div>' +
      '</div>';
    } else {
      rightGraph = '<div class="hd-right-graph hd-right-graph--single">' +
        '<span class="hd-rg-lbl">가격 히스토리</span>' +
        '<span class="hd-rg-val">' + (c.latestUnitLabel ? esc(c.latestUnitLabel) : '오늘 첫 관측') + '</span>' +
        '<small>' + (c.sourceCount > 1 ? c.sourceCount + '개 커뮤니티 동시 소개' : '추가 관측 시 추이 표시') + '</small>' +
      '</div>';
    }

    return '<article class="hd-row hd-row--cluster" data-id="' + esc(dealId) + '" data-cluster="' + esc(c.clusterId) + '" tabindex="0" role="button" aria-label="' + esc(c.canonicalTitle) + ' 상세 보기">' +
      thumb +
      '<div class="hd-row-main">' +
        '<div class="hd-row-top">' +
          mkt +
          '<span class="hd-row-meta">' +
            '<span class="hd-group">' + esc(g.emoji || '') + ' ' + esc(g.label) + '</span>' +
            commBadges + multiTag + deltaTag +
          '</span>' +
        '</div>' +
        '<h3 class="hd-row-title">' + esc(c.canonicalTitle) + '</h3>' +
        (specParts.length ? '<div class="hd-spec">' + specParts.join('<i>·</i>') + '</div>' : '') +
        compBox +
        chanBox +
        specRow +
      '</div>' +
      '<div class="hd-row-right hd-row-right--intel">' +
        '<div class="hd-right-head">' +
          '<div class="hd-price">' + price + was + off + '</div>' +
          (dealId ? '<button type="button" class="hd-like" data-like="' + esc(dealId) + '" aria-pressed="' + (liked ? 'true' : 'false') + '" aria-label="좋아요" title="좋아요 — 마이페이지에 모읍니다">' + (liked ? HEART_ON : HEART) + '</button>' : '') +
        '</div>' +
        rightGraph +
      '</div>' +
    '</article>';
  }

  function ensureIntelBar() {
    var mount = $('#feed');
    if (!mount || !S.intel) return;
    var bar = $('#hdIntelBar');
    if (!bar) {
      bar = document.createElement('section');
      bar.id = 'hdIntelBar';
      bar.className = 'hd-intel-bar';
      mount.parentNode.insertBefore(bar, mount);
      bar.addEventListener('click', function (e) {
        var modeBtn = e.target.closest && e.target.closest('[data-hd-mode]');
        if (modeBtn) {
          S.viewMode = modeBtn.getAttribute('data-hd-mode');
          renderIntelBar();
          renderFeed();
          return;
        }
        var fBtn = e.target.closest && e.target.closest('[data-hd-ifilter]');
        if (fBtn) {
          S.intelFilter = fBtn.getAttribute('data-hd-ifilter');
          S.viewMode = 'cluster';
          renderIntelBar();
          renderFeed();
        }
      });
    }
    renderIntelBar();
  }

  function renderIntelBar() {
    var bar = $('#hdIntelBar');
    if (!bar || !S.intel) return;
    var s = S.intel.summary || {};
    var filters = [
      ['all', '전체 상품', s.todayClusters],
      ['multi', '멀티커뮤니티', s.multiSourceClusters],
      ['history', '다일자 추이', s.crossDayMatches],
      ['channel', '판매채널 비교', s.multiChannelClusters],
      ['comp', '구성 변화', s.compositionChanges],
      ['atl', '역대가', s.allTimeLows]
    ];
    bar.innerHTML =
      '<div class="hd-intel-head">' +
        '<div class="hd-intel-title">' +
          '<b>상품별 중복 병합 · 가격 히스토리 분석</b>' +
          '<span>최근 ' + (S.intel.feedDays || 1) + '일 피드(' + Number(s.totalRawRecords || 0).toLocaleString('ko-KR') + '건) 대조 · 오늘 ' + (s.todayRawDeals || 0) + '건 → ' + (s.todayClusters || 0) + '개 상품' +
            (s.mergedDuplicatesToday ? ' (당일 중복 ' + s.mergedDuplicatesToday + '건 병합)' : '') + '</span>' +
        '</div>' +
        '<div class="hd-mode-tabs" role="tablist" aria-label="보기 모드">' +
          '<button type="button" class="hd-mode-btn" data-hd-mode="cluster" aria-pressed="' + (S.viewMode === 'cluster') + '">상품별 통합 분석</button>' +
          '<button type="button" class="hd-mode-btn" data-hd-mode="raw" aria-pressed="' + (S.viewMode === 'raw') + '">전체 원문 피드</button>' +
        '</div>' +
      '</div>' +
      (S.viewMode === 'cluster'
        ? '<div class="hd-intel-filters">' + filters.map(function (f) {
            return '<button type="button" class="hd-ichip" data-hd-ifilter="' + f[0] + '" aria-pressed="' + (S.intelFilter === f[0]) + '">' +
              esc(f[1]) + ' <span class="n">' + Number(f[2] || 0).toLocaleString('ko-KR') + '</span></button>';
          }).join('') + '</div>'
        : '');
  }

  function renderFeed() {
    var mount = $('#feed');
    if (!mount) return;
    ensureIntelBar();
    mount.setAttribute('aria-busy', 'false');
    if (S.intel && S.viewMode === 'cluster') {
      var clist = visibleClusters();
      mount.innerHTML = clist.slice(0, 200).map(clusterRowHTML).join('');
      var empty = $('#hdEmpty');
      if (empty) empty.hidden = clist.length > 0;
      var cnt = $('#hdCount');
      if (cnt) cnt.textContent = clist.length + '개 상품';
      return;
    }
    var list = visible();
    mount.innerHTML = list.slice(0, 200).map(function (d) { return rowHTML(d, false); }).join('');
    var empty2 = $('#hdEmpty');
    if (empty2) empty2.hidden = list.length > 0;
    var cnt2 = $('#hdCount');
    if (cnt2) cnt2.textContent = list.length + '건';
  }

  function renderChips() {
    var gEl = $('#hdGroups');
    if (gEl) {
      var gs = groups().slice(0, 14);
      gEl.innerHTML = '<button type="button" class="hd-chip" data-group="all" aria-pressed="' + (S.group === 'all') + '">전체 <span class="n">' + S.deals.length + '</span></button>' +
        gs.map(function (g) {
          return '<button type="button" class="hd-chip" data-group="' + esc(g.slug) + '" aria-pressed="' + (S.group === g.slug) + '">' + esc(g.emoji) + ' ' + esc(g.label) + ' <span class="n">' + g.n + '</span></button>';
        }).join('');
    }
    var sEl = $('#hdSources');
    if (sEl) {
      sEl.innerHTML = '<button type="button" class="hd-chip" data-source="all" aria-pressed="' + (S.source === 'all') + '">출처 전체</button>' +
        sources().map(function (s) {
          var mk = window.LCBrand ? window.LCBrand.symbol(s.label, 15, 'hd-chip-mark') : '';
          return '<button type="button" class="hd-chip hd-chip--src" data-source="' + esc(s.label) + '" aria-pressed="' + (S.source === s.label) + '">' + mk + esc(s.label) + ' <span class="n">' + s.n + '</span></button>';
        }).join('');
    }
  }

  function renderStats() {
    if (!S.data) return;
    var t = S.data.totals || {};
    /* LDS §32-5 숫자 굴리기 — 내부 data-lds-roll span 의 텍스트를 바꾸면 SDK 가 굴린다 */
    var roll = function (sel, val) {
      var host = $(sel);
      if (!host) return;
      var el = host.querySelector('[data-lds-roll]');
      (el || host).textContent = val;
    };
    roll('#statDeals', (t.deals || 0).toLocaleString('ko-KR'));
    var msCnt = (S.intel && S.intel.summary) ? S.intel.summary.multiSourceClusters : (t.multiSource || 0);
    roll('#statMulti', Number(msCnt || 0).toLocaleString('ko-KR'));
    var hdInfo = document.querySelector('.hd-hero-desc .lds-info');
    if (hdInfo && S.data.generatedAt) { if (!hdInfo.dataset.baseInfo) hdInfo.dataset.baseInfo = hdInfo.getAttribute('data-info') || ''; hdInfo.setAttribute('data-info', hdInfo.dataset.baseInfo + ' · 마지막 수집 ' + hm(S.data.generatedAt)); }
    var nSrc = Object.keys(S.data.sources || {}).filter(function (k) { return (S.data.sources[k].status === 200); }).length;
    if ($('#hdSrcCount')) $('#hdSrcCount').textContent = nSrc || '—';
  }

  /* ------------------------------------------------------------ 상세 */

  /* 상세 보강 데이터(data/hotdeals/detail.json) — 큰 사진·스펙·후기·추이·비슷한 상품.
     없으면 화면은 지금 있는 것(사진·제목·가격·출처)만으로 정직하게 그린다. */
  function sidecarUrl() {
    if (/(^|\.)letscart\.pages\.dev$/.test(location.hostname)) {
      return 'https://pyw31337.github.io/cart/data/hotdeals/detail.json?t=' + Date.now();
    }
    var b = document.body.getAttribute('data-hd-base');
    if (b != null) return b + 'data/hotdeals/detail.json';
    return (location.pathname.indexOf('/hotdeal/') >= 0 ? '../' : '') + 'data/hotdeals/detail.json';
  }
  function loadSidecar() {
    if (S.sidecarPromise) return S.sidecarPromise;
    S.sidecarPromise = fetchJson(sidecarUrl()).then(function (j) {
      S.sidecar = j && j.items ? j : null;
      return S.sidecar;
    });
    return S.sidecarPromise;
  }
  function fetchJson(url) {
    return fetch(url, { cache: 'no-cache' }).then(function (r) {
      if (!r.ok) throw new Error('HTTP ' + r.status);
      return r.json();
    }).catch(function () { return null; });
  }
  function dtOf(d) { return (S.sidecar && S.sidecar.items && S.sidecar.items[d.id]) || null; }

  var CHEV_L = '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" aria-hidden="true"><path d="m15 5-7 7 7 7"/></svg>';
  var EXT = '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.9" aria-hidden="true"><path d="M14 4h6v6"/><path d="M20 4 11 13"/><path d="M18 14v4.5a1.5 1.5 0 0 1-1.5 1.5H5.5A1.5 1.5 0 0 1 4 18.5V7.5A1.5 1.5 0 0 1 5.5 6H10"/></svg>';
  var STAR = '<svg viewBox="0 0 24 24" fill="currentColor" aria-hidden="true"><path d="m12 3.6 2.6 5.3 5.9.85-4.25 4.14 1 5.86L12 17l-5.25 2.75 1-5.86L3.5 9.75l5.9-.85z"/></svg>';

  function priceFacts(d) {
    var out = [];
    if (d.shipping === 0) out.push('배송비 무료');
    else if (d.shipping) out.push('배송비 ' + won(d.shipping));
    if (d.discountPct) out.push(d.discountPct + '% 할인');
    if (d.postedAt) out.push(ago(d.postedAt) + ' 등록');
    var en = d.enuri && !d.enuri.miss ? d.enuri : null;
    if (en && en.lowPrice != null) {
      out.push('에누리 최저가 ' + won(en.lowPrice) + (d.price != null && d.price <= en.lowPrice ? ' — 이 딜이 더 쌉니다' : ''));
    }
    return out;
  }

  /* 갤러리 — 사진이 주인공. 좌우 스와이프(스크롤 스냅) + 썸네일 + 출처 캡션. */
  function galleryHTML(d, dt) {
    var g = (dt.gallery || []).filter(function (p) { return imgOk(p && (p.src || p.small)); });
    // 보강 JSON 이 없거나 실패해도 원문 사진 한 장은 크게 보여 준다.
    if (!g.length && imgOk(d.image)) {
      var cap0 = d.imageKind === 'deal' ? '같은 상품을 올린 다른 출처의 사진입니다'
        : d.imageKind === 'enuri' ? '같은 상품 사진을 찾지 못해 에누리 유사 상품 사진을 씁니다' : '';
      g = [{ src: d.image, small: null, kind: d.imageKind || 'source', caption: cap0, alt: d.imageAlt || d.title }];
    }
    if (!g.length) {
      var grp = d.group || {};
      return '<div class="dt-media"><div class="dt-gal dt-gal--empty">' +
        '<div class="dt-ph" role="img" aria-label="' + esc((grp.label || '상품') + ' 사진 없음') + '">' +
        '<b>' + esc(grp.emoji || '🛒') + '</b><span>사진 없음</span></div></div>' +
        '<p class="dt-cap">원문에 상품 사진이 없습니다 — 품목군 아이콘으로 대신합니다.</p></div>';
    }
    var slides = g.map(function (p, i) {
      var srcset = p.small && p.small !== p.src ? ' srcset="' + esc(p.small) + ' 320w, ' + esc(p.src) + ' 800w" sizes="(max-width: 900px) 100vw, 46vw"' : '';
      // 원본이 죽었으면(404·핫링크 차단) 저장소 사본으로 한 번 더, 그것도 안 되면 품목군 아이콘 카드.
      var fb = p.small && p.small !== p.src ? ' data-fb="' + esc(p.small) + '"' : '';
      return '<figure class="dt-slide" data-i="' + i + '" data-emoji="' + esc((d.group && d.group.emoji) || '🛒') + '">' +
        '<span class="dt-slide-ph" aria-hidden="true">' + esc((d.group && d.group.emoji) || '🛒') + '</span>' +
        '<img src="' + esc(p.src) + '"' + srcset + fb + ' alt="' + esc(p.alt || d.title) + '" decoding="async" referrerpolicy="no-referrer" data-lds-blur' +
        ' onload="window.__dtSlideLoad(this)" onerror="window.__dtSlideFail(this)" /></figure>';
    }).join('');
    var thumbs = g.length > 1 ? '<div class="dt-thumbs" role="group" aria-label="사진 선택">' + g.map(function (p, i) {
      return '<button type="button" class="dt-thumb' + (i === 0 ? ' is-on' : '') + '" data-thumb="' + i + '" aria-label="사진 ' + (i + 1) + '">' +
        '<img src="' + esc(p.small || p.src) + '" alt="" referrerpolicy="no-referrer" loading="lazy" data-lds-blur /></button>';
    }).join('') + '</div>' : '<span></span>';
    return '<div class="dt-media">' +
      '<div class="dt-gal" id="dtGal" tabindex="0" aria-roledescription="carousel" aria-label="상품 사진 ' + g.length + '장">' + slides + '</div>' +
      '<div class="dt-mediabar">' + thumbs +
        (g.length > 1 ? '<span class="dt-count" id="dtCount">1 / ' + g.length + '</span>' : '') + '</div>' +
      '<p class="dt-cap" id="dtCap">' + esc(g[0].caption || '') + '</p>' +
      '</div>';
  }

  function specTable(d, dt) {
    var rows = dt.specs || [];
    if (!rows.length) {
      var sl = (window.LC && LC.specLinksHtml) ? LC.specLinksHtml(d.title || '') : '';
      return '<div class="lc-spec-box"><p>아직 수집된 상세 스펙이 없습니다.<br>에누리·다나와에서 상품 스펙을 바로 확인할 수 있습니다.</p>' + sl + '</div>';
    }
    var fromCatalog = !!(dt.match && dt.match.how);
    return '<dl class="dt-table">' + rows.map(function (r) {
      return '<div><dt>' + esc(r[0]) + '</dt><dd>' + esc(r[1]) + '</dd></div>';
    }).join('') + '</dl>' +
      (fromCatalog ? '<p class="dt-note">일부 항목은 에누리 상품 정보에서 가져왔습니다 — 같은 상품으로 매칭된 경우에만 붙입니다.</p>' : '');
  }

  function stars(n) {
    var v = Math.round(Number(n) || 0);
    var s = '';
    for (var i = 1; i <= 5; i++) s += '<i' + (i <= v ? '' : ' class="off"') + '>' + STAR + '</i>';
    return '<span class="dt-stars" aria-label="별점 ' + (n || 0) + '점">' + s + '</span>';
  }

  function reviewHTML(d, dt) {
    var r = dt.reviews;
    var orig = d.url ? '<a class="dt-link" href="' + esc(d.url) + '" target="_blank" rel="noopener">원문에서 확인</a>' : '';
    if (!r) {
      return '<p class="dt-empty-t">이 딜은 후기 데이터가 없습니다 — 원문에서 확인하세요.</p>' + orig;
    }
    var head = '';
    if (r.rating != null || r.count != null) {
      head = '<div class="dt-rscore">' +
        (r.rating != null ? '<b>' + Number(r.rating).toFixed(1) + '</b>' + stars(r.rating) : '') +
        (r.count != null ? '<span>리뷰 ' + Number(r.count).toLocaleString('ko-KR') + '건</span>' : '') +
        '</div>';
      if (!r.items || !r.items.length) {
        head += '<p class="dt-note">에누리에서 이 상품으로 찾은 상품의 평점·리뷰 수입니다. 후기 본문은 원문에서 보세요.</p>';
      }
    }
    var list = (r.items || []).map(function (x) {
      return '<li class="dt-rev" data-open="0">' +
        '<div class="dt-rev-h">' + (x.rating != null ? stars(x.rating) : '') +
          '<span class="dt-rev-d">' + esc(String(x.date || '').replace(/-/g, '.')) + '</span>' +
          '<span class="dt-rev-a">' + esc(x.author || '') + (x.mall ? ' · ' + esc(x.mall) : '') + '</span></div>' +
        '<p class="dt-rev-t">' + esc(x.text) + '</p>' +
        '<button type="button" class="dt-more" data-rev="1" aria-expanded="false">더 보기</button></li>';
    }).join('');
    if (list && r.source) {
      head += '<p class="dt-note">' + esc(r.source) + ' 상품 페이지에 모인 구매 후기입니다 — 판매처 표기는 후기가 올라온 곳입니다.</p>';
    }
    var link = r.url ? '<a class="dt-link" href="' + esc(r.url) + '" target="_blank" rel="noopener">에누리에서 후기 더 보기</a>' : orig;
    return head + (list ? '<ul class="dt-revs">' + list + '</ul>' : '') + link;
  }

  /* ------------------------------------------------------------ 가격 추이 */
  var PERIODS = [[30, '1개월'], [90, '3개월'], [180, '6개월']];

  function ptsIn(pts, days) {
    if (!pts || !pts.length) return [];
    if (!days) return pts.slice();
    var edge = Date.now() - days * 86400000;
    return pts.filter(function (p) {
      var t = new Date(String(p[0]) + 'T00:00:00').getTime();
      return isNaN(t) ? true : t >= edge;
    });
  }

  function chartSVG(pts, cur) {
    if (pts.length < 2) return '';
    var W = 640, H = 180, PL = 10, PR = 10, PT = 16, PB = 18;
    var ps = pts.map(function (p) { return Number(p[1]); });
    var lo = Math.min.apply(null, ps), hi = Math.max.apply(null, ps);
    var span = Math.max(1, hi - lo);
    var pad = span * 0.18;
    var y0 = lo - pad, y1 = hi + pad;
    var n = pts.length;
    var X = function (i) { return n === 1 ? W / 2 : PL + (i / (n - 1)) * (W - PL - PR); };
    var Y = function (v) { return PT + (1 - (v - y0) / Math.max(1, y1 - y0)) * (H - PT - PB); };
    var line = pts.map(function (p, i) { return (i ? 'L' : 'M') + X(i).toFixed(1) + ' ' + Y(Number(p[1])).toFixed(1); }).join(' ');
    var area = line + ' L' + X(n - 1).toFixed(1) + ' ' + (H - PB) + ' L' + X(0).toFixed(1) + ' ' + (H - PB) + ' Z';
    var dots = n <= 24 ? pts.map(function (p, i) {
      return '<circle cx="' + X(i).toFixed(1) + '" cy="' + Y(Number(p[1])).toFixed(1) + '" r="2.6" fill="#111315"/>';
    }).join('') : '';
    var li = ps.indexOf(lo), hiI = ps.indexOf(hi);
    var mark = '<circle cx="' + X(li).toFixed(1) + '" cy="' + Y(lo).toFixed(1) + '" r="4.4" fill="#fff" stroke="#111315" stroke-width="2"/>' +
      '<circle cx="' + X(hiI).toFixed(1) + '" cy="' + Y(hi).toFixed(1) + '" r="4.4" fill="#fff" stroke="#cfd4c4" stroke-width="2"/>';
    var last = '<circle cx="' + X(n - 1).toFixed(1) + '" cy="' + Y(Number(pts[n - 1][1])).toFixed(1) + '" r="5" fill="#84f000" stroke="#111315" stroke-width="2"/>';
    return '<svg class="dt-chart" viewBox="0 0 ' + W + ' ' + H + '" preserveAspectRatio="none" role="img" aria-label="가격 추이 선 그래프">' +
      '<path d="' + area + '" fill="rgba(132,240,0,.14)"/>' +
      '<path d="' + line + '" fill="none" stroke="#84f000" stroke-width="2.6" stroke-linejoin="round" stroke-linecap="round"/>' +
      dots + mark + last + '</svg>';
  }

  function trendHTML(d, dt) {
    var ser = dt.series;
    var iHaveOne = 0;
    var first = (d.postedAt || d.firstSeen || '').replace('T', ' ').slice(5, 16).replace(/-/g, '.');
    if (!ser || !ser.points || !ser.points.length) {
      var obs = d.baseline && d.baseline.hist ? d.baseline.hist.length : 0;
      return '<div class="dt-empty">' +
        '<p class="dt-empty-t"><b>관측 ' + (obs || 1) + '회</b> — 추적을 시작하면 기록이 쌓입니다</p>' +
        '<p class="dt-note">' + (first ? first + '에 처음 봤습니다. ' : '') + '가격이 바뀔 때마다 기록이 쌓이고, 목표가 아래로 내려오면 알려 드립니다.</p>' +
        '<button type="button" class="dt-track" data-track="1"' + (d.price == null ? ' disabled' : '') + '>' +
        (d.price == null ? '가격이 확인되면 추적할 수 있습니다' : '추적 시작') + '</button></div>';
    }
    var pts = ser.points.filter(function (p) { return p && p[1] != null; });
    if (!pts.length) return '<p class="dt-empty-t">가격 기록이 없습니다.</p>';
    var cur = Number(pts[pts.length - 1][1]);
    var ps = pts.map(function (p) { return Number(p[1]); });
    var lo = Math.min.apply(null, ps), hi = Math.max.apply(null, ps);
    var periodChips = PERIODS.map(function (p) {
      var c = ptsIn(pts, p[0]).length;
      return '<button type="button" class="dt-pchip" data-period="' + p[0] + '" aria-pressed="' + (p[0] === 90 ? 'true' : 'false') + '"' +
        (c < 2 ? ' disabled' : '') + '>' + p[1] + '</button>';
    }).join('');
    var scope = ser.kind === 'catalog' ? '에누리 카탈로그 일별 최저가' : '이 딜의 관측 가격';
    return '<div class="dt-trend">' +
      '<div class="dt-trend-top">' +
        '<div class="dt-tnums">' +
          '<span><i>최저</i><b>' + won(lo) + '</b></span>' +
          '<span><i>최고</i><b>' + won(hi) + '</b></span>' +
          '<span><i>현재</i><b class="' + (cur <= lo ? 'is-low' : '') + '">' + won(cur) + '</b></span>' +
        '</div>' +
        '<div class="dt-periods" role="group" aria-label="기간">' + periodChips + '</div>' +
      '</div>' +
      '<div class="dt-chartwrap" id="dtChart">' + chartSVG(ptsIn(pts, 90).length >= 2 ? ptsIn(pts, 90) : pts, cur) + '</div>' +
      '<div class="dt-axis" id="dtAxis"><span>' + esc(fmtDay(pts[0][0])) + '</span><span>' + esc(fmtDay(pts[pts.length - 1][0])) + '</span></div>' +
      '<p class="dt-note">' + scope + ' · ' + pts.length + '일 관측' +
        (cur <= lo ? ' · 지금이 관측 최저' : '') +
        (ser.kind === 'catalog' && dt.match ? ' · ' + esc(dt.match.name || '') + '' : '') + '</p>' +
      '</div>';
  }

  function fmtDay(s) {
    var t = String(s || '').slice(0, 10).split('-');
    return t.length === 3 ? t[1] + '.' + t[2] : String(s || '');
  }

  function usedHTML(u) {
    if (!u) return '<p class="dt-note">이 상품의 중고 시세 표본이 아직 없습니다.</p>';
    var rows = [];
    Object.keys(u.platforms || {}).forEach(function (p) {
      var x = u.platforms[p] || {};
      var label = { joongna: '중고나라', hellomarket: '헬로마켓', bunjang: '번개장터' }[p] || p;
      var miss = /하베스트/.test(x.error || '') ? '하베스트 없음' : '수집 실패';
      rows.push('<div class="hd-used-row"><span>' + esc(label) + (x.error ? ' <span class="n">' + miss + '</span>' : '') + '</span>' +
        '<b>' + (x.error ? '—' : won(x.median)) + '</b></div>');
    });
    rows.push('<div class="hd-used-row"><span>통합 중앙값 <span class="n">표본 ' + (u.sample || 0) + '건</span></span><b>' + (u.lowSample ? '표본 부족' : won(u.median)) + '</b></div>');
    return '<div class="hd-used">' + rows.join('') + '</div>' +
      '<p class="dt-note">플랫폼마다 중고 시세가 다릅니다 — 매입·업자 글이 많은 곳은 높게, 급처가 많은 곳은 낮게 나옵니다. 부품·액세서리 글은 뺐습니다.</p>';
  }

  function similarHTML(dt) {
    var P = (S.sidecar && S.sidecar.products) || {};
    var ids = dt.similar || [];
    var cards = ids.map(function (id) {
      var p = P[id];
      if (!p) return '';
      return '<a class="dt-simcard" href="' + esc(p.u || '#') + '" target="_blank" rel="noopener">' +
        '<span class="dt-simimg">' + (p.i ? '<img src="' + esc(p.i) + '" alt="" loading="lazy" decoding="async" referrerpolicy="no-referrer" data-lds-blur />' : '<i>🛒</i>') + '</span>' +
        '<span class="dt-simname">' + esc(p.n) + '</span>' +
        '<span class="dt-simprice">' + won(p.p) + '</span></a>';
    }).join('');
    if (!cards) return '';
    return '<section class="hd-d-sec dt-simsec"><h2>비슷한 상품 <span class="dt-tag">같은 품목군</span></h2><div class="dt-sim">' + cards + '</div></section>';
  }

  function detailHTML(d) {
    var dt = dtOf(d) || {};
    var en = d.enuri && !d.enuri.miss ? d.enuri : null;
    var bl = d.baseline || {};
    var liked = S.likes.has(d.id);
    var sources = (d.sources || []).length ? d.sources : [{ label: d.sourceLabel || d.source, url: d.url }];
    var links = sources.map(function (s) {
      return '<a class="hd-link" href="' + esc(s.url) + '" target="_blank" rel="noopener">' + esc(s.label) + ' 원문</a>';
    }).join('');
    if (en && en.url) links += '<a class="hd-link" href="' + esc(en.url) + '" target="_blank" rel="noopener">에누리 가격비교</a>';
    var facts = priceFacts(d);
    var compare = [];
    if (en) {
      compare.push('<div><dt>이 딜</dt><dd>' + won(d.price) + '</dd></div>');
      compare.push('<div><dt>에누리 최저가</dt><dd class="' + (en.lowPrice <= d.price ? 'good' : '') + '">' + won(en.lowPrice) + '</dd></div>');
    }
    if (bl.low != null) compare.push('<div><dt>관측 최저</dt><dd>' + won(bl.low) + '</dd></div>');

    return '' +
      '<div class="dt">' +
        '<div class="dt-bar">' +
          '<button type="button" class="dt-back" data-close="1" aria-label="닫기">' + CHEV_L + '</button>' +
          '<span class="dt-bar-t">상품 상세</span>' +
          '<div class="dt-bar-r">' +
            '<button type="button" class="dt-bar-a dt-share" data-share="' + esc(d.id) + '">' + LINKICON + '<span>공유</span></button>' +
            (d.url ? '<a class="dt-bar-a" href="' + esc(d.url) + '" target="_blank" rel="noopener">원문 ' + EXT + '</a>' : '') +
          '</div>' +
        '</div>' +
        '<div class="dt-body">' +
          galleryHTML(d, dt) +
          '<div class="dt-main">' +
            '<div class="dt-kicker">' +
              marketBadge(d, true) +
              (d.group ? '<span class="hd-src-badge hd-src-badge--solo">' + esc(d.group.emoji || '') + ' ' + esc(d.group.label) + '</span>' : '') +
              (bl.label ? '<span class="hd-d-badge">' + esc(bl.label) + '</span>' : '') +
            '</div>' +
            '<h1 class="dt-title" id="hdDetailTitle">' + esc(d.title) + '</h1>' +
            '<div class="dt-price">' +
              '<b>' + (d.price != null ? won(d.price) : '가격 확인') + '</b>' +
              (d.listPrice && d.listPrice > d.price ? '<s>' + won(d.listPrice) + '</s>' : '') +
              (d.discountPct ? '<span class="dt-off">' + d.discountPct + '% 할인</span>' : '') +
            '</div>' +
            (facts.length ? '<ul class="dt-facts">' + facts.map(function (f) { return '<li>' + esc(f) + '</li>'; }).join('') + '</ul>' : '') +
            '<div class="dt-cta">' +
              (d.url ? '<a class="dt-buy" href="' + esc(d.url) + '" target="_blank" rel="noopener">원문에서 보기' + EXT + '</a>' : '') +
              '<button type="button" class="dt-act" data-like="' + esc(d.id) + '" aria-pressed="' + (liked ? 'true' : 'false') + '">' + (liked ? HEART_ON : HEART) + '<span data-like-label>' + (liked ? '찜함' : '찜') + '</span></button>' +
              '<button type="button" class="dt-act" data-jump="hdAlertSec">' + BELL + '<span>목표가 알림</span></button>' +
            '</div>' +
            '<section class="hd-d-sec" id="dtSpec"><h2>상품 정보</h2>' + specTable(d, dt) + '</section>' +
            '<section class="hd-d-sec" id="dtReview"><h2>후기 <span class="dt-tag">에누리</span></h2>' + reviewHTML(d, dt) + '</section>' +
            '<section class="hd-d-sec" id="dtTrend"><h2>가격 추이</h2>' + trendHTML(d, dt) + '</section>' +
            (compare.length ? '<section class="hd-d-sec"><h2>가격 비교</h2><dl class="hd-compare">' + compare.join('') + '</dl></section>' : '') +
            '<section class="hd-d-sec"><h2>중고 시세 <span class="dt-tag">플랫폼별</span></h2>' + usedHTML(d.used) + '</section>' +
            '<section class="hd-d-sec" id="hdAlertSec"><h2>목표가·키워드 알림</h2>' +
              '<form class="hd-alert-form" id="hdAlertForm"><input id="hdAlertTarget" type="text" inputmode="numeric" value="' + (d.price ? Math.floor(d.price * 0.9) : '') + '" aria-label="목표가" placeholder="목표가(원)" /><button class="hd-primary" type="submit">목표가 알림</button></form>' +
              '<form class="hd-alert-form" id="hdKeywordForm"><input id="hdAlertKeyword" type="text" value="' + esc((d.title || '').split(/\s+/).slice(0, 2).join(' ')) + '" aria-label="키워드" placeholder="키워드" /><button class="hd-ghost dt-ghostbtn" type="submit">키워드 알림</button></form>' +
              '<div class="hd-alert-list" id="hdAlertList"></div>' +
            '</section>' +
            '<section class="hd-d-sec"><h2>출처</h2><div class="hd-links">' + (links || '<span class="dt-note">원문 링크 없음</span>') + '</div>' +
              (d.body ? '<p class="dt-quote">' + esc(d.body.slice(0, 220)) + '</p>' : '') +
            '</section>' +
            similarHTML(dt) +
            '<p class="dt-foot">렛츠카트는 제목·가격·원문 링크만 담습니다. 사진과 스펙은 원문·에누리에서 가져오며, 없는 값은 비워 둡니다.</p>' +
          '</div>' +
        '</div>' +
      '</div>';
  }

  function wireDetail(d) {
    var body = $('#hdDetail');
    if (!body) return;
    // 알림 폼
    var form = $('#hdAlertForm');
    if (form) {
      form.addEventListener('submit', function (e) {
        e.preventDefault();
        var input = $('#hdAlertTarget');
        var v = parseInt(String(input.value).replace(/[^0-9]/g, ''), 10);
        var motion = function (fn) { if (window.LC && LC.whenMotion) LC.whenMotion(fn); };
        if (!v) { motion(function (m) { m.shake(input); }); return; }
        addAlarm({ kind: 'price', dealId: d.id, title: d.title, target: v, url: d.url });
        renderAlarmList(d);
        var btn = form.querySelector('button[type="submit"]');
        if (btn) motion(function (m) { m.setButtonDone(btn, { resetAfter: 1600 }); });
      });
    }
    var kform = $('#hdKeywordForm');
    if (kform) {
      kform.addEventListener('submit', function (e) {
        e.preventDefault();
        var input = $('#hdAlertKeyword');
        var kw = String(input.value || '').trim();
        var motion = function (fn) { if (window.LC && LC.whenMotion) LC.whenMotion(fn); };
        if (kw.length < 2) { motion(function (m) { m.shake(input); }); return; }
        addAlarm({ kind: 'keyword', dealId: d.id, title: kw, target: null, url: d.url });
        renderAlarmList(d);
        var btn = kform.querySelector('button[type="submit"]');
        if (btn) motion(function (m) { m.setButtonDone(btn, { resetAfter: 1600 }); });
      });
    }
    renderAlarmList(d);

    // 갤러리 스와이프
    var gal = $('#dtGal'), cnt = $('#dtCount'), cap = $('#dtCap');
    if (gal && gal.children.length > 1) {
      var onScroll = function () {
        var i = Math.round(gal.scrollLeft / Math.max(1, gal.clientWidth));
        i = Math.max(0, Math.min(gal.children.length - 1, i));
        if (cnt) cnt.textContent = (i + 1) + ' / ' + gal.children.length;
        var dt = dtOf(d);
        var fig = gal.children[i];
        var failed = fig && fig.classList.contains('is-fail');
        if (cap) cap.textContent = failed ? '사진을 불러오지 못했습니다 — 원문에서 보세요'
          : ((dt && dt.gallery && dt.gallery[i] && dt.gallery[i].caption) || '');
        $$('.dt-thumb', body).forEach(function (t, n) { t.classList.toggle('is-on', n === i); });
      };
      gal.addEventListener('scroll', function () {
        clearTimeout(gal._t);
        gal._t = setTimeout(onScroll, 90);
      }, { passive: true });
    }
    // 추이 기간 토글
    var dt = dtOf(d) || {};
    $$('.dt-pchip', body).forEach(function (btn) {
      btn.addEventListener('click', function () {
        if (!dt.series) return;
        var days = parseInt(btn.getAttribute('data-period'), 10);
        $$('.dt-pchip', body).forEach(function (b) { b.setAttribute('aria-pressed', String(b === btn)); });
        var pts = ptsIn(dt.series.points, days);
        var wrap = $('#dtChart');
        if (wrap) wrap.innerHTML = chartSVG(pts, null) || '<p class="dt-empty-t">이 기간에는 관측이 2회 미만입니다.</p>';
        var ax = $('#dtAxis');
        if (ax && pts.length) ax.innerHTML = '<span>' + esc(fmtDay(pts[0][0])) + '</span><span>' + esc(fmtDay(pts[pts.length - 1][0])) + '</span>';
      });
    });
  }

  function openDetail(id, from) {
    var d = S.deals.filter(function (x) { return x.id === id; })[0];
    if (!d) return;
    var drawer = $('#hdDrawer');
    var body = $('#hdDetail') || $('#hdProduct');
    if (!body) {
      var base = document.body.getAttribute('data-hd-base') || '';
      location.href = base + 'hotdeal/#' + encodeURIComponent(id);
      return;
    }
    S.detailId = id;
    body.innerHTML = '<div class="dt"><div class="dt-bar"><button type="button" class="dt-back" data-close="1" aria-label="닫기">' + CHEV_L + '</button><span class="dt-bar-t">상품 상세</span></div>' +
      '<div class="dt-skel"><div class="dt-skel-img lds-skeleton"></div><div class="dt-skel-l lds-skeleton lds-skeleton--text"></div><div class="dt-skel-l short lds-skeleton lds-skeleton--text"></div></div></div>';
    if (drawer) {
      drawer.hidden = false;
      document.body.style.overflow = 'hidden';
      /* LDS §32-2 그 자리에서 펩치기 — 누른 딜 행(from) 자리에서 상세 드로어가 펩쳐 나온다 */
      if (from && window.LC && LC.whenMotion) {
        var panel = drawer.querySelector('.hd-drawer-panel');
        if (panel) LC.whenMotion(function (m) { m.expandInPlace(from, function () { /* 이미 표시됨 */ }, { target: panel }); });
      }
    }
    // 뒤로가기로 닫히게 — 해시에 딜 id 를 남긴다.
    if (drawer && location.hash.slice(1) !== id) {
      try { history.pushState({ hd: id }, '', '#' + encodeURIComponent(id)); } catch (e) { /* file:// */ }
    }
    var token = (openDetail._t = (openDetail._t || 0) + 1);
    Promise.all([loadSidecar(), new Promise(function (r) { setTimeout(r, 60); })]).then(function () {
      if (token !== openDetail._t || S.detailId !== id) return;
      body.innerHTML = detailHTML(d);
      wireDetail(d);
      if (document.title.indexOf('렛츠카트') === 0 || $('#hdProduct')) document.title = d.title + ' · 렛츠카트';
    });
  }
  function closeDetail() {
    var drawer = $('#hdDrawer');
    if (drawer) drawer.hidden = true;
    document.body.style.overflow = '';
    S.detailId = null;
    var prod = $('#hdProduct');
    if (prod && !drawer) {
      var base = document.body.getAttribute('data-hd-base') || '../';
      location.href = base + 'hotdeal/';
      return;
    }
    if (location.hash) {
      // 우리가 pushState 로 연 것이면 뒤로가기, 딥링크로 들어온 것이면 해시만 지운다(사이트 밖으로 나가지 않게).
      if (history.state && history.state.hd) {
        try { history.back(); return; } catch (e) { /* 아래로 */ }
      }
      try { history.replaceState(null, '', location.pathname + location.search); } catch (e) { /* file:// */ }
    }
  }

  /* ------------------------------------------------------------ 좋아요(♥)·알림 */
  function addAlarm(a) {
    a.createdAt = new Date().toISOString();
    S.alarms = S.alarms.filter(function (x) { return !(x.kind === a.kind && x.dealId === a.dealId); });
    S.alarms.unshift(a);
    saveAlarmsLocal();
    apiSend('/api/private/hotdeal', 'POST', { kind: 'alarm', alarm: a });
    toast('알림을 저장했습니다');
  }
  function renderAlarmList(d) {
    var el = $('#hdAlertList');
    if (!el) return;
    var mine = S.alarms.filter(function (a) { return a.dealId === d.id; });
    el.innerHTML = mine.length ? mine.map(function (a) {
      return '<div class="hd-alert-item"><span>' + (a.kind === 'price' ? '목표가 ' + won(a.target) : '키워드 ' + esc(a.title || '')) + '</span><button type="button" data-alarm-del="' + esc(a.dealId + '|' + a.kind) + '">해제</button></div>';
    }).join('') : '<p class="hd-note">아직 알림이 없습니다. 목표가를 정하면 그 아래로 내려올 때 알려 드립니다.</p>';
  }
  function delAlarm(key) {
    var p = String(key).split('|');
    S.alarms = S.alarms.filter(function (a) { return !(a.dealId === p[0] && a.kind === p[1]); });
    saveAlarmsLocal();
    apiSend('/api/private/hotdeal', 'POST', { kind: 'alarm-remove', dealId: p[0], alarmKind: p[1] });
    var d = S.deals.filter(function (x) { return x.id === p[0]; })[0];
    if (d) renderAlarmList(d);
  }

  /* 공유 — 늘 같은 공개 주소(딥링크)를 복사한다. 클립보드가 막히면 주소창 안내. */
  function shareDeal(id, btn) {
    var url = 'https://pyw31337.github.io/cart/hotdeal/product.html?id=' + encodeURIComponent(id);
    var motion = function (fn) { if (window.LC && LC.whenMotion) LC.whenMotion(fn); };
    var done = function () {
      toast('상품 링크를 복사했습니다');
      motion(function (m) { m.setButtonLoading(btn, false); m.setButtonDone(btn, { resetAfter: 1600 }); });
    };
    var fail = function () {
      toast('복사가 막혔습니다 — 주소창의 주소를 복사해 주세요');
      motion(function (m) { m.setButtonLoading(btn, false); m.shake(btn); });
    };
    if (btn) motion(function (m) { m.setButtonLoading(btn, true); });
    try {
      if (navigator.clipboard && navigator.clipboard.writeText) {
        navigator.clipboard.writeText(url).then(done, fail);
        return;
      }
    } catch (e) { /* 아래로 */ }
    try {
      var t = document.createElement('textarea');
      t.value = url;
      t.style.cssText = 'position:fixed;left:-9999px;top:0';
      document.body.appendChild(t);
      t.select();
      var ok = document.execCommand('copy');
      t.remove();
      ok ? done() : fail();
    } catch (e2) { fail(); }
  }

  function toast(msg) {
    var t = document.createElement('div');
    t.textContent = msg;
    t.style.cssText = 'position:fixed;left:50%;bottom:calc(24px + env(safe-area-inset-bottom));transform:translateX(-50%);background:#111315;color:#f5f6f1;padding:10px 16px;border-radius:999px;font-size:13px;font-weight:700;z-index:95;box-shadow:0 10px 30px rgba(17,19,21,.24)';
    document.body.appendChild(t);
    setTimeout(function () { t.remove(); }, 1800);
  }

  function toggleLike(id) {
    var on = !S.likes.has(id);
    if (on) S.likes.add(id); else S.likes.delete(id);
    saveLikesLocal();
    apiSend('/api/private/hotdeal', 'POST', { kind: on ? 'like' : 'unlike', dealId: id });
    pushAccountLike(id, on);
    $$('[data-like="' + CSS.escape(id) + '"]').forEach(function (b) {
      b.setAttribute('aria-pressed', on ? 'true' : 'false');
      if (b.classList.contains('dt-act')) {
        b.innerHTML = (on ? HEART_ON : HEART) + '<span data-like-label>' + (on ? '찜함' : '찜') + '</span>';
      } else {
        b.innerHTML = on ? HEART_ON : HEART;
        if (b.classList.contains('hd-d-act')) b.innerHTML = (on ? HEART_ON : HEART) + ' 좋아요';
      }
    });
    updateAccountCounts();
  }

  /* ---- 렛츠 통합 계정 좋아요(♥) ----
     좋아요는 이 기기에 그대로 저장하고, 로그인 상태면 lets-account 좋아요(app:cart, d:<id>),
     곧 bookmarks(/me/likes)에도 남겨 마이페이지·다른 기기가 이어받게 한다.
     취향 학습(👍/👎)은 따로 표시하며 좋아요와 섞지 않는다. */
  function sdk() { return window.LetsAuth || null; }
  function dealById(id) { return S.deals.filter(function (x) { return x.id === id; })[0] || null; }
  function pushAccountLike(id, on) {
    var A = sdk(); if (!A || !A.token) return;
    var d = dealById(id);
    if (!d) return;
    try {
      A.setLike('d:' + id, on ? 1 : 0, {
        title: d.title,
        subtitle: [(d.group && d.group.label) || '', d.marketLabel || ''].filter(Boolean).join(' · '),
        image_url: d.image || '',
        target_url: 'https://pyw31337.github.io/cart/hotdeal/#' + encodeURIComponent(id)
      });
    } catch (e) { /* 오프라인 */ }
  }
  function mergeAccountLikes() {
    var A = sdk(); if (!A || !A.token || !A.likes) return;
    var changed = false;
    Object.keys(A.likes).forEach(function (k) {
      if (k.indexOf('cart:d:') !== 0) return;
      var id = k.slice(7);
      if (!S.likes.has(id)) { S.likes.add(id); changed = true; }
    });
    if (changed) { saveLikesLocal(); renderFeed(); updateAccountCounts(); }
    var flag = 'lc.hotdeal.acct-merged';
    try { if (localStorage.getItem(flag)) return; } catch (e) { return; }
    S.likes.forEach(function (id) { if (dealById(id)) pushAccountLike(id, true); });
    try { localStorage.setItem(flag, '1'); } catch (e) { /* 무시 */ }
  }

  /* ------------------------------------------------------------ 계정 UI */
  function updateAccountCounts() {
    if ($('#hdLikeCount')) $('#hdLikeCount').textContent = S.likes.size;
    if ($('#hdAlarmCount')) $('#hdAlarmCount').textContent = S.alarms.length;
  }
  function renderAccount() {
    var form = $('#hdLoginForm'), box = $('#hdAccountBox');
    if (!form || !box) return;
    var on = !!(S.token && S.user);
    form.hidden = on;
    box.hidden = !on;
    if (on) {
      $('#hdAccountName').textContent = S.user.name || '내 계정';
      $('#hdAccountMail').textContent = S.user.email || '';
    }
    updateAccountCounts();
  }

  function mountAccount() {
    var who = $('#hdWho'), sheet = $('#hdSheet');
    if (who && sheet) {
      who.addEventListener('click', function () { sheet.hidden = false; renderAccount(); });
      $$('#hdSheet [data-close]').forEach(function (el) { el.addEventListener('click', function () { sheet.hidden = true; }); });
    }
    var form = $('#hdLoginForm');
    if (form) {
      form.addEventListener('submit', function (e) {
        e.preventDefault();
        var emailEl = $('#hdEmail'), pwEl = $('#hdPw');
        var email = emailEl.value.trim();
        var pw = pwEl.value;
        var err = $('#hdLoginErr');
        var btn = $('#hdLoginBtn');
        var motion = function (fn) { if (window.LC && LC.whenMotion) LC.whenMotion(fn); };
        err.hidden = true;
        if (!email || !pw) {
          err.textContent = '이메일과 비밀번호를 입력해 주세요.'; err.hidden = false;
          motion(function (m) { m.shake(!email ? emailEl : pwEl); });
          return;
        }
        btn.disabled = true;
        motion(function (m) { m.setButtonLoading(btn, true); });
        login(email, pw).then(function (r) {
          btn.disabled = false;
          motion(function (m) { m.setButtonLoading(btn, false); });
          if (!r.ok || !r.body.token) {
            err.textContent = (r.body && (r.body.message || r.body.error)) || '로그인하지 못했습니다.';
            err.hidden = false;
            motion(function (m) { m.shake(btn); });
            return;
          }
          S.token = r.body.token;
          S.user = r.body.user || { email: email };
          writeLS(TOKEN_KEY, S.token);
          writeLS(USER_KEY, S.user);
          renderAccount();
          syncAccount();
          toast('로그인했습니다');
        }).catch(function () {
          btn.disabled = false;
          motion(function (m) { m.setButtonLoading(btn, false); m.shake(btn); });
          err.textContent = '네트워크 오류로 로그인하지 못했습니다.';
          err.hidden = false;
        });
      });
    }
    var out = $('#hdLogout');
    if (out) {
      out.addEventListener('click', function () {
        S.token = null; S.user = null;
        try { localStorage.removeItem(TOKEN_KEY); localStorage.removeItem(USER_KEY); } catch (e) {}
        renderAccount();
        toast('로그아웃했습니다');
      });
    }
  }

  function syncAccount() {
    apiGet('/api/private/hotdeal').then(function (j) {
      if (!j) return;
      (j.likes || []).forEach(function (id) { S.likes.add(id); });
      if (j.alarms && j.alarms.length) {
        var local = S.alarms.slice();
        j.alarms.forEach(function (a) {
          if (!local.some(function (x) { return x.dealId === a.dealId && x.kind === a.kind; })) local.push(a);
        });
        S.alarms = local;
      }
      saveLikesLocal(); saveAlarmsLocal();
      renderFeed();
      updateAccountCounts();
    });
  }

  /* ------------------------------------------------------------ 이벤트 */
  function bind() {
    document.addEventListener('click', function (e) {
      var like = e.target.closest('[data-like]');
      if (like) { e.stopPropagation(); toggleLike(like.getAttribute('data-like')); return; }
      var del = e.target.closest('[data-alarm-del]');
      if (del) { delAlarm(del.getAttribute('data-alarm-del')); return; }
      var thumb = e.target.closest('[data-thumb]');
      if (thumb) {
        var gal = $('#dtGal');
        if (gal) {
          var i = parseInt(thumb.getAttribute('data-thumb'), 10) || 0;
          gal.scrollTo({ left: gal.clientWidth * i, behavior: 'smooth' });
        }
        return;
      }
      var share = e.target.closest('[data-share]');
      if (share) { shareDeal(share.getAttribute('data-share'), share); return; }
      var jump = e.target.closest('[data-jump]');
      if (jump) {
        var target = document.getElementById(jump.getAttribute('data-jump'));
        if (target) target.scrollIntoView({ behavior: 'smooth', block: 'start' });
        return;
      }
      var track = e.target.closest('[data-track]');
      if (track && S.detailId) {
        var d = dealById(S.detailId);
        if (d && !d.price) { toast('가격이 확인된 딜만 추적할 수 있습니다'); return; }
        if (d && d.price) {
          addAlarm({ kind: 'price', dealId: d.id, title: d.title, target: Math.floor(d.price * 0.9), url: d.url });
          renderAlarmList(d);
          track.textContent = '추적 중 — 목표가 ' + won(Math.floor(d.price * 0.9));
          track.disabled = true;
        }
        return;
      }
      var rev = e.target.closest('[data-rev]');
      if (rev) {
        var li = rev.closest('.dt-rev');
        if (li) {
          var open = li.getAttribute('data-open') !== '1';
          li.setAttribute('data-open', open ? '1' : '0');
          rev.setAttribute('aria-expanded', String(open));
          rev.textContent = open ? '접기' : '더 보기';
        }
        return;
      }
      var chip = e.target.closest('[data-group],[data-source],[data-sort]');
      if (chip) {
        if (chip.hasAttribute('data-group')) S.group = chip.getAttribute('data-group');
        if (chip.hasAttribute('data-source')) S.source = chip.getAttribute('data-source');
        if (chip.hasAttribute('data-sort')) S.sort = chip.getAttribute('data-sort');
        renderChips(); renderFeed();
        $$('.hd-sorts .hd-chip').forEach(function (b) { b.setAttribute('aria-pressed', String(b.getAttribute('data-sort') === S.sort)); });
        return;
      }
      var row = e.target.closest('.hd-row');
      if (row) { openDetail(row.getAttribute('data-id'), row); return; }
      if (e.target.closest('[data-close]')) closeDetail();
    });
    window.addEventListener('popstate', function () {
      var drawer = $('#hdDrawer');
      if (drawer && !drawer.hidden && !location.hash) {
        drawer.hidden = true;
        document.body.style.overflow = '';
        S.detailId = null;
      }
    });
    document.addEventListener('keydown', function (e) {
      if (e.key === 'Escape') { closeDetail(); var sh = $('#hdSheet'); if (sh) sh.hidden = true; }
      if (e.key === 'Enter' && document.activeElement && document.activeElement.classList.contains('hd-row')) {
        openDetail(document.activeElement.getAttribute('data-id'));
      }
    });
    var q = $('#hdQ');
    if (q) {
      var timer = null;
      q.addEventListener('input', function () {
        clearTimeout(timer);
        timer = setTimeout(function () {
          S.q = q.value;
          $('.hd-search').classList.toggle('has-q', !!q.value);
          renderFeed();
        }, 140);
      });
      var clear = $('#hdQClear');
      if (clear) clear.addEventListener('click', function () { q.value = ''; S.q = ''; $('.hd-search').classList.remove('has-q'); renderFeed(); q.focus(); });
    }
  }

  /* ------------------------------------------------------------ 공개 API */
  function mount(el, opts) {
    opts = opts || {};
    el.innerHTML = '<div class="hd-skel lds-skeleton"></div><div class="hd-skel lds-skeleton"></div>';
    return load().then(function () {
      var list = (S.deals || []).slice(0, opts.limit || 8);
      el.innerHTML = list.map(function (d) { return rowHTML(d, true); }).join('') ||
        '<p class="hd-note">아직 수집된 딜이 없습니다.</p>';
      el.classList.add('hd-mini');
      if (opts.onReady) opts.onReady(S.data);
    }).catch(function () {
      el.innerHTML = '<p class="hd-note">핫딜 데이터를 불러오지 못했습니다.</p>';
    });
  }

  function boot() {
    loadAccount();
    loadLikesLocal();
    loadAlarmsLocal();
    mountAccount();
    bind();
    load().then(function () {
      renderStats();
      renderChips();
      renderFeed();
      renderAccount();
      if (S.isHub && S.token) syncAccount();
      mergeAccountLikes();
      var A = sdk();
      if (A) { A.on('ready', mergeAccountLikes); A.on('auth', mergeAccountLikes); }
      document.addEventListener('lets:reactions', mergeAccountLikes);
      if (location.hash && location.hash.length > 2) {
        var id = decodeURIComponent(location.hash.slice(1));
        if (S.deals.some(function (d) { return d.id === id; })) openDetail(id);
      }
      // 상세 딥링크 — hotdeal/product.html?id=<딜ID> (공유·새로고침 대비)
      var prod = $('#hdProduct');
      if (prod) {
        var qid = null;
        try { qid = new URLSearchParams(location.search).get('id'); } catch (e) { /* 구형 브라우저 */ }
        if (qid && S.deals.some(function (d) { return d.id === qid; })) openDetail(qid);
        else {
          prod.innerHTML = '<div class="dt"><div class="dt-bar"><a class="dt-back" href="../hotdeal/" aria-label="목록">' + CHEV_L + '</a><span class="dt-bar-t">상품 상세</span></div>' +
            '<p class="dt-empty-t" style="padding:32px 20px">상품을 찾을 수 없습니다. 딜은 3일간만 보관되므로 지난 링크는 사라질 수 있습니다.</p></div>';
        }
      }
      window.addEventListener('hashchange', function () {
        var hid = decodeURIComponent((location.hash || '').slice(1));
        if (!hid) return;
        if (S.deals.some(function (d) { return d.id === hid; })) openDetail(hid);
      });
    }).catch(function () {
      var f = $('#feed');
      if (f) f.innerHTML = '<p class="hd-note">핫딜 데이터를 불러오지 못했습니다. 잠시 뒤 다시 열어 주세요.</p>';
    });
  }

  window.LetsHotdeal = { mount: mount, open: openDetail, state: S };
  window.__dtSlideLoad = function (img) {
    var fig = img.parentNode;
    if (img.naturalWidth > 0) fig.classList.add('is-on');
    else window.__dtSlideFail(img);
  };
  window.__dtSlideFail = function (img) {
    var fig = img.parentNode;
    var fb = img.getAttribute('data-fb');
    if (fb && img.getAttribute('src') !== fb) {
      img.removeAttribute('data-fb');
      img.removeAttribute('srcset');
      img.setAttribute('src', fb);
      return;
    }
    fig.classList.add('is-fail');
    var gal = document.getElementById('dtGal');
    if (!gal || fig.parentNode !== gal) return;
    var i = Array.prototype.indexOf.call(gal.children, fig);
    var cur = Math.round(gal.scrollLeft / Math.max(1, gal.clientWidth));
    var cap = document.getElementById('dtCap');
    if (cap && i === cur) cap.textContent = '사진을 불러오지 못했습니다 — 원문에서 보세요';
    var th = document.querySelector('.dt-thumb[data-thumb="' + i + '"]');
    if (th) th.innerHTML = '<span class="dt-thumb-ph" aria-hidden="true">' + (fig.getAttribute('data-emoji') || '🛒') + '</span>';
  };
  window.__hdThumbFail = function (img) {
    var p = img.parentNode;
    if (!p) return;
    p.classList.add('hd-thumb--ph');
    p.innerHTML = '<span class="hd-thumb-emoji" aria-hidden="true">' + (img.dataset.emoji || '🛒') + '</span>';
  };
  if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', boot);
  else boot();
})();
