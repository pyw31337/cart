/* 렛츠카트 내 것 — assets/me-page.js
   lets-account 로그인 뒤에서만 개인 데이터(주문·목표가·주기·지출)를 보여 준다.
   조회는 pages.dev 의 공개 경로(/tracker/api/me/*)로 가고, 서버가 Bearer 토큰을 lets-account 에서 검증한다.
   화면은 요약·목표가·재구매·주문 4개 하위 탭 — 메뉴는 5개 이하를 유지한다. */
(function () {
  "use strict";
  var C = window.Cart, LC = window.LC || {};
  var $ = function (id) { return document.getElementById(id); };
  var esc = C.esc;
  /* 상품명 표시 정제 — API·원본 데이터는 그대로 두고 화면에 그릴 때만 (assets/product-name.js) */
  var CN = window.CartName || { display: function (s) { return String(s == null ? "" : s); }, html: esc };
  var MEDIA = "https://letscart.pages.dev/media/";

  var MARKETS = {
    coupang: "쿠팡", kurly: "컬리", gmarket: "지마켓", naver: "네이버쇼핑", "11st": "11번가",
    aliexpress: "알리", lotteon: "롯데온", ohou: "오늘의집", temu: "테무", gsshop: "GS SHOP",
    ssg: "SSG", amazon: "아마존", auction: "옥션", wemakeprice: "위메프", tmon: "티몬",
    interpark: "인터파크", emart: "이마트몰", homeplus: "홈플러스", payco: "PAYCO", naverpay: "네이버페이",
    megamart: "메가마트", baemin: "배민", lottecinema: "롯데시네마", yanolja: "야놀자", yeogi: "여기어때",
    card: "카드", other: "기타",
  };
  function marketBadge(code, fallback) {
    var name = (fallback || MARKETS[code] || code || "기타");
    if (window.LCBrand && window.LCBrand.key(code)) return window.LCBrand.badge(code, { name: name, size: 15 });
    return '<span class="lc-brand"><span class="lc-brand__name">' + esc(name) + "</span></span>";
  }
  function img(key) {
    if (!key) return "";
    if (/^https?:/.test(key)) return key;
    return MEDIA + String(key).replace(/^\/+/, "");
  }
  /* 썸네일은 상품에 직접 붙은 사진(key)만 쓴다. 상품명 앞 토큰으로 캐시를 맞추면 설화수 자음/본윤처럼
     이름이 겹치는 다른 상품 사진이 붙는 오매칭이 생긴다. 사진이 없으면 틀린 사진 대신 아이콘. */
  function thumb(key) {
    var inner = key ? '<img src="' + esc(img(key)) + '" alt="" loading="lazy" decoding="async" data-lds-blur>' : (LC.icon ? LC.icon("box", "icon-sm") : "");


    return '<span class="thumb">' + inner + "</span>";
  }
  function primeThumbs() { /* 이름 기반 썸네일 매칭 중단 */ }
  function buy(name, url) { return C.buyLink ? C.buyLink(name, url, "buy-link") : ""; }
  /* 가격 옆에는 확인한 날을 적는다 — 몇 주 전 값을 '현재'로 읽지 않게 */
  function lowLabel(iso) {
    var m = /^\d{4}-(\d{2})-(\d{2})/.exec(String(iso || ""));
    return "현재 최저가" + (m ? " · " + (+m[1]) + "." + (+m[2]) + " 확인" : "");
  }
  function dday(n) {
    if (n === null || n === undefined) return "주기 모름";
    if (n < 0) return Math.abs(n) + "일 지남";
    if (n === 0) return "오늘";
    return n + "일 뒤";
  }

  var S = { pane: "summary", summary: null, watch: null, rebuy: null, orders: null, ledger: null };

  /* ---------------------------------------------------------------- 게이트 */
  C.onAuth(function (user) {
    var gate = $("gate"), body = $("body"), who = $("who");
    if (!user) {
      gate.hidden = false;
      body.hidden = true;
      if (who) who.textContent = "";
      return;
    }
    gate.hidden = true;
    body.hidden = false;
    if (who) who.textContent = (user.name || user.email || "") + " · 통합 로그인";
    load("summary");
    initPush();
    if (location.hash === "#watch") openPane("watch");   // 알림을 눌러 들어온 경우
  });
  window.addEventListener("hashchange", function () { if (location.hash === "#watch" && !$("body").hidden) openPane("watch"); });
  function openPane(name) {
    var b = document.querySelector('#subnav [data-pane="' + name + '"]');
    if (b) b.click();
  }

  /* ---------------------------------------------------------------- 이 기기로 알림 받기 (웹 푸시) */
  var PUSH = { key: null, on: false, busy: false, bound: false };
  function b64ToU8(base64) {
    var s = (base64 + "=".repeat((4 - (base64.length % 4)) % 4)).replace(/-/g, "+").replace(/_/g, "/");
    var raw = atob(s), arr = new Uint8Array(raw.length);
    for (var i = 0; i < raw.length; i++) arr[i] = raw.charCodeAt(i);
    return arr;
  }
  function isIOS() { return /iPhone|iPad|iPod/.test(navigator.userAgent); }
  function paintPush(msg) {
    var t = $("pushText"), b = $("pushBtn");
    if (!t || !b) return;
    b.textContent = PUSH.busy ? "처리 중" : PUSH.on ? "알림 끄기" : "알림 켜기";
    b.className = "btn " + (PUSH.on ? "btn-ghost" : "btn-dark");
    b.disabled = PUSH.busy || !PUSH.key;
    t.textContent = msg || (PUSH.on ? "이 기기로 알림을 받고 있습니다." : "목표가 도달·재입고·동종 타사 할인을 하루 한 번 알려 드립니다.");
  }
  function registerPush(sub) {
    return C.me("/push", {}, { method: "POST", body: {
      subscription: sub.toJSON(),
      device: /Android/i.test(navigator.userAgent) ? "안드로이드 폰" : isIOS() ? "아이폰" : "PC",
    } });
  }
  function currentSub() {
    return navigator.serviceWorker.getRegistration("../").then(function (reg) {
      return reg && reg.pushManager ? reg.pushManager.getSubscription() : null;
    });
  }
  function initPush() {
    var row = $("pushRow");
    if (!row || PUSH.bound) return;
    PUSH.bound = true;
    row.hidden = false;
    if (!("serviceWorker" in navigator) || !("PushManager" in window) || !("Notification" in window)) {
      paintPush(isIOS() ? "아이폰은 공유 → 홈 화면에 추가한 뒤, 그 아이콘으로 열어야 알림을 켤 수 있습니다." : "이 브라우저는 알림을 지원하지 않습니다.");
      return;
    }
    $("pushBtn").addEventListener("click", function () { if (!PUSH.busy) (PUSH.on ? pushOff : pushOn)(); });
    Promise.all([C.me("/push"), currentSub()]).then(function (r) {
      PUSH.key = r[0].enabled ? r[0].publicKey : null;
      PUSH.on = !!r[1];
      paintPush(PUSH.key ? "" : "알림 서버 설정이 아직 끝나지 않았습니다.");
      // 브라우저에는 구독이 있는데 서버 기록이 없으면 다시 등록한다(켜진 것처럼만 보이는 일 방지)
      if (PUSH.key && r[1] && !r[0].count) return registerPush(r[1]);
    }).catch(function () { PUSH.key = null; paintPush("알림 상태를 확인하지 못했습니다. 잠시 뒤 다시 열어 주세요."); });
  }
  function pushOn() {
    // 권한 요청은 누른 직후에 불러야 한다(사파리는 비동기 뒤에 부르면 막는다)
    Promise.resolve(Notification.requestPermission()).then(function (p) {
      if (p !== "granted") { paintPush("알림이 차단돼 있습니다. 브라우저의 사이트 설정에서 알림을 허용해 주세요."); return; }
      PUSH.busy = true; paintPush();
      return navigator.serviceWorker.register("../sw.js").then(function () { return navigator.serviceWorker.getRegistration("../"); })
        .then(function (reg) { return waitActive(reg); })
        .then(function (reg) {
          return reg.pushManager.getSubscription().then(function (sub) {
            return sub || reg.pushManager.subscribe({ userVisibleOnly: true, applicationServerKey: b64ToU8(PUSH.key) });
          });
        })
        .then(registerPush)
        .then(function () { PUSH.busy = false; PUSH.on = true; paintPush(); });
    }).catch(function (e) { PUSH.busy = false; paintPush("알림을 켜지 못했습니다. (" + (e && e.message || "브라우저 거부") + ")"); });
  }
  function waitActive(reg) {
    if (reg.active) return reg;
    return new Promise(function (ok, no) {
      var w = reg.installing || reg.waiting;
      if (!w) { no(new Error("서비스워커 없음")); return; }
      w.addEventListener("statechange", function () {
        if (w.state === "activated") ok(reg);
        if (w.state === "redundant") no(new Error("서비스워커 설치 실패"));
      });
    });
  }
  function pushOff() {
    PUSH.busy = true; paintPush();
    currentSub().then(function (sub) {
      if (!sub) return null;
      return C.me("/push", {}, { method: "DELETE", body: { endpoint: sub.endpoint } }).then(function () { return sub.unsubscribe(); });
    }).then(function () { PUSH.busy = false; PUSH.on = false; paintPush(); })
      .catch(function (e) { PUSH.busy = false; paintPush("알림을 끄지 못했습니다. (" + (e && e.message || "오류") + ")"); });
  }

  /* ---------------------------------------------------------------- 탭 */
  $("subnav").addEventListener("click", function (e) {
    var b = e.target.closest && e.target.closest("[data-pane]");
    if (!b) return;
    S.pane = b.getAttribute("data-pane");
    document.querySelectorAll("#subnav button").forEach(function (x) {
      x.setAttribute("aria-selected", x === b ? "true" : "false");
    });
    ["summary", "watch", "rebuy", "orders", "ledger"].forEach(function (p) {
      $("pane-" + p).hidden = p !== S.pane;
    });
    load(S.pane);
  });

  function load(pane) {
    if (pane === "summary") {
      if (S.summary) return;
      $("kpis").innerHTML = skeletonStats();
      /* 목표가 이하는 추적 목록에서 센다(요약의 due 는 주기 기준 8건만 온다) */
      Promise.all([C.me("/summary"), C.me("/watch").catch(function () { return null; }), C.me("/spend").catch(function () { return null; })]).then(function (r) {
        S.summary = r[0];
        if (r[1]) S.watch = r[1];
        paintSummary(r[0], r[1]);
        paintSpend(r[2]);
      }).catch(fail);
    }
    if (pane === "watch") {
      if (S.watchPainted) return;
      $("watchList").innerHTML = skelRows(3);
      C.me("/watch").then(function (d) { S.watch = d; S.watchPainted = true; paintWatch(d); }).catch(fail);
    }
    if (pane === "rebuy") {
      if (S.rebuy) return;
      $("rebuyBody").innerHTML = skelRows(3);
      C.me("/rebuy").then(function (d) { S.rebuy = d; paintRebuy(d); }).catch(fail);
    }
    if (pane === "orders") {
      if (S.orders) return;
      $("orderList").innerHTML = skelRows(4);
      C.me("/orders", { limit: 30 }).then(function (d) { S.orders = d; paintOrders(d); }).catch(fail);
    }
    if (pane === "ledger") {
      if (S.ledger) return;
      $("ledgerList").innerHTML = skelRows(4);
      C.me("/ledger", { limit: 50 }).then(function (d) { S.ledger = d; paintLedger(d); }).catch(fail);
    }
  }
  function fail(e) {
    var msg = e && e.message === "login_required"
      ? "로그인이 만료되었습니다. 다시 로그인해 주세요."
      : "개인 데이터를 불러오지 못했습니다. " + (e && e.message ? "(" + e.message + ")" : "");
    ["kpis", "watchList", "rebuyBody", "orderList", "ledgerList", "spendPanel"].forEach(function (id) {
      var el = $(id);
      if (el && !el.querySelector(".item") && !el.querySelector(".statrow")) el.innerHTML = '<div class="empty2">' + esc(msg) + "</div>";
    });
    var who = $("who");
    if (who && /403/.test(String(e && e.message))) who.textContent = "이 계정에는 렛츠카트 개인 데이터가 없습니다";
  }
  function skeletonStats() {
    var one = '<div class="s"><div class="skel lds-skeleton" style="height:11px;width:60%"></div><div class="skel lds-skeleton" style="height:20px;width:44%;margin-top:8px"></div></div>';
    return one + one + one + one;
  }
  function skelRows(n) {
    var row = '<div class="item"><span class="thumb skel lds-skeleton" style="border:0"></span><span class="body"><span class="skel lds-skeleton" style="display:block;height:13px;width:72%"></span><span class="skel lds-skeleton" style="display:block;height:11px;width:36%;margin-top:8px"></span></span></div>';
    var out = "";
    for (var i = 0; i < n; i++) out += row;
    return out;
  }

  /* ---------------------------------------------------------------- 요약 */
  function paintSummary(d, w) {
    var t = d.totals || {}, mo = d.month || {};
    var hit = w && w.counts ? (w.counts.below || 0)
      : (d.due || []).filter(function (x) { return x.low_price_krw && x.target_price_krw && x.low_price_krw <= x.target_price_krw; }).length;
    var cells = [
      { k: "목표가 이하", v: hit, u: "개", m: "지금 사도 되는 것" },
      { k: "2주 내 주기", v: t.dueSoon || 0, u: "개", m: "다음 예상일 기준" },
      { k: "이번 달 지출", v: Math.round((mo.orderSum || 0) / 10000), u: "만원", m: (mo.orders || 0) + "건 주문" },
      { k: "싸게 사면 아끼는 돈", v: Math.round((t.savingPotential || 0) / 10000), u: "만원", m: "내 평균 − 현재 최저가" },
    ];
    $("kpis").innerHTML = cells.map(function (c) {
      return '<div class="s"><div class="k">' + esc(c.k) + '</div><div class="v">' + C.num(c.v) + "<small>" + esc(c.u) + "</small></div>" +
        '<div class="m">' + esc(c.m) + "</div></div>";
    }).join("");

    var due = d.due || [];
    $("dueList").innerHTML = due.length ? due.map(function (r) {
      var n = r.days_left;
      var state = n === null ? "mute" : n <= 0 ? "due" : n <= 14 ? "due" : "mute";
      var label = n === null ? "주기 모름" : n <= 0 ? (n === 0 ? "오늘" : Math.abs(n) + "일 지남") : "D-" + n;
      return '<div class="item">' + thumb(r.media, [r.label]) + '<span class="body"><span class="t">' + esc(r.label) + "</span>" +
        '<span class="meta"><span class="badge-state ' + state + '">' + esc(label) + "</span>" +
        "<span>주기 " + (r.avg_cycle_days ? r.avg_cycle_days + "일" : "—") + "</span>" +
        "<span>내 평균가 " + C.won(r.avg_price_krw) + "</span></span>" + buy(r.label, r.url || r.buy_url) + "</span>" +
        '<span class="price"><span>' + (r.low_price_krw ? lowLabel(r.price_date) : "내 평균가") + '</span><b>' + C.won(r.low_price_krw || r.avg_price_krw) + "</b><span>" +
        (r.target_price_krw ? "목표가 " + C.won(r.target_price_krw) : (r.saving > 0 ? "절약액 " + C.won(r.saving) : "")) + "</span></span></div>";
    }).join("") : '<div class="empty2">2주 안에 살 것이 없습니다.</div>';

    var sav = d.savings || [];
    $("saveList").innerHTML = sav.length ? sav.map(function (r) {
      return '<div class="item">' + thumb(r.media, [r.label]) + '<span class="body"><span class="t">' + esc(r.label) + "</span>" +
        '<span class="meta"><span>내 평균가 ' + C.won(r.avg_price_krw) + "</span></span>" + buy(r.label, r.url || r.buy_url) + "</span>" +
        '<span class="price"><span>' + lowLabel(r.price_date) + '</span><b>' + C.won(r.low_price_krw) + '</b><span class="saving">절약액 ' + C.won(r.saving) + " · " + (r.saving_pct || 0) + "% 아낌</span></span></div>";
    }).join("") : '<div class="empty2">지금 더 싸게 살 수 있는 상품이 없습니다.</div>';

    primeThumbs($("dueList")); primeThumbs($("saveList"));
    var col = d.collection || [];
    var okCount = col.filter(function (c) { return c.status === "ok" || c.last_ok; }).length;
    var infoEl = $("collectInfo");
    if (infoEl) {
      infoEl.setAttribute("data-info",
        "마켓 " + col.length + "곳 중 " + okCount + "곳이 최근 수집에 성공했습니다. " +
        (col.length ? col.map(function (c) { return (c.name || c.market_code) + " " + (c.last_run || c.last_success || "—"); }).slice(0, 6).join(" · ") : "수집 기록이 없습니다."));
    }
  }

  /* ---------------------------------------------------------------- 쇼핑 지출 분석 (2026-12-20) */
  function mBarRow(label, amount, share) {
    return '<div class="rn-bar-row"><span class="lbl">' + esc(label) + '</span>' +
      '<span class="rn-track" aria-hidden="true"><i style="width:' + Math.max(2, Math.min(100, Math.round(share || 0))) + '%"></i></span>' +
      '<span class="val">' + C.won(amount) + '<small>' + (share != null ? share + '%' : '&nbsp;') + '</small></span></div>';
  }
  function mMonths(months) {
    var list = (months || []).slice(-12);
    if (!list.length) return '<p class="rn-note">표시할 월별 지출이 없습니다.</p>';
    var max = Math.max.apply(null, list.map(function (m) { return Number(m.amount) || 0; })) || 1;
    return '<div class="rn-months" role="list" aria-label="월별 지출">' + list.map(function (m, i) {
      var v = Number(m.amount) || 0, h = Math.max(3, Math.round(v / max * 100));
      var mm = String(m.month || '').slice(5).replace(/^0/, '') + '월';
      var showLbl = i === 0 || i === list.length - 1 || i % 3 === 2;
      return '<span class="m" role="listitem" aria-label="' + esc(m.month) + ' ' + C.won(v) + '"><b>' + (showLbl ? C.num(Math.round(v / 10000)) : '&nbsp;') + '</b>' +
        '<i style="height:' + h + '%"></i><em>' + (showLbl ? esc(mm) : '&nbsp;') + '</em></span>';
    }).join('') + '</div>';
  }
  function paintSpend(d) {
    var box = $("spendPanel");
    if (!box) return;
    if (!d) { box.innerHTML = '<div class="empty2">지출 분석을 불러오지 못했습니다.</div>'; box.removeAttribute("aria-busy"); return; }
    var o = d.orders || {}, rp = d.repeat || {}, sv = d.savings || {}, lg = d.ledger || {};
    var months = o.months || [];
    var nz = months.filter(function (m) { return m.amount > 0; });
    var avg = nz.length ? Math.round(nz.reduce(function (s, m) { return s + m.amount; }, 0) / nz.length) : 0;
    box.innerHTML = '<div class="statrow">' +
      '<div class="s"><div class="k">이번 달 주문 결제</div><div class="v">' + C.won((o.thisMonth || {}).amount || 0) + '</div><div class="m">' + C.num((o.thisMonth || {}).orders || 0) + '건</div></div>' +
      '<div class="s"><div class="k">월평균 (최근 18개월)</div><div class="v">' + C.won(avg) + '</div><div class="m">기록 있는 ' + nz.length + '개월</div></div>' +
      '<div class="s"><div class="k">반복구매 비중</div><div class="v">' + (rp.sharePct || 0) + '<small>%</small></div><div class="m">' + C.won(rp.amount || 0) + ' · ' + C.num(rp.products || 0) + '종</div></div>' +
      '<div class="s"><div class="k">누적 절약액</div><div class="v">' + C.won(sv.cumulative || 0) + '</div><div class="m">현재 절약 잔여 ' + C.won(sv.potential || 0) + '</div></div>' +
      '</div>' +
      '<div class="rn-cols" style="margin-top:var(--s3)">' +
      '<div class="rn-panel"><h4>월별 주문 결제 (최근 12개월)</h4>' + mMonths(months) + '</div>' +
      '<div class="rn-panel"><h4>마켓별 지출</h4>' + (o.markets || []).slice(0, 6).map(function (m) { return mBarRow(m.name, m.amount, m.sharePct); }).join('') + '</div>' +
      '<div class="rn-panel"><h4>카테고리별 지출</h4>' + (o.categories || []).slice(0, 6).map(function (c) { return mBarRow(c.category, c.amount, c.sharePct); }).join('') + '</div>' +
      '</div>' +
      '<p class="rn-note">주문 원장 ' + C.num(o.count || 0) + '건 · ' + C.won(o.amount || 0) + ' (' + esc(o.first || '—') + ' ~ ' + esc(o.last || '—') + ') · 가계부 쇼핑 지출 ' + C.num(lg.rows || 0) + '건 · ' + C.won(lg.amount || 0) + ' (기준 ' + esc(lg.last || '—') + ')</p>';
    var info = $("spendInfo");
    if (info) info.setAttribute("data-info", "주문 원장(13개 마켓 실제 결제)과 가계부 온라인 쇼핑 지출을 합쳐 봅니다. 반복구매 비중은 2회 이상 구매한 생필품의 주문 라인 결제액 비율, 누적 절약액은 평균가보다 싸게 산 금액의 합입니다.");
    box.removeAttribute("aria-busy");
  }

  /* ---------------------------------------------------------------- 목표가 */
  function paintWatch(d) {
    var list = (d.watches || []).filter(function (w) { return w.status !== "deleted"; });
    var counts = d.counts || {};
    $("watchChips").innerHTML =
      '<button type="button" class="chip2" data-f="all" aria-pressed="true">전체</button>' +
      '<button type="button" class="chip2" data-f="below" aria-pressed="false">목표가 이하</button>' +
      '<button type="button" class="chip2" data-f="paused" aria-pressed="false">일시중지</button>';
    function render(filter) {
      var rows = list.filter(function (w) {
        if (filter === "below") return w.belowTarget;
        if (filter === "paused") return w.status === "paused";
        return true;
      });
      $("watchList").innerHTML = rows.length ? rows.map(function (w) {
        var p = w.latest ? w.latest.price : null;
        var st = C.priceStats ? C.priceStats(w.history || w.spark || []) : { daily: [] };
        var daily = (st.daily || []).map(function (x) { return [x.d, x.p]; });
        var state = w.status === "paused" ? '<span class="badge-state mute">일시중지</span>'
          : w.belowTarget ? '<span class="badge-state hit">목표가 이하</span>'
          : w.target ? '<span class="badge-state mute">추적 중</span>' : '<span class="badge-state mute">가격만</span>';
        return '<div class="item">' + thumb(w.img) +
          '<span class="body"><span class="t">' + CN.html(w.name) + "</span>" +
          '<span class="meta">' + state +
          (w.marketName ? "<span>" + esc(w.marketName) + "</span>" : "") +
          (w.target ? "<span>목표가 " + C.won(w.target) + "</span>" : "") +
          (w.latest && w.latest.observedAt ? "<span>현재가 기준일 " + esc(w.latest.observedAt) + "</span>" : "") +
          "</span>" +
          (daily.length > 1 ? '<span class="watch-graph">' + C.spark(daily, { height: 40 }) + "</span>" : "") +
          '<span class="watch-stats">' +
          (st.low != null ? "<span>역대 최저가 <b>" + C.won(st.low) + "</b> · " + esc(st.lowDate) + "</span>" : "") +
          (st.average != null ? "<span>평균가 <b>" + C.won(st.average) + "</b></span>" : "") +
          (p != null && st.average != null ? "<span>평균 대비 절약액 <b>" + (st.average - p > 0 ? C.won(st.average - p) + " 아낌" : st.average - p < 0 ? C.won(p - st.average) + " 비쌈" : "평균과 같음") + "</b></span>" : "") +
          "</span>" + buy(CN.display(w.name), w.url) + "</span>" +
          '<span class="price"><span>현재가</span><b>' + (p == null ? "가격 없음" : C.won(p)) + "</b>" +
          (w.deltaPct != null ? '<span class="' + (w.deltaPct > 0 ? "off-pct" : "") + '">' + (w.deltaPct > 0 ? "+" : "") + w.deltaPct + "% · 목표가 대비</span>" : "") +
          "</span></div>";
      }).join("") : '<div class="empty2">조건에 맞는 추적이 없습니다.</div>';
      primeThumbs($("watchList"));
      if (LC.paintIcons) LC.paintIcons(document);
    }
    render("all");
    $("watchChips").addEventListener("click", function (e) {
      var b = e.target.closest && e.target.closest("[data-f]");
      if (!b) return;
      $("watchChips").querySelectorAll(".chip2").forEach(function (x) { x.setAttribute("aria-pressed", "false"); });
      b.setAttribute("aria-pressed", "true");
      render(b.getAttribute("data-f"));
    });
    var sub = $("watchSub");
    if (sub) sub.textContent = "추적 " + (counts.active || 0) + "개 · 목표가 이하 " + (counts.below || 0) + "개";
  }

  /* ---------------------------------------------------------------- 재구매 */
  function paintRebuy(d) {
    function rows(list, kind) {
      return (list || []).map(function (r) {
        var label = kind === "due" ? dday(r.daysLeft) : "절약액 " + C.won(r.saving);
        var cls = kind === "due" ? (r.daysLeft !== null && r.daysLeft <= 14 ? "due" : "mute") : "hit";
        /* 가격 칸은 '지금 최저가'를 앞에, 내 평균을 뒤에 — 절감액이 두 값의 차이라는 것이 그대로 보이게 */
        var price = r.now
          ? "<span>" + lowLabel(r.nowDate) + "</span><b>" + C.won(r.now) + "</b><span>내 평균가 " + C.won(r.avg) + "</span>"
          : '<b>' + C.won(r.avg) + "</b><span>평균 구매가</span>";
        return '<div class="item">' + thumb(r.media, [r.label]) +
          '<span class="body"><span class="t">' + CN.html(r.label) + "</span>" +
          '<span class="meta"><span class="badge-state ' + cls + '">' + esc(label) + "</span>" +
          "<span>주기 " + (r.cycle ? r.cycle + "일" : "—") + "</span>" +
          "<span>구매 " + (r.buys || 0) + "회</span></span>" + buy(CN.display(r.label), r.url || r.buy_url) + "</span>" +
          '<span class="price">' + price + "</span></div>";
      }).join("");
    }
    if (LC.paintIcons) LC.paintIcons(document);
    var swHtml = "";
    try {
      var swMap = JSON.parse(localStorage.getItem("letscart_switch_list_v1") || "{}") || {};
      var swList = Object.keys(swMap).map(function (k) { return swMap[k]; }).filter(Boolean);
      if (swList.length) {
        swHtml =
          '<div class="sec-head" style="margin-top:0"><h2>갈아타기 목록</h2><span class="tagline">' + swList.length + '종 · 홈 동종 비교에서 담음</span></div>' +
          '<div class="list">' + swList.map(function (s) {
            return '<div class="item"><span class="body"><span class="t">' + CN.html(s.rivalName || s.name) + '</span>' +
              '<span class="meta"><span class="badge-state hit">1회 ' + C.won(s.perBuy || 0) + ' 절약 (' + (s.savePct || 0) + '%↓)</span>' +
              '<span>기존: ' + CN.html(s.name || "") + '</span>' +
              (s.unitPrice ? '<span>' + esc(s.unitLabel || "") + ' ' + C.won(s.unitPrice) + '</span>' : '') + '</span>' +
              (s.url ? '<div style="margin-top:6px"><a class="btn btn-ghost" style="height:28px;font-size:11px" href="' + esc(s.url) + '" target="_blank" rel="noopener">대체 상품 보러 가기</a></div>' : '') +
              '</span><span class="price"><b>' + (s.yearly ? '연 ' + C.won(s.yearly) : '1회 ' + C.won(s.perBuy || 0)) + '</b><span>예상 절약</span></span></div>';
          }).join("") + '</div>';
      }
    } catch (e) {}
    $("rebuyBody").innerHTML =
      swHtml +
      '<div class="sec-head"' + (swHtml ? '' : ' style="margin-top:0"') + '><h2>주기 도래</h2><span class="tagline">' + (d.due || 0) + "개</span></div>" +
      '<div class="list">' + (rows(d.byDue, "due") || '<div class="empty2">해당 없음</div>') + "</div>" +
      '<div class="sec-head"><h2>지금 더 싸게 살 수 있는 곳</h2><span class="tagline">' +
        (d.potential ? C.won(d.potential) + " · " : "") + "내 평균 − 현재 최저가</span></div>" +
      '<div class="list">' + (rows(d.bySaving, "save") || '<div class="empty2">해당 없음</div>') + "</div>";
    if (LC.paintIcons) LC.paintIcons(document);
    primeThumbs($("rebuyBody"));
  }

  /* ---------------------------------------------------------------- 주문 */
  function paintOrders(d) {
    var rows = d.orders || [];
    $("orderSub").textContent = "최근 " + C.num(rows.length) + "건 · 전체 " + C.num(d.total || rows.length) + "건";
    $("orderList").innerHTML = rows.length ? rows.map(function (o) {
      var st = String(o.status || "");
      var cls = /취소|반품|환불/.test(st) ? "mute" : /배송/.test(st) ? "due" : /paid|결제|주문/.test(st) ? "hit" : "mute";
      var it0 = (o.items && o.items[0]) || {};
      var oNames = (o.items || []).map(function (i) { return i.name; });
      return '<div class="item" data-order="' + esc(o.id) + '">' +
        thumb(it0.product && it0.product.media, oNames) + '<span class="body">' +
        '<span class="t">' + CN.html((o.items && o.items[0] && o.items[0].name) || (o.no || "주문")) +
        (o.lineCount > 1 ? ' <span class="tagline">외 ' + (o.lineCount - 1) + "건</span>" : "") + "</span>" +
        '<span class="meta">' + marketBadge(o.market) + '<span class="badge-state ' + cls + '">' + esc(st || "—") + "</span>" +
        "<span>" + esc(o.date || "") + "</span>" + (o.detail ? "<span>" + esc(String(o.detail).slice(0, 24)) + "</span>" : "") +
        "</span></span>" +
        '<span class="price"><b>' + C.won(o.total) + "</b></span></div>";
    }).join("") : '<div class="empty2">주문이 없습니다.</div>';
    primeThumbs($("orderList"));
    $("orderList").addEventListener("click", function (e) {
      var row = e.target.closest && e.target.closest("[data-order]");
      if (!row) return;
      var o = rows.filter(function (x) { return x.id === row.getAttribute("data-order"); })[0];
      if (!o) return;
      C.openDrawer(
        '<div class="draw-head"><h2>주문</h2><button type="button" class="draw-close" data-draw-close aria-label="닫기">' +
        (LC.icon ? LC.icon("close", "icon-sm") : "×") + "</button></div>" +
        '<div class="draw-sec" style="margin-top:14px"><h3>주문 정보</h3>' +
        '<div class="kv"><span>마켓</span><b>' + esc(MARKETS[o.market] || o.market) + "</b></div>" +
        '<div class="kv"><span>주문일</span><b>' + esc(o.date || "—") + "</b></div>" +
        '<div class="kv"><span>상태</span><b>' + esc(o.status || "—") + "</b></div>" +
        (o.no ? '<div class="kv"><span>주문번호</span><b>' + esc(o.no) + "</b></div>" : "") +
        '<div class="kv"><span>결제</span><b>' + C.won(o.total) + "</b></div></div>" +
        '<div class="draw-sec"><h3>상품 ' + (o.items || []).length + "개</h3>" +
        (o.items || []).map(function (i) {
          return '<div class="kv" style="align-items:flex-start"><span style="flex:1 1 auto;min-width:0;color:var(--c-text);font-weight:650">' +
            CN.html(i.name) + (i.option ? '<br><span class="tagline">' + esc(i.option) + "</span>" : "") + "</span>" +
            "<b>" + (i.qty > 1 ? i.qty + " × " : "") + C.won(i.paid) + "</b></div>";
        }).join("") + "</div>" +
        (o.ledger && o.ledger.length ? '<div class="draw-sec"><h3>가계부 대조</h3>' + o.ledger.map(function (l) {
          return '<div class="kv"><span>' + esc(l.date) + " · " + esc(l.item || "가계부") + "</span><b>" + C.won(l.amount) + "</b></div>";
        }).join("") + "</div>" : "")
      );
    });
    if (LC.paintIcons) LC.paintIcons(document);
  }


  /* ---------------------------------------------------------------- 원장 */
  function paintLedger(d) {
    var rows = d.rows || [];
    $("ledgerSub").textContent = C.num(d.total || rows.length) + "건 · " + C.won(d.sum);
    $("ledgerChips").innerHTML =
      '<button type="button" class="chip2" data-f="all" aria-pressed="true">전체</button>' +
      '<button type="button" class="chip2" data-f="matched" aria-pressed="false">주문 대조됨</button>' +
      '<button type="button" class="chip2" data-f="unmatched" aria-pressed="false">미대조</button>';
    function render(f) {
      var list = rows.filter(function (r) {
        if (f === "matched") return !!r.order;
        if (f === "unmatched") return !r.order;
        return true;
      });
      $("ledgerList").innerHTML = list.length ? list.map(function (r) {
        return '<div class="item">' + thumb(null, r.item ? [r.item] : []) + '<span class="body"><span class="t">' + esc(r.item || "(항목 없음)") + "</span>" +
          '<span class="meta">' + marketBadge(r.market) + "<span>" + esc(r.date || "") + "</span>" +
          (r.order ? '<span class="badge-state hit">대조됨</span>' : '<span class="badge-state mute">미대조</span>') +
          (r.payment ? "<span>" + esc(String(r.payment).slice(0, 14)) + "</span>" : "") +
          "</span></span>" +
          '<span class="price"><b>' + C.won(r.amount) + "</b></span></div>";
      }).join("") : '<div class="empty2">조건에 맞는 지출이 없습니다.</div>';
      primeThumbs($("ledgerList"));
    }
    render("all");
    $("ledgerChips").addEventListener("click", function (e) {
      var b = e.target.closest && e.target.closest("[data-f]");
      if (!b) return;
      $("ledgerChips").querySelectorAll(".chip2").forEach(function (x) { x.setAttribute("aria-pressed", "false"); });
      b.setAttribute("aria-pressed", "true");
      render(b.getAttribute("data-f"));
    });
  }

  if (LC.paintIcons) LC.paintIcons(document);
})();
