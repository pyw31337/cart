/* 통합 가격 트래커 App (Zero System UI) — 쿠팡 · 컬리 · 지마켓 · 네이버쇼핑 */
(function () {
  const LS_CUSTOM = 'coupang_tracker_custom_v2';
  const LS_TARGETS = 'coupang_tracker_targets_v2';

  const PLATFORMS = [
    { key: 'coupang', label: '쿠팡' },
    { key: 'kurly', label: '컬리' },
    { key: 'gmarket', label: '지마켓' },
    { key: 'naver', label: '네이버쇼핑' }
  ];
  const PLATFORM_LABEL = { coupang: '쿠팡', kurly: '컬리', gmarket: '지마켓', naver: '네이버쇼핑' };
  const CTA_LABEL = { coupang: '쿠팡에서 보기', kurly: '컬리에서 보기', gmarket: '지마켓에서 보기', naver: '네이버에서 보기' };
  const ADD_CATEGORIES = ['신선·식품', '음료·커피', '반려동물', '생활·영양', '생활·패션', '내가 추가한 상품'];
  const CATEGORY_ORDER = ['신선·식품', '음료·커피', '반려동물', '생활·영양', '생활·패션'];

  let baseProducts = Array.isArray(window.__INITIAL_PRODUCTS__) ? window.__INITIAL_PRODUCTS__ : [];
  let activeFilter = '전체';
  let activePlatform = '전체';
  let selectedAddCat = '신선·식품';
  let selectedAddPlatform = 'coupang';
  let pendingEditId = null;
  let pendingDeleteId = null;
  let pendingShareText = '';
  let toastTimer = null;
  const chartRegistry = {};

  /* LDS §32 공용 motion SDK 로더 대기 — lets-auth.js 가 lds-motion.js 를 비동기로 싣는다 */
  function whenMotion(fn) {
    let left = 100;
    (function tick() {
      if (window.LDSMotion) { try { fn(window.LDSMotion); } catch (e) { /* 화면을 막지 않는다 */ } return; }
      if (left-- <= 0) return;
      setTimeout(tick, 50);
    })();
  }

  function esc(s) {
    return String(s == null ? '' : s).replace(/[&<>"']/g, function (c) {
      return { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c];
    });
  }


  let thumbByUrl = {};
  let thumbByNorm = {};

  function normThumbTitle(s) {
    return String(s || '')
      .toLowerCase()
      .replace(/\([^)]*\)/g, ' ')
      .replace(/\[[^\]]*\]/g, ' ')
      .replace(/\d+(?:\.\d+)?\s*(?:ml|l|g|kg|ea|개|입|봉|팩|캔|병|구|정|포|장|매|can|p|회)/gi, ' ')
      .replace(/[^a-z0-9가-힣]+/g, ' ')
      .trim();
  }

  function resolveThumbUrl(p) {
    if (p.image) return p.image.indexOf('http') === 0 ? p.image : ('../' + p.image.replace(/^\.?\//, ''));
    if (p.url && thumbByUrl[p.url]) return thumbByUrl[p.url];
    const nk = normThumbTitle(p.title);
    if (nk && thumbByNorm[nk]) return thumbByNorm[nk];
    return '';
  }

  const THUMB_PH_SVG = '<span class="product-thumb-ph" aria-hidden="true"><svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round"><path d="M21 16V8a2 2 0 0 0-1-1.73l-7-4a2 2 0 0 0-2 0l-7 4A2 2 0 0 0 3 8v8a2 2 0 0 0 1 1.73l7 4a2 2 0 0 0 2 0l7-4A2 2 0 0 0 21 16z"></path><polyline points="3.27 6.96 12 12.01 20.73 6.96"></polyline><line x1="12" y1="22.08" x2="12" y2="12"></line></svg></span>';

  // 썸네일을 못 불러오면 자리표시로 바꾼다. 인라인 onerror 에 SVG 를 넣으면 따옴표가 속성을 끊어
  // 카드에 글자가 새어 나온다 — error 는 버블링되지 않으므로 캡처 단계에서 한 번만 듣는다.
  document.addEventListener('error', function (e) {
    const img = e.target;
    const box = img && img.tagName === 'IMG' ? img.closest('.product-thumb') : null;
    if (!box) return;
    box.classList.add('is-ph');
    box.innerHTML = THUMB_PH_SVG;
  }, true);

  function fmt(n) {
    if (n === null || n === undefined || isNaN(Number(n))) return '-';
    return Number(n).toLocaleString('ko-KR') + '원';
  }

  /* LDS §27 — 화면에 보이는 날짜는 `YYYY.MM.DD (요일)` 로만 쓴다(값은 ISO 그대로 둔다) */
  const DOW = ['일', '월', '화', '수', '목', '금', '토'];
  function fmtDate(s) {
    if (!s) return '';
    const m = /^(\d{4})-(\d{2})-(\d{2})/.exec(String(s));
    if (!m) return String(s);
    const d = new Date(Date.UTC(+m[1], +m[2] - 1, +m[3]));
    return m[1] + '.' + m[2] + '.' + m[3] + ' (' + DOW[d.getUTCDay()] + ')';
  }
  /* 데이터 문구 속 날짜(YYYY-MM-DD)도 §27 표기로 바꾼다 */
  function fmtNote(s) {
    if (!s) return '';
    return String(s).replace(/(\d{4}-\d{2}-\d{2})/g, function (m) { return fmtDate(m); });
  }
  function kstToday() {
    const d = new Date(Date.now() + 9 * 3600 * 1000);
    const p = function (n) { return (n < 10 ? '0' : '') + n; };
    return d.getUTCFullYear() + '-' + p(d.getUTCMonth() + 1) + '-' + p(d.getUTCDate());
  }

  function platformKey(p) {
    return p.platform && PLATFORM_LABEL[p.platform] ? p.platform : 'coupang';
  }

  function platformLabel(p) {
    return PLATFORM_LABEL[platformKey(p)];
  }

  function daysUntil(dateStr) {
    if (!dateStr || dateStr === '비정기') return null;
    const now = new Date();
    const kstOffset = 9 * 60 * 60 * 1000;
    const todayStr = new Date(now.getTime() + kstOffset).toISOString().slice(0, 10);
    const t0 = new Date(todayStr + 'T00:00:00Z').getTime();
    const t1 = new Date(dateStr + 'T00:00:00Z').getTime();
    if (isNaN(t1)) return null;
    return Math.round((t1 - t0) / 86400000);
  }

  function isDueSoon(p) {
    const d = daysUntil(p.nextDate);
    return d !== null && d <= 14 && d >= -120;
  }

  function showToast(msg) {
    const el = document.getElementById('appToast');
    if (!el) return;
    el.textContent = msg;
    el.classList.add('is-visible');
    clearTimeout(toastTimer);
    toastTimer = setTimeout(function () {
      el.classList.remove('is-visible');
    }, 2400);
  }

  function getTargets() {
    try {
      return JSON.parse(localStorage.getItem(LS_TARGETS) || '{}');
    } catch (e) {
      return {};
    }
  }

  function getCustoms() {
    try {
      const arr = JSON.parse(localStorage.getItem(LS_CUSTOM) || '[]');
      return Array.isArray(arr) ? arr : [];
    } catch (e) {
      return [];
    }
  }

  function getAllProducts() {
    const targets = getTargets();
    const customs = getCustoms();
    return customs.concat(baseProducts).map(function (p) {
      return Object.assign({}, p, {
        platform: platformKey(p),
        platformLabel: platformLabel(p),
        targetPrice: targets[p.id] !== undefined ? targets[p.id] : p.targetPrice
      });
    });
  }

  function getStatus(p) {
    if (p.liveStatus === '품절') {
      return { cls: 'badge-soldout', key: 'soldout', text: '품절 · 재입고 대기' };
    }
    if (p.liveStatus === '판매중지') {
      return { cls: 'badge-soldout', key: 'stopped', text: '판매 중지' };
    }
    const ref = p.livePrice !== null && p.livePrice !== undefined ? p.livePrice : p.lastPrice;
    if (!ref) return { cls: 'badge-wait', key: 'wait', text: '가격 수집 대기' };
    if (ref <= p.targetPrice) {
      return {
        cls: 'badge-buy',
        key: 'buy',
        text: p.livePrice ? '현재 목표가 이하 · 매수 적기' : '직전 목표가 이하'
      };
    }
    if (p.avgPrice && ref <= p.avgPrice * 1.03) {
      return { cls: 'badge-wait', key: 'wait', text: '평균가 수준 · 대기 권장' };
    }
    return { cls: 'badge-high', key: 'high', text: '평균보다 높음 · 하락 대기' };
  }

  function buildChart(p) {
    const pts = (p.history || []).slice();
    if (p.livePrice && p.liveDate && (!pts.length || pts[pts.length - 1].date !== p.liveDate)) {
      pts.push({ date: p.liveDate, price: p.livePrice, note: '실시간 확인가' });
    }
    if (!pts.length) {
      return '<div class="chart-wrap"><div style="font-size:12px;color:var(--color-text-tertiary);padding:20px 6px;text-align:center;">수집된 가격 이력이 아직 없습니다 (목표가 ' + esc(fmt(p.targetPrice)) + ')</div></div>';
    }

    const W = 520;
    const H = 104;
    const PX = 14;
    const PY = 14;
    const vals = pts.map(function (x) { return x.price; }).concat(p.targetPrice ? [p.targetPrice] : []);
    let minV = Math.min.apply(null, vals);
    let maxV = Math.max.apply(null, vals);
    if (minV === maxV) {
      minV = Math.max(0, minV - 500);
      maxV += 500;
    }
    const pad = Math.max(100, (maxV - minV) * 0.16);
    minV = Math.max(0, minV - pad);
    maxV += pad;

    function xAt(i) {
      return pts.length === 1 ? W / 2 : PX + (i / (pts.length - 1)) * (W - PX * 2);
    }
    function yAt(v) {
      return PY + (1 - (v - minV) / (maxV - minV)) * (H - PY * 2);
    }

    const coords = pts.map(function (pt, i) {
      return { x: xAt(i), y: yAt(pt.price), date: pt.date, price: pt.price, note: pt.note || '' };
    });
    const poly = coords.map(function (c) { return c.x.toFixed(1) + ',' + c.y.toFixed(1); }).join(' ');
    const area = coords.length > 1
      ? 'M ' + coords[0].x.toFixed(1) + ',' + (H - PY) + ' L ' + coords.map(function (c) { return c.x.toFixed(1) + ',' + c.y.toFixed(1); }).join(' L ') + ' L ' + coords[coords.length - 1].x.toFixed(1) + ',' + (H - PY) + ' Z'
      : '';
    const ty = p.targetPrice ? yAt(p.targetPrice) : null;

    let svg = '<svg class="chart-svg" viewBox="0 0 ' + W + ' ' + H + '" preserveAspectRatio="none" role="img" aria-label="가격 추이 그래프">';
    if (ty !== null) {
      svg += '<line x1="' + PX + '" y1="' + ty.toFixed(1) + '" x2="' + (W - PX) + '" y2="' + ty.toFixed(1) + '" stroke="#0ca678" stroke-width="1.5" stroke-dasharray="4 4" />';
    }
    if (area) svg += '<path class="chart-area-fade" d="' + area + '" fill="rgba(49,130,246,0.10)" />';
    if (coords.length > 1) svg += '<polyline class="chart-line-draw" pathLength="1" fill="none" stroke="#3182f6" stroke-width="2.2" stroke-linecap="round" stroke-linejoin="round" points="' + poly + '" />';
    svg += '<line class="chart-crosshair" x1="0" y1="' + PY + '" x2="0" y2="' + (H - PY) + '" />';
    svg += '<rect class="chart-hit-area" x="0" y="0" width="' + W + '" height="' + H + '" fill="transparent" />';

    coords.forEach(function (c, idx) {
      const isLast = idx === coords.length - 1;
      const isLow = c.price === p.minPrice;
      const fill = isLast ? '#191f28' : isLow ? '#0ca678' : '#3182f6';
      const r = isLast || isLow ? 4.2 : 3;
      svg += '<circle class="chart-dot" data-id="' + esc(p.id) + '" data-date="' + esc(c.date) + '" data-price="' + esc(c.price) + '" data-note="' + esc(c.note) + '" cx="' + c.x.toFixed(1) + '" cy="' + c.y.toFixed(1) + '" r="' + r + '" fill="' + fill + '" stroke="#ffffff" stroke-width="1.3" style="cursor:pointer" />';
    });
    coords.forEach(function (c, idx) {
      svg += '<circle class="chart-hit-point" tabindex="0" data-id="' + esc(p.id) + '" data-idx="' + idx + '" cx="' + c.x.toFixed(1) + '" cy="' + c.y.toFixed(1) + '" r="8" fill="transparent"><title>' + esc(fmtDate(c.date)) + ' · ' + esc(fmt(c.price)) + (c.note ? ' · ' + esc(fmtNote(c.note)) : '') + '</title></circle>';
    });
    svg += '<circle class="chart-hover-dot" r="5.5" cx="0" cy="0" />';
    svg += '</svg>';

    const last = pts[pts.length - 1];
    chartRegistry[p.id] = { coords: coords, last: last, W: W, H: H };
    return (
      '<div class="chart-wrap" data-chart-id="' + esc(p.id) + '">' +
      '  <div class="chart-header">' +
      '    <span>구매·가격 추이 (' + pts.length + '건)</span>' +
      '    <span class="chart-target-legend tnum">--- 목표가 ' + esc(fmt(p.targetPrice)) + '</span>' +
      '  </div>' +
      '  <div class="chart-plot">' + svg +
      '    <div class="chart-float-tip tnum" role="status"></div>' +
      '  </div>' +
      '  <div class="chart-tooltip tnum" id="tip-' + esc(p.id) + '">' +
      '    <span>최근 ' + esc(fmtDate(last.date)) + (last.note ? ' · ' + esc(fmtNote(last.note)) : '') + '</span>' +
      '    <strong>' + esc(fmt(last.price)) + '</strong>' +
      '  </div>' +
      '</div>'
    );
  }

  function chartTipHtml(c) {
    return '<span>' + esc(fmtDate(c.date)) + (c.note ? ' · ' + esc(fmtNote(c.note)) : '') + '</span><strong>' + esc(fmt(c.price)) + '</strong>';
  }

  function showChartPoint(wrap, idx) {
    const reg = chartRegistry[wrap.getAttribute('data-chart-id')];
    if (!reg || !reg.coords[idx]) return;
    const c = reg.coords[idx];
    const ch = wrap.querySelector('.chart-crosshair');
    if (ch) {
      ch.setAttribute('x1', c.x.toFixed(1));
      ch.setAttribute('x2', c.x.toFixed(1));
      ch.classList.add('is-visible');
    }
    const hd = wrap.querySelector('.chart-hover-dot');
    if (hd) {
      hd.setAttribute('cx', c.x.toFixed(1));
      hd.setAttribute('cy', c.y.toFixed(1));
      hd.classList.add('is-visible');
    }
    const tip = wrap.querySelector('.chart-float-tip');
    if (tip) {
      tip.innerHTML = '<strong>' + esc(fmt(c.price)) + '</strong><span>' + esc(fmtDate(c.date)) + (c.note ? ' · ' + esc(fmtNote(c.note)) : '') + '</span>';
      tip.style.left = (c.x / reg.W * 100).toFixed(2) + '%';
      tip.style.top = (c.y / reg.H * 100).toFixed(2) + '%';
      tip.classList.remove('is-left', 'is-right', 'is-below');
      if (c.x / reg.W < 0.22) tip.classList.add('is-left');
      else if (c.x / reg.W > 0.78) tip.classList.add('is-right');
      if (c.y / reg.H < 0.30) tip.classList.add('is-below');
      tip.classList.add('is-visible');
    }
    const read = document.getElementById('tip-' + wrap.getAttribute('data-chart-id'));
    if (read) read.innerHTML = chartTipHtml(c);
    wrap.setAttribute('data-active-idx', String(idx));
  }

  function hideChartPoint(wrap) {
    const reg = chartRegistry[wrap.getAttribute('data-chart-id')];
    const ch = wrap.querySelector('.chart-crosshair');
    if (ch) ch.classList.remove('is-visible');
    const hd = wrap.querySelector('.chart-hover-dot');
    if (hd) hd.classList.remove('is-visible');
    const tip = wrap.querySelector('.chart-float-tip');
    if (tip) tip.classList.remove('is-visible');
    if (reg) {
      const read = document.getElementById('tip-' + wrap.getAttribute('data-chart-id'));
      if (read) read.innerHTML = '<span>최근 ' + esc(fmtDate(reg.last.date)) + (reg.last.note ? ' · ' + esc(fmtNote(reg.last.note)) : '') + '</span><strong>' + esc(fmt(reg.last.price)) + '</strong>';
    }
    wrap.removeAttribute('data-active-idx');
  }

  function nearestChartIndex(reg, px, py) {
    let best = 0;
    let bestD = Infinity;
    reg.coords.forEach(function (c, i) {
      const d = Math.hypot(c.x - px, c.y - py);
      if (d < bestD) { bestD = d; best = i; }
    });
    return best;
  }

  function renderPlatformTabs(all) {
    const box = document.getElementById('platformTabs');
    if (!box) return;
    const counts = { '전체': all.length };
    PLATFORMS.forEach(function (pf) { counts[pf.label] = 0; });
    all.forEach(function (p) { counts[platformLabel(p)] = (counts[platformLabel(p)] || 0) + 1; });

    const tabs = [{ key: '전체', label: '전체', cls: 'is-all', dot: null }].concat(PLATFORMS.map(function (pf) {
      return { key: pf.label, label: pf.label, cls: 'is-' + pf.key, dot: pf.key };
    }));

    box.innerHTML = tabs.map(function (t) {
      return '<button type="button" class="platform-tab ' + t.cls + (activePlatform === t.key ? ' is-active' : '') + '" data-platform="' + esc(t.key) + '" role="tab" aria-selected="' + (activePlatform === t.key) + '">' +
        (t.dot ? '<span class="platform-dot dot-' + esc(t.dot) + '"></span>' : '') +
        '<span>' + esc(t.label) + '</span>' +
        '<span class="platform-count tnum">' + (counts[t.key] || 0) + '</span>' +
        '</button>';
    }).join('');
  }

  function renderChips(all) {
    const scoped = activePlatform === '전체'
      ? all
      : all.filter(function (p) { return platformLabel(p) === activePlatform; });
    const present = {};
    all.forEach(function (p) { if (p.category) present[p.category] = true; });
    const cats = CATEGORY_ORDER.filter(function (c) { return present[c]; });
    Object.keys(present).forEach(function (c) {
      if (cats.indexOf(c) === -1) cats.push(c);
    });
    const counts = {
      '전체': scoped.length,
      '최저가 적기': scoped.filter(function (p) { return getStatus(p).key === 'buy'; }).length,
      '재구매 임박': scoped.filter(isDueSoon).length,
      '교차구매': scoped.filter(function (p) { return !!(p.crossPlatforms && p.crossPlatforms.length > 1); }).length,
      '내가 추가한 상품': scoped.filter(function (p) { return !!p.custom; }).length
    };
    cats.forEach(function (c) {
      counts[c] = scoped.filter(function (p) { return p.category === c; }).length;
    });
    const filters = ['전체', '최저가 적기', '재구매 임박', '교차구매', '내가 추가한 상품'].concat(cats);
    document.getElementById('chipsScroll').innerHTML = filters.map(function (f) {
      const cnt = counts[f] !== undefined ? counts[f] : 0;
      return '<button type="button" class="chip ' + (activeFilter === f ? 'is-active' : '') + '" data-filter="' + esc(f) + '" data-count="' + cnt + '">' + esc(f) + '</button>';
    }).join('');
  }

  function renderCategoryPicker() {
    const box = document.getElementById('addCategoryPicker');
    if (!box) return;
    box.innerHTML = ADD_CATEGORIES.map(function (c) {
      return '<button type="button" class="picker-option ' + (selectedAddCat === c ? 'is-selected' : '') + '" data-pick-cat="' + esc(c) + '">' + esc(c) + '</button>';
    }).join('');
  }

  function renderPlatformPicker() {
    const box = document.getElementById('addPlatformPicker');
    if (!box) return;
    box.innerHTML = PLATFORMS.map(function (pf) {
      return '<button type="button" class="picker-option is-platform ' + (selectedAddPlatform === pf.key ? 'is-selected' : '') + '" data-pick-platform="' + esc(pf.key) + '">' +
        '<span class="platform-dot dot-' + pf.key + '"></span>' + esc(pf.label) + '</button>';
    }).join('');
  }

  function render() {
    const all = getAllProducts();
    const searchEl = document.getElementById('searchInput');
    const clearBtn = document.getElementById('searchClear');
    const q = searchEl ? searchEl.value.trim().toLowerCase() : '';
    if (clearBtn) clearBtn.classList.toggle('visible', q.length > 0);

    /* LDS §32-5 숫자 굴리기 — 숫자 + 단위를 한 텍스트로 넣어 SDK 가 굴리게 한다 */
    const setKpi = function (id, text) {
      const el = document.getElementById(id);
      if (!el) return;
      const roll = el.querySelector('[data-lds-roll]');
      (roll || el).textContent = text;
    };
    setKpi('kpiTotal', all.length + '개');
    setKpi('kpiBuy', all.filter(function (p) { return getStatus(p).key === 'buy'; }).length + '개');
    setKpi('kpiDue', all.filter(isDueSoon).length + '개');
    const platformKpi = document.getElementById('kpiPlatforms');
    if (platformKpi) {
      platformKpi.textContent = PLATFORMS.filter(function (pf) {
        return all.some(function (p) { return platformLabel(p) === pf.label; });
      }).length + '개';
    }

    renderPlatformTabs(all);
    renderChips(all);

    const filtered = all.filter(function (p) {
      if (activePlatform !== '전체' && platformLabel(p) !== activePlatform) return false;
      if (q) {
        const hay = (p.title + ' ' + p.category + ' ' + platformLabel(p) + ' ' + (p.unitLabel || '')).toLowerCase();
        if (hay.indexOf(q) === -1) return false;
      }
      if (activeFilter === '전체') return true;
      if (activeFilter === '최저가 적기') return getStatus(p).key === 'buy';
      if (activeFilter === '재구매 임박') return isDueSoon(p);
      if (activeFilter === '교차구매') return !!(p.crossPlatforms && p.crossPlatforms.length > 1);
      if (activeFilter === '내가 추가한 상품') return !!p.custom;
      return p.category === activeFilter;
    });

    const grid = document.getElementById('productGrid');
    if (!filtered.length) {
      grid.innerHTML = '<div class="empty-state">조건에 맞는 추적 상품이 없습니다.</div>';
      return;
    }

    grid.innerHTML = filtered.map(function (p) {
      const st = getStatus(p);
      const d = daysUntil(p.nextDate);
      const dueBadge = d === null
        ? ''
        : (d <= 0
          ? '<span class="badge badge-high">구매 주기 도래</span>'
          : (d <= 14
            ? '<span class="badge badge-wait tnum">D-' + d + ' · ' + esc(fmtDate(p.nextDate)) + '</span>'
            : '<span class="badge tnum">다음 ' + esc(fmtDate(p.nextDate)) + '</span>'));

      const shown = p.livePrice !== null && p.livePrice !== undefined ? p.livePrice : p.lastPrice;
      const shownLabel = p.livePrice
        ? '실시간 확인가 ' + esc(fmtDate(p.liveDate)) + (p.liveStatus ? ' · ' + esc(p.liveStatus) : '')
        : (p.lastDate ? '직전 구매가 ' + esc(fmtDate(p.lastDate)) : '수집 대기');

      const pk = platformKey(p);
      const isCross = !!(p.crossPlatforms && p.crossPlatforms.length > 1);

      return (
        '<article class="product-card" data-platform-card="' + esc(pk) + '">' +
        '  <div class="badges-row">' +
        '    <span class="badge badge-platform platform-' + esc(pk) + '"><span class="platform-dot dot-' + esc(pk) + '"></span>' + esc(platformLabel(p)) + '</span>' +
        '    <span class="badge ' + st.cls + '">' + esc(st.text) + '</span>' +
        (p.custom ? '<span class="badge badge-custom">내가 추가함</span>' : '<span class="badge">' + esc(p.category) + '</span>') +
        (isCross ? '<span class="badge badge-cross">교차구매</span>' : '') +
        dueBadge +
        '  </div>' +
        '  <div class="product-head">' +
        (function () {
          const thumb = resolveThumbUrl(p);
          if (thumb) {
            return '<div class="product-thumb"><img src="' + esc(thumb) + '" alt="" loading="lazy" decoding="async"></div>';
          }
          return '<div class="product-thumb is-ph">' + THUMB_PH_SVG + '</div>';
        })() +
        '    <div class="product-head-body">' +
        '      <h2 class="product-title">' + esc(p.title) + '</h2>' +
        '      <div class="product-meta">' + esc(p.unitLabel) + (p.cycleDays ? ' · 평균 ' + p.cycleDays + '일 주기 (' + p.count + '회 구매)' : (p.count ? ' · ' + p.count + '회 구매' : '')) + '</div>' +
        '    </div>' +
        '  </div>' +
        (p.crossNote ? '  <p class="cross-note"><span class="cross-note-label">' + (isCross ? '타 플랫폼' : '참고') + '</span>' + esc(fmtNote(p.crossNote)) + '</p>' : '') +
        '  <div class="price-block">' +
        '    <span class="price-current tnum">' + (shown ? esc(fmt(shown)) : '확인 전') + '</span>' +
        '    <span class="price-source">' + shownLabel + '</span>' +
        '  </div>' +
        '  <div class="stats-box">' +
        '    <div class="stat-item"><div class="stat-label">역대 최저</div><div class="stat-val is-low tnum">' + esc(fmt(p.minPrice)) + '</div></div>' +
        '    <div class="stat-item"><div class="stat-label">과거 평균</div><div class="stat-val tnum">' + esc(fmt(p.avgPrice)) + '</div></div>' +
        '    <div class="stat-item"><div class="stat-label">역대 최고</div><div class="stat-val tnum">' + esc(fmt(p.maxPrice)) + '</div></div>' +
        '    <div class="stat-item"><div class="stat-label">목표 알림가</div><div class="stat-val is-target tnum">' + esc(fmt(p.targetPrice)) + '</div></div>' +
        '  </div>' +
        buildChart(p) +
        '  <div class="card-footer">' +
        '    <div class="card-footer-left">' +
        '      <button type="button" class="btn btn-subtle btn-sm" data-edit-target="' + esc(p.id) + '">목표가 수정</button>' +
        (p.custom ? '<button type="button" class="btn btn-subtle btn-sm" data-share-req="' + esc(p.id) + '">추적 요청</button>' : '') +
        (p.custom ? '<button type="button" class="btn btn-danger-soft btn-sm" data-ask-del="' + esc(p.id) + '">삭제</button>' : '') +
        '    </div>' +
        '    <a class="btn btn-primary btn-sm" href="' + esc(p.url) + '" target="_blank" rel="noopener noreferrer">' + esc(CTA_LABEL[pk]) + '</a>' +
        '  </div>' +
        '</article>'
      );
    }).join('');
  }

  function openModal(id, from) {
    const el = document.getElementById(id);
    if (!el) return;
    el.classList.add('is-open');
    /* LDS §32-2 그 자리에서 펼치기 — 누른 버튼(from) 자리에서 모달 패널이 펼쳐진다 */
    if (from) {
      const panel = el.querySelector('.dialog-panel');
      if (panel) whenMotion(function (m) { m.expandInPlace(from, function () { /* 이미 표시됨 */ }, { target: panel }); });
    }
  }

  function closeModal(id) {
    const el = document.getElementById(id);
    if (el) el.classList.remove('is-open');
  }

  /* (i) 정보 툴팁 — hover(마우스) · click/touch(토글) · 바깥 클릭/Esc 닫기
     (assets/lc.js의 LC.tips와 같은 동작; 트래커는 lc.js를 쓰지 않아 여기서 둔다) */
  var _tipsBound = false;
  function bindInfoTips() {
    if (_tipsBound) return;
    _tipsBound = true;
    var pop = null, cur = null, lastPointer = "mouse", lastPointerAt = 0;
    function box() {
      if (!pop) {
        pop = document.createElement("div");
        pop.className = "tip-pop";
        pop.setAttribute("role", "tooltip");
        document.body.appendChild(pop);
      }
      return pop;
    }
    function place(el) {
      var p = box();
      p.textContent = el.dataset.tip || "";
      p.classList.add("on");
      var vw = window.innerWidth, vh = window.innerHeight;
      p.style.maxWidth = Math.min(280, vw - 16) + "px";
      var pw = p.offsetWidth, ph = p.offsetHeight;
      var r = el.getBoundingClientRect();
      var x = Math.max(8, Math.min(r.left + r.width / 2 - pw / 2, vw - pw - 8));
      var y = r.bottom + 8;
      if (y + ph > vh - 8) y = Math.max(8, r.top - ph - 8);
      p.style.left = Math.round(x) + "px";
      p.style.top = Math.round(y) + "px";
      if (cur && cur !== el) cur.setAttribute("aria-expanded", "false");
      cur = el;
      el.setAttribute("aria-expanded", "true");
    }
    function hide() {
      if (pop) pop.classList.remove("on");
      if (cur) cur.setAttribute("aria-expanded", "false");
      cur = null;
    }
    function hit(e) { return e.target.closest ? e.target.closest(".info[data-tip]") : null; }
    document.addEventListener("pointerdown", function (e) { lastPointer = e.pointerType || "mouse"; lastPointerAt = Date.now(); }, true);
    document.addEventListener("pointerover", function (e) {
      var t = hit(e);
      if (!t || (e.pointerType && e.pointerType !== "mouse")) return;
      place(t);
    });
    document.addEventListener("pointerout", function (e) {
      var t = hit(e);
      if (!t || (e.pointerType && e.pointerType !== "mouse")) return;
      if (e.relatedTarget && t.contains(e.relatedTarget)) return;
      if (cur === t) hide();
    });
    document.addEventListener("focusin", function (e) {
      var t = hit(e);
      if (!t) return;
      if (lastPointer !== "mouse" && Date.now() - lastPointerAt < 700) return;
      place(t);
    });
    document.addEventListener("focusout", function (e) {
      var t = hit(e);
      if (t && cur === t) hide();
    });
    document.addEventListener("click", function (e) {
      var t = hit(e);
      if (t) {
        e.preventDefault();
        e.stopPropagation();
        if (cur === t) {
          if (lastPointer !== "mouse") hide();
          return;
        }
        place(t);
        return;
      }
      if (cur && !e.target.closest(".tip-pop")) hide();
    });
    document.addEventListener("keydown", function (e) { if (e.key === "Escape") hide(); });
    window.addEventListener("resize", hide);
  }

  function setupEvents() {
    document.getElementById('btnOpenAdd').addEventListener('click', function () {
      document.getElementById('addError').classList.remove('visible');
      renderPlatformPicker();
      renderCategoryPicker();
      openModal('addModal', this);
    });

    document.getElementById('searchInput').addEventListener('input', render);
    document.getElementById('searchClear').addEventListener('click', function () {
      document.getElementById('searchInput').value = '';
      render();
    });

    document.addEventListener('click', function (e) {
      const closeBtn = e.target.closest('[data-close-modal]');
      if (closeBtn) {
        closeModal(closeBtn.getAttribute('data-close-modal'));
        return;
      }

      if (e.target.classList.contains('dialog-backdrop')) {
        e.target.classList.remove('is-open');
        return;
      }

      const platformBtn = e.target.closest('[data-platform]');
      if (platformBtn) {
        activePlatform = platformBtn.getAttribute('data-platform');
        render();
        return;
      }

      const filterBtn = e.target.closest('[data-filter]');
      if (filterBtn) {
        activeFilter = filterBtn.getAttribute('data-filter');
        render();
        return;
      }

      const pickPlatform = e.target.closest('[data-pick-platform]');
      if (pickPlatform) {
        selectedAddPlatform = pickPlatform.getAttribute('data-pick-platform');
        renderPlatformPicker();
        return;
      }

      const pickCat = e.target.closest('[data-pick-cat]');
      if (pickCat) {
        selectedAddCat = pickCat.getAttribute('data-pick-cat');
        renderCategoryPicker();
        return;
      }

      const editBtn = e.target.closest('[data-edit-target]');
      if (editBtn) {
        const id = editBtn.getAttribute('data-edit-target');
        const p = getAllProducts().find(function (x) { return x.id === id; });
        if (!p) return;
        pendingEditId = id;
        document.getElementById('editTargetName').textContent = p.title;
        document.getElementById('editTargetInput').value = p.targetPrice || '';
        document.getElementById('editError').classList.remove('visible');
        openModal('editTargetModal', editBtn);
        return;
      }

      const delBtn = e.target.closest('[data-ask-del]');
      if (delBtn) {
        const id = delBtn.getAttribute('data-ask-del');
        const p = getAllProducts().find(function (x) { return x.id === id; });
        if (!p) return;
        pendingDeleteId = id;
        document.getElementById('deleteTargetName').textContent = p.title;
        openModal('deleteModal', delBtn);
        return;
      }

      const shareBtn = e.target.closest('[data-share-req]');
      if (shareBtn) {
        const id = shareBtn.getAttribute('data-share-req');
        const p = getAllProducts().find(function (x) { return x.id === id; });
        if (!p) return;
        const plat = platformLabel(p);
        pendingShareText = '[' + plat + '] 가격 트래커에 이 상품 추가해줘: ' + p.title + ' | ' + p.url + ' | 목표가 ' + fmt(p.targetPrice);
        document.getElementById('shareReqPreview').textContent = pendingShareText;
        const ghBtn = document.getElementById('btnOpenGhIssue');
        if (ghBtn && window.__GITHUB_REPO__) {
          const issueTitle = '[추적 추가] [' + plat + '] ' + p.title;
          const issueBody = '플랫폼: ' + plat + '\n상품명: ' + p.title + '\nURL: ' + p.url + '\n목표가: ' + fmt(p.targetPrice) + '\n카테고리: ' + p.category;
          ghBtn.href = 'https://github.com/' + window.__GITHUB_REPO__ + '/issues/new?title=' + encodeURIComponent(issueTitle) + '&body=' + encodeURIComponent(issueBody) + '&labels=track-request';
        }
        openModal('shareReqModal', shareBtn);
        return;
      }

      const dot = e.target.closest('.chart-dot');
      if (dot) {
        const tip = document.getElementById('tip-' + dot.getAttribute('data-id'));
        if (tip) {
          const note = dot.getAttribute('data-note');
          tip.innerHTML = '<span>' + esc(fmtDate(dot.getAttribute('data-date'))) + (note ? ' · ' + esc(fmtNote(note)) : '') + '</span><strong>' + esc(fmt(dot.getAttribute('data-price'))) + '</strong>';
        }
      }
    });

    document.addEventListener('mouseover', function (e) {
      const dot = e.target.closest('.chart-dot');
      if (!dot) return;
      const tip = document.getElementById('tip-' + dot.getAttribute('data-id'));
      if (tip) {
        const note = dot.getAttribute('data-note');
        tip.innerHTML = '<span>' + esc(fmtDate(dot.getAttribute('data-date'))) + (note ? ' · ' + esc(fmtNote(note)) : '') + '</span><strong>' + esc(fmt(dot.getAttribute('data-price'))) + '</strong>';
      }
    });

    // Floating chart tooltip: pointer-follow scrub (mouse + touch drag), keyboard focus.
    document.addEventListener('pointermove', function (e) {
      const svg = e.target.closest ? e.target.closest('.chart-svg') : null;
      if (!svg) return;
      const wrap = svg.closest('.chart-wrap');
      if (!wrap) return;
      const reg = chartRegistry[wrap.getAttribute('data-chart-id')];
      if (!reg) return;
      const rect = svg.getBoundingClientRect();
      if (!rect.width || !rect.height) return;
      const px = (e.clientX - rect.left) / rect.width * reg.W;
      const py = (e.clientY - rect.top) / rect.height * reg.H;
      showChartPoint(wrap, nearestChartIndex(reg, px, py));
    });

    document.addEventListener('pointerout', function (e) {
      const svg = e.target.closest ? e.target.closest('.chart-svg') : null;
      if (!svg) return;
      const wrap = svg.closest('.chart-wrap');
      if (!wrap) return;
      if (e.relatedTarget && wrap.contains(e.relatedTarget)) return;
      hideChartPoint(wrap);
    });

    document.addEventListener('pointerdown', function (e) {
      const hit = e.target.closest ? e.target.closest('.chart-hit-point') : null;
      if (!hit) return;
      const wrap = hit.closest('.chart-wrap');
      if (wrap) showChartPoint(wrap, parseInt(hit.getAttribute('data-idx'), 10));
    });

    document.addEventListener('focusin', function (e) {
      const hit = e.target.closest ? e.target.closest('.chart-hit-point') : null;
      if (!hit) return;
      const wrap = hit.closest('.chart-wrap');
      if (wrap) showChartPoint(wrap, parseInt(hit.getAttribute('data-idx'), 10));
    });

    document.addEventListener('focusout', function (e) {
      const hit = e.target.closest ? e.target.closest('.chart-hit-point') : null;
      if (!hit) return;
      const wrap = hit.closest('.chart-wrap');
      if (!wrap) return;
      if (e.relatedTarget && wrap.contains(e.relatedTarget) && e.relatedTarget.closest('.chart-hit-point')) return;
      hideChartPoint(wrap);
    });

    document.addEventListener('keydown', function (e) {
      if (e.key !== 'ArrowLeft' && e.key !== 'ArrowRight') return;
      const hit = e.target.closest ? e.target.closest('.chart-hit-point') : null;
      if (!hit) return;
      const wrap = hit.closest('.chart-wrap');
      if (!wrap) return;
      const reg = chartRegistry[wrap.getAttribute('data-chart-id')];
      if (!reg) return;
      const idx = parseInt(hit.getAttribute('data-idx'), 10);
      const next = e.key === 'ArrowLeft'
        ? Math.max(0, idx - 1)
        : Math.min(reg.coords.length - 1, idx + 1);
      const target = wrap.querySelector('.chart-hit-point[data-idx="' + next + '"]');
      if (target) {
        e.preventDefault();
        target.focus();
      }
    });

    document.getElementById('btnSaveAdd').addEventListener('click', function () {
      const urlEl = document.getElementById('fUrl');
      const titleEl = document.getElementById('fTitle');
      const targetEl = document.getElementById('fTarget');
      const url = urlEl.value.trim();
      const title = titleEl.value.trim();
      const targetPrice = parseInt(targetEl.value.replace(/[^0-9]/g, ''), 10);
      const liveRaw = document.getElementById('fLive').value.replace(/[^0-9]/g, '');
      const livePrice = liveRaw ? parseInt(liveRaw, 10) : null;
      const errEl = document.getElementById('addError');
      const saveBtn = document.getElementById('btnSaveAdd');
      const plat = PLATFORM_LABEL[selectedAddPlatform];

      if (!url || !/^https?:\/\//i.test(url)) {
        errEl.textContent = '올바른 상품 URL(https://...)을 입력해 주세요.';
        errEl.classList.add('visible');
        whenMotion(function (m) { m.shake(urlEl); });
        return;
      }
      if (!title) {
        errEl.textContent = '상품명을 입력해 주세요.';
        errEl.classList.add('visible');
        whenMotion(function (m) { m.shake(titleEl); });
        return;
      }
      if (!targetPrice) {
        errEl.textContent = '목표 알림가(원)를 숫자로 입력해 주세요.';
        errEl.classList.add('visible');
        whenMotion(function (m) { m.shake(targetEl); });
        return;
      }

      const today = kstToday();
      const item = {
        id: 'custom-' + Date.now(),
        custom: true,
        platform: selectedAddPlatform,
        platformLabel: plat,
        title: title,
        category: selectedAddCat,
        unitLabel: '직접 추가',
        cycleDays: null,
        nextDate: '비정기',
        targetPrice: targetPrice,
        livePrice: livePrice,
        liveDate: livePrice ? today : null,
        url: url,
        count: livePrice ? 1 : 0,
        minPrice: livePrice || targetPrice,
        maxPrice: livePrice || targetPrice,
        avgPrice: livePrice || targetPrice,
        lastPrice: livePrice || 0,
        lastDate: livePrice ? today : '',
        history: livePrice ? [{ date: today, price: livePrice, note: '초기 입력' }] : []
      };
      const customs = getCustoms();
      customs.unshift(item);
      localStorage.setItem(LS_CUSTOM, JSON.stringify(customs));
      document.getElementById('fUrl').value = '';
      document.getElementById('fTitle').value = '';
      document.getElementById('fTarget').value = '';
      document.getElementById('fLive').value = '';
      /* LDS §32-9 체크로 끝내기 — 원형 체크를 잠깐 보여 주고 모달을 닫는다 */
      whenMotion(function (m) { m.setButtonDone(saveBtn, { resetAfter: 1000 }); });
      activeFilter = '전체';
      showToast(plat + ' 상품을 추가했어요');
      render();
      setTimeout(function () { closeModal('addModal'); }, 380);
    });

    document.getElementById('btnSaveTarget').addEventListener('click', function () {
      const targetInput = document.getElementById('editTargetInput');
      const val = parseInt(targetInput.value.replace(/[^0-9]/g, ''), 10);
      const errEl = document.getElementById('editError');
      const saveBtn = document.getElementById('btnSaveTarget');
      if (!val || !pendingEditId) {
        errEl.textContent = '목표 금액을 1원 이상 숫자로 입력해 주세요.';
        errEl.classList.add('visible');
        whenMotion(function (m) { m.shake(targetInput); });
        return;
      }
      const targets = getTargets();
      targets[pendingEditId] = val;
      localStorage.setItem(LS_TARGETS, JSON.stringify(targets));
      showToast('목표가를 ' + fmt(val) + '으로 바꿨어요');
      render();
      whenMotion(function (m) { m.setButtonDone(saveBtn, { resetAfter: 1000 }); });
      setTimeout(function () { closeModal('editTargetModal'); }, 380);
    });

    document.getElementById('btnConfirmDelete').addEventListener('click', function () {
      if (!pendingDeleteId) return;
      const customs = getCustoms().filter(function (x) { return x.id !== pendingDeleteId; });
      localStorage.setItem(LS_CUSTOM, JSON.stringify(customs));
      pendingDeleteId = null;
      closeModal('deleteModal');
      showToast('추가 상품을 삭제했어요');
      render();
    });

    document.getElementById('btnCopyShareReq').addEventListener('click', function () {
      if (!pendingShareText) return;
      const btn = this;
      const done = function () {
        whenMotion(function (m) { m.setButtonLoading(btn, false); m.setButtonDone(btn, { resetAfter: 1600 }); });
        showToast('문구를 복사했어요. 채팅에 붙여 넣어 주세요!');
        setTimeout(function () { closeModal('shareReqModal'); }, 500);
      };
      const fail = function () {
        whenMotion(function (m) { m.setButtonLoading(btn, false); m.shake(btn); });
        showToast('아래 박스를 길게 눌러 복사해 주세요');
      };
      whenMotion(function (m) { m.setButtonLoading(btn, true); });
      if (navigator.clipboard && navigator.clipboard.writeText) {
        navigator.clipboard.writeText(pendingShareText).then(done, fail);
      } else {
        fail();
      }
    });
  }

  setupEvents();
  bindInfoTips();
  /* LDS §32-7 당기면 늘어나기 — 맨 위에서 당기면 새로고침 */
  whenMotion(function (m) {
    const de = document.documentElement;
    if (de.__ldsPullBound) return;
    const content = document.querySelector('main');
    if (!content) return;
    de.setAttribute('data-lds-pull', '64');
    m.bindPull(de, { content: content, threshold: 64, onRefresh: function () { location.reload(); } });
  });
  render();

  fetch('../data/groups.json')
    .then(function (r) { return r.ok ? r.json() : null; })
    .then(function (g) {
      if (!g || !Array.isArray(g.groups)) return;
      g.groups.forEach(function (grp) {
        (grp.items || []).forEach(function (it) {
          if (!it || !it.image) return;
          const img = it.image.indexOf('http') === 0 ? it.image : ('../' + it.image.replace(/^\.?\//, ''));
          if (it.url && !thumbByUrl[it.url]) thumbByUrl[it.url] = img;
          const nk = normThumbTitle(it.name);
          if (nk && !thumbByNorm[nk]) thumbByNorm[nk] = img;
        });
      });
      render();
    })
    .catch(function () {});

  fetch('../data.json')
    .then(function (r) { return r.ok ? r.json() : null; })
    .then(function (d) {
      if (Array.isArray(d) && d.length) {
        baseProducts = d;
        render();
      }
    })
    .catch(function () {});
})();
