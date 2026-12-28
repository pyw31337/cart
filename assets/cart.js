/* 렛츠카트 통합 셸 — assets/cart.js (2026-12-11)
   한 사이트(5메뉴)가 함께 쓰는 부품만 둔다.
     · 내 것 API 호출 — lets-account 토큰을 Bearer 로 보내는 공개 경로(/tracker/api/me/*)
     · 숫자·이미지·가격 추이 스파크라인 · 드로어
   개인 데이터는 이 파일에 담지 않는다. 화면이 열려 있는 동안에만 메모리에 둔다.
   OS 기본 UI(alert·confirm·prompt·select)는 쓰지 않는다. */
(function () {
  "use strict";
  var LC = window.LC || {};
  var C = (window.Cart = window.Cart || {});

  /* base: 저장소 루트(/cart/). 각 페이지가 <script>window.CART_BASE=''</script> 로 정한다. */
  var BASE = window.CART_BASE == null ? "" : window.CART_BASE;
  C.base = BASE;
  /* 개인 조회 — Cloudflare Access 대신 lets-account 토큰으로 서버가 신원을 확인한다.
     pages.dev 에서 Cloudflare Access 가 열어 둔 공개 경로(/tracker/*) 아래에 있다. */
  C.apiBase = window.CART_API || "https://letscart.pages.dev/tracker/api/me";

  C.url = function (p) { return BASE + String(p || "").replace(/^\.?\//, ""); };
  C.media = function (p) {
    if (!p) return "";
    if (/^https?:/i.test(p)) return p;
    return C.url(String(p).replace(/^\.?\//, ""));
  };
  C.num = function (n) { return LC.num ? LC.num(n) : (n == null ? "–" : String(n)); };
  C.won = function (n) {
    if (n == null || n === "" || isNaN(Number(n))) return "–";
    return (LC.won ? LC.won(Number(n)) : Number(n).toLocaleString("ko-KR") + "원");
  };
  C.esc = function (s) { return LC.esc ? LC.esc(s == null ? "" : s) : String(s == null ? "" : s).replace(/[&<>"']/g, function (c) { return ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" })[c]; }); };
  /* 구매 링크: 원본/최저가 판매처 상품 페이지가 있으면 그곳으로, 없으면 쿠팡 상품 검색으로라도 반드시 연결 */
  C.buyUrl = function (name, url) {
    if (url && /^https?:\/\//i.test(String(url))) return String(url);
    return "https://www.coupang.com/np/search?q=" + encodeURIComponent(String(name || "").trim());
  };
  C.buyLink = function (name, url, cls) {
    var direct = !!(url && /^https?:\/\//i.test(String(url)));
    return '<a class="' + (cls || "btn btn-dark") + '" href="' + C.esc(C.buyUrl(name, url)) + '" target="_blank" rel="noopener">' +
      (direct ? "구매 페이지" : "판매처에서 찾기") + "</a>";
  };
  /* 데일리 가격 추이: 같은 날 여러 관측은 그날 최저가 1점으로 접는다 */
  C.priceStats = function (points) {
    var byDay = {};
    (points || []).forEach(function (x) {
      var d = String(Array.isArray(x) ? x[0] : (x && x.d) || "").slice(0, 10);
      var p = Number(Array.isArray(x) ? x[1] : x && x.p);
      if (!d || !isFinite(p) || p <= 0) return;
      if (byDay[d] == null || p < byDay[d]) byDay[d] = p;
    });
    var daily = Object.keys(byDay).sort().map(function (d) { return { d: d, p: byDay[d] }; });
    if (!daily.length) return { daily: [], current: null, average: null, low: null, lowDate: null, high: null, savingVsAverage: null };
    var sum = 0, low = daily[0], high = daily[0];
    daily.forEach(function (x) { sum += x.p; if (x.p < low.p) low = x; if (x.p > high.p) high = x; });
    var average = Math.round(sum / daily.length);
    var current = daily[daily.length - 1].p;
    return { daily: daily, current: current, average: average, low: low.p, lowDate: low.d, high: high.p, savingVsAverage: average - current };
  };
  C.ago = function (iso) {
    if (!iso) return "";
    var t = new Date(iso).getTime();
    if (!t) return "";
    var m = Math.round((Date.now() - t) / 60000);
    if (m < 1) return "방금";
    if (m < 60) return m + "분 전";
    var h = Math.round(m / 60);
    if (h < 24) return h + "시간 전";
    var d = Math.round(h / 24);
    return d === 1 ? "어제" : d + "일 전";
  };
  /* LDS §27 — 화면에는 KST `YYYY.MM.DD (요일) HH:MM:SS` 로만 쓴다(날짜만 있는 값은 시각 없이). */
  C.kstTime = function (iso) {
    if (!iso) return "";
    var d = new Date(iso);
    if (!d.getTime()) return "";
    var f = new Date(d.getTime() + 9 * 3600 * 1000);
    var p = function (n) { return (n < 10 ? "0" : "") + n; };
    var DOW = ["일", "월", "화", "수", "목", "금", "토"];
    var out = f.getUTCFullYear() + "." + p(f.getUTCMonth() + 1) + "." + p(f.getUTCDate()) + " (" + DOW[f.getUTCDay()] + ")";
    if (typeof iso === "string" && /^\d{4}-\d{2}-\d{2}$/.test(iso)) return out;
    return out + " " + p(f.getUTCHours()) + ":" + p(f.getUTCMinutes()) + ":" + p(f.getUTCSeconds());
  };
  /* 날짜만(YYYY-MM-DD) → `YYYY.MM.DD (요일)` (LDS §27) */
  C.kstDate = function (iso) {
    if (!iso) return "";
    var m = /^(\d{4})-(\d{2})-(\d{2})/.exec(String(iso));
    if (!m) return C.kstTime(iso);
    var f = new Date(Date.UTC(+m[1], +m[2] - 1, +m[3]));
    var DOW = ["일", "월", "화", "수", "목", "금", "토"];
    return m[1] + "." + m[2] + "." + m[3] + " (" + DOW[f.getUTCDay()] + ")";
  }; 

  /* ---------------------------------------------------------------- 인증 */
  C.token = function () { var A = window.LetsAuth; return (A && A.token) || null; };
  C.user = function () { var A = window.LetsAuth; return (A && A.user) || null; };
  /* 로그인 준비·로그인·로그아웃 때마다 콜백.
     SDK 는 defer 로 실려 화면 스크립트보다 늦게 실행될 수 있으므로, 올 때까지 잠깐 기다린다.
     SDK 가 끝내 오지 않으면(차단·오프라인) null 로 한 번 부른다. */
  C.onAuth = function (cb) {
    var attach = function (A) {
      var fire = function () { cb(A.user || null, A.token || null); };
      A.on("ready", fire);
      A.on("auth", fire);
      A.on("logout", fire);
      if (A.ready) fire();
    };
    if (window.LetsAuth) { attach(window.LetsAuth); return; }
    var tries = 0;
    (function wait() {
      if (window.LetsAuth) { attach(window.LetsAuth); return; }
      if (++tries > 100) { cb(null); return; }
      setTimeout(wait, 50);
    })();
  };
  C.openLogin = function () {
    var A = window.LetsAuth;
    if (A && typeof A.openLogin === "function") return A.openLogin();
    var btn = document.querySelector('[data-lauth="login"]');
    if (btn) btn.click();
  };

  /* 로그아웃: SDK가 서버 세션(/auth/logout)을 끊고 토큰·사용자를 지운다. */   C.logout = function () {     var A = window.LetsAuth;     if (A && typeof A.logout === "function") return A.logout();     return Promise.resolve();   };    C.me = function (path, params, opts) {
    var t = C.token();
    if (!t) return Promise.reject(new Error("login_required"));
    var u = new URL(C.apiBase + path);
    Object.keys(params || {}).forEach(function (k) {
      var v = params[k];
      if (v !== "" && v !== null && v !== undefined) u.searchParams.set(k, v);
    });
    var o = opts || {};
    return fetch(u.toString(), {
      method: o.method || "GET",
      cache: "no-store",
      headers: o.body
        ? { Authorization: "Bearer " + t, "Content-Type": "application/json", Accept: "application/json" }
        : { Authorization: "Bearer " + t, Accept: "application/json" },
      body: o.body ? JSON.stringify(o.body) : undefined,
    }).then(function (r) {
      return r.json().catch(function () { return null; }).then(function (d) {
        if (r.status === 401 || r.status === 403) throw new Error((d && d.error) || "login_required");
        if (!r.ok || !d || d.ok === false) throw new Error((d && d.error) || ("HTTP " + r.status));
        return d;
      });
    });
  };

  /* ---------------------------------------------------------------- 칩 계층
     1차 대분류(7) → 2차 소분류. 소분류가 8개를 넘으면 주요 7개만 두고 나머지는 '더 보기'. */
  /* 7 대분류 — 55개 소분류를 다나와·에누리식으로 묶는다. 분류가 없는 '확인 필요'는
     대분류에 세우지 않고 '전체'와 검색에서만 나온다(데이터 품질 표시용). */
  C.L1 = [
    { code: "food", label: "식품·생수", cats: ["food"] },
    { code: "daily", label: "생활·위생", cats: ["living", "interior"] },
    { code: "digital", label: "가전·디지털", cats: ["digital"] },
    { code: "fashion", label: "패션·뷰티", cats: ["beauty"] },
    { code: "hobby", label: "취미·반려", cats: ["pet", "sports", "books"] },
    { code: "auto", label: "자동차·공구", cats: ["auto"] },
    { code: "pass", label: "이용권·서비스", cats: ["coupon"] },
  ];

  /* 품목군 56개를 대분류로 묶는다. 그룹의 category 값이 위 목록에 없으면 기타로. */
  C.l1Of = function (cat) {
    for (var i = 0; i < C.L1.length; i++) if (C.L1[i].cats.indexOf(cat) >= 0) return C.L1[i].code;
    return "etc";
  };
  C.l1Label = function (code) {
    for (var i = 0; i < C.L1.length; i++) if (C.L1[i].code === code) return C.L1[i].label;
    return "기타";
  };

  /* ---------------------------------------------------------------- 스파크라인 */
  /* points: [{d:'2026-12-09', p:7300}, ...] 또는 [['2026-12-09',7300], ...] */
  C.spark = function (points, opts) {
    opts = opts || {};
    var pts = (points || []).map(function (x) {
      return Array.isArray(x) ? { d: x[0], p: Number(x[1]) } : { d: x.d, p: Number(x.p) };
    }).filter(function (x) { return isFinite(x.p) && x.p > 0; });
    if (pts.length < 2) return '<span class="tagline">추이 없음</span>';
    var w = 220, h = opts.height || 44, pad = 3;
    var ps = pts.map(function (x) { return x.p; });
    var lo = Math.min.apply(null, ps), hi = Math.max.apply(null, ps);
    /* 값이 거의 변하지 않으면 선이 화면을 꽉 채워 '폭등'처럼 보인다 — 최소 폭을 준다 */
    var mid = (hi + lo) / 2, minRange = Math.abs(mid) * 0.1 || 1;
    if (hi - lo < minRange) { lo = mid - minRange / 2; hi = mid + minRange / 2; }
    if (lo < 0 && mid != null) lo = Math.max(0, lo);
    var X = function (i) { return pad + (i * (w - pad * 2)) / (pts.length - 1); };
    var Y = function (p) { return h - pad - ((p - lo) * (h - pad * 2)) / (hi - lo); };
    var line = pts.map(function (x, i) { return (i ? "L" : "M") + X(i).toFixed(1) + " " + Y(x.p).toFixed(1); }).join(" ");
    var area = line + "L" + X(pts.length - 1).toFixed(1) + " " + (h - pad) + "L" + X(0).toFixed(1) + " " + (h - pad) + "Z";
    var lastUp = pts[pts.length - 1].p > pts[0].p;
    var color = opts.color || (lastUp ? "#d7263d" : "#4f8f00");
    var id = "sg" + Math.random().toString(36).slice(2, 7);
    return '<div class="spark" aria-hidden="true"><svg viewBox="0 0 ' + w + " " + h + '" preserveAspectRatio="none">' +
      '<defs><linearGradient id="' + id + '" x1="0" y1="0" x2="0" y2="1">' +
      '<stop offset="0" stop-color="' + color + '" stop-opacity=".18"/>' +
      '<stop offset="1" stop-color="' + color + '" stop-opacity="0"/></linearGradient></defs>' +
      '<path d="' + area + '" fill="url(#' + id + ')"/>' +
      '<path d="' + line + '" fill="none" stroke="' + color + '" stroke-width="1.7" stroke-linejoin="round" stroke-linecap="round"/>' +
      '<circle cx="' + X(pts.length - 1).toFixed(1) + '" cy="' + Y(pts[pts.length - 1].p).toFixed(1) + '" r="2.4" fill="' + color + '"/></svg></div>';
  };

  /* ---------------------------------------------------------------- 드로어 */
  var drawer = null;
  /* 상품 상세 드로어 — 홈·카탈로그가 같은 부품을 쓴다 */
  C.itemDrawer = function (it, grp) {
    var pts = it.points || it.history || [];
    var st = C.priceStats(pts);
    var daily = st.daily.map(function (x) { return [x.d, x.p]; });
    var current = it.price != null ? Number(it.price) : st.current;
    var low = null, high = null;
    pts.forEach(function (p) {
      var v = Number(p[1]);
      if (!isFinite(v) || v <= 0) return;
      if (low === null || v < low) low = v;
      if (high === null || v > high) high = v;
    });
    var icon = function (n) { return LC.icon ? LC.icon(n, "icon-sm") : "×"; };
    return '<div class="draw-head"><h2>' + C.esc(grp ? grp.label : "상품") + '</h2>' +
      '<button type="button" class="draw-close" data-draw-close aria-label="닫기">' + icon("close") + "</button></div>" +
      (it.image ? '<div class="draw-pic"><img src="' + C.esc(C.media(it.image)) + '" alt=""></div>' : "") +
      '<p class="draw-name">' + C.esc(it.name) + "</p>" +
      '<div class="draw-price"><span>현재가</span><b>' + (current ? C.won(current) : "가격 없음") + "</b>" +
      (it.shop ? "<span>" + C.esc(it.shop) + "</span>" : "") + "</div>" +
      '<div class="draw-sec"><h3>데일리 가격 추이</h3>' + (daily.length > 1 ? C.spark(daily, { height: 54 }) : '<p class="tagline">아직 추이를 그릴 만큼 수집되지 않았습니다.</p>') +
      (st.low != null ? '<div class="kv"><span>역대 최저가</span><b>' + C.won(st.low) + " · " + C.esc(st.lowDate) + "</b></div>" : "") +
      (st.average != null ? '<div class="kv"><span>평균가</span><b>' + C.won(st.average) + "</b></div>" : "") +
      (current && st.average != null ? '<div class="kv"><span>평균 대비 절약액</span><b>' + (st.average - current > 0 ? C.won(st.average - current) + " 아낌" : st.average - current < 0 ? C.won(current - st.average) + " 비쌈" : "평균과 같음") + "</b></div>" : "") +
        (daily.length ? '<div class="kv"><span>수집 기간</span><b>' + C.esc(daily[0][0]) + " → " + C.esc(daily[daily.length - 1][0]) + " · " + daily.length + "일</b></div>" : "") + '<div class="kv" style="border-top:0"><span>범위</span><b>' +
        (st.low != null ? C.won(st.low) + " ~ " + C.won(st.high) : "—") + "</b></div></div>" +
      '<div class="draw-sec"><h3>정보</h3>' +
      (it.brand ? '<div class="kv"><span>브랜드</span><b>' + C.esc(it.brand) + "</b></div>" : "") +
      (it.rating ? '<div class="kv"><span>평점</span><b>' + C.esc(it.rating) + " · 리뷰 " + C.num(it.reviews) + "</b></div>" : "") +
      (it.groupRank ? '<div class="kv"><span>품목군 순위</span><b>' + it.groupRank + "위</b></div>" : "") +
      "</div>" +
      '<div class="draw-actions">' +
      C.buyLink(it.name, it.url, "btn btn-dark") +
      (it.catalogUrl && it.catalogUrl !== it.url ? '<a class="btn btn-ghost" href="' + C.esc(it.catalogUrl) + '" target="_blank" rel="noopener">가격비교 카탈로그</a>' : "") +
      "</div>" +
      (grp ? '<div class="draw-sec"><a class="btn btn-ghost" style="width:100%" href="' + C.url("catalog/?group=" + encodeURIComponent(grp.slug)) + '">' + C.esc(grp.label) + " 전체 보기</a></div>" : "");
  };

  C.openDrawer = function (html, from) {
    if (!drawer) {
      drawer = document.createElement("div");
      drawer.className = "drawwrap";
      drawer.hidden = true;
      drawer.innerHTML = '<div class="bg" data-draw-close></div><aside class="panel" role="dialog" aria-modal="true" aria-label="상세"><div id="drawBody"></div></aside>';
      document.body.appendChild(drawer);
      drawer.addEventListener("click", function (e) {
        if (e.target.closest("[data-draw-close]")) C.closeDrawer();
      });
      document.addEventListener("keydown", function (e) {
        if (e.key === "Escape" && drawer && !drawer.hidden) C.closeDrawer();
      });
    }
    drawer.querySelector("#drawBody").innerHTML = html;
    drawer.hidden = false;
    document.body.classList.add("locked");
    var panel = drawer.querySelector(".panel");
    if (panel) panel.scrollTop = 0;
    var close = drawer.querySelector(".draw-close");
    if (close) close.focus({ preventScroll: true });
    /* LDS §32-2 그 자리에서 펼치기 — 누른 카드(from)에서 패널까지 이어서 펼진다 */
    if (from && LC.whenMotion && panel) {
      LC.whenMotion(function (m) { m.expandInPlace(from, function () { /* 이미 표시됨 */ }, { target: panel }); });
    }
    return drawer;
  };
  C.closeDrawer = function () {
    if (!drawer) return;
    drawer.hidden = true;
    document.body.classList.remove("locked");
  };
  C.drawerOpen = function () { return !!(drawer && !drawer.hidden); };

  /* ---------------------------------------------------------------- 공통 머리 */
  /* 머리말·탭바의 마크업은 각 페이지 HTML 이 그대로 그린다(2026-12-18).
     예전에는 여기서 메뉴를 3개로 줄이고 `.app-utils`(검색·알림·마이페이지)와
     하단 탭바를 다시 그렸는데, 탭바가 아이콘·`.tb` 클래스를 잃고 쏠리는 원인이었다.
     지금은 현재 페이지 표시(aria-current)와 아이콘 칠하기만 맡는다. */
  C.initChrome = function () {
    var page = document.body.getAttribute("data-page") || "home";
    document.querySelectorAll("[data-nav]").forEach(function (a) {
      if (a.getAttribute("data-nav") === page) a.setAttribute("aria-current", "page");
      else a.removeAttribute("aria-current");
    });
    if (LC.paintIcons) LC.paintIcons(document);     /* 헤더 마이페이지 메뉴(내 것·로그아웃) + 페이지 안 [data-logout] 버튼 공통 처리.        개인 섹션([data-private])은 로그인 전에는 숨긴다(공개 응답에 개인 값이 없어도 이중 차단). */     if (document.body.dataset.logoutWired) return;     document.body.dataset.logoutWired = "1";     var style = document.createElement("style");     style.textContent = ".me-menu{position:relative;display:inline-flex;align-items:center;gap:2px}"       + ".me-menu-btn{border:0;background:none;color:inherit;font:inherit;cursor:pointer;padding:6px 4px;line-height:1}"       + ".me-menu-pop{position:absolute;right:0;top:calc(100% + 8px);z-index:1000;min-width:168px;padding:6px;border:1px solid var(--line,#e5e7eb);border-radius:12px;background:var(--card,#fff);box-shadow:0 12px 32px rgba(0,0,0,.18)}"       + ".me-menu-pop[hidden],[data-logout][hidden],[data-private][hidden]{display:none!important}"       + ".me-menu-pop a,.me-menu-pop button{display:block;width:100%;box-sizing:border-box;padding:10px 12px;border:0;border-radius:8px;background:none;color:inherit;font:inherit;text-align:left;text-decoration:none;cursor:pointer}"       + ".me-menu-pop a:hover,.me-menu-pop button:hover{background:var(--soft,#f3f4f6)}";     document.head.appendChild(style);     var meLink = document.querySelector(".app-me");     var pop = null, menuBtn = null;     if (meLink && meLink.parentNode) {       var wrap = document.createElement("span");       wrap.className = "me-menu";       meLink.parentNode.insertBefore(wrap, meLink);       wrap.appendChild(meLink);       menuBtn = document.createElement("button");       menuBtn.type = "button";       menuBtn.className = "me-menu-btn";       menuBtn.setAttribute("aria-label", "마이페이지 메뉴");       menuBtn.setAttribute("aria-haspopup", "true");       menuBtn.setAttribute("aria-expanded", "false");       menuBtn.textContent = "▾";       pop = document.createElement("div");       pop.className = "me-menu-pop";       pop.setAttribute("role", "menu");       pop.hidden = true;       var go = document.createElement("a");       go.href = meLink.getAttribute("href") || "me/";       go.textContent = "내 것";       go.setAttribute("role", "menuitem");       var out = document.createElement("button");       out.type = "button";       out.textContent = "로그아웃";       out.setAttribute("role", "menuitem");       out.setAttribute("data-logout", "");       out.hidden = true;       pop.appendChild(go);       pop.appendChild(out);       wrap.appendChild(menuBtn);       wrap.appendChild(pop);       menuBtn.addEventListener("click", function (ev) {         ev.stopPropagation();         pop.hidden = !pop.hidden;         menuBtn.setAttribute("aria-expanded", String(!pop.hidden));       });       document.addEventListener("click", function (ev) {         if (!pop.hidden && !wrap.contains(ev.target)) { pop.hidden = true; menuBtn.setAttribute("aria-expanded", "false"); }       });       document.addEventListener("keydown", function (ev) {         if (ev.key === "Escape" && !pop.hidden) { pop.hidden = true; menuBtn.setAttribute("aria-expanded", "false"); }       });     }     document.querySelectorAll("[data-logout]").forEach(function (btn) {       btn.addEventListener("click", function () {         btn.disabled = true;         Promise.resolve(C.logout()).then(function () {           if (pop) pop.hidden = true;           if (document.body.getAttribute("data-page") === "me") location.href = C.url("") || "../";         }).catch(function () { btn.disabled = false; });       });     });     C.onAuth(function (u) {       document.querySelectorAll("[data-logout]").forEach(function (b) { b.hidden = !u; b.disabled = false; });       document.querySelectorAll("[data-private]").forEach(function (s) { s.hidden = !u; });       if (!u && pop) { pop.hidden = true; if (menuBtn) menuBtn.setAttribute("aria-expanded", "false"); }     });
  };

  /* 화면 아래 고정 탭바가 마지막 내용을 가리지 않게 */
  C.padBottom = function (px) {
    document.body.style.paddingBottom = px + "px";
  };

  if (document.readyState === "loading") document.addEventListener("DOMContentLoaded", C.initChrome);
  else C.initChrome();
})();
