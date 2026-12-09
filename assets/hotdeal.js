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
    battery: null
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

  function load() {
    return fetch(dataUrl(), { cache: 'no-cache' })
      .then(function (r) { if (!r.ok) throw new Error('HTTP ' + r.status); return r.json(); })
      .then(function (j) {
        S.data = j;
        S.deals = (j.deals || []).filter(function (d) { return d && d.title; });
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

  /* 썸네일 — 사진이 없으면 품목군 아이콘 카드(빈 칸을 만들지 않는다). */
  function thumbHTML(d, size) {
    var g = d.group || {};
    var cls = 'hd-thumb' + (size === 'lg' ? ' hd-thumb--lg' : '');
    if (d.image) {
      return '<span class="' + cls + '"><img src="' + esc(d.image) + '" alt="' + esc(d.imageAlt || '') +
        '" loading="lazy" decoding="async" referrerpolicy="no-referrer" data-emoji="' + esc(g.emoji || '🛒') +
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

  function renderFeed() {
    var mount = $('#feed');
    if (!mount) return;
    var list = visible();
    mount.setAttribute('aria-busy', 'false');
    mount.innerHTML = list.slice(0, 200).map(function (d) { return rowHTML(d, false); }).join('');
    var empty = $('#hdEmpty');
    if (empty) empty.hidden = list.length > 0;
    var cnt = $('#hdCount');
    if (cnt) cnt.textContent = list.length + '건';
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
    if ($('#statDeals')) $('#statDeals').textContent = (t.deals || 0).toLocaleString('ko-KR');
    if ($('#statMulti')) $('#statMulti').textContent = (t.multiSource || 0).toLocaleString('ko-KR');
    if ($('#statAt')) $('#statAt').textContent = hm(S.data.generatedAt);
    var nSrc = Object.keys(S.data.sources || {}).filter(function (k) { return (S.data.sources[k].status === 200); }).length;
    if ($('#hdSrcCount')) $('#hdSrcCount').textContent = nSrc || '—';
  }

  /* ------------------------------------------------------------ 상세 */
  function sparkline(hist) {
    if (!hist || hist.length < 2) return '';
    var w = 480, h = 64, pad = 6;
    var pts = hist.map(function (o, i) {
      return { x: pad + (i / (hist.length - 1)) * (w - pad * 2), p: o.p };
    }).filter(function (o) { return o.p != null; });
    if (pts.length < 2) return '';
    var ps = pts.map(function (o) { return o.p; });
    var lo = Math.min.apply(null, ps), hi = Math.max.apply(null, ps);
    var span = Math.max(1, hi - lo);
    var y = function (p) { return h - pad - ((p - lo) / span) * (h - pad * 2); };
    var d = pts.map(function (o, i) { return (i ? 'L' : 'M') + o.x.toFixed(1) + ' ' + y(o.p).toFixed(1); }).join(' ');
    var last = pts[pts.length - 1];
    return '<svg class="hd-spark" viewBox="0 0 ' + w + ' ' + h + '" preserveAspectRatio="none" aria-label="관측 가격 추이">' +
      '<path d="' + d + '" fill="none" stroke="#84f000" stroke-width="2.5" stroke-linejoin="round" stroke-linecap="round"/>' +
      '<circle cx="' + last.x.toFixed(1) + '" cy="' + y(last.p).toFixed(1) + '" r="4" fill="#111315"/></svg>';
  }

  function usedPanel(u) {
    if (!u) return '<p class="hd-note">이 상품의 중고 시세 표본이 아직 없습니다.</p>';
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
      '<p class="hd-d-note">플랫폼마다 중고 시세가 다릅니다 — 매입·업자 글이 많은 곳은 높게, 급처가 많은 곳은 낮게 나옵니다. 부품·액세서리 글은 뺐습니다.</p>';
  }

  function detailHTML(d) {
    var en = d.enuri && !d.enuri.miss ? d.enuri : null;
    var bl = d.baseline || {};
    var liked = S.likes.has(d.id);
    var compare = [];
    if (d.price != null) compare.push('<dt>이 딜 가격</dt><dd>' + won(d.price) + '</dd>');
    if (en) compare.push('<dt>에누리 최저가 <span class="hd-d-note">' + esc(en.name) + '</span></dt><dd class="' + (en.lowPrice <= d.price ? 'good' : '') + '">' + won(en.lowPrice) + '</dd>');
    if (bl.low != null) compare.push('<dt>관측 최저</dt><dd>' + won(bl.low) + '</dd>');
    var links = (d.sources || []).map(function (s) { return '<a class="hd-link" href="' + esc(s.url) + '" target="_blank" rel="noopener">' + esc(s.label) + ' 원문</a>'; }).join('');
    if (en && en.url) links += '<a class="hd-link" href="' + esc(en.url) + '" target="_blank" rel="noopener">에누리 가격비교</a>';
    return '' +
      '<div class="hd-d-head">' +
        thumbHTML(d, 'lg') +
        '<div class="hd-d-kicker"><span class="hd-market hd-market--lg" data-m="' + esc(d.market) + '">' +
          (window.LCBrand && d.marketLabel && d.marketLabel !== '기타' ? window.LCBrand.symbol(d.market, 16, 'hd-mkt-mark') : '') +
          '<span>' + esc(d.marketLabel) + '</span></span>' +
          (d.group ? '<span class="hd-src-badge hd-src-badge--solo">' + esc(d.group.emoji) + ' ' + esc(d.group.label) + '</span>' : '') +
          (bl.label ? '<span class="hd-d-badge">' + esc(bl.label) + '</span>' : '') +
        '</div>' +
        '<h2 class="hd-d-title" id="hdDetailTitle">' + esc(d.title) + '</h2>' +
        '<div class="hd-row-meta">' + srcBadges(d) + (d.postedAt ? '<span>' + ago(d.postedAt) + '</span>' : '') + '</div>' +
        '<div class="hd-d-price"><b>' + won(d.price) + '</b>' + (d.listPrice > d.price ? '<span class="was">' + won(d.listPrice) + '</span>' : '') + '</div>' +
        specHTML(d) +
        (d.imageKind === 'enuri' ? '<div class="hd-d-note">같은 상품 사진을 찾지 못해 <b>에누리 유사 상품</b> 사진을 씁니다' + (d.imageAlt ? ' (' + esc(d.imageAlt) + ')' : '') + '.</div>' : '') +
        (d.imageKind === 'deal' ? '<div class="hd-d-note">같은 상품을 올린 다른 출처의 사진입니다.</div>' : '') +
        '<div class="hd-d-ship">' + (d.shipping === 0 ? '배송비 무료' : d.shipping ? '배송비 ' + won(d.shipping) : '배송비 정보 없음') + (d.discountPct ? ' · ' + d.discountPct + '% 할인' : '') + '</div>' +
        '<div class="hd-d-actions">' +
          '<button type="button" class="hd-d-act" data-like="' + esc(d.id) + '" aria-pressed="' + (liked ? 'true' : 'false') + '">' + (liked ? HEART_ON : HEART) + ' 좋아요</button>' +
          '<button type="button" class="hd-d-act" id="hdAlertToggle" aria-pressed="false">' + '🔔 가격·키워드 알림</button>' +
          (d.url ? '<a class="hd-d-act hd-d-act--link" href="' + esc(d.url) + '" target="_blank" rel="noopener">원문 열기</a>' : '') +
        '</div>' +
      '</div>' +
      '<section class="hd-d-sec"><h3>가격</h3>' +
        (compare.length ? '<dl class="hd-compare">' + compare.join('') + '</dl>' : '<p>가격 정보가 없습니다.</p>') +
        sparkline(bl.hist) +
        (bl.hist && bl.hist.length > 1 ? '<p class="hd-d-note">우리가 본 ‘' + esc(bl.label || '관측') + '’ 기준입니다. 관측이 30·90일 쌓이면 그 기준으로 바뀝니다.</p>' : '<p class="hd-d-note">아직 관측이 1회뿐입니다 — 추이는 다음 수집부터 쌓입니다.</p>') +
        (en ? '' : '<p class="hd-d-note">에누리에서 같은 상품을 찾지 못했습니다(없는 가격을 지어내지 않습니다).</p>') +
      '</section>' +
      '<section class="hd-d-sec"><h3>중고 시세 <span class="tag">플랫폼별</span></h3>' + usedPanel(d.used) + '</section>' +
      '<section class="hd-d-sec" id="hdAlertSec"><h3>알림</h3>' +
        '<form class="hd-alert-form" id="hdAlertForm"><input id="hdAlertTarget" type="text" inputmode="numeric" value="' + (d.price ? Math.floor(d.price * 0.9) : '') + '" aria-label="목표가" placeholder="목표가(원)" /><button class="hd-primary" type="submit">목표가 알림</button></form>' +
        '<form class="hd-alert-form" id="hdKeywordForm" style="margin-top:8px"><input id="hdAlertKeyword" type="text" value="' + esc((d.title || '').split(/\s+/).slice(0, 2).join(' ')) + '" aria-label="키워드" placeholder="키워드" /><button class="hd-ghost" type="submit" style="border:1px solid var(--c-border-strong);border-radius:12px">키워드 알림</button></form>' +
        '<div class="hd-alert-list" id="hdAlertList"></div>' +
      '</section>' +
      '<section class="hd-d-sec"><h3>출처</h3><div class="hd-links">' + (links || '<span class="hd-d-note">원문 링크 없음</span>') + '</div>' +
        (d.body ? '<p class="hd-d-note">' + esc(d.body.slice(0, 160)) + '</p>' : '') +
      '</section>';
  }

  function openDetail(id) {
    var d = S.deals.filter(function (x) { return x.id === id; })[0];
    if (!d) return;
    var drawer = $('#hdDrawer');
    var body = $('#hdDetail');
    if (!drawer || !body) {
      // 임베드(카탈로그·허브 외부)에서는 상세 페이지 앵커로 보낸다.
      var base = document.body.getAttribute('data-hd-base') || '';
      location.href = base + 'hotdeal/#' + encodeURIComponent(id);
      return;
    }
    body.innerHTML = detailHTML(d);
    drawer.hidden = false;
    document.body.style.overflow = 'hidden';
    var form = $('#hdAlertForm');
    if (form) {
      form.addEventListener('submit', function (e) {
        e.preventDefault();
        var v = parseInt(String($('#hdAlertTarget').value).replace(/[^0-9]/g, ''), 10);
        if (!v) return;
        addAlarm({ kind: 'price', dealId: d.id, title: d.title, target: v, url: d.url });
        renderAlarmList(d);
      });
    }
    var kform = $('#hdKeywordForm');
    if (kform) {
      kform.addEventListener('submit', function (e) {
        e.preventDefault();
        var kw = String($('#hdAlertKeyword').value || '').trim();
        if (kw.length < 2) return;
        addAlarm({ kind: 'keyword', dealId: d.id, title: kw, target: null, url: d.url });
        renderAlarmList(d);
      });
    }
    renderAlarmList(d);
  }
  function closeDetail() {
    var drawer = $('#hdDrawer');
    if (drawer) drawer.hidden = true;
    document.body.style.overflow = '';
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
      b.innerHTML = on ? HEART_ON : HEART;
      if (b.classList.contains('hd-d-act')) b.innerHTML = (on ? HEART_ON : HEART) + ' 좋아요';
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
        var email = $('#hdEmail').value.trim();
        var pw = $('#hdPw').value;
        var err = $('#hdLoginErr');
        err.hidden = true;
        if (!email || !pw) { err.textContent = '이메일과 비밀번호를 입력해 주세요.'; err.hidden = false; return; }
        $('#hdLoginBtn').disabled = true;
        login(email, pw).then(function (r) {
          $('#hdLoginBtn').disabled = false;
          if (!r.ok || !r.body.token) {
            err.textContent = (r.body && (r.body.message || r.body.error)) || '로그인하지 못했습니다.';
            err.hidden = false;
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
          $('#hdLoginBtn').disabled = false;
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
      if (row) { openDetail(row.getAttribute('data-id')); return; }
      if (e.target.closest('[data-close]')) closeDetail();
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
    el.innerHTML = '<div class="hd-skel"></div><div class="hd-skel"></div>';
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
    }).catch(function () {
      var f = $('#feed');
      if (f) f.innerHTML = '<p class="hd-note">핫딜 데이터를 불러오지 못했습니다. 잠시 뒤 다시 열어 주세요.</p>';
    });
  }

  window.LetsHotdeal = { mount: mount, open: openDetail, state: S };
  window.__hdThumbFail = function (img) {
    var p = img.parentNode;
    if (!p) return;
    p.classList.add('hd-thumb--ph');
    p.innerHTML = '<span class="hd-thumb-emoji" aria-hidden="true">' + (img.dataset.emoji || '🛒') + '</span>';
  };
  if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', boot);
  else boot();
})();
