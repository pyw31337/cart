/* 렛츠카트 홈 — assets/home.js (2026-12-20 전면 리뉴얼)
   첫 화면: 반복구매 평균가 알림 → 동종 타사 비교·절약액 → 동종 타사 평균가 이하 → 쇼핑 지출 분석
            → 후기·스펙 → 잘 팔리는 품목(#topGrid) → 오늘의 핫딜.
   데이터: data/renewal.json (반복구매 252종 × 동종 타사 매칭·알림·절약), data/groups.json, data/totals.json,
           data/hotdeals/latest.json. 개인 지출은 로그인 시 /tracker/api/me/spend 에서만 받는다.
   설명은 ⓘ 툴팁(§21), 상세는 시트(§32-2 FLIP·§32-3 스크림)로 연다. OS 기본 UI 없음. */
(function () {
  "use strict";
  var C = window.Cart, LC = window.LC || {};
  var $ = function (id) { return document.getElementById(id); };
  var esc = C.esc;
  var R = null;                 // renewal.json
  var RMAP = {};                // id -> renewal product
  var GROUPS = {};              // slug -> group (groups.json)
  var ITEMS = {};               // key -> { item, grp } 상세 시트용

  function whenMotion(fn) {
    if (LC.whenMotion) return LC.whenMotion(fn);
    var n = 0;
    (function tick() {
      if (window.LDSMotion) { try { fn(window.LDSMotion); } catch (e) {} return; }
      if (++n > 100) return;
      setTimeout(tick, 50);
    })();
  }
  function img(src, cls) {
    if (!src) return LC.icon ? LC.icon("box", cls || "") : "";
    return '<img src="' + esc(C.media ? C.media(src) : src) + '" alt="" loading="lazy" decoding="async" data-lds-blur' + (cls ? ' class="' + cls + '"' : "") + ">";
  }
  function wonShort(n) {
    n = Number(n) || 0;
    if (n >= 100000000) return (n / 100000000).toFixed(1).replace(/\.0$/, "") + "억";
    if (n >= 10000) return Math.round(n / 10000).toLocaleString("ko-KR") + "만";
    return n.toLocaleString("ko-KR");
  }
  function stars(rating) {
    if (!rating) return "";
    return "<span class=\"rn-stars\" aria-hidden=\"true\">★ " + Number(rating).toFixed(1) + "</span>";
  }
  function spark(points) {
    if (!points || points.length < 2) return "";
    return C.spark(points, { height: 38 });
  }
  function badge(msg, soft) {
    return '<span class="' + (soft ? "rn-badge-soft" : "rn-badge-above") + '">' + esc(msg) + "</span>";
  }
  function clearBusy(ids) { ids.forEach(function (id) { var el = $(id); if (el) el.removeAttribute("aria-busy"); }); }

  /* 가격에는 언제 확인한 값인지를 함께 적는다 (LDS §27 날짜 표기) */
  function priceDay(iso) {
    var m = /^(\d{4})-(\d{2})-(\d{2})/.exec(String(iso || ""));
    if (!m) return "";
    var dow = "일월화수목금토".charAt(new Date(Date.UTC(+m[1], +m[2] - 1, +m[3])).getUTCDay());
    return m[1] + "." + m[2] + "." + m[3] + " (" + dow + ")";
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
        "평균가 이하 " + C.num(s.myBelowAvg) + "개 · 동종 타사 평균가 이하 알림 " + C.num(s.rivalAlerts) + "개 · 동종 포함 후기 " + C.num(s.totalReviews) + "건. 가격 기준 " + ((r.products || []).reduce(function(a, p){ return p.priceDate && p.priceDate > a ? p.priceDate : a; }, "") || r.date || "") + " · 수집 " + (r.snapshot || r.date || "") + ".");
    }
    var infoA = $("infoAlerts");
    if (infoA) infoA.setAttribute("data-info", "같은 용량으로 맞췄을 때 내 구매 평균가보다 지금 싼 상품 " + C.num(s.myBelowAvg) + "개. 합계 " + C.won(s.belowAvgSaving) + "을 아낄 수 있습니다. 최근 " + (r.priceFreshDays || 14) + "일 안에 확인한 가격만 씁니다. 가격이 오래됐거나 용량을 알 수 없는 상품은 뺐습니다.");
    var infoC = $("infoCompare");
    if (infoC) infoC.setAttribute("data-info", "요즘도 사는 상품 " + C.num(s.savingProducts) + "개를 갈아타면 1회 " + C.won(s.rebuyValue) + ", 월 " + C.won(s.monthlySavePotential) + ", 연 " + C.won(s.yearlySavePotential) + " 아낄 수 있습니다. 내 평균 단위가격 vs 타사 단위가격 차이 × 한 번 사는 양. 3회 이상 사고 최근까지 사고 있는 상품만 구매 주기로 월·연 환산해 더합니다.");
  }

  /* ---------------------------------------------------------------- 내 평균가 알림 */
  function paintAlerts(r) {
    var box = $("alertGrid");
    if (!box) return;
    var list = (r.products || []).filter(function (e) { return e.belowAvg; })
      .sort(function (a, b) { return b.saving - a.saving; }).slice(0, 8);
    if (!list.length) {
      box.innerHTML = '<div class="empty2" style="grid-column:1/-1"><h3>지금은 평균가 아래로 확인된 상품이 없습니다</h3><p>동종 타사 비교에서 더 싼 제품을 확인해 보세요.</p>' +
        '<div class="empty-actions"><a class="btn btn-primary" href="catalog/?rebuy=1">반복구매 카탈로그</a></div></div>';
      return;
    }
    box.innerHTML = list.map(function (e) {
      var rb = e.rebuy || {};
      return '<button type="button" class="rn-card" data-pid="' + esc(e.id) + '">' +
        '<span class="rn-shot">' + img(e.image) + badge("평균가보다 " + C.won(e.saving) + " 저렴") + "</span>" +
        '<span class="rn-nm">' + esc(e.name) + "</span>" +
        '<span class="rn-price"><b>' + C.won(e.price) + '</b><span class="rn-avg">평균 ' + C.won(e.avgRef) + "</span></span>" +
        '<span class="rn-meta"><span>' + esc(priceDay(e.priceDate)) + " 확인가</span></span>" +
        '<span class="rn-meta"><span>' + C.num(rb.count) + "회 구매</span>" + (rb.cycle ? "<span>주기 " + Math.round(rb.cycle) + "일</span>" : "") +
        (e.unitAvg ? "<span>" + esc(e.unitLabel || "") + " <b>" + C.won(e.unitAvg) + "</b></span>" : "") + "</span>" +
        (e.rating ? '<span class="rn-meta">' + stars(e.rating) + "<span>후기 " + C.num(e.reviews) + "건</span>" + (e.spec ? '<span class="rn-spec" style="display:inline">' + esc(String(e.spec).slice(0, 46)) + "</span>" : "") + "</span>" : "") +
        spark(e.history) +
        "</button>";
    }).join("");
  }

  /* ---------------------------------------------------------------- 동종 타사 비교 */
  var CMP = [], CMP_SHOWN = 0;
  function compareCard(e) {
    var b = e.rivalBest || {};
    var rb = e.rebuy || {};
    var saveHead = b.monthly ? "월 " + C.won(b.monthly) + " 절약" : "1회 " + C.won(b.perBuy) + " 절약";
    return '<button type="button" class="rn-card rn-vs" data-pid="' + esc(e.id) + '">' +
      '<span class="rn-vs-head">' + badge(saveHead) + '<span class="tagline">1회 ' + C.won(b.perBuy) + (b.yearly ? " · 연 " + C.won(b.yearly) : "") + "</span></span>" +
      '<span class="rn-vs-pair">' +
        '<span class="rn-vs-col mine"><span class="rn-shot">' + img(e.image) + '</span><span class="rn-k">내가 사는 것</span>' +
          '<span class="rn-vs-nm">' + esc(e.name) + "</span>" +
          '<span class="rn-up">' + (e.unitAvg ? esc(e.unitLabel || "") + " " + C.won(e.unitAvg) : "단위 미상") + "</span>" +
          '<span class="rn-sub">평균 ' + C.won(rb.avg) + " · " + C.num(rb.count) + "회 구매</span></span>" +
        '<span class="vs-dot">VS</span>' +
        '<span class="rn-vs-col rival"><span class="rn-shot">' + img(b.image) + '</span><span class="rn-k">동종 타사</span>' +
          '<span class="rn-vs-nm">' + esc(b.name) + "</span>" +
          '<span class="rn-up">' + esc(b.unitLabel || "") + " " + C.won(b.unitPrice) + "</span>" +
          '<span class="rn-sub">' + (b.rating ? "★ " + Number(b.rating).toFixed(1) + " · " : "") + "후기 " + C.num(b.reviews) + "건</span>" +
          (b.belowAvg ? badge("평균가 대비 " + Math.abs(b.vsAvgPct || 0) + "% ↓", true) : "") + "</span>" +
      "</span>" +
      '<span class="rn-save-line"><span>갈아타면 <b>' + C.won(b.perBuy) + "</b> 절약 · " + (b.savePct || 0) + "%↓</span>" +
        (b.yearly ? '<span class="yr">연 ' + C.won(b.yearly) + " · 주기 " + Math.round(b.cycle || rb.cycle || 0) + "일</span>" : '<span class="yr">최근 구매가 뜸해 월 환산 안 함</span>') + "</span>" +
      "</button>";
  }
  function paintCompare(r) {
    var box = $("compareGrid"), more = $("compareMore");
    if (!box) return;
    CMP = (r.products || []).filter(function (e) { return e.rivalBest && e.rivalBest.perBuy > 0; })
      // 요즘도 사는 상품 먼저, 그 안에서 많이 아끼는 순
      .sort(function (a, b) {
        return (b.current ? 1 : 0) - (a.current ? 1 : 0) || (b.rivalBest.monthly || 0) - (a.rivalBest.monthly || 0) || b.rivalBest.perBuy - a.rivalBest.perBuy;
      });
    CMP_SHOWN = 8;
    if (!CMP.length) {
      box.innerHTML = '<div class="empty2" style="grid-column:1/-1"><h3>동종 타사 비교를 만들 수 있는 상품이 없습니다</h3><p>품종과 단위가 같은 상품이 아직 없습니다.</p></div>';
      if (more) more.hidden = true;
      return;
    }
    var draw = function () {
      box.innerHTML = CMP.slice(0, CMP_SHOWN).map(compareCard).join("");
      if (more) {
        more.hidden = CMP_SHOWN >= CMP.length;
        more.textContent = "더 보기 (" + CMP_SHOWN + " / " + C.num(CMP.length) + ")";
      }
    };
    draw();
    if (more && !more.dataset.bound) {
      more.dataset.bound = "1";
      more.addEventListener("click", function () { CMP_SHOWN += 8; draw(); });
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
        '<span class="thumb">' + img(a.image) + "</span>" +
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
  function barRow(label, amount, share, cls) {
    return '<div class="rn-bar-row' + (cls ? " " + cls : "") + '"><span class="lbl">' + esc(label) + "</span>" +
      '<span class="rn-track" aria-hidden="true"><i style="width:' + Math.max(2, Math.min(100, Math.round(share || 0))) + '%"></i></span>' +
      '<span class="val">' + C.won(amount) + "<small>" + (share != null ? share + "%" : "&nbsp;") + "</small></span></div>";
  }
  function monthBars(months, demo) {
    var list = (months || []).slice(-12);
    if (!list.length) return '<p class="rn-note">표시할 월별 지출이 없습니다.</p>';
    var max = Math.max.apply(null, list.map(function (m) { return Number(m.amount) || 0; })) || 1;
    return '<div class="rn-months" role="list" aria-label="월별 지출">' + list.map(function (m, i) {
      var v = Number(m.amount) || 0;
      var h = Math.max(3, Math.round((v / max) * 100));
      var label = String(m.month || "").slice(5).replace(/^0/, "") + "월";
      var showLbl = i === 0 || i === list.length - 1 || i % 3 === 2;
      return '<span class="m' + (demo ? " demo" : "") + '" role="listitem" aria-label="' + esc(m.month) + " " + C.won(v) + '">' +
        '<b>' + (showLbl ? wonShort(v) : "&nbsp;") + '</b><i style="height:' + h + '%"></i><em>' + (showLbl ? esc(label) : "&nbsp;") + "</em></span>";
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
          '<p>' + esc(msg || "지금은 예시 숫자입니다 — 가짜 지출이 아닌 실제 주문·가계부 원장이 기준입니다.") + "</p></div>" +
        '<div class="rn-cols">' +
          '<div class="rn-panel"><h4>월별 쇼핑 지출 (예시)</h4>' + monthBars(demoMonths, true) + "</div>" +
          '<div class="rn-panel"><h4>마켓별 (예시)</h4>' + demoMarkets.map(function (m) { return barRow(m[0], m[1], m[2], "demo"); }).join("") + "</div>" +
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
    var mk = (o.markets || []).slice(0, 6), cats = (o.categories || []).slice(0, 6);
    box.innerHTML =
      '<div class="statrow">' +
        '<div class="s"><div class="k">이번 달 주문 결제</div><div class="v">' + C.won((o.thisMonth || {}).amount || 0) + '</div><div class="m">' + C.num((o.thisMonth || {}).orders || 0) + "건</div></div>" +
        '<div class="s"><div class="k">월평균 (최근 18개월)</div><div class="v">' + C.won(avg) + '</div><div class="m">기록 있는 ' + nonZero.length + "개월</div></div>" +
        '<div class="s"><div class="k">반복구매 비중</div><div class="v">' + (rp.sharePct || 0) + '<small>%</small></div><div class="m">' + C.won(rp.amount || 0) + " · " + C.num(rp.products || 0) + "종</div></div>" +
        '<div class="s"><div class="k">누적 절약액</div><div class="v">' + C.won(sv.cumulative || 0) + '</div><div class="m">지금 더 살 수 있는 절약 ' + C.won(sv.potential || 0) + "</div></div>" +
      "</div>" +
      '<div class="rn-cols" style="margin-top:var(--s3)">' +
        '<div class="rn-panel"><h4>월별 주문 결제 (최근 12개월)</h4>' + monthBars(months, false) + "</div>" +
        '<div class="rn-panel"><h4>마켓별 지출</h4>' + mk.map(function (m) { return barRow(m.name, m.amount, m.sharePct); }).join("") + "</div>" +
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

  /* ---------------------------------------------------------------- 후기·스펙 */
  function paintReviews(r) {
    var box = $("reviewGrid");
    if (!box) return;
    var picks = [];
    (r.products || []).filter(function (e) { return e.rating && e.reviews >= 30; })
      .sort(function (a, b) { return b.reviews - a.reviews; }).slice(0, 6).forEach(function (e) {
        ITEMS["c:" + e.id] = { item: renewalItem(e), grp: { slug: e.groupSlug, label: e.group } };
        picks.push({ key: "c:" + e.id, name: e.name, image: e.image, rating: e.rating, reviews: e.reviews, price: e.price, spec: e.spec, unit: e.unitAvg ? (e.unitLabel + " " + C.won(e.unitAvg)) : "" });
      });
    // 인기 상품(에누리) 중 평점·후기가 많은 것도 채운다
    Object.keys(GROUPS).forEach(function (slug) {
      var g = GROUPS[slug];
      (g.items || []).forEach(function (it) {
        if (picks.length >= 8) return;
        if (it.src !== "trending" || !it.rating || it.rating < 4.7 || (it.reviews || 0) < 5000) return;
        var key = "t:" + it.id;
        ITEMS[key] = { item: it, grp: g };
        picks.push({ key: key, name: it.name, image: C.media(it.image), rating: it.rating, reviews: it.reviews, price: it.price, spec: "", unit: "" });
      });
    });
    if (!picks.length) {
      box.innerHTML = '<div class="empty2" style="grid-column:1/-1"><h3>후기·스펙이 있는 상품을 모으는 중입니다</h3></div>';
      return;
    }
    box.innerHTML = picks.slice(0, 8).map(function (p) {
      return '<button type="button" class="rn-card" data-review-key="' + esc(p.key) + '">' +
        '<span class="rn-shot">' + img(p.image) + badge("★ " + Number(p.rating).toFixed(1) + " · 후기 " + C.num(p.reviews) + "건") + "</span>" +
        '<span class="rn-nm">' + esc(p.name) + "</span>" +
        '<span class="rn-meta"><span>' + stars(p.rating) + "</span><span>후기 " + C.num(p.reviews) + "건</span>" + (p.unit ? "<span>" + esc(p.unit) + "</span>" : "") + "</span>" +
        (p.spec ? '<span class="rn-spec">' + esc(p.spec) + "</span>" : "") +
        '<span class="rn-price"><b>' + C.won(p.price) + "</b></span>" +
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
    // 대분류 16개 중 인기(heatMax) 높은 8개만 — 홈 타일은 8개 고정
    picked.sort(function (a, b) { return (b.heatMax || 0) - (a.heatMax || 0); });
    picked = picked.slice(0, 8);
    var box = $("topGrid");
    if (!box) return;
    box.innerHTML = picked.map(function (grp) {
      var it = (grp.items || [])[0];
      if (!it) return "";
      return '<button type="button" class="ptile" data-item="' + esc(it.id) + '" data-group="' + esc(grp.slug) + '">' +
        '<span class="pic">' + (it.image ? '<img src="' + esc(C.media(it.image)) + '" alt="" loading="lazy" decoding="async" data-lds-blur>' : (LC.icon ? LC.icon("box") : "")) +
        '<span class="grp">' + esc(grp.label) + "</span></span>" +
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
      var list = (dd.sources && dd.sources.length ? dd.sources : [{ label: dd.sourceLabel || "출처" }]).slice(0, 3);
      var rest = (dd.sources ? dd.sources.length : 1) - list.length;
      return list.map(function (s) { return '<span class="src-badge"><i></i>' + esc(s.label) + "</span>"; }).join("") + (rest > 0 ? '<span class="tagline">+' + rest + "</span>" : "");
    }
    function dealPrice(dd) { var p = dd.price != null ? dd.price : (dd.lastPrice != null ? dd.lastPrice : null); return p == null ? null : Number(p); }
    var all = (d.deals || []).filter(function (x) { return x.primary !== false; });
    var priced = all.filter(function (x) { return dealPrice(x) != null; });
    var pool = priced.slice(0, 12), pick = pool.filter(function (x) { return !!x.image; }).slice(0, 4);
    if (pick.length < 4) pool.forEach(function (x) { if (pick.length < 4 && pick.indexOf(x) < 0) pick.push(x); });
    pick.sort(function (a, b) { return String(b.firstSeen || b.postedAt || "").localeCompare(String(a.firstSeen || a.postedAt || "")); });
    box.innerHTML = pick.length ? pick.map(function (dd) {
      var p = dealPrice(dd);
      return '<a class="item" href="' + esc(dd.url || "hotdeal/") + '" target="_blank" rel="noopener">' +
        '<span class="thumb">' + (dd.image ? '<img src="' + esc(C.media(dd.image)) + '" alt="" loading="lazy" decoding="async" data-lds-blur onerror="window.__cartDealImgFail&&window.__cartDealImgFail(this)">' : (LC.icon ? LC.icon("box") : "")) + "</span>" +
        '<span class="body"><span class="t">' + esc(dd.title) + "</span>" +
        '<span class="meta">' + srcBadges(dd) + (dd.group && dd.group.label ? "<span>" + esc(dd.group.label) + "</span>" : "") + "<span>" + esc(C.ago(dd.firstSeen || dd.postedAt)) + "</span></span></span>" +
        '<span class="price"><b>' + (p == null ? "가격 미상" : C.won(p)) + "</b></span></a>";
    }).join("") : '<div class="empty2"><h3>오늘 가격 있는 딜이 아직 없습니다</h3><div class="empty-actions"><a class="btn btn-primary" href="hotdeal/">핫딜 전체 보기</a></div></div>';
    var info = $("infoDeals");
    if (info) {
      info.setAttribute("data-info", "뽐뿌·루리웹·클리앙·퀘이사존·딜바다·알구몬·어미새를 30분마다 모아 같은 딜은 하나로 묶습니다. 마지막 수집 " + C.kstTime(d.generatedAt) + " · 오늘 " + ((d.totals ? d.totals.deals : (d.deals || []).length)) + "건.");
    }
  }

  /* ---------------------------------------------------------------- 내 것 한 줄 */
  var strip = $("mystrip");
  function paintMystrip(user) {
    if (!strip) return;
    if (!user) {
      strip.className = "mystrip off";
      strip.innerHTML = '<div class="m"><b>내 것</b><span>로그인하면 주문·지출·절약액을 함께 봅니다</span></div><button type="button" class="go" data-lauth="login">로그인</button>';
      return;
    }
    strip.className = "mystrip";
    strip.innerHTML = '<div class="m"><b>—</b><span>평균가 이하</span></div><div class="m"><b>—</b><span>이번 달 지출</span></div><div class="m"><b>—</b><span>누적 절약</span></div><a class="go" href="me/">내 것 열기</a>';
    Promise.all([C.me("/spend").catch(function () { return null; }), C.me("/summary").catch(function () { return null; })]).then(function (r) {
      var sp = r[0] || {}, sm = r[1] || {};
      var below = (R && R.stats && R.stats.myBelowAvg) || 0;
      var mo = (sp.orders && sp.orders.thisMonth && sp.orders.thisMonth.amount) || (sm.month && sm.month.orderSum) || 0;
      var save = (sp.savings && sp.savings.cumulative) || 0;
      strip.innerHTML = '<div class="m"><b>' + C.num(below) + '</b><span>평균가 이하</span></div>' +
        '<div class="m"><b>' + C.num(Math.round(mo / 10000)) + '</b><span>만원 · 이번 달</span></div>' +
        '<div class="m"><b>' + C.num(Math.round(save / 10000)) + '</b><span>만원 · 누적 절약</span></div>' +
        '<a class="go" href="me/">내 것 열기</a>';
    });
  }

  /* ---------------------------------------------------------------- 클릭 위임 */
  document.addEventListener("click", function (e) {
    var t = e.target.closest && e.target;
    if (t.closest("[data-empty-retry]")) { location.reload(); return; }
    var card = t.closest("[data-pid]");
    if (card && card.classList.contains("rn-card")) { openRenewal(card.getAttribute("data-pid"), card); return; }
    var rv = t.closest("[data-rival-pid]");
    if (rv) { openRival(rv.getAttribute("data-rival-pid"), rv.getAttribute("data-rival-id"), rv); return; }
    var rcard = t.closest("[data-review-key]");
    if (rcard) {
      var rec = ITEMS[rcard.getAttribute("data-review-key")];
      if (rec) (C.showItem || function (a, b, src) { C.openDrawer(C.itemDrawer(a, b), src); })(rec.item, rec.grp, rcard);
    }
  });

  /* ---------------------------------------------------------------- 시작 */
  clearBusy([]);
  Promise.all([
    fetch(C.url("data/renewal.json"), { cache: "no-cache" }).then(function (r) { if (!r.ok) throw new Error("renewal " + r.status); return r.json(); }),
    fetch(C.url("data/groups.json"), { cache: "no-cache" }).then(function (r) { return r.ok ? r.json() : { groups: [] }; }).catch(function () { return { groups: [] }; }),
    fetch(C.url("data/hotdeals/latest.json"), { cache: "no-cache" }).then(function (r) { return r.ok ? r.json() : null; }).catch(function () { return null; })
  ]).then(function (res) {
    R = res[0] || { products: [], stats: {}, rivalAlerts: [] };
    (R.products || []).forEach(function (e) { RMAP[e.id] = e; });
    (res[1].groups || []).forEach(function (g) { GROUPS[g.slug] = g; });
    paintKpis(R);
    paintAlerts(R);
    paintCompare(R);
    paintRivalAlerts(R);
    paintReviews(R);
    paintTop(res[1]);
    if (res[2]) paintDeals(res[2]);
    else { var dl = $("dealList"); if (dl) dl.innerHTML = '<div class="empty2"><h3>핫딜을 불러오지 못했습니다</h3></div>'; }
    clearBusy(["alertGrid", "compareGrid", "rivalAlertList", "reviewGrid", "topGrid", "dealList"]);
    C.onAuth(function (user) {
      paintMystrip(user);
      loadSpend(user);
    });
  }).catch(function (e) {
    clearBusy(["alertGrid", "compareGrid", "rivalAlertList", "reviewGrid", "topGrid", "dealList", "spendBox"]);
    var box = $("alertGrid");
    if (box) box.innerHTML = '<div class="empty2" style="grid-column:1/-1"><h3>데이터를 불러오지 못했습니다</h3><p>' + esc(e.message) + '</p><div class="empty-actions"><button type="button" class="btn btn-primary" data-empty-retry="1">다시 불러오기</button></div></div>';
    paintSpendPublic("데이터를 불러오지 못했습니다.");
    var dl = $("dealList"); if (dl) dl.innerHTML = "";
  });

  if (LC.paintIcons) LC.paintIcons(document);
  /* §32-3 스크림·§32-6 뼈대는 공용 SDK 가 맡는다 — 첫 화면 깜빡임 금지(§32.0-5). */
  whenMotion(function () { /* LDSMotion 준비 완료 */ });
})();
