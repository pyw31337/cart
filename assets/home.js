/* 렛츠카트 홈 — assets/home.js (2026-12-23 디자인 전수 수정 + 전체 분석 대시보드)
   첫 화면: 반복구매 평균가 알림(+근접 후보) → 동종 타사 비교·절약 합계·정렬/필터·갈아타기 목록
            → 동종 타사 평균가 이하 → 쇼핑 지출 분석 → 데이터 인사이트 → 후기·스펙 → 잘 팔리는 품목 → 오늘의 핫딜.
   데이터: data/renewal.json, data/integrated_cart_analytics.json, data/price_crosscheck.json,
           data/groups.json, data/totals.json, data/hotdeals/latest.json.
   개인 지출은 로그인 시 /tracker/api/me/spend 에서만 받는다. */
(function () {
  "use strict";
  var C = window.Cart, LC = window.LC || {};
  var $ = function (id) { return document.getElementById(id); };
  var esc = C.esc;
  var R = null;                 // renewal.json
  var RMAP = {};                // id -> renewal product
  var GROUPS = {};              // slug -> group (groups.json)
  var ITEMS = {};               // key -> { item, grp } 상세 시트용

  var SWITCH_KEY = "letscart_switch_list_v1";
  var HIDE_KEY = "letscart_hidden_rivals_v1";

  function loadStoreMap(key) {
    try {
      var raw = localStorage.getItem(key);
      var parsed = raw ? JSON.parse(raw) : {};
      return parsed && typeof parsed === "object" ? parsed : {};
    } catch (e) { return {}; }
  }
  function saveStoreMap(key, map) {
    try { localStorage.setItem(key, JSON.stringify(map)); } catch (e) {}
  }

  function whenMotion(fn) {
    if (LC.whenMotion) return LC.whenMotion(fn);
    var n = 0;
    (function tick() {
      if (window.LDSMotion) { try { fn(window.LDSMotion); } catch (e) {} return; }
      if (++n > 100) return;
      setTimeout(tick, 50);
    })();
  }

  function imgOrPh(src, emoji, label, cls) {
    if (src) {
      return '<img src="' + esc(C.media ? C.media(src) : src) + '" alt="" loading="lazy" decoding="async" data-lds-blur' + (cls ? ' class="' + cls + '"' : "") + ">";
    }
    var em = emoji || "📦";
    var lbl = label || "이미지 준비 중";
    return '<span class="rn-ph" aria-hidden="true"><span class="rn-ph-em">' + esc(em) + '</span><span class="rn-ph-lbl">' + esc(lbl) + "</span></span>";
  }

  function cleanSpec(spec) {
    if (!spec) return "";
    return String(spec)
      .split("/")
      .map(function (seg) { return seg.trim(); })
      .filter(function (seg) {
        if (!seg) return false;
        // "인증:" 처럼 콜론 뒤 값이 비어있는 항목 제거
        if (/^[^:：]+[:：]s*$/.test(seg)) return false;
        return true;
      })
      .join(" · ");
  }

  function wonShort(n) {
    n = Number(n) || 0;
    if (n >= 100000000) return (n / 100000000).toFixed(1).replace(/\.0$/, "") + "억";
    if (n >= 10000) return Math.round(n / 10000).toLocaleString("ko-KR") + "만";
    return n.toLocaleString("ko-KR");
  }
  function stars(rating) {
    if (!rating) return "";
    return '<span class="rn-stars" aria-hidden="true">★ ' + Number(rating).toFixed(1) + "</span>";
  }
  function spark(points) {
    if (!points || points.length < 2) return "";
    return C.spark(points, { height: 38 });
  }
  function badge(msg, extraCls) {
    var cls = extraCls === true ? "rn-badge-soft" : ("rn-badge-above" + (extraCls ? " " + extraCls : ""));
    return '<span class="' + cls + '">' + esc(msg) + "</span>";
  }
  function clearBusy(ids) { ids.forEach(function (id) { var el = $(id); if (el) el.removeAttribute("aria-busy"); }); }

  function priceDay(iso) {
    var m = /^(\d{4})-(\d{2})-(\d{2})/.exec(String(iso || ""));
    if (!m) return "";
    var dow = "일월화수목금토".charAt(new Date(Date.UTC(+m[1], +m[2] - 1, +m[3])).getUTCDay());
    return m[1] + "." + m[2] + "." + m[3] + " (" + dow + ")";
  }

  function priceRangeBar(cur, avg, min, max) {
    cur = Number(cur); avg = Number(avg); min = Number(min); max = Number(max);
    if (!isFinite(cur) || !isFinite(min) || !isFinite(max) || max <= min) return "";
    var lo = Math.min(min, cur, isFinite(avg) ? avg : cur);
    var hi = Math.max(max, cur, isFinite(avg) ? avg : cur);
    var span = Math.max(1, hi - lo);
    var curPct = Math.max(2, Math.min(98, Math.round(((cur - lo) / span) * 100)));
    var avgPct = isFinite(avg) ? Math.max(2, Math.min(98, Math.round(((avg - lo) / span) * 100))) : null;
    return '<span class="rn-range" aria-hidden="true">' +
      '<span class="rn-range-bar">' +
        (avgPct != null ? '<i class="rn-range-avg" style="left:' + avgPct + '%"></i>' : "") +
        '<i class="rn-range-cur" style="left:' + curPct + '%"></i>' +
      "</span>" +
      '<span class="rn-range-lbl"><span>최저 ' + C.won(lo) + "</span><span>최고 " + C.won(hi) + "</span></span>" +
    "</span>";
  }

  /* ---------------------------------------------------------------- 상품 상세 열기 */
  function renewalItem(e) {
    return {
      id: e.id, name: e.name, brand: e.brand || "", image: e.image || "",
      price: e.price, rating: e.rating, reviews: e.reviews,
      history: (e.history || []).map(function (h) { return [h[0], h[1]]; }),
      points: [], src: "catalog", catalogUrl: e.danawaUrl || null,
      shop: !e.price ? "" : (e.priceSource === "tracker" ? "판매처 확인가" : "다나와 최저가") + (priceDay(e.priceDate) ? " · " + priceDay(e.priceDate) : " · 기준일 미상"),
    };
  }
  function openRenewal(id, from) {
    var e = RMAP[id];
    if (!e) return;
    var grp = { slug: e.groupSlug, label: e.group };
    (C.showItem || function (it, g, src) { C.openDrawer(C.itemDrawer(it, g), src); })(renewalItem(e), grp, from);
  }
  function openRival(pid, rivalId, from) {
    var e = RMAP[pid];
    if (!e) return;
    var r = (e.rivals || []).filter(function (x) { return x.id === rivalId; })[0];
    if (!r) return;
    var it = {
      id: r.id, name: r.name, brand: r.brand || "", image: r.image || "",
      price: r.price, rating: r.rating, reviews: r.reviews,
      src: "trending", url: r.url || null, catalogUrl: r.catalogUrl || null,
      shop: r.shop || "",
    };
    var grp = { slug: "trending", label: e.group || "동종 타사" };
    if (C.showItem) C.showItem(it, grp, from);
    else C.openDrawer(C.itemDrawer(it, grp), from);
  }

  /* ---------------------------------------------------------------- 수치 */
  function paintKpis(r) {
    var s = r.stats || {};
    var set = function (id, v, unit) {
      var el = $(id);
      if (!el) return;
      el.innerHTML = "<span data-lds-roll>" + C.num(v) + "</span>" + (unit ? "<small>" + unit + "</small>" : "");
    };
    set("kpiRebuy", s.rebuyProducts, "개");
    set("kpiAlerts", s.myBelowAvg, "개");
    set("kpiRivals", s.withRivals, "개");
    set("kpiReviews", s.totalReviews, "건");
    var info = $("infoRivals");
    if (info) {
      info.setAttribute("data-info",
        "2회 이상 구매한 생필품 " + C.num(s.rebuyProducts) + "개 중 " + C.num(s.withRivals) + "개를 같은 품종(식빵은 식빵끼리)·같은 단위의 " +
        "동종 타사 상품(에누리 인기 " + C.num(s.rivalMatched) + "개)과 단위가격으로 비교합니다. " +
        "평균가 이하 " + C.num(s.myBelowAvg) + "개 · 동종 타사 평균가 이하 알림 " + C.num(s.rivalAlerts) + "개 · 동종 포함 후기 " + C.num(s.totalReviews) + "건. 가격 기준 " + ((r.products || []).reduce(function (a, p) { return p.priceDate && p.priceDate > a ? p.priceDate : a; }, "") || r.date || "") + " · 수집 " + (r.snapshot || r.date || "") + ".");
    }
    var infoA = $("infoAlerts");
    if (infoA) infoA.setAttribute("data-info", "같은 용량으로 맞췄을 때 내 구매 평균가보다 지금 싼 상품 " + C.num(s.myBelowAvg) + "개. 합계 " + C.won(s.belowAvgSaving) + "을 아낄 수 있습니다. 최근 " + (r.priceFreshDays || 14) + "일 안에 확인한 가격만 씁니다. 가격이 오래됐거나 용량을 알 수 없는 상품은 뺐습니다.");
    var infoC = $("infoCompare");
    if (infoC) infoC.setAttribute("data-info", "요즘도 사는 상품 " + C.num(s.savingProducts) + "개를 갈아타면 1회 " + C.won(s.rebuyValue) + ", 월 " + C.won(s.monthlySavePotential) + ", 연 " + C.won(s.yearlySavePotential) + " 아낄 수 있습니다. 내 평균 단위가격 vs 타사 단위가격 차이 × 한 번 사는 양. 3회 이상 사고 최근까지 사고 있는 상품만 구매 주기로 월·연 환산해 더합니다.");
  }

  /* ---------------------------------------------------------------- 내 평균가 알림 (+ 평균가 근접) */
  function alertCard(e, isNear) {
    var rb = e.rebuy || {};
    var specStr = cleanSpec(e.spec);
    var shotCls = "rn-shot" + (e.image ? "" : " is-ph");
    var gap = isNear ? Math.max(0, Math.round((e.price || 0) - (e.avgRef || 0))) : (e.saving || 0);
    var gapPct = isNear && e.avgRef ? Math.round(((e.price - e.avgRef) / e.avgRef) * 1000) / 10 : (e.savePct || 0);
    var badgeMsg = isNear
      ? (gap === 0 ? "평균가와 동일" : "평균가 +" + C.won(gap) + " (+" + gapPct + "%)")
      : ("평균가보다 " + C.won(e.saving) + " 저렴");
    return '<button type="button" class="rn-card" data-pid="' + esc(e.id) + '">' +
      '<span class="' + shotCls + '">' + imgOrPh(e.image, e.groupEmoji, e.group || "생필품") + badge(badgeMsg, isNear ? "rn-badge-near" : "") + "</span>" +
      '<span class="rn-nm">' + esc(e.name) + "</span>" +
      '<span class="rn-price"><b>' + C.won(e.price) + '</b><span class="rn-avg">평균 ' + C.won(e.avgRef) + "</span>" +
        (!isNear && e.savePct ? '<span class="rn-pct">-' + e.savePct + "%</span>" : "") + "</span>" +
      priceRangeBar(e.price, e.avgRef, rb.min, rb.max) +
      '<span class="rn-meta"><span>' + esc(priceDay(e.priceDate)) + " 확인가</span><span>" + C.num(rb.count) + "회 구매</span>" +
        (rb.cycle ? "<span>주기 " + Math.round(rb.cycle) + "일</span>" : "") +
        (e.unitAvg ? "<span>" + esc(e.unitLabel || "") + " <b>" + C.won(e.unitAvg) + "</b></span>" : "") + "</span>" +
      (e.rating ? '<span class="rn-meta">' + stars(e.rating) + "<span>후기 " + C.num(e.reviews) + "건</span></span>" : "") +
      (specStr ? '<span class="rn-spec">' + esc(specStr) + "</span>" : "") +
      spark(e.history) +
      (window.LCCompare ? '<div class="rn-card-foot"><span></span>' + window.LCCompare.btnHtml({
        id: "c:" + e.id, rawId: e.id, src: "catalog", name: e.name, brand: e.brand || "",
        image: e.image ? C.media(e.image) : "", emoji: e.groupEmoji || "🛒", group: e.group || "",
        price: e.price, unitLabel: e.unitAvg ? ((e.unitLabel || "") + " " + C.won(e.unitAvg)) : "",
        unitPrice: e.unitAvg, rating: e.rating, reviews: e.reviews, mall: e.mall || e.bestMall || "",
        url: e.url || "", points: e.history || [], priceMin: rb.min, priceAvg: rb.avg, priceMax: rb.max
      }, { compact: true }) + '</div>' : "") +
      "</button>";
  }
  function paintAlerts(r) {
    var box = $("alertGrid"), nearBox = $("alertNearBox");
    if (!box) return;
    var list = (r.products || []).filter(function (e) { return e.belowAvg; })
      .sort(function (a, b) { return b.saving - a.saving; }).slice(0, 8);
    if (!list.length) {
      box.innerHTML = '<div class="empty2" style="grid-column:1/-1"><h3>지금은 평균가 아래로 확인된 상품이 없습니다</h3><p>동종 타사 비교에서 더 싼 제품을 확인해 보세요.</p>' +
        '<div class="empty-actions"><a class="btn btn-primary" href="catalog/?rebuy=1">반복구매 카탈로그</a></div></div>';
    } else {
      box.innerHTML = list.map(function (e) { return alertCard(e, false); }).join("");
    }
    // 평균가 근접 (+8% 이내, 신선한 가격) 후보로 섹션 밀도 보강
    if (nearBox) {
      var near = (r.products || []).filter(function (e) {
        return !e.belowAvg && !e.priceFlagged && e.priceFresh && e.price > 0 && e.avgRef > 0 && e.price >= e.avgRef && ((e.price - e.avgRef) / e.avgRef) <= 0.08;
      }).sort(function (a, b) {
        return ((a.price - a.avgRef) / a.avgRef) - ((b.price - b.avgRef) / b.avgRef);
      }).slice(0, 4);
      if (near.length) {
        nearBox.hidden = false;
        nearBox.innerHTML =
          '<div class="rn-subhead"><h3>곧 평균가 이하 · 평균가 근접 품목</h3><span>내 평균가 대비 +8% 이내 · ' + near.length + "종</span></div>" +
          '<div class="rn-grid">' + near.map(function (e) { return alertCard(e, true); }).join("") + "</div>";
      } else {
        nearBox.hidden = true;
      }
    }
  }

  /* ---------------------------------------------------------------- 동종 타사 비교 (요약 바 + 정렬/필터 + 갈아타기 + 오매칭) */
  var CMP_ALL = [], CMP_STATE = { sort: "monthly", group: "all", onlyCurrent: false, onlySwitch: false, shown: 8 };

  function compareCard(e, switchMap) {
    var b = e.rivalBest || {};
    var rb = e.rebuy || {};
    var isSaved = !!switchMap[e.id];
    var headBadge = b.monthly ? "월 " + C.won(b.monthly) + " 절약" : "1회 " + C.won(b.perBuy) + " 절약";
    var headRight = b.monthly ? ("연 " + C.won(b.yearly)) : ((b.savePct || 0) + "% 절감");
    var mineShotCls = "rn-shot" + (e.image ? "" : " is-ph");
    var rivalShotCls = "rn-shot" + (b.image ? "" : " is-ph");
    return '<article class="rn-card rn-vs" data-vs-card="' + esc(e.id) + '">' +
      '<div class="rn-vs-body" role="button" tabindex="0" data-pid="' + esc(e.id) + '">' +
        '<div class="rn-vs-head">' +
          '<span class="rn-vs-head-l"><span class="rn-badge-inline">' + esc(headBadge) + "</span>" +
            (e.kind ? '<span class="rn-kind-tag">' + esc(e.kind) + "</span>" : "") + "</span>" +
          '<span class="tagline">' + esc(headRight) + "</span>" +
        "</div>" +
        '<div class="rn-vs-pair">' +
          '<span class="rn-vs-col mine"><span class="' + mineShotCls + '">' + imgOrPh(e.image, e.groupEmoji, e.group || "내 상품") + '</span><span class="rn-k">내가 사는 것</span>' +
            '<span class="rn-vs-nm">' + esc(e.name) + "</span>" +
            '<span class="rn-up">' + (e.unitAvg ? esc(e.unitLabel || "") + " " + C.won(e.unitAvg) : "단위 미상") + "</span>" +
            '<span class="rn-sub">평균 ' + C.won(rb.avg) + " · " + C.num(rb.count) + "회</span></span>" +
          '<span class="vs-dot">VS</span>' +
          '<span class="rn-vs-col rival"><span class="' + rivalShotCls + '">' + imgOrPh(b.image, e.groupEmoji, "동종 타사") + '</span><span class="rn-k">동종 타사</span>' +
            '<span class="rn-vs-nm">' + esc(b.name) + "</span>" +
            '<span class="rn-up">' + esc(b.unitLabel || "") + " " + C.won(b.unitPrice) + "</span>" +
            '<span class="rn-sub">' + (b.price ? C.won(b.price) + " · " : "") + (b.rating ? "★ " + Number(b.rating).toFixed(1) : "후기 " + C.num(b.reviews)) + "</span>" +
            (b.belowAvg ? badge("타사 평균가 대비 " + Math.abs(b.vsAvgPct || 0) + "%↓", true) : "") + "</span>" +
        "</div>" +
        '<div class="rn-save-line"><span>1회 <b>' + C.won(b.perBuy) + "</b> 절약 · " + (b.savePct || 0) + "%↓</span>" +
          (b.yearly ? '<span class="yr">주기 ' + Math.round(b.cycle || rb.cycle || 0) + "일</span>" : '<span class="yr">비정기 구매 · 1회 기준</span>') + "</div>" +
      "</div>" +
      '<div class="rn-vs-actions">' +
        '<button type="button" class="rn-act-btn' + (isSaved ? " saved" : "") + '" data-switch-id="' + esc(e.id) + '">' + (isSaved ? "✓ 갈아타기 담김" : "+ 갈아타기 담기") + "</button>" +
        '<button type="button" class="rn-act-btn mute" data-hide-id="' + esc(e.id) + '" title="이 동종 비교가 맞지 않으면 목록에서 숨깁니다">오매칭 제외</button>' +
      "</div>" +
    "</article>";
  }

  function paintCompare(r) {
    var box = $("compareGrid"), more = $("compareMore"), banner = $("compareBanner"), toolbar = $("compareToolbar"), swBar = $("switchBar");
    if (!box) return;
    CMP_ALL = (r.products || []).filter(function (e) { return e.rivalBest && e.rivalBest.perBuy > 0; });
    if (!CMP_ALL.length) {
      box.innerHTML = '<div class="empty2" style="grid-column:1/-1"><h3>동종 타사 비교를 만들 수 있는 상품이 없습니다</h3><p>품종과 단위가 같은 상품이 아직 없습니다.</p></div>';
      if (more) more.hidden = true;
      return;
    }

    var groups = [];
    var seenG = {};
    CMP_ALL.forEach(function (e) {
      var slug = e.groupSlug || "etc";
      if (!seenG[slug]) { seenG[slug] = 1; groups.push({ slug: slug, label: (e.groupEmoji ? e.groupEmoji + " " : "") + (e.group || "기타") }); }
    });

    function renderAll() {
      var hiddenMap = loadStoreMap(HIDE_KEY);
      var switchMap = loadStoreMap(SWITCH_KEY);
      var visibleBase = CMP_ALL.filter(function (e) { return !hiddenMap[e.id]; });
      var hiddenCount = CMP_ALL.length - visibleBase.length;
      var switchCount = visibleBase.filter(function (e) { return !!switchMap[e.id]; }).length;

      // 상단 절약 합계 바
      if (banner) {
        var s = (r && r.stats) || {};
        var avgPct = visibleBase.length
          ? Math.round((visibleBase.reduce(function (acc, e) { return acc + (Number(e.rivalBest.savePct) || 0); }, 0) / visibleBase.length) * 10) / 10
          : 0;
        var maxBuy = visibleBase.reduce(function (m, e) { return Math.max(m, Number(e.rivalBest.perBuy) || 0); }, 0);
        banner.innerHTML = '<div class="rn-save-banner">' +
          '<div class="sb"><span>월 예상 절약액</span><b class="accent">' + C.won(s.monthlySavePotential || 0) + "</b><small>요즘도 사는 " + C.num(s.savingProducts || 0) + "종 기준</small></div>" +
          '<div class="sb"><span>연 예상 절약액</span><b class="accent">' + C.won(s.yearlySavePotential || 0) + "</b><small>구매 주기 환산 합계</small></div>" +
          '<div class="sb"><span>동종 비교 가능</span><b>' + C.num(visibleBase.length) + "종</b><small>평균 단위가격 " + avgPct + "%↓</small></div>" +
          '<div class="sb"><span>최대 1회 절약</span><b>' + C.won(maxBuy) + "</b><small>1회 구매량 환산 최대</small></div>" +
        "</div>";
      }

      // 갈아타기 목록 요약 바
      if (swBar) {
        var savedItems = visibleBase.filter(function (e) { return !!switchMap[e.id]; });
        if (savedItems.length) {
          var swPerBuy = savedItems.reduce(function (a, e) { return a + (Number(e.rivalBest.perBuy) || 0); }, 0);
          var swYearly = savedItems.reduce(function (a, e) { return a + (Number(e.rivalBest.yearly) || 0); }, 0);
          swBar.hidden = false;
          swBar.innerHTML = '<div class="rn-switch-bar">' +
            '<span>🛒 갈아타기 목록 <b>' + savedItems.length + "종</b> · 1회 합계 <b>" + C.won(swPerBuy) + "</b>" +
              (swYearly ? " · 연 <b>" + C.won(swYearly) + "</b> 절약" : "") + "</span>" +
            '<span class="sw-act"><a class="btn btn-ghost" style="height:28px;font-size:11px" href="me/#rebuy">내 목표가·재구매 탭 →</a>' +
              '<button type="button" class="rn-act-btn mute" data-clear-switch="1">비우기</button></span>' +
          "</div>";
        } else {
          swBar.hidden = true;
          swBar.innerHTML = "";
        }
      }

      // 정렬·필터 툴바
      if (toolbar) {
        toolbar.innerHTML = '<div class="rn-toolbar">' +
          '<div class="rn-chips" role="group" aria-label="정렬 기준">' +
            '<button type="button" class="rn-chip" data-sort="monthly" aria-pressed="' + (CMP_STATE.sort === "monthly") + '">월 절약액순</button>' +
            '<button type="button" class="rn-chip" data-sort="perBuy" aria-pressed="' + (CMP_STATE.sort === "perBuy") + '">1회 절약액순</button>' +
            '<button type="button" class="rn-chip" data-sort="savePct" aria-pressed="' + (CMP_STATE.sort === "savePct") + '">절약률순</button>' +
          "</div>" +
          '<select class="rn-select" id="cmpGroupSel" aria-label="카테고리 필터">' +
            '<option value="all"' + (CMP_STATE.group === "all" ? " selected" : "") + ">전체 카테고리 (" + visibleBase.length + ")</option>" +
            groups.map(function (g) {
              return '<option value="' + esc(g.slug) + '"' + (CMP_STATE.group === g.slug ? " selected" : "") + ">" + esc(g.label) + "</option>";
            }).join("") +
          "</select>" +
          '<button type="button" class="rn-chip" data-toggle="current" aria-pressed="' + CMP_STATE.onlyCurrent + '">요즘도 사는 것만</button>' +
          (switchCount ? '<button type="button" class="rn-chip" data-toggle="switch" aria-pressed="' + CMP_STATE.onlySwitch + '">갈아타기 목록 (' + switchCount + ")</button>" : "") +
          (hiddenCount ? '<button type="button" class="rn-chip" data-restore-hidden="1">오매칭 복원 (' + hiddenCount + ")</button>" : "") +
        "</div>";
      }

      var filtered = visibleBase.filter(function (e) {
        if (CMP_STATE.group !== "all" && (e.groupSlug || "etc") !== CMP_STATE.group) return false;
        if (CMP_STATE.onlyCurrent && !e.current) return false;
        if (CMP_STATE.onlySwitch && !switchMap[e.id]) return false;
        return true;
      }).sort(function (a, b) {
        if (CMP_STATE.sort === "perBuy") return (b.rivalBest.perBuy || 0) - (a.rivalBest.perBuy || 0);
        if (CMP_STATE.sort === "savePct") return (b.rivalBest.savePct || 0) - (a.rivalBest.savePct || 0);
        return (b.current ? 1 : 0) - (a.current ? 1 : 0) || (b.rivalBest.monthly || 0) - (a.rivalBest.monthly || 0) || (b.rivalBest.perBuy || 0) - (a.rivalBest.perBuy || 0);
      });

      if (!filtered.length) {
        box.innerHTML = '<div class="empty2" style="grid-column:1/-1"><h3>조건에 맞는 동종 비교 상품이 없습니다</h3><p>필터를 초기화해 보세요.</p></div>';
        if (more) more.hidden = true;
        return;
      }

      box.innerHTML = filtered.slice(0, CMP_STATE.shown).map(function (e) { return compareCard(e, switchMap); }).join("");
      if (more) {
        more.hidden = CMP_STATE.shown >= filtered.length;
        more.textContent = "더 보기 (" + Math.min(CMP_STATE.shown, filtered.length) + " / " + C.num(filtered.length) + ")";
      }
    }

    renderAll();

    if (toolbar && !toolbar.dataset.bound) {
      toolbar.dataset.bound = "1";
      toolbar.addEventListener("click", function (ev) {
        var b = ev.target.closest && ev.target.closest("button");
        if (!b) return;
        if (b.dataset.sort) { CMP_STATE.sort = b.dataset.sort; CMP_STATE.shown = 8; renderAll(); }
        else if (b.dataset.toggle === "current") { CMP_STATE.onlyCurrent = !CMP_STATE.onlyCurrent; CMP_STATE.shown = 8; renderAll(); }
        else if (b.dataset.toggle === "switch") { CMP_STATE.onlySwitch = !CMP_STATE.onlySwitch; CMP_STATE.shown = 8; renderAll(); }
        else if (b.dataset.restoreHidden) { saveStoreMap(HIDE_KEY, {}); renderAll(); }
      });
      toolbar.addEventListener("change", function (ev) {
        if (ev.target && ev.target.id === "cmpGroupSel") {
          CMP_STATE.group = ev.target.value; CMP_STATE.shown = 8; renderAll();
        }
      });
    }
    if (swBar && !swBar.dataset.bound) {
      swBar.dataset.bound = "1";
      swBar.addEventListener("click", function (ev) {
        if (ev.target.closest && ev.target.closest("[data-clear-switch]")) {
          saveStoreMap(SWITCH_KEY, {}); CMP_STATE.onlySwitch = false; renderAll();
        }
      });
    }
    if (!box.dataset.vsBound) {
      box.dataset.vsBound = "1";
      box.addEventListener("click", function (ev) {
        var sw = ev.target.closest && ev.target.closest("[data-switch-id]");
        if (sw) {
          ev.stopPropagation();
          var id = sw.getAttribute("data-switch-id");
          var map = loadStoreMap(SWITCH_KEY);
          var e = RMAP[id];
          if (map[id]) delete map[id];
          else if (e && e.rivalBest) {
            map[id] = {
              id: e.id, name: e.name, rivalId: e.rivalBest.id, rivalName: e.rivalBest.name,
              perBuy: e.rivalBest.perBuy, yearly: e.rivalBest.yearly || 0, savePct: e.rivalBest.savePct || 0,
              unitLabel: e.rivalBest.unitLabel || "", unitPrice: e.rivalBest.unitPrice || 0,
              url: e.rivalBest.url || "", savedAt: new Date().toISOString().slice(0, 10),
            };
          }
          saveStoreMap(SWITCH_KEY, map);
          renderAll();
          return;
        }
        var hd = ev.target.closest && ev.target.closest("[data-hide-id]");
        if (hd) {
          ev.stopPropagation();
          var hid = hd.getAttribute("data-hide-id");
          var hmap = loadStoreMap(HIDE_KEY);
          hmap[hid] = 1;
          saveStoreMap(HIDE_KEY, hmap);
          renderAll();
          return;
        }
      });
      box.addEventListener("keydown", function (ev) {
        if ((ev.key === "Enter" || ev.key === " ") && ev.target.matches && ev.target.matches(".rn-vs-body[data-pid]")) {
          ev.preventDefault();
          openRenewal(ev.target.getAttribute("data-pid"), ev.target);
        }
      });
    }
    if (more && !more.dataset.bound) {
      more.dataset.bound = "1";
      more.addEventListener("click", function () { CMP_STATE.shown += 8; renderAll(); });
    }
  }

  /* ---------------------------------------------------------------- 동종 타사 평균가 이하 */
  function paintRivalAlerts(r) {
    var box = $("rivalAlertList");
    if (!box) return;
    var seen = {}, list = [];
    (r.rivalAlerts || []).forEach(function (a) {
      if (seen[a.rivalId]) return;
      seen[a.rivalId] = 1;
      list.push(a);
    });
    list = list.slice(0, 10);
    if (!list.length) {
      box.innerHTML = '<div class="empty2"><h3>지금은 동종 타사 평균가 아래 상품이 없습니다</h3><p>내일 수집분에서 다시 확인합니다.</p></div>';
      return;
    }
    box.innerHTML = list.map(function (a) {
      return '<button type="button" class="item" data-rival-pid="' + esc(a.productId) + '" data-rival-id="' + esc(a.rivalId) + '">' +
        '<span class="thumb">' + imgOrPh(a.image, "🏷️", "") + "</span>" +
        '<span class="body"><span class="t">' + esc(a.rivalName) + "</span>" +
        '<span class="meta"><span class="badge-state hit">평균가 대비 ' + esc(a.belowPct) + "%↓</span>" +
        "<span>" + esc(a.productName || "") + " 동종</span>" +
        (a.rating ? "<span>★ " + Number(a.rating).toFixed(1) + " · 후기 " + C.num(a.reviews) + "</span>" : "") + "</span></span>" +
        '<span class="price"><b>' + C.won(a.price) + "</b><span>평균 " + C.won(a.avg) + "</span>" +
        "<span>" + esc(a.unitLabel || "") + " " + C.won(a.unitPrice) + "</span></span></button>";
    }).join("");
    var info = $("infoRival");
    if (info) {
      info.setAttribute("data-info",
        "동종 타사 상품의 현재가가 자신의 수집 시계열 평균가보다 내려간 경우입니다(총 " + C.num((r.stats || {}).rivalAlerts) + "건). " +
        "알림 기준은 시계열 2일 이상 관측·평균 대비 하락이며, 매일 아침 추적 알림 판정에서도 같은 목록을 봅니다.");
    }
  }

  /* ---------------------------------------------------------------- 쇼핑 지출 분석 */
  function barRow(label, amount, share, cls, extraSub, isPlatform) {
    var sym = (isPlatform && window.LCBrand) ? window.LCBrand.symbol(label, 15, "rn-plat-sym") : "";
    return '<div class="rn-bar-row' + (cls ? " " + cls : "") + '"><span class="lbl">' + sym + "<span>" + esc(label) + "</span></span>" +
      '<span class="rn-track" aria-hidden="true"><i style="width:' + Math.max(2, Math.min(100, Math.round(share || 0))) + '%"></i></span>' +
      '<span class="val">' + C.won(amount) + "<small>" + (extraSub ? esc(extraSub) : (share != null ? share + "%" : "&nbsp;")) + "</small></span></div>";
  }
  function monthBars(months, demo) {
    var list = (months || []).slice(-12);
    if (!list.length) return '<p class="rn-note">표시할 월별 지출이 없습니다.</p>';
    var max = Math.max.apply(null, list.map(function (m) { return Number(m.amount) || 0; })) || 1;
    // 모든 막대에 월 라벨과 금액을 빠짐없이 표기
    return '<div class="rn-months" role="list" aria-label="월별 지출">' + list.map(function (m) {
      var v = Number(m.amount) || 0;
      var h = Math.max(4, Math.round((v / max) * 100));
      var label = String(m.month || "").slice(5).replace(/^0/, "") + "월";
      return '<span class="m' + (demo ? " demo" : "") + '" role="listitem" aria-label="' + esc(m.month) + " " + C.won(v) + '">' +
        "<b>" + wonShort(v) + '</b><i style="height:' + h + '%"></i><em>' + esc(label) + "</em></span>";
    }).join("") + "</div>";
  }
  function paintSpendPublic(msg) {
    var box = $("spendBox");
    if (!box) return;
    var s = (R && R.stats) || {};
    var demoMonths = [
      { month: "2026-07", amount: 428000 }, { month: "2026-08", amount: 615000 }, { month: "2026-09", amount: 524000 },
      { month: "2026-10", amount: 881000 }, { month: "2026-11", amount: 603000 }, { month: "2026-12", amount: 742000 }
    ];
    var demoMarkets = [["쿠팡", 1560000, 38], ["네이버쇼핑", 860000, 21], ["지마켓", 570000, 14], ["컬리", 370000, 9], ["기타", 740000, 18]];
    box.innerHTML =
      '<div class="rn-spend-demo">' +
        '<div class="rn-spend-top"><span class="badge-state mute">데모 · 예시</span><h3>로그인하면 실제 결제 원장으로 분석합니다</h3>' +
          "<p>" + esc(msg || "지금은 예시 숫자입니다 — 가짜 지출이 아닌 실제 주문·가계부 원장이 기준입니다.") + "</p></div>" +
        '<div class="rn-cols">' +
          '<div class="rn-panel"><h4>월별 쇼핑 지출 (예시)</h4>' + monthBars(demoMonths, true) + "</div>" +
          '<div class="rn-panel"><h4>마켓별 (예시)</h4>' + demoMarkets.map(function (m) { return barRow(m[0], m[1], m[2], "demo", null, true); }).join("") + "</div>" +
        "</div>" +
        '<div class="rn-cta-row"><button type="button" class="btn btn-dark" data-lauth="login">통합 로그인</button>' +
          '<a class="btn btn-ghost" href="me/">내 것 가기</a></div>' +
        '<p class="rn-note">공개 데이터: 반복구매 ' + C.num(s.rebuyProducts || 0) + "종 · 평균가 이하 " + C.num(s.myBelowAvg || 0) +
          "종 · 갈아타면 월 " + C.won(s.monthlySavePotential || 0) + " 절약 가능(지출이 아닌 예상 절약액).</p>" +
      "</div>";
  }
  function paintSpendReal(d) {
    var box = $("spendBox");
    if (!box) return;
    var o = d.orders || {}, rp = d.repeat || {}, sv = d.savings || {}, lg = d.ledger || {};
    var months = o.months || [];
    var nonZero = months.filter(function (m) { return m.amount > 0; });
    var avg = nonZero.length ? Math.round(nonZero.reduce(function (s, m) { return s + m.amount; }, 0) / nonZero.length) : 0;
    var prevM = nonZero.length >= 2 ? nonZero[nonZero.length - 2] : null;
    var curM = o.thisMonth || {};
    var momTxt = (prevM && prevM.amount > 0 && curM.amount != null)
      ? ("전월 대비 " + (curM.amount >= prevM.amount ? "+" : "") + Math.round(((curM.amount - prevM.amount) / prevM.amount) * 100) + "%")
      : (C.num(curM.orders || 0) + "건");
    var avgPerOrder = o.count ? Math.round((o.amount || 0) / o.count) : 0;
    var mk = (o.markets || []).slice(0, 6), cats = (o.categories || []).slice(0, 6);
    box.innerHTML =
      '<div class="statrow">' +
        '<div class="s"><div class="k">이번 달 주문 결제</div><div class="v">' + C.won(curM.amount || 0) + '</div><div class="m">' + C.num(curM.orders || 0) + "건 · " + esc(momTxt) + "</div></div>" +
        '<div class="s"><div class="k">월평균 (최근 18개월)</div><div class="v">' + C.won(avg) + '</div><div class="m">기록 ' + nonZero.length + "개월 · 건당 " + C.won(avgPerOrder) + "</div></div>" +
        '<div class="s"><div class="k">반복구매 비중</div><div class="v">' + (rp.sharePct || 0) + '<small>%</small></div><div class="m">' + C.won(rp.amount || 0) + " · " + C.num(rp.products || 0) + "종</div></div>" +
        '<div class="s"><div class="k">누적 절약액</div><div class="v">' + C.won(sv.cumulative || 0) + '</div><div class="m">지금 더 살 수 있는 절약 ' + C.won(sv.potential || 0) + "</div></div>" +
      "</div>" +
      '<div class="rn-cols" style="margin-top:var(--s3)">' +
        '<div class="rn-panel"><h4>월별 주문 결제 <small>최근 12개월</small></h4>' + monthBars(months, false) + "</div>" +
        '<div class="rn-panel"><h4>마켓별 지출 <small>건수·비중</small></h4>' + mk.map(function (m) {
          var sub = (m.orders ? C.num(m.orders) + "건 · " : "") + (m.sharePct != null ? m.sharePct + "%" : "");
          return barRow(m.name, m.amount, m.sharePct, "", sub);
        }).join("") + "</div>" +
        '<div class="rn-panel"><h4>카테고리별 지출</h4>' + cats.map(function (c) { return barRow(c.category, c.amount, c.sharePct); }).join("") + "</div>" +
      "</div>" +
      '<p class="rn-note">주문 원장 ' + C.num(o.count || 0) + "건 · " + C.won(o.amount || 0) + " (기준 " + esc(o.first || "—") + " ~ " + esc(o.last || "—") + ") · " +
        "가계부 온라인 쇼핑 지출 " + C.num(lg.rows || 0) + "건 · " + C.won(lg.amount || 0) + " (기준 " + esc(lg.last || "—") + ") · " +
        "누적 절약액은 평균가보다 싸게 산 금액에서 비싸게 산 금액을 뺀 순액입니다.</p>";
    var info = $("infoSpend");
    if (info) {
      info.setAttribute("data-info",
        "D1 주문 원장(마켓별 주문 결제)과 가계부 쇼핑 지출을 합쳐 봅니다. 반복구매 비중은 2회 이상 구매한 생필품의 주문 라인 결제액 비율, " +
        "누적 절약액은 평균가보다 싸게 산 금액에서 비싸게 산 금액을 뺀 순액, 현재 절약 잔여액은 평균가−최저가의 합입니다. 생성 " + C.kstTime(d.generatedAt) + ".");
    }
  }
  function loadSpend(user) {
    if (!user) { paintSpendPublic(); clearBusy(["spendBox"]); return; }
    boxBusy();
    C.me("/spend").then(function (d) { paintSpendReal(d); clearBusy(["spendBox"]); })
      .catch(function (e) { paintSpendPublic("개인 지출을 불러오지 못했습니다(" + (e && e.message ? e.message : "오류") + "). 다시 로그인해 주세요."); clearBusy(["spendBox"]); });
  }
  function boxBusy() { var b = $("spendBox"); if (b) b.setAttribute("aria-busy", "true"); }

  /* ---------------------------------------------------------------- 전체 데이터 인사이트 (#analyticsBox) */
  function paintAnalytics(r, ica, pc) {
    var box = $("analyticsBox");
    if (!box) return;
    var prods = (r && r.products) || [];
    var groups = ((r && r.groups) || []).slice().sort(function (a, b) { return (b.count || 0) - (a.count || 0); });
    var maxGroupCnt = (groups[0] && groups[0].count) || 1;

    // 1. 반복구매 주기 분포
    var buckets = [
      { label: "30일 이내 (고빈도)", n: 0 },
      { label: "31 ~ 90일 (월·분기)", n: 0 },
      { label: "91 ~ 180일 (반기)", n: 0 },
      { label: "180일 초과 (장기)", n: 0 },
    ];
    var withCycle = 0;
    prods.forEach(function (p) {
      var cy = p.rebuy && Number(p.rebuy.cycle);
      if (!cy || cy <= 0) return;
      withCycle++;
      if (cy <= 30) buckets[0].n++;
      else if (cy <= 90) buckets[1].n++;
      else if (cy <= 180) buckets[2].n++;
      else buckets[3].n++;
    });

    // 2. 다가오는 재구매 예정 품목 (next 날짜 기준 오름차순)
    var todayIso = (r && r.asOf) || new Date().toISOString().slice(0, 10);
    var upcoming = prods.filter(function (p) { return p.rebuy && p.rebuy.next && p.current; })
      .sort(function (a, b) { return String(a.rebuy.next).localeCompare(String(b.rebuy.next)); })
      .slice(0, 6);

    // 3. 카테고리별 최저 단위가격 리더 (integrated_cart_analytics.json)
    var bv = ((ica && ica.best_value_by_category) || []).slice(0, 6);

    // 4. 데이터 커버리지 요약
    var s = (r && r.stats) || {};
    var icaSum = (ica && ica.summary) || {};
    var pcSum = (pc && pc.summary) || {};
    var freshCnt = prods.filter(function (p) { return p.priceFresh; }).length;
    var unitPct = prods.length ? Math.round((s.withUnit || 0) / prods.length * 100) : 0;

    box.innerHTML =
      '<div class="rn-save-banner">' +
        '<div class="sb"><span>단위가격 정규화</span><b>' + C.num(s.withUnit || 0) + '종</b><small>반복구매 ' + unitPct + "% 용량 환산</small></div>" +
        '<div class="sb"><span>최근 확인가 커버리지</span><b>' + C.num(freshCnt) + '종</b><small>최근 ' + (r.priceFreshDays || 14) + "일 이내 실측</small></div>" +
        '<div class="sb"><span>요즘도 사는 생필품</span><b>' + C.num(s.currentProducts || 0) + '종</b><small>전체 ' + C.num(s.rebuyProducts || 0) + "종 중 활성</small></div>" +
        '<div class="sb"><span>카탈로그 · 품목 분류</span><b>' + C.num(icaSum.catalog_products || s.catalogProducts || 0) + '종</b><small>' + C.num(icaSum.categories_count || groups.length) + "개 카테고리 · 축산지표 " + C.num(pcSum.kamis_livestock_benchmarks || 0) + "종</small></div>" +
      "</div>" +
      '<div class="rn-cols">' +
        '<div class="rn-panel"><h4>카테고리별 반복구매 분포 <small>상위 6개</small></h4>' +
          groups.slice(0, 6).map(function (g) {
            var pct = Math.round((g.count / maxGroupCnt) * 100);
            return '<div class="rn-bar-row"><span class="lbl">' + esc((g.emoji ? g.emoji + " " : "") + g.label) + "</span>" +
              '<span class="rn-track" aria-hidden="true"><i style="width:' + Math.max(4, pct) + '%"></i></span>' +
              '<span class="val">' + C.num(g.count) + "종<small>동종 " + C.num(g.withRivals || 0) + "종</small></span></div>";
          }).join("") +
        "</div>" +
        '<div class="rn-panel"><h4>반복구매 주기 분포 <small>' + C.num(withCycle) + "종 분석</small></h4>" +
          buckets.map(function (b) {
            var pct = withCycle ? Math.round((b.n / withCycle) * 100) : 0;
            return '<div class="rn-bar-row"><span class="lbl">' + esc(b.label) + "</span>" +
              '<span class="rn-track" aria-hidden="true"><i style="width:' + Math.max(2, pct) + '%"></i></span>' +
              '<span class="val">' + C.num(b.n) + "종<small>" + pct + "%</small></span></div>";
          }).join("") +
        "</div>" +
        (bv.length ? '<div class="rn-panel"><h4>카테고리별 최저 단위가격 <small>가성비 리더</small></h4><ul class="rn-insight-list">' +
          bv.map(function (row) {
            var item = row.best_value || {};
            var catShort = String(row.category || "").split(">").pop().trim();
            var matched = prods.filter(function (x) { return x.name === item.name || (item.id && x.id === item.id); })[0] || null;
            var img = item.image || (matched && matched.image) || "";
            var em = (matched && matched.groupEmoji) || "🏷️";
            var mall = item.mall || item.market || (matched && (matched.mall || matched.bestMall)) || "";
            var thumb = LC.thumb ? LC.thumb({ src: img, emoji: em, size: "sm", alt: item.name || "" }) : "";
            var mBadge = (mall && window.LCBrand) ? window.LCBrand.badge(mall, { compact: true, size: 12 }) : "";
            var pidAttr = matched ? ' data-pid="' + esc(matched.id) + '" role="button" tabindex="0"' : "";
            return '<li class="in-row"' + pidAttr + '>' + thumb +
              '<span class="in-main"><span class="in-nm" title="' + esc(item.name || "") + '">' + esc(item.name || "") + '</span>' +
              '<span class="in-meta">' + mBadge + '<span class="in-sub">' + esc(catShort) + '</span></span></span>' +
              '<span class="in-val">' + (LC.unitPriceHtml ? LC.unitPriceHtml(item.unit_label || "") : esc(item.unit_label || "")) + "</span></li>";
          }).join("") + "</ul></div>" : "") +
        (upcoming.length ? '<div class="rn-panel"><h4>다가오는 재구매 예정 <small>활성 품목</small></h4><ul class="rn-insight-list">' +
          upcoming.map(function (p) {
            var nextIso = String(p.rebuy.next).slice(0, 10);
            var diffDays = Math.round((new Date(todayIso + "T00:00:00Z") - new Date(nextIso + "T00:00:00Z")) / 86400000);
            var overdue = diffDays > 0;
            var soon = !overdue && diffDays >= -7;
            var topLbl = overdue ? (diffDays + "일 경과") : (diffDays === 0 ? "오늘 예정" : ("D-" + Math.abs(diffDays)));
            var subDate = nextIso.slice(5).replace("-", ".") + " 예정";
            var fullDate = LC.fmtDate ? LC.fmtDate(nextIso) : nextIso.replace(/-/g, ".");
            var valCls = "in-val" + (overdue ? " is-overdue" : soon ? " is-soon" : "");
            var thumb = LC.thumb ? LC.thumb({ src: p.image, emoji: p.groupEmoji || "🛒", size: "sm", alt: p.name }) : "";
            var mall = p.mall || p.bestMall || "";
            var mBadge = (mall && window.LCBrand) ? window.LCBrand.badge(mall, { compact: true, size: 12 }) : "";
            return '<li class="in-row" data-pid="' + esc(p.id) + '" role="button" tabindex="0">' + thumb +
              '<span class="in-main"><span class="in-nm" title="' + esc(p.name) + '">' + esc(p.name) + '</span>' +
              '<span class="in-meta">' + mBadge + '<span class="in-sub">' + Math.round(p.rebuy.cycle || 0) + '일 주기</span></span></span>' +
              '<span class="' + valCls + '" title="재구매 예정일 ' + esc(fullDate) + '"><b>' + esc(topLbl) + '</b><small>' + esc(subDate) + "</small></span></li>";
          }).join("") + "</ul></div>" : "") +
      "</div>";
  }

  /* ---------------------------------------------------------------- 후기·스펙 */
  function paintReviews(r) {
    var box = $("reviewGrid");
    if (!box) return;
    var picks = [];
    (r.products || []).filter(function (e) { return e.rating && e.reviews >= 30; })
      .sort(function (a, b) { return b.reviews - a.reviews; }).slice(0, 6).forEach(function (e) {
        ITEMS["c:" + e.id] = { item: renewalItem(e), grp: { slug: e.groupSlug, label: e.group } };
        picks.push({ key: "c:" + e.id, name: e.name, image: e.image, emoji: e.groupEmoji, group: e.group, rating: e.rating, reviews: e.reviews, price: e.price, spec: cleanSpec(e.spec), unit: e.unitAvg ? (e.unitLabel + " " + C.won(e.unitAvg)) : "" });
      });
    Object.keys(GROUPS).forEach(function (slug) {
      var g = GROUPS[slug];
      (g.items || []).forEach(function (it) {
        if (picks.length >= 8) return;
        if (it.src !== "trending" || !it.rating || it.rating < 4.7 || (it.reviews || 0) < 5000) return;
        var key = "t:" + it.id;
        ITEMS[key] = { item: it, grp: g };
        picks.push({ key: key, name: it.name, image: C.media(it.image), emoji: "⭐", group: g.label, rating: it.rating, reviews: it.reviews, price: it.price, spec: "", unit: "" });
      });
    });
    if (!picks.length) {
      box.innerHTML = '<div class="empty2" style="grid-column:1/-1"><h3>후기·스펙이 있는 상품을 모으는 중입니다</h3></div>';
      return;
    }
    box.innerHTML = picks.slice(0, 8).map(function (p) {
      var shotCls = "rn-shot" + (p.image ? "" : " is-ph");
      return '<button type="button" class="rn-card" data-review-key="' + esc(p.key) + '">' +
        '<span class="' + shotCls + '">' + imgOrPh(p.image, p.emoji, p.group || "인기 상품") + badge("후기 " + C.num(p.reviews) + "건") + "</span>" +
        '<span class="rn-nm">' + esc(p.name) + "</span>" +
        '<span class="rn-meta">' + stars(p.rating) + (p.group ? "<span>" + esc(p.group) + "</span>" : "") + (p.unit ? "<span>" + esc(p.unit) + "</span>" : "") + "</span>" +
        (p.spec ? '<span class="rn-spec">' + esc(p.spec) + "</span>" : "") +
        '<div class="rn-card-foot"><span class="rn-price"><b>' + C.won(p.price) + "</b></span>" +
        (window.LCCompare ? window.LCCompare.btnHtml({
          id: p.key, rawId: String(p.key).replace(/^[ct]:/, ""), src: String(p.key).indexOf("c:") === 0 ? "catalog" : "trending",
          name: p.name, image: p.image ? C.media(p.image) : "", emoji: p.emoji || "🛒", group: p.group || "",
          price: p.price, unitLabel: p.unit || "", rating: p.rating, reviews: p.reviews
        }, { compact: true }) : "") + "</div>" +
        "</button>";
    }).join("");
  }

  /* ---------------------------------------------------------------- 잘 팔리는 품목 (#topGrid) */
  function paintTop(g) {
    var groups = (g.groups || []).slice();
    var picked = [], used = {};
    C.L1.forEach(function (l1) {
      var cand = groups.filter(function (x) { return (C.TAXO ? C.TAXO.l1OfGroup(x.slug) : C.l1Of(x.category)) === l1.code && !used[x.slug]; })
        .sort(function (a, b) { return (b.heatMax || 0) - (a.heatMax || 0) || b.count - a.count; });
      if (cand.length) { picked.push(cand[0]); used[cand[0].slug] = 1; }
    });
    groups.filter(function (x) { return !used[x.slug]; })
      .sort(function (a, b) { return (b.heatMax || 0) - (a.heatMax || 0); })
      .forEach(function (x) { if (picked.length < 8) { picked.push(x); used[x.slug] = 1; } });
    picked.sort(function (a, b) { return (b.heatMax || 0) - (a.heatMax || 0); });
    picked = picked.slice(0, 8);
    var box = $("topGrid");
    if (!box) return;
    box.innerHTML = picked.map(function (grp) {
      var it = (grp.items || [])[0];
      if (!it) return "";
      return '<button type="button" class="ptile" data-item="' + esc(it.id) + '" data-group="' + esc(grp.slug) + '">' +
        '<span class="pic">' + (it.image ? '<img src="' + esc(C.media(it.image)) + '" alt="" loading="lazy" decoding="async" data-lds-blur>' : (LC.icon ? LC.icon("box") : "")) + "</span>" +
        '<span class="grp">' + esc(grp.label) + "</span>" +
        '<span class="nm">' + esc(it.name) + "</span>" +
        '<span class="pr"><b>' + C.won(it.price) + "</b>" + (it.reviews ? "<span>리뷰 " + C.num(it.reviews) + "</span>" : "") + "</span></button>";
    }).join("");
    var info = $("infoTop");
    if (info && g.totals) {
      info.setAttribute("data-info", "에누리 판매 인기와 마켓 카테고리 순위에서 모은 " + C.num(g.totals.items) + "개 상품을 " + g.totals.groups + "개 품목군으로 묶었습니다. 순위 = 리뷰 규모 45% + 에누리 HOT 25% + 판매순위 20% + 평점 10%.");
    }
    box.addEventListener("click", function (e) {
      var t = e.target.closest && e.target.closest("[data-item]");
      if (!t) return;
      var grp = GROUPS[t.getAttribute("data-group")];
      var it = grp && (grp.items || []).filter(function (x) { return x.id === t.getAttribute("data-item"); })[0];
      if (it) (C.showItem || function (a, b, src) { C.openDrawer(C.itemDrawer(a, b), src); })(it, grp, t);
    });
  }

  /* ---------------------------------------------------------------- 오늘의 핫딜 */
  function paintDeals(d) {
    var box = $("dealList");
    if (!box) return;
    window.__cartDealImgFail = function (im) {
      var w = im && im.parentNode; if (!w) return; im.remove();
      if (LC.icon) w.insertAdjacentHTML("afterbegin", LC.icon("box"));
    };
    function srcBadges(dd) {
      var list = (dd.sources && dd.sources.length ? dd.sources : [{ source: dd.source, label: dd.sourceLabel || "출처" }]).slice(0, 3);
      var rest = (dd.sources ? dd.sources.length : 1) - list.length;
      return list.map(function (s) {
        var sym = window.LCBrand ? window.LCBrand.symbol(s.source || s.label, 13) : "<i></i>";
        return '<span class="src-badge">' + sym + esc(s.label) + "</span>";
      }).join("") + (rest > 0 ? '<span class="tagline">+' + rest + "</span>" : "");
    }
    function dealPrice(dd) { var p = dd.price != null ? dd.price : (dd.lastPrice != null ? dd.lastPrice : null); return p == null ? null : Number(p); }
    var list = (d.deals || []).slice(0, 6);
    if (!list.length) {
      box.innerHTML = '<div class="empty2"><h3>오늘 수집된 핫딜이 없습니다</h3><p>커뮤니티 인기글이 모이면 여기에 표시됩니다.</p></div>';
      return;
    }
    box.innerHTML = list.map(function (dd) {
      var p = dealPrice(dd), hasImg = !!dd.image;
      var im = hasImg
        ? '<img src="' + esc(C.media(dd.image)) + '" alt="" loading="lazy" decoding="async" referrerpolicy="no-referrer" data-lds-blur onerror="window.__cartDealImgFail&&window.__cartDealImgFail(this)">'
        : '<span class="rn-ph-emoji" aria-hidden="true">' + esc((dd.group && dd.group.emoji) || "🔥") + "</span>";
      return '<a class="item" href="' + esc(dd.url) + '" target="_blank" rel="noopener">' +
        '<span class="thumb' + (hasImg ? "" : " noimg") + '">' + im + "</span>" +
        '<span class="body"><span class="t">' + esc(dd.title) + "</span>" +
        '<span class="meta">' + srcBadges(dd) +
          (dd.marketLabel && dd.marketLabel !== "기타" ? (window.LCBrand ? window.LCBrand.badge(dd.market || dd.marketLabel, { name: dd.marketLabel, compact: true, size: 13 }) : "<span>" + esc(dd.marketLabel) + "</span>") : "") +
          (dd.group && dd.group.label ? "<span>" + esc(dd.group.label) + "</span>" : "") +
        "</span></span>" +
        '<span class="price"><b>' + (p ? C.won(p) : "가격 확인") + "</b><span>" + esc(C.ago ? C.ago(dd.firstSeen) : C.kstTime(dd.firstSeen)) + "</span></span></a>";
    }).join("");
    var info = $("infoDeals");
    if (info) {
      info.setAttribute("data-info", "뽐뿌·루리웹·클리앙·퀘이사존·딜바다·알구몬·어미새에서 모은 핫딜 " + C.num(d.count || list.length) + "건 중 최근 6건. 마지막 수집 " + C.kstTime(d.generatedAt) + ".");
    }
  }

  /* ---------------------------------------------------------------- 로그인 한 줄 + 이벤트 */
  function paintMystrip(user) {
    var el = $("mystrip");
    if (!el) return;
    if (user) {
      el.classList.remove("off");
      var nm = user.name || user.email || "내 계정";
      el.innerHTML = '<div class="m"><b>' + esc(nm) + '</b><span>주문 원장·지출 분석·목표가 알림을 함께 봅니다</span></div><a class="go" href="me/">내 것 →</a>';
    } else {
      el.classList.add("off");
      el.innerHTML = '<div class="m"><b>내 것</b><span>로그인하면 주문·지출·절약액을 함께 봅니다</span></div><button type="button" class="go" data-lauth="login">로그인</button>';
    }
  }

  document.addEventListener("click", function (ev) {
    var pidEl = ev.target.closest && ev.target.closest("[data-pid]");
    if (pidEl) {
      if (ev.target.closest && ev.target.closest("[data-switch-id], [data-hide-id]")) return;
      openRenewal(pidEl.getAttribute("data-pid"), pidEl);
      return;
    }
    var rEl = ev.target.closest && ev.target.closest("[data-rival-pid]");
    if (rEl) { openRival(rEl.getAttribute("data-rival-pid"), rEl.getAttribute("data-rival-id"), rEl); return; }
    var rvEl = ev.target.closest && ev.target.closest("[data-review-key]");
    if (rvEl) {
      var x = ITEMS[rvEl.getAttribute("data-review-key")];
      if (x) (C.showItem || function (a, b, src) { C.openDrawer(C.itemDrawer(a, b), src); })(x.item, x.grp, rvEl);
    }
  });

  /* ---------------------------------------------------------------- 부팅 */
  function fetchJson(p) {
    return fetch(C.url(p), { cache: "no-cache" }).then(function (r) { return r.ok ? r.json() : null; }).catch(function () { return null; });
  }
  var pRenewal = fetchJson("data/renewal.json");
  var pGroups = fetchJson("data/groups.json");
  var pDeals = fetchJson("data/hotdeals/latest.json");
  var pIca = fetchJson("data/integrated_cart_analytics.json");
  var pPc = fetchJson("data/price_crosscheck.json");

  Promise.all([pRenewal, pGroups, pIca, pPc]).then(function (arr) {
    var r = arr[0], g = arr[1], ica = arr[2], pc = arr[3];
    if (g && g.groups) {
      g.groups.forEach(function (x) { GROUPS[x.slug] = x; });
      paintTop(g);
    }
    if (r) {
      R = r;
      (r.products || []).forEach(function (e) { RMAP[e.id] = e; });
      paintKpis(r);
      paintAlerts(r);
      paintCompare(r);
      paintRivalAlerts(r);
      paintReviews(r);
      paintAnalytics(r, ica, pc);
    }
    clearBusy(["alertGrid", "compareGrid", "rivalAlertList", "reviewGrid", "topGrid", "analyticsBox"]);
    whenMotion(function (M) {
      if (M.rollAll) M.rollAll(document.getElementById("heroKpis"));
      if (M.blurAll) M.blurAll(document.getElementById("main"));
    });
  });

  pDeals.then(function (d) {
    if (d) paintDeals(d);
    clearBusy(["dealList"]);
    whenMotion(function (M) { if (M.blurAll) M.blurAll(document.getElementById("dealList")); });
  });

  if (C.onAuth) {
    C.onAuth(function (u) {
      paintMystrip(u);
      loadSpend(u);
    });
  } else {
    paintSpendPublic();
    clearBusy(["spendBox"]);
  }
})();
