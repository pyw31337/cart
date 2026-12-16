/* 렛츠카트 개인 허브 — hub/hub.js (Phase 4 · 2026-11-30)
   6탭(오늘·추적·찾기·인기·원장·인사이트) · 전역 검색(⌘K) · 상품 드로어.
   OS 기본 UI(select·alert·confirm·prompt)는 쓰지 않는다 — LC.sheet/LC.toast/커스텀 칩만 쓴다. */
(function () {
  "use strict";

  var LC = window.LC;
  var THUMBS = window.LCThumbs || null;
  var LCV = window.LetsCartRivals || null;
  var CORE = window.LetsCartCore || window.LetsBuy || null;
  var INS = window.LetsCartInsights || window.LetsBuyInsights || null;
  var ACT = window.LetsCartAction || null;

  var API = "/api/private/";
  var MEDIA = "/media/";
  var TODAY = LC.today();
  var $ = function (id) { return document.getElementById(id); };

  var state = {
    view: "today",
    summary: null,
    rebuy: null,
    watches: null,
    recentOrders: null,
    month: null,
    compare: null,
    rivals: null,
    find: { mode: "q", rows: [], q: "", loading: false, err: null, probe: null },
    orders: { rows: [], total: 0, q: "", market: "", match: "all", months: "", limit: 20, offset: 0, loading: false, open: {} },
    books: { rows: [], total: 0, sum: 0, q: "", market: "", match: "all", limit: 30, offset: 0, loading: false, open: {} },
    ledgerSub: "orders",
    booted: { watch: false, ledger: false, books: false, receipts: false, insight: false },
    offline: false,
    drawer: null
  };

  var MARKET_FALLBACK = {
    coupang: "쿠팡", kurly: "컬리", gmarket: "지마켓", naver: "네이버쇼핑", "11st": "11번가",
    aliexpress: "알리익스프레스", lotteon: "롯데온", ohou: "오늘의집", temu: "테무", gsshop: "GS SHOP",
    ssg: "SSG닷컴", amazon: "아마존", malltail: "몰테일", auction: "옥션", wemakeprice: "위메프",
    tmon: "티몬", interpark: "인터파크", emart: "이마트몰", homeplus: "홈플러스", lotte_hs: "롯데홈쇼핑",
    payco: "PAYCO", naverpay: "네이버페이", naverstore: "네이버스토어", megamart: "메가마트",
    baemin: "배달의민족", lottecinema: "롯데시네마", yanolja: "야놀자", camfit: "캠핏",
    catchtable: "캐치테이블", yeogi: "여기어때", hotels: "호텔스닷컴", agoda: "아고다", klook: "클룩",
    card: "카드 결제", other: "기타"
  };
  function marketName(code) {
    var ms = (state.summary && state.summary.markets) || [];
    for (var i = 0; i < ms.length; i++) if (ms[i].code === code) return ms[i].name;
    return MARKET_FALLBACK[code] || code || "–";
  }
  /* 마켓 이름 옆에 심볼 (LDS v5 §8). 공룡 이름만 있으면 어느 마켓인지 한눈에 안 들어온다. */
  function mkBadge(code, name) {
    var label = name || marketName(code);
    if (window.LCBrand && LCBrand.key(code)) return LCBrand.badge(code, { name: label, size: 16 });
    return LC.text(label);
  }
  function marketColor(code) {
    var ms = (state.summary && state.summary.markets) || [];
    for (var i = 0; i < ms.length; i++) if (ms[i].code === code) return ms[i].color;
    return "#8b95a1";
  }

  /* ------------------------------------------------------------------ api */
  function api(name, params, opts) {
    var u = new URL(API + name, location.origin);
    Object.keys(params || {}).forEach(function (k) {
      var v = params[k];
      if (v !== "" && v !== null && v !== undefined) u.searchParams.set(k, v);
    });
    var o = opts || {};
    return fetch(u.toString(), {
      method: o.method || "GET",
      credentials: "include",
      headers: o.body ? { "Content-Type": "application/json", Accept: "application/json" } : { Accept: "application/json" },
      body: o.body ? JSON.stringify(o.body) : undefined
    }).then(function (r) {
      if (r.headers.get("X-LC-Offline") === "1") showOffline(true);
      return r.json().catch(function () { return null; }).then(function (d) {
        if (!r.ok || !d || d.ok === false) {
          var msg = (d && d.error) || ("HTTP " + r.status);
          throw new Error(msg);
        }
        return d;
      });
    }, function (e) {
      showOffline(true);
      throw e;
    });
  }
  function showOffline(on) {
    state.offline = !!on;
    var bar = $("offlineBar");
    if (bar) bar.hidden = !on;
  }
  function media(key) {
    if (!key) return "";
    if (/^https?:/.test(key)) return key;
    return MEDIA + String(key).replace(/^\/+/, "");
  }
  function cleanName(item) {
    var n = String(item.name || item.title || "");
    if (!n || n === item.watchId || /^[a-z0-9_]+-\d+$/i.test(n) || /^[a-z]+\s\d{8,}$/i.test(n)) {
      var mk = item.marketName || (item.market ? marketName(item.market) : "");
      return (mk ? mk + " 상품" : "이름 미확인 상품");
    }
    return n;
  }
  function thumb(item) {
    if (item.img) return '<img alt="" loading="lazy" src="' + LC.esc(media(item.img)) + '">';
    if (item.image) return '<img alt="" loading="lazy" src="' + LC.esc(item.image) + '">';
    if (item.media) return '<img alt="" loading="lazy" src="' + LC.esc(media(item.media)) + '">';
    return LC.icon("box", "icon-sm");
  }
  function paint() {
    if (LC.paintIcons) LC.paintIcons(document);
    if (LC.tips) LC.tips();
  }
  function skeleton(n) {
    var out = "";
    for (var i = 0; i < n; i++) out += '<div class="sk sk-row"></div>';
    return out;
  }
  function notice(msg, sub) {
    return '<div class="empty"><h3>' + LC.esc(msg) + "</h3>" + (sub ? "<p>" + LC.esc(sub) + "</p>" : "") + "</div>";
  }

  /* ------------------------------------------------------------------ nav */
  var VIEWS = ["today", "watch", "find", "hotdeal", "trending", "ledger", "insight"];
  var HASH = { "": "today", "#": "today", "#today": "today", "#watch": "watch", "#find": "find", "#hotdeal": "hotdeal", "#trending": "trending", "#ledger": "ledger", "#orders": "ledger", "#books": "ledger", "#rebuy": "ledger", "#receipts": "ledger", "#insight": "insight" };

  function go(view, opts) {
    if (VIEWS.indexOf(view) < 0) view = "today";
    var o = opts || {};
    state.view = view;
    document.querySelectorAll("[data-tab]").forEach(function (b) {
      var on = b.dataset.tab === view;
      b.setAttribute("aria-selected", on ? "true" : "false");
    });
    /* 탭바 5개 상한: 인기·원장·인사이트는 '더보기' 안에 있다. 열려 있으면 닫고 상태를 맞춘다. */
    var moreBtn = document.querySelector("[data-more]");
    if (moreBtn) moreBtn.setAttribute("aria-selected", MORE_VIEWS.indexOf(view) >= 0 ? "true" : "false");
    closeTabSheet();
    VIEWS.forEach(function (v) {
      var el = $("view-" + v);
      if (el) el.hidden = v !== view;
    });
    if (!o.keepHash) {
      try { history.replaceState(null, "", "#" + view); } catch (e) { /* ignore */ }
    }
    if (!o.keepScroll) window.scrollTo({ top: 0, behavior: o.smooth ? "smooth" : "auto" });
    if (view === "watch") bootWatch();
    if (view === "ledger") bootLedger(o.sub);
    if (view === "insight") bootInsight();
    if (view === "trending") bootTrending();
    if (view === "hotdeal") bootHotdeal();
    if (view === "find") setTimeout(function () { var q = $("findQ"); if (q && !q.value) q.focus(); }, 60);
    if (view === "today") loadToday();
    if (THUMBS) THUMBS.prime(document);
  }

  var MORE_VIEWS = ["trending", "ledger", "insight"];

  function closeTabSheet() {
    var sheet = $("tabSheet");
    if (!sheet || sheet.hidden) return;
    sheet.hidden = true;
    var mb = document.querySelector("[data-more]");
    if (mb) { mb.setAttribute("aria-expanded", "false"); }
  }

  function bindTabSheet() {
    var sheet = $("tabSheet");
    var moreBtn = document.querySelector("[data-more]");
    if (!sheet || !moreBtn) return;
    moreBtn.addEventListener("click", function () {
      var open = sheet.hidden;
      sheet.hidden = !open;
      moreBtn.setAttribute("aria-expanded", open ? "true" : "false");
      if (open) {
        var first = sheet.querySelector("button, a");
        if (first) first.focus({ preventScroll: true });
      }
    });
    sheet.querySelectorAll("[data-tsheet-close]").forEach(function (el) {
      el.addEventListener("click", closeTabSheet);
    });
    document.addEventListener("keydown", function (e) {
      if (e.key === "Escape") closeTabSheet();
    });
  }

  function bindNav() {
    document.querySelectorAll("[data-tab]").forEach(function (b) {
      b.addEventListener("click", function () { go(b.dataset.tab, { smooth: true }); });
    });
    bindTabSheet();
    window.addEventListener("hashchange", function () {
      var v = HASH[location.hash] || "today";
      if (v !== state.view) go(v, { keepHash: true });
      if (/^#(orders|books|rebuy|receipts)$/.test(location.hash)) {
        var sub = location.hash.slice(1);
        if (state.view === "ledger") switchLedger(sub);
      }
    });
  }

  /* ---------------------------------------------------------------- 인기 */
  function bootTrending() {
    var host = $("trendMount");
    if (!host || !window.LCTrending || state.trendingBooted) return;
    state.trendingBooted = true;
    window.LCTrending.mount(host, { base: "/", mode: "hub" });
  }

  /* ---------------------------------------------------------------- 핫딜 */
  function bootHotdeal() {
    var host = $("hdHubMount");
    if (!host || !window.LetsHotdeal || state.hotdealBooted) return;
    state.hotdealBooted = true;
    window.LetsHotdeal.mount(host, {
      limit: 14,
      onReady: function (data) {
        var st = $("hdHubStats");
        if (st && data) {
          var t = data.totals || {};
          st.innerHTML = '<span><b>' + (t.deals || 0) + '</b>딜</span><span><b>' + (t.multiSource || 0) + '</b>출처 겹침</span><span><b>' +
            Object.keys(data.sources || {}).filter(function (k) { return data.sources[k].status === 200; }).length + '</b>곳 수집</span>';
        }
        var S = window.LetsHotdeal.state;
        var lk = $("hdHubLikes"), al = $("hdHubAlarms");
        if (lk) lk.textContent = S.likes.size;
        if (al) al.textContent = S.alarms.length;
      }
    });
  }

  /* ------------------------------------------------------------------ 오늘 */
  function kstParts() {
    var d = new Date(Date.now() + 9 * 3600 * 1000);
    var wd = ["일", "월", "화", "수", "목", "금", "토"][d.getUTCDay()];
    return { y: d.getUTCFullYear(), m: d.getUTCMonth() + 1, d: d.getUTCDate(), wd: wd, iso: d.toISOString().slice(0, 10) };
  }

  function loadToday() {
    if (state.summary) { renderToday(); }
    var jobs = [];
    if (!state.summary) jobs.push(api("summary").then(function (d) { state.summary = d; }));
    if (!state.rebuy) jobs.push(api("rebuy").then(function (d) { state.rebuy = d; }));
    if (!state.watches) jobs.push(api("watch").then(function (d) { state.watches = d; }));
    if (!state.recentOrders) jobs.push(api("orders", { limit: 8 }).then(function (d) { state.recentOrders = d; }));
    if (!jobs.length) { renderToday(); return Promise.resolve(); }
    return Promise.all(jobs).then(function () {
      renderToday();
      renderMarketChips();
      var n = $("nWatch");
      if (n && state.watches) n.textContent = state.watches.counts.total;
    }).catch(function (e) {
      var t = $("todayTasks");
      if (t) t.innerHTML = notice("오늘 화면을 불러오지 못했습니다", e.message);
    });
  }

  function todayTasks() {
    var out = [];
    var w = state.watches;
    if (w) {
      (w.watches || []).forEach(function (x) {
        if (x.status !== "active") return;
        if (x.belowTarget) out.push({ kind: "price", sort: (x.deltaPct || 0), w: x });
        else if ((x.todayKinds || []).indexOf("restock") >= 0) out.push({ kind: "restock", sort: 1, w: x });
        else if ((x.todayKinds || []).indexOf("surge") >= 0) out.push({ kind: "surge", sort: 2, w: x });
      });
    }
    var r = state.rebuy;
    if (r) {
      (r.byDue || []).forEach(function (x) {
        if (x.daysLeft !== null && x.daysLeft <= 0 && x.daysLeft >= -30) out.push({ kind: "cycle", sort: (x.daysLeft || 0), r: x });
      });
    }
    var o = state.recentOrders;
    if (o) {
      (o.orders || []).forEach(function (x) {
        if (isShipping(x)) out.push({ kind: "ship", sort: 0, o: x });
      });
    }
    var order = { price: 0, restock: 1, cycle: 2, surge: 3, ship: 4 };
    out.sort(function (a, b) {
      var ka = order[a.kind], kb = order[b.kind];
      if (ka !== kb) return ka - kb;
      if (a.kind === "price") return (a.w.deltaPct || 0) - (b.w.deltaPct || 0);
      if (a.kind === "cycle") return (a.r.daysLeft || 0) - (b.r.daysLeft || 0);
      return 0;
    });
    return out;
  }
  var STATUS_KO = {
    payment: "결제", order: "주문 접수", reservation: "예약", cancelled: "취소", cancel: "취소",
    "in afwachting van levering": "배송 대기", verzonden: "발송됨", geleverd: "배송 완료",
    paid: "결제 완료", shipped: "발송", delivered: "배송 완료", pending: "대기", refund: "환불",
  };
  function statusKo(o) {
    var raw = String(o.detail || o.status || "").trim();
    if (!raw) return "";
    var k = raw.toLowerCase();
    if (STATUS_KO[k]) return STATUS_KO[k];
    return raw;
  }
  function isShipping(o) {
    var s = String(o.status || "") + " " + String(o.detail || "");
    if (/취소|반품|환불|cancel/i.test(s)) return false;
    return /배송|발송|준비|결제|paid|shipped|transit/i.test(s) && !/배송완료|구매확정|delivered/i.test(s);
  }

  function taskRow(t) {
    if (t.kind === "price" || t.kind === "restock" || t.kind === "surge") {
      var w = t.w;
      var price = w.latest ? w.latest.price : null;
      var chip = t.kind === "price" ? ["price", "목표가 이하"] : t.kind === "restock" ? ["restock", "재입고"] : ["surge", "급등락"];
      var sub = [];
      if (price && w.target) sub.push("목표 " + LC.won(w.target));
      if (w.deltaPct !== null && w.deltaPct !== undefined) {
        if (w.deltaPct === 0) sub.push("목표 도달");
        else if (w.deltaPct < 0) sub.push(Math.abs(w.deltaPct) + "% 아래");
        else sub.push(w.deltaPct + "% 위");
      }
      if (w.marketName) sub.push(w.marketName);
      return '<button type="button" class="task" data-task="watch" data-id="' + LC.esc(w.watchId) + '">' +
        '<span class="task-thumb">' + thumb(w) + "</span>" +
        '<span class="task-main"><span class="task-t"><b>' + LC.text(cleanName({ name: w.name, watchId: w.watchId, marketName: w.marketName, market: w.market })) + '</b><span class="chip-reason ' + chip[0] + '">' + chip[1] + "</span></span>" +
        '<span class="task-s">' + sub.map(function (x) { return "<span>" + LC.esc(x) + "</span>"; }).join('<span class="dot">·</span>') + "</span></span>" +
        '<span class="task-side"><span class="task-price">' + LC.won(price) + "</span>" +
        '<span class="task-delta ' + ((w.deltaPct || 0) <= 0 ? "down" : "up") + '">' + (w.deltaPct === null || w.deltaPct === undefined ? "" : (w.deltaPct === 0 ? "" : (w.deltaPct < 0 ? "−" : "+") + Math.abs(w.deltaPct) + "%")) + "</span></span></button>";
    }
    if (t.kind === "cycle") {
      var r = t.r;
      return '<button type="button" class="task" data-task="rebuy" data-id="' + LC.esc(r.id) + '">' +
        '<span class="task-thumb">' + thumb(r) + "</span>" +
        '<span class="task-main"><span class="task-t"><b>' + LC.text(r.label) + '</b><span class="chip-reason cycle">주기</span></span>' +
        '<span class="task-s"><span>주기 ' + (r.cycle ? Math.round(r.cycle) + "일" : "–") + "</span>" +
        (r.now ? '<span class="dot">·</span><span>지금 ' + LC.won(r.now) + "</span>" : "") +
        (r.avg ? '<span class="dot">·</span><span>평균 ' + LC.won(r.avg) + "</span>" : "") + "</span></span>" +
        '<span class="task-side"><span class="task-price">' + LC.ddayLabel(r.daysLeft) + "</span>" +
        '<span class="task-delta ' + (r.saving > 0 ? "down" : "flat") + '">' + (r.saving > 0 ? "−" + LC.compact(r.saving) + "원 가능" : "확인") + "</span></span></button>";
    }
    var o = t.o;
    return '<button type="button" class="task" data-task="order" data-id="' + LC.esc(o.id) + '">' +
      '<span class="task-thumb">' + LC.icon("box", "icon-sm") + "</span>" +
      '<span class="task-main"><span class="task-t"><b>' + mkBadge(o.market) + " 주문 " + (o.lineCount || 0) + "건" + '</b><span class="chip-reason ship">배송</span></span>' +
      '<span class="task-s"><span>' + LC.esc(o.detail || o.status || "진행 중") + "</span><span class=\"dot\">·</span><span>" + LC.date(o.date) + "</span></span></span>" +
      '<span class="task-side"><span class="task-price">' + LC.won(o.total) + "</span><span class=\"task-delta flat\">보기</span></span></button>";
  }

  /* 이번 달 지출 — 원천은 D1 orders(실주문). 가계부 원장(ledger_shopping)은 수집이 멈추면 0원이 되므로
     보조 값으로만 쓴다. (summary.month: orderSum/orders/ledgerSum/ledgerRows/ledgerLast) */
  function monthData() {
    var m = state.summary && state.summary.month;
    if (m) {
      return {
        sum: m.orderSum, total: m.orders, from: m.from, last: m.lastOrder,
        ledgerSum: m.ledgerSum, ledgerRows: m.ledgerRows, ledgerLast: m.ledgerLast
      };
    }
    return state.month || {};
  }

  function renderToday() {
    var k = kstParts();
    var m = monthData();
    var dEl = $("heroDate");
    if (dEl) dEl.textContent = k.m + "월 " + k.d + "일 " + k.wd + "요일";

    var tasks = todayTasks();
    var by = { price: 0, restock: 0, cycle: 0, surge: 0, ship: 0 };
    tasks.forEach(function (t) { by[t.kind] += 1; });
    var hero = $("heroTitle");
    if (hero) {
      hero.innerHTML = tasks.length
        ? (by.price ? "목표가 이하 <b>" + by.price + "</b>개" : "오늘 챙길 것 <b>" + tasks.length + "</b>가지")
        : "챙길 것 <b>없음</b>";
    }
    var sub = $("heroSub");
    if (sub) {
      var parts = [];
      if (by.restock) parts.push("재입고 " + by.restock);
      if (by.cycle) parts.push("주기 " + by.cycle);
      if (by.surge) parts.push("급등락 " + by.surge);
      if (by.ship) parts.push("배송 중 " + by.ship);
      if (m && m.sum != null) parts.push("이번 달 " + LC.compact(m.sum) + "원");
      sub.innerHTML = parts.length ? parts.join('<span class="dot"></span>') : "가격이 움직이면 알려드릴게요";
    }

    var kp = $("heroKpis");
    if (kp) {
      var s = state.summary && state.summary.totals;
      kp.innerHTML =
        '<div class="hero-kpi"><b class="lime tnum">' + (by.price || 0) + '</b><span>목표가 이하</span></div>' +
        '<div class="hero-kpi"><b class="tnum">' + (by.cycle || 0) + '</b><span>주기 도래</span></div>' +
        '<div class="hero-kpi"><b class="tnum">' + (by.ship || 0) + '</b><span>배송 중</span></div>';
    }

    var box = $("todayTasks");
    if (box) {
      box.innerHTML = tasks.length
        ? tasks.slice(0, 6).map(taskRow).join("") +
          '<div class="card-body" style="padding-top:2px"><a class="btn btn-ghost btn-sm" style="width:100%" href="#watch" data-goto="watch">추적에서 모두 보기 (' + tasks.length + ")</a></div>"
        : notice("챙길 것이 없습니다", "목표가·재입고가 생기면 여기에 뜹니다.");
      var hint = $("taskHint");
      if (hint) hint.textContent = tasks.length ? Math.min(6, tasks.length) + " / " + tasks.length + "건" : "";
      if (THUMBS) THUMBS.prime(box);
    }
    renderJudge();
    renderMonth();
    renderSavings();
    renderCollect();
  }

  function renderJudge() {
    var box = $("todayJudge");
    if (!box) return;
    var d = state.rebuy;
    if (!d) { box.innerHTML = skeleton(1); return; }
    var buckets = { buy: [], soon: [], due: [], wait: [], ok: [] };
    var rows = (d.rows || []).filter(isSpend);
    var windowed = rows.filter(function (r) { return r.daysLeft !== null && r.daysLeft >= -21 && r.daysLeft <= 21; });
    windowed.forEach(function (r) {
      var a = actOf(r);
      var k = (a && a.verdict && a.verdict.k) || "ok";
      (buckets[k] || buckets.ok).push({ r: r, a: a });
    });
    var top = [];
    ["buy", "soon", "due", "wait"].forEach(function (k) { top = top.concat(buckets[k]); });
    top.sort(function (a, b) { return (a.r.daysLeft == null ? 9999 : a.r.daysLeft) - (b.r.daysLeft == null ? 9999 : b.r.daysLeft); });
    var labels = { buy: "지금 사세요", soon: "곧 떨어져요", due: "살 때 됐어요", wait: "기다리세요" };
    var tone = { buy: "down", soon: "down", due: "up", wait: "flat" };
    box.innerHTML =
      '<div class="judge-line">' +
      [["buy", "지금 사세요"], ["soon", "곧 떨어져요"], ["due", "살 때 됐어요"], ["wait", "기다리세요"]].map(function (x) {
        return '<span class="jl ' + x[0] + '"><b class="tnum">' + buckets[x[0]].length + "</b>" + x[1] + "</span>";
      }).join("") + "</div>" +
      (top.length
        ? '<div class="rows">' + top.slice(0, 5).map(function (x) {
          var v = x.a && x.a.verdict ? labels[x.a.verdict.k] || "" : "";
          return '<button type="button" class="row" data-task="rebuy" data-id="' + LC.esc(x.r.id) + '"><span><span class="row-t">' + LC.text(x.r.label) + "</span>" +
            '<span class="row-s">' + v + (x.r.cycle ? " · 주기 " + Math.round(x.r.cycle) + "일" : "") + (x.a && x.a.unit ? " · " + LC.esc(x.a.unit.label) + " " + LC.won(x.a.unit.value) : "") + "</span></span>" +
            '<span class="row-v ' + (x.r.saving > 0 ? "down" : "") + '">' + (x.r.saving > 0 ? "아낄 수 " + LC.num(x.r.saving) + "원" : LC.ddayLabel(x.r.daysLeft)) + "</span></button>";
        }).join("") + "</div>"
        : notice("지금 판정할 상품이 없습니다", "구매 주기가 가까운 상품이 생기면 여기에 뜹니다.")) +
      '<p style="margin:10px 2px 0;font-size:12px;font-weight:600;color:var(--c-text-3)">' +
      "<b>" + LC.num(windowed.length) + "</b> / " + LC.num(rows.length) + "개 품목 · D-21 안에서만 판정합니다" + (rows.length < (d.rows || []).length ? " (정산·디지털 제외)" : "") + "</p>";
  }

  function renderMonth() {
    var box = $("monthBox");
    if (!box) return;
    var s = state.summary;
    var m = monthData();
    if (!s) { box.innerHTML = skeleton(1); return; }
    var t = s.totals || {};
    var hint = $("monthHint");
    if (hint) hint.textContent = m && m.from ? Number(m.from.slice(5, 7)) + "월" : "";
    var orderSum = m && m.sum != null ? LC.compact(m.sum) + "원" : "–";
    var orderN = m && m.total != null ? LC.num(m.total) : "–";
    var foot = m && m.from
      ? (LC.date(m.from) + "~" + (m.last ? LC.date(m.last) : "오늘") + " · D1 주문 기준")
      : "D1 주문 기준";
    if (m && m.ledgerLast) foot += " · 가계부 최근 " + LC.date(m.ledgerLast);
    else foot += " · 가계부 원장 12월분 없음";
    box.innerHTML =
      '<div class="mini-kpis">' +
      '<div class="mini-kpi"><b class="tnum">' + orderSum + "</b><span>이번 달 온라인 주문</span></div>" +
      '<div class="mini-kpi"><b class="tnum">' + orderN + "</b><span>이번 달 주문 건</span></div>" +
      '<div class="mini-kpi"><b class="tnum">' + LC.num(t.orders) + "</b><span>전체 실주문</span></div>" +
      '<div class="mini-kpi"><b class="tnum">' + (t.matchPct != null ? t.matchPct + "%" : "–") + "</b><span>가계부 대조</span></div>" +
      "</div>" +
      '<p style="margin:10px 2px 0;font-size:12px;font-weight:600;color:var(--c-text-3)">' + foot + "</p>";
  }

  function renderSavings() {
    var box = $("savingBox");
    if (!box) return;
    var d = state.rebuy;
    if (!d) { box.innerHTML = skeleton(1); return; }
    var rows = (d.bySaving || []).filter(function (r) { return r.saving > 0 && isSpend(r); }).slice(0, 4);
    box.innerHTML = rows.length
      ? '<div class="rows">' + rows.map(function (r) {
        return '<button type="button" class="row" data-task="rebuy" data-id="' + LC.esc(r.id) + '"><span><span class="row-t">' + LC.text(r.label) + "</span>" +
          '<span class="row-s">' + LC.won(r.avg) + " → " + LC.won(r.now || r.min) + "</span></span>" +
          '<span class="row-v down">−' + LC.num(r.saving) + "원</span></button>";
      }).join("") + "</div>"
      : notice("아낄 곳이 아직 없습니다");
  }

  function renderCollect() {
    var box = $("collectBox");
    if (!box) return;
    var s = state.summary;
    if (!s) { box.innerHTML = skeleton(1); return; }
    var seen = {}, list = [];
    (s.collection || []).slice().sort(function (a, b) { return String(b.attempted_at || "").localeCompare(String(a.attempted_at || "")); }).forEach(function (c) {
      var k = c.name || c.market_code;
      if (seen[k]) return;
      seen[k] = 1;
      list.push(c);
    });
    list = list.slice(0, 5);
    var label = { partial: "일부", blocked: "차단", collected: "수집", "0건": "0건", "path-missing": "경로 없음", "login-needed": "로그인 필요", "not-tried": "미시도", "collected_no_billing": "청구 없음" };
    box.innerHTML = list.length
      ? '<div class="rows">' + list.map(function (c) {
        var res = label[c.result] || c.result || "–";
        return '<div class="row"><span><span class="row-t">' + LC.text(c.name) + "</span>" +
          '<span class="row-s">' + LC.esc(LC.date(c.attempted_at)) + " · " + LC.esc(res) + "</span></span>" +
          '<span class="row-v">' + LC.num(c.orders_found) + "건</span></div>";
      }).join("") + "</div>"
      : notice("수집 기록이 없습니다");
  }

  function isSpend(r) {
    var cat = String(r.category || "");
    if (/^\s*(비용|여행·예약)/.test(cat)) return false;   // 세금·구독·예약은 '다시 살 상품'이 아니다   // 자동차세·보험료 같은 '비용 > 비용·구독'은 살 것이 아니다
    if (/보험|다이렉트|자동차세|재산세|통신비|관리비|구독료|수수료|이체|충전권/.test(String(r.label || ""))) return false;
    if (!CORE || !CORE.itemProfile) return true;
    try {
      var p = CORE.itemProfile(String(r.danawaName || r.label || ""));
      if (p.includeSpend === false) return false;
      if (p.entity === "stored_value" || p.entity === "digital" || p.entity === "service") return false;
    } catch (e) { /* ignore */ }
    return true;
  }
  function rebuySpendRows() {
    var d = state.rebuy;
    return ((d && d.rows) || []).filter(isSpend);
  }
  function rebuyPotential() {
    return rebuySpendRows().reduce(function (s, r) { return s + (r.saving > 0 ? r.saving : 0); }, 0);
  }

  function actOf(r) {
    if (!ACT) return null;
    var item = {
      key: String(r.id), name: r.danawaName || r.label,
      ref: r.avg ? { price: r.avg, label: "평균 구매가" } : null,
      last: r.last, now: r.now ? { date: TODAY, price: r.now, src: "다나와", title: r.danawaName || r.label } : null,
      count: r.buys || 0, cycleDays: r.cycle, daysLeft: r.daysLeft, img: null
    };
    try { return ACT.judge(item, TODAY); } catch (e) { return null; }
  }

  /* ------------------------------------------------------------------ 추적 */
  function bootWatch() {
    if (!window.LCWatch) return;
    if (!state.booted.watch) { state.booted.watch = true; }
    window.LCWatch.boot();
  }

  /* ------------------------------------------------------------------ 찾기 */
  function recentKey() { return "letscart.recent.v1"; }
  function getRecent() {
    try { return JSON.parse(localStorage.getItem(recentKey()) || "[]").slice(0, 8); } catch (e) { return []; }
  }
  function pushRecent(item) {
    if (!item || !item.name) return;
    var list = getRecent().filter(function (x) { return x.name !== item.name; });
    list.unshift({ name: item.name, img: item.img || item.media || null, market: item.market || null, price: item.price || null });
    try { localStorage.setItem(recentKey(), JSON.stringify(list.slice(0, 8))); } catch (e) { /* ignore */ }
    renderRecent();
  }
  function renderRecent() {
    var box = $("recentChips");
    if (!box) return;
    var list = getRecent();
    box.innerHTML = list.length
      ? '<span class="result-count" style="align-self:center">최근 본</span>' + list.map(function (x) {
        return '<button type="button" class="chip" data-recent="' + LC.esc(x.name) + '">' + LC.text(x.name) + "</button>";
      }).join("")
      : "";
  }

  function setFindMode(mode) {
    state.find.mode = mode;
    var seg = $("findMode");
    if (seg) seg.querySelectorAll("button").forEach(function (b) { b.setAttribute("aria-pressed", b.dataset.m === mode ? "true" : "false"); });
    var w = $("findUrlWrap");
    if (w) w.hidden = mode !== "url";
    var help = $("findHelp");
    if (help) {
      help.textContent = mode === "url"
        ? "판매처 상품 주소를 붙여 넣으면 이름·가격을 읽고 추적 후보로 만듭니다."
        : "내 구매 이력과 카탈로그에서 찾습니다. 두 글자 이상 입력해 주세요.";
    }
    if (mode === "url") setTimeout(function () { var u = $("findUrl"); if (u) u.focus(); }, 50);
    else setTimeout(function () { var q = $("findQ"); if (q) q.focus(); }, 50);
  }

  // 같은 상품·같은 판매처는 가장 싼 후보 하나만 남긴다(나머지 판매처는 드로어의 '판매처'에서 본다).
  function dedupeCandidates(rows) {
    var by = {};
    (rows || []).forEach(function (c) {
      var k = [c.productId || c.name, c.market || ""].join("|");
      var prev = by[k];
      if (!prev) { by[k] = c; return; }
      var a = prev.price, b = c.price;
      if (b != null && (a == null || b < a)) by[k] = c;
    });
    return Object.keys(by).map(function (k) { return by[k]; });
  }

  function findRun(q) {
    var box = $("findResults");
    if (!box) return;
    if (!q || q.length < 2) {
      box.innerHTML = "";
      var c = $("findCount"); if (c) c.textContent = "";
      return;
    }
    state.find.loading = true;
    box.innerHTML = skeleton(3);
    api("search", { q: q }).then(function (d) {
      state.find.rows = dedupeCandidates(d.candidates || []);
      state.find.q = q;
      state.find.loading = false;
      renderFindResults();
    }).catch(function (e) {
      state.find.loading = false;
      box.innerHTML = notice("찾지 못했습니다", e.message);
    });
  }

  function findUrl() {
    var input = $("findUrl");
    var u = input ? input.value.trim() : "";
    var box = $("findResults");
    if (!u) return;
    box.innerHTML = skeleton(2);
    api("search", { url: u }).then(function (d) {
      state.find.rows = dedupeCandidates((d.candidates || []).map(function (c, i) {
        return Object.assign({}, c, { provisional: c.provisional || !d.found });
      }));
      state.find.probe = d.probe || null;
      renderFindResults(u);
    }).catch(function (e) {
      box.innerHTML = notice("주소를 읽지 못했습니다", e.message);
    });
  }

  function renderFindResults(urlMode) {
    var box = $("findResults");
    if (!box) return;
    var rows = state.find.rows || [];
    var cnt = $("findCount");
    if (cnt) cnt.textContent = rows.length ? rows.length + "개 후보" : "";
    if (!rows.length) {
      box.innerHTML = notice("후보가 없습니다", urlMode ? "지원하지 않는 주소이거나 상품을 읽지 못했습니다." : "다른 이름으로 찾아보세요.");
      return;
    }
    box.innerHTML = rows.map(function (c, i) {
      var sub = [];
      if (c.marketName) sub.push('<span><i class="dot" style="background:' + LC.esc(marketColor(c.market)) + '"></i>' + LC.esc(c.marketName) + "</span>");
      if (c.buyCount) sub.push("<span>내 구매 " + c.buyCount + "회</span>");
      if (c.lastBought) sub.push("<span>최근 " + LC.date(c.lastBought) + "</span>");
      if (c.unit) sub.push("<span>" + LC.esc(c.unit) + "</span>");
      return '<button type="button" class="res-card" data-find="' + i + '">' +
        '<span class="res-thumb">' + (c.img ? '<img alt="" loading="lazy" src="' + LC.esc(media(c.img)) + '">' : (c.remoteImage ? '<img alt="" loading="lazy" src="' + LC.esc(c.remoteImage) + '">' : LC.icon("box", "icon-sm"))) + "</span>" +
        '<span><span class="res-t">' + LC.text(c.name) + "</span>" +
        '<span class="res-s">' + sub.join("") + "</span></span>" +
        '<span class="res-p">' + (c.price != null ? LC.won(c.price) : "미확인") +
        "<em>" + (c.targetSuggestion ? "목표 제안 " + LC.won(c.targetSuggestion) : (c.provisional ? "미확인" : "추적 후보")) + "</em></span></button>";
    }).join("");
  }

  /* ------------------------------------------------------------------ 원장 */
  function bootLedger(sub) {
    state.booted.ledger = true;
    if (sub) switchLedger(sub);
    switchLedger(state.ledgerSub, { silent: true });
    if (state.ledgerSub === "orders" && !state.orders.rows.length) loadOrders(true);
    if (state.ledgerSub === "books" && !state.books.rows.length) loadBooks(true);
    if (state.ledgerSub === "rebuy") renderRebuy();
    if (state.ledgerSub === "receipts") bootReceipts();
  }
  function switchLedger(sub, opts) {
    var o = opts || {};
    if (["orders", "books", "rebuy", "receipts"].indexOf(sub) < 0) sub = "orders";
    state.ledgerSub = sub;
    var nav = $("ledgerNav");
    if (nav) nav.querySelectorAll("button").forEach(function (b) { b.setAttribute("aria-selected", b.dataset.sub === sub ? "true" : "false"); });
    ["orders", "books", "rebuy", "receipts"].forEach(function (v) {
      var p = $("pane-" + v);
      if (p) p.hidden = v !== sub;
    });
    if (!o.silent) { try { history.replaceState(null, "", "#" + sub); } catch (e) { /* ignore */ } }
    if (sub === "orders" && !state.orders.rows.length) loadOrders(true);
    if (sub === "books" && !state.books.rows.length) loadBooks(true);
    if (sub === "rebuy") renderRebuy();
    if (sub === "receipts") bootReceipts();
    if (sub === "books") renderBooksMeta();
  }
  function bootReceipts() {
    if (!state.booted.receipts) state.booted.receipts = true;
    if (window.LCReceipt) window.LCReceipt.boot();
  }

  function periodFrom(months) {
    if (!months) return "";
    var d = new Date(Date.now() + 9 * 3600 * 1000);
    d.setUTCMonth(d.getUTCMonth() - Number(months));
    return d.toISOString().slice(0, 10);
  }

  function loadOrders(reset) {
    var o = state.orders;
    if (o.loading) return;
    o.loading = true;
    if (reset) { o.offset = 0; o.rows = []; }
    var list = $("oList");
    if (list && reset) list.innerHTML = skeleton(3);
    api("orders", { q: o.q, market: o.market, match: o.match, from: periodFrom(o.months), limit: o.limit, offset: o.offset })
      .then(function (d) {
        o.total = d.total;
        o.rows = reset ? d.orders : o.rows.concat(d.orders);
        o.loading = false;
        renderOrders();
      })
      .catch(function (e) {
        o.loading = false;
        if (list) list.innerHTML = notice("주문을 불러오지 못했습니다", e.message);
      });
  }
  function renderOrders() {
    var o = state.orders;
    var list = $("oList");
    if (!list) return;
    var cnt = $("oCount");
    if (cnt) cnt.textContent = LC.num(o.total) + "건";
    list.innerHTML = o.rows.length
      ? o.rows.map(function (x) {
        var open = !!o.open[x.id];
        var matched = (x.ledger || []).length > 0;
        var name = (x.items && x.items[0] ? x.items[0].name : "") || "";
        var more = (x.items || []).length > 1 ? " 외 " + (x.items.length - 1) + "건" : "";
        return '<div class="ocard">' +
          '<button type="button" class="ocard-head" data-order="' + LC.esc(x.id) + '" aria-expanded="' + (open ? "true" : "false") + '">' +
            '<span><span class="ocard-meta"><span class="mk">' + mkBadge(x.market) + "</span>" +
            "<span>" + LC.date(x.date).slice(5) + "</span>" +
            (matched ? '<span class="match-badge on">가계부 대조</span>' : "") + "</span>" +
            '<span class="ocard-title">' + LC.text(name + more) + "</span></span>" +
            '<span class="ocard-amt"><b>' + LC.won(x.total) + "</b><em>" + (x.lineCount || (x.items || []).length) + "개 품목 · " + LC.esc(statusKo(x)) + "</em></span>" +
          "</button>" +
          (open ? '<div class="ocard-body">' + (x.items || []).map(function (it) {
            return '<div class="oline"><span class="oline-thumb">' + (it.product && it.product.media ? '<img alt="" loading="lazy" src="' + LC.esc(media(it.product.media)) + '">' : LC.icon("box", "icon-sm")) + "</span>" +
              '<span><span class="oline-t">' + LC.text(it.name) + "</span><span class=\"oline-s\">" + (it.option ? LC.esc(it.option) + " · " : "") + (it.qty || 1) + "개" + (it.product && it.product.low ? " · 다나와 최저 " + LC.won(it.product.low) : "") + "</span></span>" +
              '<span class="oline-p">' + LC.won(it.paid) + "</span></div>";
          }).join("") +
          (matched ? '<div class="ledger-extra">가계부 대조: ' + LC.text(x.ledger[0].item) + " · " + LC.won(x.ledger[0].amount) + "</div>" : "") + "</div>" : "") +
          "</div>";
      }).join("")
      : notice("조건에 맞는 주문이 없습니다");
    var more = $("oMore");
    if (more) {
      more.innerHTML = o.rows.length < o.total ? '<button type="button" class="btn btn-ghost btn-sm" data-more="1" style="width:100%;margin-top:10px">더 보기 (' + LC.num(o.rows.length) + " / " + LC.num(o.total) + ")</button>" : "";
    }
    if (THUMBS) THUMBS.prime(list);
  }

  function loadBooks(reset) {
    var b = state.books;
    if (b.loading) return;
    b.loading = true;
    if (reset) { b.offset = 0; b.rows = []; }
    var list = $("lList");
    if (list && reset) list.innerHTML = skeleton(3);
    api("ledger", { q: b.q, market: b.market, match: b.match, limit: b.limit, offset: b.offset })
      .then(function (d) {
        b.total = d.total; b.sum = d.sum;
        b.rows = reset ? d.rows : b.rows.concat(d.rows);
        b.loading = false;
        renderBooks();
      })
      .catch(function (e) {
        b.loading = false;
        if (list) list.innerHTML = notice("가계부를 불러오지 못했습니다", e.message);
      });
  }
  function renderBooksMeta() {
    var sub = $("ledgerSub");
    if (sub) sub.textContent = state.booted.ledger ? "" : "";
  }
  function renderBooks() {
    var b = state.books;
    var list = $("lList");
    if (!list) return;
    var cnt = $("lCount");
    if (cnt) cnt.textContent = LC.num(b.total) + "행 · " + LC.compact(b.sum) + "원";
    list.innerHTML = b.rows.length
      ? b.rows.map(function (r) {
          return '<button type="button" class="lrow" data-book="' + LC.esc(r.id) + '">' +
            '<span class="lrow-d">' + LC.shortDate(r.date) + "</span>" +
            '<span><span class="lrow-t">' + LC.text(r.item || r.market) + "</span>" +
            '<span class="lrow-s">' + mkBadge(r.market) +
            (r.order ? ' · <span class="match-badge on">대조</span>' : "") + (r.category ? " · " + LC.esc(r.category) : "") + "</span></span>" +
            '<span class="lrow-a">' + LC.won(r.amount) + "</span></button>";
        }).join("")
      : notice("조건에 맞는 지출이 없습니다");
    var more = $("lMore");
    if (more) {
      more.innerHTML = b.rows.length < b.total ? '<button type="button" class="btn btn-ghost btn-sm" data-more="1" style="width:100%;margin-top:10px">더 보기 (' + LC.num(b.rows.length) + " / " + LC.num(b.total) + ")</button>" : "";
    }
  }

  function rebuyCard(r) {
    var dd = r.daysLeft === null ? "" : LC.ddayLabel(r.daysLeft);
    var cls = r.daysLeft !== null && r.daysLeft <= 0 ? "due" : (r.daysLeft !== null && r.daysLeft <= 14 ? "soon" : "");
    return '<button type="button" class="rcard" data-task="rebuy" data-id="' + LC.esc(r.id) + '">' +
      '<span class="rcard-thumb">' + thumb(r) + "</span>" +
      '<span><span class="rcard-t">' + LC.text(r.label) + "</span>" +
      '<span class="rcard-s">' + (r.cycle ? "주기 " + Math.round(r.cycle) + "일" : "주기 미산출") + " · " + (r.buys || 0) + "회" +
      (dd ? ' <span class="dday ' + cls + '">' + dd + "</span>" : "") + "</span>" +
      '<span class="rcard-p"><b>' + LC.won(r.avg) + "</b><span>내 평균" +
      (r.min && r.avg && r.min < r.avg ? " · 내 최저 " + LC.won(r.min) : "") +
      (r.now ? " · 지금 " + LC.won(r.now) : "") + "</span>" +
      (r.saving > 0 ? '<span class="down" style="font-weight:800">−' + LC.num(r.saving) + "원</span>" : "") + "</span>" +
      "</span></button>";
  }
  function renderRebuy() {
    var d = state.rebuy;
    if (!d) {
      api("rebuy").then(function (x) { state.rebuy = x; renderRebuy(); }).catch(function () {});
      return;
    }
    var n = $("nRebuy");
    if (n) n.textContent = LC.num(d.count);
    var sum = $("rebuySummary");
    if (sum) {
      sum.innerHTML = '<div class="mini-kpis">' +
        '<div class="mini-kpi"><b class="tnum">' + LC.num(d.count) + "</b><span>재구매 상품군</span></div>" +
        '<div class="mini-kpi"><b class="tnum up">' + LC.num(d.due) + "</b><span>주기 도래</span></div>" +
        '<div class="mini-kpi"><b class="tnum">' + LC.num(d.soon) + "</b><span>14일 내 도래</span></div>" +
        '<div class="mini-kpi"><b class="tnum down">' + LC.compact(rebuyPotential()) + "원</b><span>절감 가능</span></div>" +
        "</div>";
    }
    var due = $("rebuyDue");
    if (due) due.innerHTML = (d.byDue || []).length ? d.byDue.slice(0, 9).map(rebuyCard).join("") : notice("도래한 주기가 없습니다");
    var sav = $("rebuySaving");
    if (sav) sav.innerHTML = (d.bySaving || []).filter(function (r) { return r.saving > 0; }).slice(0, 9).map(rebuyCard).join("") || notice("아낄 곳이 아직 없습니다");
    var all = $("rebuyAll");
    if (all) all.innerHTML = (d.rows || []).slice(0, 30).map(rebuyCard).join("");
    var hint = $("rebuyHint");
    if (hint) hint.textContent = "상위 30 / " + LC.num(d.count) + " · 오래된 주기 " + LC.num(d.stale) + "개 제외";
    [due, sav, all].forEach(function (b) { if (b && THUMBS) THUMBS.prime(b); });
  }

  /* ------------------------------------------------------------------ 인사이트 */
  function bootInsight() {
    if (!state.rebuy) api("rebuy").then(function (d) { state.rebuy = d; renderInsight(); }).catch(function () {});
    if (!state.rivals && LCV) {
      Promise.all([LCV.load(), loadCompare()]).then(function (r) {
        state.rivals = (r[0] && r[0].groups) || [];
        state.compare = r[1] || {};
        renderInsight();
      }).catch(function () {});
    }
    renderInsight();
  }
  function loadCompare() {
    if (state.compare) return Promise.resolve(state.compare);
    return api("compare").then(function (d) {
      var map = {};
      (d.groups || []).forEach(function (g) { map[g.id] = g.orders || []; });
      return map;
    }).catch(function () { return {}; });
  }
  function ordersOf(g) {
    return ((state.compare && state.compare[g.id]) || []).map(function (x) {
      return { date: x.date, name: x.name, price: x.price, qty: x.qty || 1, mall: marketName(x.mall) || x.mall };
    });
  }

  function renderInsight() {
    var d = state.rebuy;
    var pot = $("insPotential");
    var spendRows = rebuySpendRows();
    if (pot) pot.textContent = d ? LC.won(rebuyPotential()) : "–";
    var sub = $("insPotentialSub");
    if (sub && d) sub.textContent = spendRows.length + "개 상품군 · 평균 구매가와 최저 구매가 차이 합계 (정산·디지털 제외)";

    var sav = $("insSaving");
    if (sav) {
      var rows = d ? (d.bySaving || []).filter(function (r) { return r.saving > 0 && isSpend(r); }).slice(0, 8) : [];
      sav.innerHTML = rows.length ? '<div class="rows">' + rows.map(function (r) {
        return '<button type="button" class="row" data-task="rebuy" data-id="' + LC.esc(r.id) + '"><span><span class="row-t">' + LC.text(r.label) + "</span>" +
          '<span class="row-s">평균 ' + LC.won(r.avg) + " → 최저 " + LC.won(r.min) + " · " + r.savingPct + "%</span></span>" +
          '<span class="row-v down">−' + LC.num(r.saving) + "</span></button>";
      }).join("") + "</div>" : notice("아낄 곳이 아직 없습니다");
    }

    var unitBox = $("insUnit");
    if (unitBox) {
      var units = [];
      var consumable = /^\s*(식품|생활|반려동물|건강|뷰티)/;
      (d ? rebuySpendRows() : []).forEach(function (r) {
        if (!INS || !INS.unitPrice || !r.avg) return;
        if ((r.buys || 0) < 3) return;
        if (r.category && !consumable.test(String(r.category))) return;
        var u = null;
        try { u = INS.unitPrice(r.danawaName || r.label, r.avg, 1); } catch (e) { u = null; }
        if (u && u.value && /100(g|ml)/.test(u.label)) units.push({ r: r, u: u });
      });
      var byKind = {};
      units.forEach(function (x) { (byKind[x.u.label] = byKind[x.u.label] || []).push(x); });
      var best = Object.keys(byKind).sort(function (a, b) { return byKind[b].length - byKind[a].length; })[0];
      var list = (byKind[best] || []).sort(function (a, b) { return b.u.value - a.u.value; }).slice(0, 6);
      unitBox.innerHTML = list.length ? '<div class="rows">' + list.map(function (x) {
        return '<button type="button" class="row" data-task="rebuy" data-id="' + LC.esc(x.r.id) + '"><span><span class="row-t">' + LC.text(x.r.label) + "</span>" +
          '<span class="row-s">평균 ' + LC.won(x.r.avg) + " · " + LC.esc(best) + "</span></span>" +
          '<span class="row-v">' + LC.num(Math.round(x.u.value)) + "원</span></button>";
      }).join("") + "</div>" : notice("단위가격을 계산할 상품이 없습니다");
    }

    var mBox = $("insMarkets");
    if (mBox) {
      var ms = ((state.summary && state.summary.markets) || []).slice(0, 6);
      var max = ms.length ? Math.max.apply(null, ms.map(function (m) { return m.ledgerTotal || 0; })) : 1;
      mBox.innerHTML = ms.length ? ms.map(function (m) {
        var pct = Math.round(((m.ledgerTotal || 0) / (max || 1)) * 100);
        return '<div class="bar"><span class="bar-k">' + LC.text(m.name) + '</span><span class="bar-track"><span class="bar-fill" style="width:' + pct + '%;background:' + LC.esc(m.color) + '"></span></span><span class="bar-v">' + LC.compact(m.ledgerTotal) + "원</span></div>";
      }).join("") : '<div class="sk sk-line"></div>';
      var hint = $("insMarketHint");
      if (hint && state.summary) hint.textContent = "총 " + LC.compact(state.summary.totals.ledgerTotal) + "원";
    }

    var shrink = $("insShrink");
    if (shrink) {
      var rs = [];
      (d ? d.rows : []).forEach(function (r) {
        if (!ACT || !ACT.shrinkOf || !r.danawaName) return;
        var s = null;
        try { s = ACT.shrinkOf(r.label, r.danawaName); } catch (e) { s = null; }
        if (s) rs.push({ r: r, s: s });
      });
      shrink.innerHTML = rs.length ? '<div class="rows">' + rs.slice(0, 6).map(function (x) {
        return '<button type="button" class="row" data-task="rebuy" data-id="' + LC.esc(x.r.id) + '"><span><span class="row-t">' + LC.text(x.r.label) + "</span>" +
          '<span class="row-s">' + LC.esc(x.s.before.text || "") + " → " + LC.esc(x.s.after.text || "") + "</span></span>" +
          '<span class="row-v up">−' + x.s.pct + "%</span></button>";
      }).join("") + "</div>" : notice("용량이 줄어든 상품은 없습니다");
    }

    var rv = $("insRivals");
    if (rv && state.rivals) {
      var list2 = state.rivals.map(function (g) { return { g: g, my: LCV.myStats(ordersOf(g), g) }; });
      list2.sort(function (a, b) { return (b.my.buys || 0) - (a.my.buys || 0); });
      rv.innerHTML = list2.map(function (x) { return LCV.tile(x.g, x.my); }).join("");
      var hint2 = $("rivalHint");
      if (hint2) hint2.textContent = list2.length + "품목 · 내 기록 " + list2.filter(function (x) { return x.my.buys; }).length + "품목";
      rv.querySelectorAll("[data-rv-open]").forEach(function (b) {
        b.addEventListener("click", function () {
          var it = list2.filter(function (x) { return x.g.id === b.dataset.rvOpen; })[0];
          if (it) LCV.open(it.g, it.my);
        });
      });
    }
  }

  /* ------------------------------------------------------------------ 드로어 */
  function openDrawer(item) {
    var dr = $("drawer");
    if (!dr) return;
    state.drawer = item;
    $("drTitle").textContent = item.title || "상품";
    var body = $("drBody");
    body.innerHTML = drawerHTML(item);
    dr.hidden = false;
    document.body.style.overflow = "hidden";
    paint();
    bindDrawer(item);
    if (item.watchId || item.productId) loadDrawerSeries(item);
    if (item.productId) loadDrawerOffers(item.productId);
  }
  function closeDrawer() {
    var dr = $("drawer");
    if (!dr || dr.hidden) return;
    dr.hidden = true;
    state.drawer = null;
    document.body.style.overflow = "";
  }
  function drawerHTML(it) {
    var priceRow = it.price != null
      ? '<div class="dr-prices"><b>' + LC.won(it.price) + "</b>" + (it.priceNote ? "<span>" + LC.esc(it.priceNote) + "</span>" : "") + "</div>"
      : "";
    var meta = [];
    if (it.marketName) meta.push(it.marketName);
    if (it.category) meta.push(it.category);
    if (it.unit) meta.push(it.unit);
    return '<div class="dr-hero"><span class="dr-img">' + thumb(it) + "</span><span>" +
      (meta.length ? '<div class="dr-sub" style="margin-top:0">' + meta.map(function (x) { return LC.esc(x); }).join(" · ") + "</div>" : "") +
      priceRow + "</span></div>" +
      (it.spec ? '<div class="dr-sec"><h3>스펙 <button type="button" class="info" data-tip="' + LC.esc(it.spec) + '" aria-label="스펙">ⓘ</button></h3></div>' : "") +
      '<div class="dr-sec" id="drStats"></div>' +
      '<div class="dr-sec"><h3>가격 추이 <span class="hint" id="drChartHint"></span></h3><div class="dr-chart" id="drChart">' +
      (it.watchId || it.productId ? '<div class="wk-chart-empty">불러오는 중…</div>' : '<div class="wk-chart-empty">가격 관측이 쌓이면 여기에 그려집니다</div>') + "</div></div>" +
      '<div class="dr-sec" id="drOffers"><h3>판매처 <span class="hint" id="drOffersHint"></span></h3><div id="drOffersBody"><div class="sk sk-line" style="width:70%"></div></div></div>' +
      '<div class="dr-sec" id="drHistory"></div>' +
      '<div class="dr-actions">' +
      (it.productId ? '<button type="button" class="btn btn-ghost" data-lets-like="' + LC.esc('p:' + it.productId) + '" data-lets-title="' + LC.esc(it.title || '') + '" data-lets-url="' + LC.esc(it.url || 'https://pyw31337.github.io/cart/') + '" data-lets-image="' + LC.esc(it.image || it.img || '') + '" aria-pressed="false" aria-label="좋아요">♥ 좋아요</button>' : '') +
      (it.url ? '<a class="btn btn-primary" href="' + LC.esc(it.url) + '" target="_blank" rel="noopener">상품 페이지 ↗</a>' : "") +
      (it.watchId ? '<button type="button" class="btn btn-ghost" data-dract="watch-edit">목표가 수정</button>' :
        (it.productId || it.offerId || it.url) ? '<button type="button" class="btn btn-ghost" data-dract="watch-add">추적에 추가</button>' : "") +
      '<button type="button" class="btn btn-ghost" data-dract="find">찾기에서 보기</button>' +
      "</div>";
  }
  function bindDrawer(it) {
    var dr = $("drawer");
    dr.querySelectorAll("[data-close]").forEach(function (b) { b.addEventListener("click", closeDrawer); });
    dr.querySelector("[data-dract='find']").addEventListener("click", function () {
      closeDrawer();
      go("find");
      var q = $("findQ");
      if (q) { q.value = it.title; findRun(it.title); }
    });
    var add = dr.querySelector("[data-dract='watch-add']");
    if (add) add.addEventListener("click", function () {
      addWatch(it);
    });
    var edit = dr.querySelector("[data-dract='watch-edit']");
    if (edit) edit.addEventListener("click", function () { editTarget(it); });
  }
  function loadDrawerSeries(it) {
    var q = it.watchId ? { watchId: it.watchId, days: 90 } : { productId: it.productId, offerId: it.offerId, days: 90 };
    api("prices", q).then(function (d) {
      var box = $("drChart");
      if (!box) return;
      var series = d.series;
      box.innerHTML = chartSVG(series, d.target || it.target);
      var hint = $("drChartHint");
      if (hint) hint.textContent = (series.stats ? "관측 " + series.stats.count + "회" : "관측 시작") + " · 90일";
      var stats = $("drStats");
      if (stats) {
        var s = series.stats;
        stats.innerHTML = s ? '<div class="dr-table">' +
          '<div class="dr-tr"><span>관측 최저</span><b>' + LC.won(s.min) + "</b></div>" +
          '<div class="dr-tr"><span>관측 최고</span><b>' + LC.won(s.max) + "</b></div>" +
          '<div class="dr-tr"><span>90일 평균</span><b>' + LC.won(s.avg) + "</b></div>" +
          (d.target ? '<div class="dr-tr"><span>목표가</span><b>' + LC.won(d.target) + "</b></div>" : "") +
          "</div>" : "";
      }
    }).catch(function () {
      var box = $("drChart");
      if (box) box.innerHTML = '<div class="wk-chart-empty">가격 관측을 불러오지 못했습니다</div>';
    });
  }

  function loadDrawerOffers(productId) {
    var box = $("drOffersBody");
    if (!box) return;
    api("offers", { productId: productId }).then(function (d) {
      var offers = d.offers || [];
      var hint = $("drOffersHint");
      if (hint) hint.textContent = offers.length ? offers.length + "곳" : "";
      box.innerHTML = offers.length ? '<div class="dr-table">' + offers.map(function (o) {
        return '<div class="dr-tr" style="align-items:center">' +
          '<span style="display:flex;align-items:center;gap:6px;min-width:0"><i style="width:7px;height:7px;border-radius:50%;background:' + LC.esc(marketColor(o.market)) + ';flex:none"></i>' +
          '<span style="overflow:hidden;text-overflow:ellipsis;white-space:nowrap">' + LC.text(o.marketName) + (o.option ? ' <span style="color:var(--c-text-3);font-weight:600">· ' + LC.text(String(o.option).slice(0, 24)) + "</span>" : "") + "</span>" +
          (o.inStock === 0 ? ' <span class="badge badge-red">품절</span>' : "") + "</span>" +
          '<span style="display:flex;align-items:center;gap:8px"><b>' + (o.price != null ? LC.won(o.price) : "관측 없음") + "</b>" +
          (o.url ? '<a class="btn btn-ghost btn-sm" style="min-height:34px;padding:0 10px" href="' + LC.esc(o.url) + '" target="_blank" rel="noopener">열기</a>' : "") +
          "</span></div>";
      }).join("") + "</div>" : '<div class="dr-sub">등록된 판매처가 없습니다.</div>';
    }).catch(function () {
      box.innerHTML = '<div class="dr-sub">판매처를 불러오지 못했습니다.</div>';
    });
  }

  function chartSVG(series, target) {
    if (!series || !series.points || series.points.length < 2) {
      return '<div class="wk-chart-empty">' + (series && series.points && series.points.length === 1 ? "관측 시작 · " + LC.won(series.points[0].p) : "가격 관측이 아직 없습니다") + "</div>";
    }
    var W = 380, H = 132, PAD = 8;
    var pts = series.points.filter(function (p) { return p.p > 0; });
    if (!pts.length) return '<div class="wk-chart-empty">가격 관측이 아직 없습니다</div>';
    var prices = pts.map(function (p) { return p.p; });
    if (target) prices.push(target);
    var min = Math.min.apply(null, prices), max = Math.max.apply(null, prices);
    if (min === max) { min -= 1; max += 1; }
    var t0 = Date.parse(series.from + "T00:00:00Z"), t1 = Date.parse(series.to + "T00:00:00Z");
    var x = function (d) { return PAD + ((Date.parse(d + "T00:00:00Z") - t0) / Math.max(1, t1 - t0)) * (W - PAD * 2); };
    var y = function (p) { return H - PAD - ((p - min) / (max - min)) * (H - PAD * 2); };
    var line = pts.map(function (p) { return x(p.d).toFixed(1) + "," + y(p.p).toFixed(1); }).join(" ");
    var area = "M" + x(pts[0].d).toFixed(1) + "," + (H - PAD) + " L" + line.replace(/ /g, " L") + " L" + x(pts[pts.length - 1].d).toFixed(1) + "," + (H - PAD) + " Z";
    var buys = (series.purchases || []).map(function (b) {
      return '<circle cx="' + x(b.d).toFixed(1) + '" cy="' + y(b.p).toFixed(1) + '" r="3.2" fill="#111315" stroke="#fff" stroke-width="1.4"/>';
    }).join("");
    return '<svg viewBox="0 0 ' + W + " " + H + '" width="100%" height="' + H + '" role="img" aria-label="가격 추이">' +
      '<path d="' + area + '" fill="rgba(17,19,21,.05)"/>' +
      (target ? '<line x1="' + PAD + '" x2="' + (W - PAD) + '" y1="' + y(target).toFixed(1) + '" y2="' + y(target).toFixed(1) + '" stroke="#84f000" stroke-width="1.4" stroke-dasharray="4 3"/>' : "") +
      '<polyline points="' + line + '" fill="none" stroke="#111315" stroke-width="2" stroke-linejoin="round" stroke-linecap="round"/>' +
      buys + "</svg>";
  }

  /* 목표가 수정/추가 시트 — OS prompt 대신 LC.sheet */
  function editTarget(it) {
    var w = (state.watches && (state.watches.watches || []).filter(function (x) { return x.watchId === it.watchId; })[0]) || null;
    var cur = (w && w.target) || it.target || null;
    LC.sheet({
      title: "목표가 수정",
      subtitle: it.title,
      render: function (b) {
        b.innerHTML = '<div class="wk-field"><label for="drTarget">목표가(원)</label><input id="drTarget" inputmode="numeric" value="' + (cur || "") + '" placeholder="예: 3690" /></div>' +
          '<div class="wk-note" style="margin-top:8px">지금 가격이 이 값 이하로 내려오면 알려드립니다.</div>';
      },
      footer: '<button type="button" class="btn btn-dark btn-sm" data-act="save">저장</button><button type="button" class="btn btn-ghost btn-sm" data-act="close">닫기</button>',
      onAction: function (act, btn, sh) {
        if (act !== "save") return sh.close();
        var v = (sh.body.querySelector("#drTarget").value || "").replace(/[^\d]/g, "");
        btn.disabled = true;
        api("watch", {}, { method: "PATCH", body: { watchId: it.watchId, targetKrw: v ? Number(v) : null } })
          .then(function () { LC.toast("목표가를 저장했습니다"); sh.close(); refreshWatch(); })
          .catch(function (e) { btn.disabled = false; LC.toast("저장 실패 — " + e.message); });
      }
    });
  }
  function addWatch(it) {
    LC.sheet({
      title: "추적에 추가",
      subtitle: it.title,
      render: function (b) {
        b.innerHTML = '<div class="wk-field"><label for="drNewTarget">목표가(원)</label><input id="drNewTarget" inputmode="numeric" value="' + (it.targetSuggestion || it.price || "") + '" placeholder="예: 3690" /></div>' +
          '<div class="wk-note" style="margin-top:8px">' + (it.price ? "지금 " + LC.won(it.price) + " · " : "") + "목표가 이하가 되면 웹 푸시·다이제스트로 알려드립니다.</div>";
      },
      footer: '<button type="button" class="btn btn-dark btn-sm" data-act="save">추적 시작</button><button type="button" class="btn btn-ghost btn-sm" data-act="close">닫기</button>',
      onAction: function (act, btn, sh) {
        if (act !== "save") return sh.close();
        var v = (sh.body.querySelector("#drNewTarget").value || "").replace(/[^\d]/g, "");
        var body = it.offerId ? { offerId: it.offerId } : (it.productId ? { productId: it.productId } : { url: it.url });
        body.targetKrw = v ? Number(v) : null;
        btn.disabled = true;
        api("watch", {}, { method: "POST", body: body })
          .then(function () { LC.toast("추적을 시작했습니다"); sh.close(); closeDrawer(); refreshWatch(); go("watch"); })
          .catch(function (e) { btn.disabled = false; LC.toast("추가 실패 — " + e.message); });
      }
    });
  }
  function refreshWatch() {
    return api("watch").then(function (d) { state.watches = d; if (window.LCWatch) window.LCWatch.load(true).catch(function () {}); renderToday(); }).catch(function () {});
  }

  /* ------------------------------------------------------------------ 전역 검색 */
  var pal = { open: false, items: [], idx: 0, seq: 0 };
  function openPalette() {
    var p = $("palette");
    if (!p) return;
    pal.open = true;
    p.hidden = false;
    document.body.style.overflow = "hidden";
    var q = $("palQ");
    q.value = "";
    pal.items = paletteDefault();
    renderPalette();
    setTimeout(function () { q.focus(); }, 40);
  }
  function closePalette() {
    var p = $("palette");
    if (!p) return;
    pal.open = false;
    p.hidden = true;
    document.body.style.overflow = "";
  }
  function paletteDefault() {
    var items = VIEWS.map(function (v) {
      return { type: "view", key: v, title: { today: "오늘", watch: "추적", find: "찾기", ledger: "원장", insight: "인사이트" }[v], sub: "탭으로 이동", icon: { today: "spark", watch: "tag", find: "search", ledger: "wallet", insight: "trend" }[v] };
    });
    var tasks = todayTasks().slice(0, 4).map(function (t) {
      if (t.kind === "cycle") return { type: "task", title: t.r.label, sub: "주기 도래 · " + LC.ddayLabel(t.r.daysLeft), icon: "refresh", task: t };
      if (t.kind === "ship") return { type: "task", title: marketName(t.o.market) + " 주문", sub: "배송 중 · " + LC.date(t.o.date), icon: "box", task: t };
      return { type: "task", title: t.w.name, sub: (t.kind === "price" ? "목표가 이하" : t.kind === "restock" ? "재입고" : "급등락") + " · " + LC.won(t.w.latest && t.w.latest.price), icon: "tag", task: t };
    });
    return items.concat(tasks);
  }
  function paletteSearch(q) {
    if (!q || q.length < 2) { pal.items = paletteDefault(); renderPalette(); return; }
    var seq = ++pal.seq;
    api("search", { q: q }).then(function (d) {
      if (seq !== pal.seq) return;
      pal.items = dedupeCandidates(d.candidates || []).slice(0, 12).map(function (c) {
        return { type: "product", title: c.name, sub: [c.marketName, c.buyCount ? "내 " + c.buyCount + "회" : "", c.price != null ? LC.won(c.price) : ""].filter(Boolean).join(" · "), img: c.img, product: c };
      });
      pal.idx = 0;
      renderPalette();
    }).catch(function () {});
  }
  function renderPalette() {
    var list = $("palList");
    if (!list) return;
    list.innerHTML = pal.items.length ? pal.items.map(function (it, i) {
      var ic = it.img ? '<img alt="" src="' + LC.esc(media(it.img)) + '">' : (it.type === "product" ? LC.icon("box", "icon-sm") : LC.icon(it.icon || "arrow", "icon-sm"));
      return '<button type="button" class="pitem" data-pi="' + i + '" aria-selected="' + (i === pal.idx ? "true" : "false") + '"><span class="ic">' + ic + "</span>" +
        "<span><b>" + LC.text(it.title) + "</b><span>" + LC.esc(it.sub || "") + '</span></span><span class="go">' + (it.type === "view" ? "이동" : "열기") + "</span></button>";
    }).join("") : '<div class="empty"><h3>결과 없음</h3><p>다른 이름으로 찾아보세요.</p></div>';
  }
  function palettePick(i) {
    var it = pal.items[i];
    if (!it) return;
    closePalette();
    if (it.type === "view") return go(it.key);
    if (it.type === "product") {
      var c = it.product;
      openDrawer({ title: c.name, image: c.img, img: c.img, price: c.price, priceNote: c.marketName || "", marketName: c.marketName, unit: c.unit, productId: c.productId, offerId: c.offerId, url: c.url, targetSuggestion: c.targetSuggestion, history: c });
      pushRecent(c);
      return;
    }
    if (it.task) {
      if (it.task.kind === "cycle") return openRebuy(it.task.r);
      if (it.task.kind === "ship") return openOrder(it.task.o);
      return openWatch(it.task.w);
    }
  }
  function bindPalette() {
    var p = $("palette");
    if (!p) return;
    p.querySelector("[data-pclose]").addEventListener("click", closePalette);
    var q = $("palQ");
    q.addEventListener("input", LC.debounce(function () { paletteSearch(q.value.trim()); }, 240));
    q.addEventListener("keydown", function (e) {
      if (e.key === "ArrowDown") { pal.idx = Math.min(pal.items.length - 1, pal.idx + 1); renderPalette(); e.preventDefault(); }
      else if (e.key === "ArrowUp") { pal.idx = Math.max(0, pal.idx - 1); renderPalette(); e.preventDefault(); }
      else if (e.key === "Enter") { palettePick(pal.idx); e.preventDefault(); }
      else if (e.key === "Escape") { closePalette(); }
    });
    $("palList").addEventListener("click", function (e) {
      var b = e.target.closest("[data-pi]");
      if (b) palettePick(Number(b.dataset.pi));
    });
    $("btnSearch").addEventListener("click", openPalette);
    document.addEventListener("keydown", function (e) {
      if ((e.metaKey || e.ctrlKey) && e.key.toLowerCase() === "k") {
        // 공용 SDK 통합 바가 붙어 있으면 ⌘K 전역 검색은 SDK가 맡는다(같은 키로 두 겹 열리지 않게)
        if (document.querySelector("[data-lets-account]")) return;
        e.preventDefault(); pal.open ? closePalette() : openPalette();
      }
      else if (e.key === "Escape") { closeDrawer(); closePalette(); }
    });
  }

  /* ------------------------------------------------------------------ 상세 열기 */
  function openWatch(w) {
    openDrawer({
      title: cleanName({ name: w.name, watchId: w.watchId, marketName: w.marketName, market: w.market }), img: w.img, price: w.latest ? w.latest.price : null,
      priceNote: w.latest ? LC.date(w.latest.observedAt) + " 관측" : "관측 없음",
      marketName: w.marketName, unit: w.unit, category: w.category, url: w.url,
      watchId: w.watchId, productId: w.productId, offerId: w.offerId, target: w.target,
      spec: null
    });
    var hist = $("drHistory");
    if (hist) {
      hist.innerHTML = '<h3>내 추적</h3><div class="dr-table">' +
        '<div class="dr-tr"><span>목표가</span><b>' + (w.target ? LC.won(w.target) : "–") + "</b></div>" +
        '<div class="dr-tr"><span>최근 구매가</span><b>' + (w.latest ? LC.won(w.latest.price) : "–") + "</b></div>" +
        (w.cycle ? '<div class="dr-tr"><span>구매 주기</span><b>' + Math.round(w.cycle.median || w.cycle) + '일' + (w.cycle.next ? " · 다음 " + LC.date(w.cycle.next) : "") + "</b></div>" : "") +
        '<div class="dr-tr"><span>상태</span><b>' + (w.status === "paused" ? "일시정지" : "추적 중") + "</b></div></div>";
    }
  }
  function openRebuy(r) {
    openDrawer({
      title: r.label, img: r.media, price: r.now, priceNote: r.now ? "다나와 최저" : "관측 없음",
      marketName: marketName(r.market), category: r.category, url: r.url, productId: r.id,
      target: r.target, spec: r.spec
    });
    var hist = $("drHistory");
    if (hist) {
      hist.innerHTML = '<h3>내 구매 이력</h3><div class="dr-table">' +
        '<div class="dr-tr"><span>구매 횟수</span><b>' + (r.buys || 0) + "회</b></div>" +
        '<div class="dr-tr"><span>평균 / 최저 / 최고</span><b>' + LC.won(r.avg) + " / " + LC.won(r.min) + " / " + LC.won(r.max) + "</b></div>" +
        '<div class="dr-tr"><span>최근 구매</span><b>' + LC.date(r.last) + "</b></div>" +
        '<div class="dr-tr"><span>주기</span><b>' + (r.cycle ? Math.round(r.cycle) + "일" : "미산출") + (r.next ? " · 다음 " + LC.date(r.next) : "") + "</b></div>" +
        (r.saving > 0 ? '<div class="dr-tr"><span>아낄 수 있음</span><b class="down">' + LC.num(r.saving) + "원 (" + r.savingPct + "%)</b></div>" : "") +
        "</div>";
    }
  }
  function openOrder(o) {
    openDrawer({
      title: marketName(o.market) + " 주문 · " + LC.date(o.date),
      price: o.total, priceNote: (o.lineCount || 0) + "개 품목 · " + (o.detail || o.status || ""),
      marketName: marketName(o.market)
    });
    var hist = $("drHistory");
    if (hist) hist.innerHTML = '<h3>주문 품목</h3><div class="dr-table">' + (o.items || []).map(function (it) {
      return '<div class="dr-tr"><span>' + LC.text(it.name) + (it.qty > 1 ? " ×" + it.qty : "") + "</span><b>" + LC.won(it.paid) + "</b></div>";
    }).join("") + "</div>" + ((o.ledger || []).length ? '<div class="ledger-extra">가계부 대조: ' + LC.text(o.ledger[0].item) + " · " + LC.won(o.ledger[0].amount) + "</div>" : "");
  }

  /* ------------------------------------------------------------------ 계정 시트 */
  var installPrompt = null;
  window.addEventListener("beforeinstallprompt", function (e) { e.preventDefault(); installPrompt = e; });
  function whoSheet() {
    var email = (state.summary && state.summary.identity) || "로그인됨";
    LC.sheet({
      title: "내 계정",
      subtitle: "Cloudflare Access 로 보호됩니다",
      render: function (b) {
        b.innerHTML = '<div class="dr-table" style="margin-bottom:12px">' +
          '<div class="dr-tr"><span>로그인</span><b>' + LC.esc(email) + "</b></div>" +
          '<div class="dr-tr"><span>데이터</span><b>Cloudflare D1 · 내 계정만</b></div></div>' +
          '<div class="dr-actions" style="grid-template-columns:1fr">' +
          (installPrompt ? '<button type="button" class="btn btn-dark" data-who="install">홈 화면에 앱 설치</button>' : "") +
          '<a class="btn btn-ghost" href="https://pyw31337.github.io/cart/" target="_blank" rel="noopener">공개 카탈로그</a>' +
          '<a class="btn btn-ghost" href="/local/">내 브라우저에서 시작</a>' +
          '<a class="btn btn-ghost" href="/cdn-cgi/access/logout">로그아웃</a>' +
          "</div>";
      },
      onAction: function (act, btn, sh) {
        if (act !== "install" || !installPrompt) return;
        installPrompt.prompt();
        installPrompt.userChoice.finally(function () { installPrompt = null; sh.close(); });
      }
    });
  }

  /* ------------------------------------------------------------------ bind */
  function bindToday() {
    var goLink = document.querySelector("[data-goto]");
    document.addEventListener("click", function (e) {
      var a = e.target.closest("[data-goto]");
      if (!a) return;
      e.preventDefault();
      go(a.dataset.goto);
    }, true);
    $("todayTasks").addEventListener("click", function (e) {
      var b = e.target.closest("[data-task]");
      if (!b) return;
      var id = b.dataset.id;
      if (b.dataset.task === "watch") {
        var w = (state.watches && state.watches.watches || []).filter(function (x) { return x.watchId === id; })[0];
        if (w) openWatch(w);
      } else if (b.dataset.task === "rebuy") {
        var r = (state.rebuy && state.rebuy.rows || []).filter(function (x) { return x.id === id; })[0];
        if (r) openRebuy(r);
      } else if (b.dataset.task === "order") {
        var o = (state.recentOrders && state.recentOrders.orders || []).filter(function (x) { return x.id === id; })[0];
        if (o) openOrder(o);
      }
    });
    $("todayJudge").addEventListener("click", function (e) {
      var b = e.target.closest("[data-task='rebuy']");
      if (!b) return;
      var r = (state.rebuy && state.rebuy.rows || []).filter(function (x) { return x.id === b.dataset.id; })[0];
      if (r) openRebuy(r);
    });
    $("savingBox").addEventListener("click", function (e) {
      var b = e.target.closest("[data-task='rebuy']");
      if (!b) return;
      var r = (state.rebuy && state.rebuy.rows || []).filter(function (x) { return x.id === b.dataset.id; })[0];
      if (r) openRebuy(r);
    });
  }

  function bindFind() {
    var q = $("findQ");
    var run = LC.debounce(function () { findRun(q.value.trim()); }, 260);
    q.addEventListener("input", function () { run(); });
    q.addEventListener("keydown", function (e) { if (e.key === "Enter") { findRun(q.value.trim()); } });
    $("findClear").addEventListener("click", function () {
      q.value = ""; $("findResults").innerHTML = ""; $("findCount").textContent = ""; q.focus();
    });
    $("findMode").addEventListener("click", function (e) {
      var b = e.target.closest("button");
      if (b) setFindMode(b.dataset.m);
    });
    $("findUrlGo").addEventListener("click", findUrl);
    $("findUrl").addEventListener("keydown", function (e) { if (e.key === "Enter") findUrl(); });
    $("findResults").addEventListener("click", function (e) {
      var b = e.target.closest("[data-find]");
      if (!b) return;
      var c = state.find.rows[Number(b.dataset.find)];
      if (!c) return;
      pushRecent(c);
      openDrawer({
        title: c.name, img: c.img || null, image: c.remoteImage || null, price: c.price,
        priceNote: c.marketName || (c.provisional ? "주소에서 읽음" : ""), marketName: c.marketName, unit: c.unit,
        url: c.url, productId: c.productId, offerId: c.offerId, targetSuggestion: c.targetSuggestion, history: c
      });
      var hist = $("drHistory");
      if (hist && c.buyCount) {
        hist.innerHTML = '<h3>내 구매 이력</h3><div class="dr-table">' +
          '<div class="dr-tr"><span>구매 횟수</span><b>' + c.buyCount + "회</b></div>" +
          '<div class="dr-tr"><span>최근 구매</span><b>' + LC.date(c.lastBought) + "</b></div>" +
          (c.minPaid ? '<div class="dr-tr"><span>최저 구매가</span><b>' + LC.won(c.minPaid) + "</b></div>" : "") + "</div>";
      }
    });
    $("recentChips").addEventListener("click", function (e) {
      var b = e.target.closest("[data-recent]");
      if (!b) return;
      q.value = b.dataset.recent;
      findRun(b.dataset.recent);
    });
    renderRecent();
  }

  function bindLedger() {
    $("ledgerNav").addEventListener("click", function (e) {
      var b = e.target.closest("button");
      if (b) switchLedger(b.dataset.sub);
    });
    $("oMarkets").addEventListener("click", function (e) {
      var c = e.target.closest(".chip");
      if (!c) return;
      state.orders.market = c.dataset.value;
      renderMarketChips();
      loadOrders(true);
    });
    $("lMarkets").addEventListener("click", function (e) {
      var c = e.target.closest(".chip");
      if (!c) return;
      state.books.market = c.dataset.value;
      renderMarketChips();
      loadBooks(true);
    });
    bindSearchInput("oQ", "oSearchBox", "oQClear", function (v) { state.orders.q = v; loadOrders(true); });
    bindSearchInput("lQ", "lSearchBox", "lQClear", function (v) { state.books.q = v; loadBooks(true); });
    ["oPeriod", "oMatch", "lMatch"].forEach(function (id) {
      $(id).addEventListener("click", function (e) {
        var b = e.target.closest("button");
        if (!b) return;
        $(id).querySelectorAll("button").forEach(function (x) { x.setAttribute("aria-pressed", x === b ? "true" : "false"); });
        if (id === "oPeriod") { state.orders.months = b.dataset.value; loadOrders(true); }
        if (id === "oMatch") { state.orders.match = b.dataset.value; loadOrders(true); }
        if (id === "lMatch") { state.books.match = b.dataset.value; loadBooks(true); }
      });
    });
    $("oMore").addEventListener("click", function (e) {
      if (e.target.closest("[data-more]")) { state.orders.offset += state.orders.limit; loadOrders(false); }
    });
    $("lMore").addEventListener("click", function (e) {
      if (e.target.closest("[data-more]")) { state.books.offset += state.books.limit; loadBooks(false); }
    });
    $("oList").addEventListener("click", function (e) {
      var b = e.target.closest("[data-order]");
      if (!b) return;
      var id = b.dataset.order;
      state.orders.open[id] = !state.orders.open[id];
      renderOrders();
    });
    $("lList").addEventListener("click", function (e) {
      var b = e.target.closest("[data-book]");
      if (!b) return;
      var r = state.books.rows.filter(function (x) { return x.id === b.dataset.book; })[0];
      if (r) {
        LC.sheet({
          title: r.item || marketName(r.market),
          subtitle: LC.date(r.date) + " · " + marketName(r.market) + " · " + LC.won(r.amount),
          render: function (b2) {
            b2.innerHTML = '<div class="dr-table">' +
              '<div class="dr-tr"><span>분류</span><b>' + LC.esc(r.category || "–") + "</b></div>" +
              '<div class="dr-tr"><span>결제수단</span><b>' + LC.esc(r.payment || "–") + "</b></div>" +
              (r.memo ? '<div class="dr-tr"><span>메모</span><b>' + LC.text(r.memo) + "</b></div>" : "") +
              (r.order ? '<div class="dr-tr"><span>연결 주문</span><b>' + LC.date(r.order.date) + " · " + LC.won(r.order.total) + "</b></div>" : '<div class="dr-tr"><span>연결 주문</span><b>미대조</b></div>') +
              "</div>";
          }
        });
      }
    });
    renderMarketChips();
  }
  function renderMarketChips() {
    var cur = state.orders.market, curL = state.books.market;
    var ms = ((state.summary && state.summary.markets) || []);
    var chips = function (mode, current) {
      var list = ms.filter(function (m) { return mode === "orders" ? m.orders > 0 : m.ledgerRows > 0; });
      return '<button type="button" class="chip" data-value="" aria-pressed="' + (!current ? "true" : "false") + '">전체</button>' +
        list.map(function (m) {
          return '<button type="button" class="chip" data-value="' + m.code + '" aria-pressed="' + (current === m.code ? "true" : "false") + '">' +
            '<i class="dot" style="--dc:' + LC.esc(m.color) + '"></i>' + LC.text(m.name) + ' <span class="count">' + (mode === "orders" ? m.orders : m.ledgerRows) + "</span></button>";
        }).join("");
    };
    var o = $("oMarkets"), l = $("lMarkets");
    if (o) o.innerHTML = chips("orders", cur);
    if (l) l.innerHTML = chips("ledger", curL);
  }
  function bindSearchInput(inputId, boxId, clearId, cb) {
    var i = $(inputId), box = $(boxId), c = $(clearId);
    if (!i) return;
    var run = LC.debounce(function () { cb(i.value.trim()); }, 260);
    i.addEventListener("input", function () { box.classList.toggle("has-value", !!i.value); run(); });
    c.addEventListener("click", function () { i.value = ""; box.classList.remove("has-value"); cb(""); i.focus(); });
  }

  function bindMisc() {
    // SDK 통합 바가 안 붙으면(스크립트 실패·오프라인) 허브 자체 계정 버튼을 되살린다
    setTimeout(function () {
      var w = $("btnWho");
      if (w && !document.querySelector("[data-lets-account]")) w.hidden = false;
    }, 2500);
    var dr = $("drawer");
    if (dr) dr.addEventListener("click", function (e) { if (e.target === dr || e.target.classList.contains("scrim")) closeDrawer(); });
    var who = $("btnWho");
    if (who) who.addEventListener("click", whoSheet);
    window.addEventListener("online", function () { showOffline(false); });
    window.addEventListener("offline", function () { showOffline(true); });
  }

  /* ------------------------------------------------------------------ boot */
  function boot() {
    paint();
    bindNav();
    bindToday();
    bindFind();
    bindLedger();
    bindMisc();
    bindPalette();
    var hashView = HASH[location.hash] || "today";
    go(hashView, { keepHash: true });
    if (/^#(orders|books|rebuy|receipts)$/.test(location.hash)) switchLedger(location.hash.slice(1), { silent: true });
    loadToday();
    if ("serviceWorker" in navigator) {
      window.addEventListener("load", function () {
        navigator.serviceWorker.register("/sw.js", { scope: "/" }).then(function () {
          // 첫 방문에는 컨트롤러가 아직 없다. 붙은 뒤 한 번만 다시 읽어 자산·API 까지 캐시한다.
          if (navigator.serviceWorker.controller) return;
          try { if (sessionStorage.getItem("lc-sw-reloaded") === "1") return; } catch (e) { /* ignore */ }
          navigator.serviceWorker.ready.then(function () {
            try { sessionStorage.setItem("lc-sw-reloaded", "1"); } catch (e) { /* ignore */ }
            location.reload();
          });
        }).catch(function () {});
      });
    }
  }

  window.Hub = {
    go: go,
    drawer: openDrawer,
    refresh: loadToday,
    state: state,
    chart: chartSVG
  };

  if (document.readyState === "loading") document.addEventListener("DOMContentLoaded", boot);
  else boot();
})();
