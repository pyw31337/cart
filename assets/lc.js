/* 렛츠카트 — shared UI kit (Zero-System-UI)
   - 커스텀 시트/드로어, 드롭다운, 토스트, 칩, 검색
   - 네이티브 select / alert / confirm / prompt 사용 없음 */
(function () {
  "use strict";

  var LC = (window.LC = {});

  /* ------------------------------------------------------------------ format */
  LC.num = function (n) {
    if (n === null || n === undefined || isNaN(n)) return "–";
    return Math.round(n).toLocaleString("ko-KR");
  };
  LC.won = function (n) {
    if (n === null || n === undefined || isNaN(n)) return "–";
    return LC.num(n) + "원";
  };
  LC.compact = function (n) {
    if (!n) return "0";
    if (n >= 100000000) return (n / 100000000).toFixed(1).replace(/\.0$/, "") + "억";
    if (n >= 10000) return Math.round(n / 10000).toLocaleString("ko-KR") + "만";
    return LC.num(n);
  };
  var WD_KO = ["일", "월", "화", "수", "목", "금", "토"];
  LC.fmtDate = function (s) {
    if (!s) return "–";
    var raw = String(s).trim();
    var m = raw.match(/(\d{4})[-./](\d{1,2})[-./](\d{1,2})/);
    if (!m) return raw;
    var y = Number(m[1]), mo = Number(m[2]), d = Number(m[3]);
    var dt = new Date(Date.UTC(y, mo - 1, d));
    var wd = isNaN(dt.getTime()) ? "" : " (" + WD_KO[dt.getUTCDay()] + ")";
    return String(y) + "." + String(mo).padStart(2, "0") + "." + String(d).padStart(2, "0") + wd;
  };
  LC.date = LC.fmtDate;
  LC.shortDate = function (s) {
    if (!s) return "";
    var m = String(s).trim().match(/(\d{4})[-./](\d{1,2})[-./](\d{1,2})/);
    if (!m) return String(s).slice(0, 10).replace(/-/g, ".");
    return m[1].slice(2) + "." + String(Number(m[2])).padStart(2, "0") + "." + String(Number(m[3])).padStart(2, "0");
  };
  LC.splitUnitPrice = function (label) {
    var s = String(label || "").trim();
    if (!s) return { price: "", unit: "", num: null };
    var m = s.match(/^(.+?당)\s*([\d,]+원)$/);
    if (m) return { unit: m[1].trim(), price: m[2].trim(), num: Number(m[2].replace(/[^\d]/g, "")) || null };
    var m2 = s.match(/^([\d,]+원)\s*\/\s*(.+)$/);
    if (m2) return { price: m2[1].trim(), unit: m2[2].trim(), num: Number(m2[1].replace(/[^\d]/g, "")) || null };
    return { price: s, unit: "", num: Number(s.replace(/[^\d]/g, "")) || null };
  };
  LC.unitPriceHtml = function (label, cls) {
    var p = LC.splitUnitPrice(label);
    if (!p.price) return "";
    return '<span class="lc-up-stack' + (cls ? " " + LC.esc(cls) : "") + '"><b>' + LC.esc(p.price) + "</b>" +
      (p.unit ? "<small>" + LC.esc(p.unit) + "</small>" : "") + "</span>";
  };
  LC.today = function () {
    var d = new Date();
    return new Date(d.getTime() - d.getTimezoneOffset() * 60000).toISOString().slice(0, 10);
  };
  LC.dday = function (iso) {
    if (!iso) return null;
    var t = new Date(LC.today() + "T00:00:00");
    var n = new Date(String(iso).slice(0, 10) + "T00:00:00");
    if (isNaN(n)) return null;
    return Math.round((n - t) / 86400000);
  };
  LC.ddayLabel = function (days) {
    if (days === null) return "";
    if (days < 0) return "D+" + Math.abs(days) + " 도래";
    if (days === 0) return "오늘 도래";
    return "D-" + days;
  };
  LC.esc = function (s) {
    return String(s === null || s === undefined ? "" : s)
      .replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;")
      .replace(/"/g, "&quot;").replace(/'/g, "&#39;");
  };
  /* 원본 데이터에 이미 이스케이프된 엔티티가 섞여 있어(&amp; 등) 한 번 풀고 다시 이스케이프합니다. */
  LC.text = function (s) {
    var raw = String(s === null || s === undefined ? "" : s)
      .replace(/&(amp|lt|gt|quot|#39|nbsp);/g, function (m, c) {
        return { amp: "&", lt: "<", gt: ">", quot: '"', "#39": "'", nbsp: " " }[c];
      });
    return LC.esc(raw);
  };

  /* ------------------------------------------------------------------ icons */
  var P = {
    cart: '<circle cx="9" cy="20" r="1.4"/><circle cx="18" cy="20" r="1.4"/><path d="M2.5 3.5h2.2l2.4 11.2a1.6 1.6 0 0 0 1.6 1.3h8.9a1.6 1.6 0 0 0 1.6-1.2L21 7.4H6"/>',
    search: '<circle cx="11" cy="11" r="7"/><path d="m20 20-3.4-3.4"/>',
    close: '<path d="M6 6l12 12M18 6L6 18"/>',
    chevron: '<path d="m6 9 6 6 6-6"/>',
    check: '<path d="m4 12.5 5 5L20 6.5"/>',
    star: '<path d="m12 3.6 2.6 5.3 5.9.85-4.25 4.14 1 5.86L12 17l-5.25 2.75 1-5.86L3.5 9.75l5.9-.85z"/>',
    filter: '<path d="M3 6h18M6.5 12h11M10 18h4"/>',
    sort: '<path d="M4 7h13M4 12h9M4 17h5"/><path d="m17 15 3 3 3-3" transform="translate(-2 -1)"/>',
    image: '<rect x="3" y="4" width="18" height="16" rx="2.5"/><circle cx="8.5" cy="9.5" r="1.6"/><path d="m4 17 5-4.5 4 3.5 3-2.5 4 3.5"/>',
    trend: '<path d="M3 17l6-6 4 4 7-7"/><path d="M15 8h5v5"/>',
    box: '<path d="M3.5 7.5 12 3l8.5 4.5v9L12 21l-8.5-4.5z"/><path d="m3.5 7.5 8.5 4.5 8.5-4.5M12 12v9"/>',
    user: '<circle cx="12" cy="8" r="3.6"/><path d="M4.5 20a7.5 7.5 0 0 1 15 0"/>',
    lock: '<rect x="4.5" y="10.5" width="15" height="10" rx="2.5"/><path d="M8 10.5V8a4 4 0 0 1 8 0v2.5"/>',
    plus: '<path d="M12 5v14M5 12h14"/>',
    external: '<path d="M14 4h6v6"/><path d="M20 4 11 13"/><path d="M18 14v4.5a1.5 1.5 0 0 1-1.5 1.5H5.5A1.5 1.5 0 0 1 4 18.5V7.5A1.5 1.5 0 0 1 5.5 6H10"/>',
    clock: '<circle cx="12" cy="12" r="8.5"/><path d="M12 7.5V12l3 2"/>',
    wallet: '<rect x="3" y="6" width="18" height="13" rx="2.5"/><path d="M3 10h18"/><path d="M16.5 14.5h1.5"/>',
    receipt: '<path d="M6 3h12v18l-3-2-3 2-3-2-3 2z"/><path d="M9.5 8h5M9.5 12h5"/>',
    refresh: '<path d="M20 11a8 8 0 1 0-2.3 5.7"/><path d="M20 5v6h-6"/>',
    info: '<circle cx="12" cy="12" r="9"/><path d="M12 11v5.5M12 7.8v.1"/>',
    arrow: '<path d="M5 12h14M13 6l6 6-6 6"/>',
    tag: '<path d="M3.5 12.2V4.5h7.7l9.3 9.3-7.7 7.7z"/><circle cx="8" cy="8" r="1.3"/>',
    scale: '<path d="M12 3.5v17M7 20.5h10"/><path d="M4 8h16"/><path d="M4 8l-2.5 6a3 3 0 0 0 5 0z"/><path d="m20 8 2.5 6a3 3 0 0 1-5 0z"/>',
    spark: '<path d="m12 2.8 2 5.6 5.6 2-5.6 2-2 5.6-2-5.6-5.6-2 5.6-2z"/><path d="M19 15.5l.8 2.2 2.2.8-2.2.8-.8 2.2-.8-2.2-2.2-.8 2.2-.8z"/>',
    flame: '<path d="M8.5 14.5A2.5 2.5 0 0 0 11 12c0-1.38-.5-2-1-3-1.07-2.14-.22-4.05 2-6 .5 2.5 2 4.9 4 6.5 2 1.6 3 3.5 3 5.5a7 7 0 1 1-14 0c0-1.15.43-2.29 1-3a2.5 2.5 0 0 0 2.5 2.5z"/>',
    play: '<circle cx="12" cy="12" r="8.5"/><path d="m10 8.6 5.6 3.4L10 15.4z"/>',
    leaf: '<path d="M20 4c-8 0-13 3.4-13 9a5 5 0 0 0 5 5c5.6 0 8-5 8-14z"/><path d="M4 20c1.8-5.2 5-8 10-9.5"/>',
    flame: '<path d="M12 3.2c3 3.6 5.3 6 5.3 9.2a5.3 5.3 0 0 1-10.6 0c0-1.9 1.1-3.4 2.3-4.9.6 1.1 1.2 1.8 1.9 2.2.3-2.3.7-4 .9-6.5z"/>',
    more: '<circle cx="5" cy="12" r="1.7"/><circle cx="12" cy="12" r="1.7"/><circle cx="19" cy="12" r="1.7"/>'
  };
  LC.icon = function (name, cls) {
    return '<svg class="icon ' + (cls || "") + '" viewBox="0 0 24 24" aria-hidden="true">' + (P[name] || "") + "</svg>";
  };
  LC.paintIcons = function (root) {
    (root || document).querySelectorAll("[data-icon]").forEach(function (el) {
      if (el.dataset.done) return;
      el.insertAdjacentHTML("afterbegin", LC.icon(el.dataset.icon, el.dataset.iconClass || ""));
      el.dataset.done = "1";
    });
  };
  /* 아이콘 자동 페인트 — 페이지 스크립트가 따로 부르지 않아도 [data-icon]이 비지 않게 한다
     (2026-12-19: taste.html에서 마이페이지 버튼이 빈 알약으로 남던 문제). */
  if (document.readyState === "loading") document.addEventListener("DOMContentLoaded", function () { LC.paintIcons(document); });
  else LC.paintIcons(document);

  /* ------------------------------------------------------------------ toast */
  var wrap = null;
  LC.toast = function (msg, ms) {
    if (!wrap) {
      wrap = document.createElement("div");
      wrap.className = "toast-wrap";
      wrap.setAttribute("role", "status");
      wrap.setAttribute("aria-live", "polite");
      document.body.appendChild(wrap);
    }
    var el = document.createElement("div");
    el.className = "toast";
    el.textContent = msg;
    wrap.appendChild(el);
    setTimeout(function () {
      el.style.transition = "opacity .2s";
      el.style.opacity = "0";
      setTimeout(function () { el.remove(); }, 220);
    }, ms || 2200);
  };

  /* ------------------------------------------------------------------ dropdown */
  LC.dropdown = function (root, onChange) {
    var btn = root.querySelector(".dd-btn");
    var menu = root.querySelector(".dd-menu");
    var label = btn.querySelector("[data-dd-label]");
    var api = {
      value: menu.querySelector('[aria-checked="true"]')?.dataset.value || null,
      set: function (v, silent) {
        menu.querySelectorAll(".dd-item").forEach(function (it) {
          it.setAttribute("aria-checked", it.dataset.value === v ? "true" : "false");
        });
        var it = menu.querySelector('[data-value="' + v + '"]');
        if (it && label) label.textContent = it.dataset.label || it.textContent.trim();
        api.value = v;
        if (!silent && onChange) onChange(v);
      },
      close: function () { menu.classList.remove("open"); btn.setAttribute("aria-expanded", "false"); menu.style.transform = ""; menu.style.top = ""; menu.style.bottom = ""; }
    };
    btn.addEventListener("click", function (e) {
      e.stopPropagation();
      var open = menu.classList.toggle("open");
      btn.setAttribute("aria-expanded", open ? "true" : "false");
      menu.style.transform = "";
      menu.style.top = "";
      menu.style.bottom = "";
      if (open) {
        // 화면 끝에서 메뉴가 밖으로 나가지 않게 한다(320px: 우측 정렬 메뉴가 왼쪽으로 47px 넘침).
        var r = menu.getBoundingClientRect();
        var pad = 8, vw = window.innerWidth, vh = window.innerHeight;
        var dx = 0;
        if (r.left < pad) dx = pad - r.left;
        else if (r.right > vw - pad) dx = (vw - pad) - r.right;
        if (dx) menu.style.transform = "translateX(" + Math.round(dx) + "px)";
        // 320px처럼 아래 공간이 모자라면(하단 탭바 뒤로 잘림) 메뉴를 버튼 위로 연다.
        var bottomLimit = vh - pad - (document.querySelector(".tabbar") && getComputedStyle(document.querySelector(".tabbar")).display !== "none" ? 62 : 0);
        if (r.bottom > bottomLimit) {
          menu.style.top = "auto";
          menu.style.bottom = "calc(100% + 6px)";
        }
      }
    });
    menu.addEventListener("click", function (e) {
      var it = e.target.closest(".dd-item");
      if (!it) return;
      api.set(it.dataset.value);
      api.close();
    });
    document.addEventListener("click", function (e) {
      if (!root.contains(e.target)) api.close();
    });
    document.addEventListener("keydown", function (e) {
      if (e.key === "Escape") api.close();
    });
    return api;
  };

  /* ------------------------------------------------------------------ sheet */
  var openSheets = [];
  LC.sheet = function (opts) {
    var backdrop = document.createElement("div");
    backdrop.className = "backdrop";
    var el = document.createElement("div");
    el.className = "sheet " + (opts.variant || "");
    el.setAttribute("role", "dialog");
    el.setAttribute("aria-modal", "true");
    el.setAttribute("aria-label", opts.title || "상세");
    el.innerHTML =
      '<div class="sheet-head">' +
        '<div class="grab"></div>' +
        '<div class="sheet-headrow">' +
          '<div style="flex:1 1 auto;min-width:0">' +
            '<h2 class="sheet-title">' + LC.esc(opts.title || "") + "</h2>" +
            (opts.subtitle ? '<div class="muted" style="font-size:12px;font-weight:600;margin-top:2px">' + LC.esc(opts.subtitle) + "</div>" : "") +
          "</div>" +
          '<button type="button" class="sheet-close" aria-label="닫기">' + LC.icon("close") + "</button>" +
        "</div>" +
      "</div>" +
      '<div class="sheet-body"></div>' +
      (opts.footer ? '<div class="sheet-foot"></div>' : "");
    document.body.appendChild(backdrop);
    document.body.appendChild(el);
    var body = el.querySelector(".sheet-body");
    var foot = el.querySelector(".sheet-foot");
    if (opts.render) opts.render(body, api);
    if (opts.footer && foot) {
      foot.innerHTML = opts.footer;
      foot.addEventListener("click", function (e) {
        var b = e.target.closest("[data-act]");
        if (!b) return;
        if (opts.onAction) opts.onAction(b.dataset.act, b, api);
        else if (b.dataset.act === "close") api.close();
      });
    }
    var last = document.activeElement;
    var api = {
      el: el, body: body, foot: foot,
      close: function () {
        el.classList.remove("open");
        backdrop.classList.remove("open");
        document.body.classList.remove("locked");
        setTimeout(function () { el.remove(); backdrop.remove(); }, 260);
        openSheets = openSheets.filter(function (s) { return s !== api; });
        if (last && last.focus) last.focus();
        if (opts.onClose) opts.onClose();
      }
    };
    openSheets.push(api);
    el.querySelector(".sheet-close").addEventListener("click", api.close);
    backdrop.addEventListener("click", api.close);
    var onKey = function (e) {
      if (e.key === "Escape" && openSheets[openSheets.length - 1] === api) { api.close(); }
      if (e.key === "Tab") {
        var f = el.querySelectorAll('a[href],button:not([disabled]),input,textarea,[tabindex]:not([tabindex="-1"])');
        if (!f.length) return;
        var first = f[0], lastEl = f[f.length - 1];
        if (e.shiftKey && document.activeElement === first) { e.preventDefault(); lastEl.focus(); }
        else if (!e.shiftKey && document.activeElement === lastEl) { e.preventDefault(); first.focus(); }
      }
    };
    document.addEventListener("keydown", onKey);
    var origClose = api.close;
    api.close = function () { document.removeEventListener("keydown", onKey); origClose(); };
    var reveal = function () {
      backdrop.classList.add("open");
      el.classList.add("open");
      document.body.classList.add("locked");
      var c = el.querySelector(".sheet-close");
      if (c) c.focus({ preventScroll: true });
    };
    /* LDS §32-2 그 자리에서 펼치기 — opts.from(누른 카드)이 있으면 그 자리에서 시트로 펼쳐진다 */
    if (opts.from && LC.whenMotion) {
      LC.whenMotion(function (m) { m.expandInPlace(opts.from, reveal, { target: el }); });
    } else {
      requestAnimationFrame(reveal);
    }
    return api;
  };

  /* ------------------------------------------------------------------ chips */
  LC.chipGroup = function (root, onChange) {
    root.addEventListener("click", function (e) {
      var c = e.target.closest(".chip");
      if (!c || !root.contains(c)) return;
      var multi = root.dataset.multi === "true";
      if (multi) {
        c.setAttribute("aria-pressed", c.getAttribute("aria-pressed") === "true" ? "false" : "true");
      } else {
        root.querySelectorAll(".chip").forEach(function (x) { x.setAttribute("aria-pressed", "false"); });
        c.setAttribute("aria-pressed", "true");
      }
      onChange(LC.chipValues(root));
    });
  };
  LC.chipValues = function (root, attr) {
    var key = attr || "value";
    return Array.prototype.filter.call(root.querySelectorAll('.chip[aria-pressed="true"]'), function (c) {
      return c.dataset[key] !== undefined && c.dataset[key] !== "";
    }).map(function (c) { return c.dataset[key]; });
  };

  /* ------------------------------------------------------------------ misc */
  LC.debounce = function (fn, ms) {
    var t;
    return function () {
      var a = arguments, self = this;
      clearTimeout(t);
      t = setTimeout(function () { fn.apply(self, a); }, ms || 180);
    };
  };
  LC.mediaUrl = function (base, key) {
    if (!key) return null;
    return base + key.replace(/^\/+/, "");
  };
  LC.placeholder = function (name, cls) {
    return '<div class="thumb-ph ' + (cls || "") + '">' + LC.icon(name || "box", "icon-lg") + "</div>";
  };
  LC.rating = function (r, n) {
    if (!r) return "";
    return '<span class="star">' + LC.icon("star", "icon-sm") + "</span>" +
      '<span class="tnum">' + Number(r).toFixed(1) + "</span>" +
      (n ? '<span class="muted tnum">(' + LC.compact(n) + ")</span>" : "");
  };
  /* ------------------------------------------------------------------ info tooltip (커스텀·OS title 금지) */
  LC.tip = function (text, label, theme) {
    return '<button type="button" class="info" data-tip="' + LC.esc(text) + '"' +
      (theme ? ' data-tip-theme="' + LC.esc(theme) + '"' : "") +
      ' aria-label="' + LC.esc(label || "설명 보기") + '" aria-expanded="false" tabindex="0">' +
      LC.icon("info") + "</button>";
  };
  LC.tips = function () {
    if (LC._tipsBound) return;
    LC._tipsBound = true;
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
      p.setAttribute("data-theme", el.dataset.tipTheme || "dark");
      p.classList.add("on");
      var vw = window.innerWidth, vh = window.innerHeight;
      p.style.maxWidth = Math.min(280, vw - 16) + "px";
      var pw = p.offsetWidth, ph = p.offsetHeight;
      var r = el.getBoundingClientRect();
      var x = r.left + r.width / 2 - pw / 2;
      x = Math.max(8, Math.min(x, vw - pw - 8));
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
    window.addEventListener("scroll", function () { if (cur) place(cur); }, { passive: true });
    window.addEventListener("resize", hide);
  };
  if (typeof document !== "undefined") {
    if (document.readyState === "loading") document.addEventListener("DOMContentLoaded", LC.tips);
    else LC.tips();
  }

  LC.skeletonCards = function (n) {
    var out = "";
    for (var i = 0; i < n; i++) out += '<div class="card"><div class="card-hit">' +
      '<div class="thumb skel lds-skeleton" style="border:0"></div><div class="card-body" style="padding-top:4px">' +
      '<div class="skel lds-skeleton" style="height:10px;width:52px"></div>' +
      '<div class="skel lds-skeleton" style="height:14px;width:90%;margin-top:8px"></div>' +
      '<div class="skel lds-skeleton" style="height:14px;width:64%;margin-top:5px"></div>' +
      '<div class="skel lds-skeleton" style="height:18px;width:44%;margin-top:12px"></div></div></div></div>';
    return out;
  };

  /* ------------------------------------------------------------------ LDS §32 마이크로인터랙션 (v5.9.0)
     공용 SDK(sdk/lds-motion.js)는 lets-auth.js 가 비동기로 싣는다. 로드가 늦어 첫 클릭이
     누락되지 않도록 50ms 간격으로 짧게 재시도하는 whenMotion 을 모든 페이지가 쓴다. */
  LC.whenMotion = function (fn, tries) {
    var left = tries == null ? 100 : tries;
    var tick = function () {
      if (window.LDSMotion) { try { fn(window.LDSMotion); } catch (e) { /* 화면을 막지 않는다 */ } return; }
      if (left-- <= 0) return;
      setTimeout(tick, 50);
    };
    tick();
  };

  /* 01 하트 터뜨리기 — 좋아요를 새로 누를 때(aria-pressed=false) 1회.
     lets-auth 의 전역 클릭 핸들러(캡처)가 전파를 끊으므로, 같은 캡처 단계에서 먼저/같이 도는
     이 리스너가 공용 SDK 의 heartBurst 를 직접 부른다. 끄기 클릭에서는 터뜨리지 않는다. */
  document.addEventListener("click", function (e) {
    var btn = e.target && e.target.closest ? e.target.closest("[data-lets-like], [data-like]") : null;
    if (!btn || btn.getAttribute("aria-pressed") === "true") return;
    LC.whenMotion(function (m) { m.heartBurst(btn, { size: 96 }); });
  }, true);

  /* 01 보조 — 동적으로 그려지는 [data-lets-like] 좋아요 버튼에 data-lds-heart 표식을 붙인다 */
  LC.markLikes = function (root) {
    (root || document).querySelectorAll("[data-lets-like]:not([data-lds-heart])").forEach(function (b) {
      b.setAttribute("data-lds-heart", "true");
    });
  };
  if (typeof document !== "undefined" && window.MutationObserver) {
    new MutationObserver(function () { LC.markLikes(document); })
      .observe(document.documentElement, { childList: true, subtree: true });
  }
  if (typeof document !== "undefined") {
    if (document.readyState === "loading") document.addEventListener("DOMContentLoaded", function () { LC.markLikes(document); });
    else LC.markLikes(document);
  }

  /* 07 당기면 늘어나기 — 창 스크롤 페이지(documentElement.scrollTop)에서 당기면 새로고침.
     data-lds-pull 속성은 직접 바인드 직전에 붙인다 — DOMContentLoaded 자동 훅이
     html.firstElementChild(head)를 내용으로 잡지 않게. */
  LC.bindPullRefresh = function (onRefresh) {
    LC.whenMotion(function (m) {
      var de = document.documentElement;
      if (de.__ldsPullBound) return;
      var content = document.querySelector("main") || document.body;
      de.setAttribute("data-lds-pull", "64");
      m.bindPull(de, {
        content: content,
        threshold: 64,
        onRefresh: onRefresh || function () { location.reload(); },
      });
    });
  };
  if (typeof document !== "undefined") {
    var startPull = function () { LC.bindPullRefresh(); };
    if (document.readyState === "loading") document.addEventListener("DOMContentLoaded", startPull);
    else startPull();
  }
})();

/* 서비스 워커 등록 — /cart/ 스코프. manifest 위치를 기준으로 sw.js 주소를 잡아
   하위 페이지(me/, catalog/, hotdeal/, used/)에서도 같은 워커를 쓴다. */
(function () {
  if (!('serviceWorker' in navigator)) return;
  var go = function () {
    var link = document.querySelector('link[rel="manifest"]');
    var url = 'sw.js';
    if (link && link.href) {
      try { url = new URL('./sw.js', link.href).href; } catch (e) { url = 'sw.js'; }
    }
    navigator.serviceWorker.register(url).catch(function () {});
  };
  if (document.readyState === 'complete') go(); else window.addEventListener('load', go);
})();

/* ==========================================================================
   공통 비주얼 키트 — 플랫폼·몰·커뮤니티 로고/심볼(window.LCBrand),
   일관된 상품 썸네일(LC.thumb), 에누리·다나와 스펙 바로가기(LC.specSearchUrls)
   ========================================================================== */
(function () {
  "use strict";
  var LC = window.LC || (window.LC = {});
  var esc = LC.esc || function (s) {
    return String(s == null ? "" : s)
      .replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;")
      .replace(/"/g, "&quot;").replace(/'/g, "&#39;");
  };

  var BRANDS = {
    coupang:    { label: "쿠팡",       short: "C",  bg: "#E31837", fg: "#FFFFFF", kind: "mall" },
    naver:      { label: "네이버",     short: "N",  bg: "#03C75A", fg: "#FFFFFF", kind: "mall" },
    kurly:      { label: "컬리",       short: "K",  bg: "#5F0080", fg: "#FFFFFF", kind: "mall" },
    gmarket:    { label: "지마켓",     short: "G",  bg: "#00B050", fg: "#FFFFFF", kind: "mall" },
    auction:    { label: "옥션",       short: "A",  bg: "#E60012", fg: "#FFFFFF", kind: "mall" },
    "11st":     { label: "11번가",     short: "11", bg: "#FF0038", fg: "#FFFFFF", kind: "mall" },
    ssg:        { label: "SSG",        short: "S",  bg: "#FFB800", fg: "#111315", kind: "mall" },
    emart:      { label: "이마트",     short: "e",  bg: "#FFC700", fg: "#111315", kind: "mall" },
    lotteon:    { label: "롯데온",     short: "L",  bg: "#DA291C", fg: "#FFFFFF", kind: "mall" },
    homeplus:   { label: "홈플러스",   short: "H",  bg: "#D91A2A", fg: "#FFFFFF", kind: "mall" },
    ali:        { label: "알리",       short: "Al", bg: "#FF4747", fg: "#FFFFFF", kind: "mall" },
    amazon:     { label: "아마존",     short: "a",  bg: "#232F3E", fg: "#FF9900", kind: "mall" },
    ohouse:     { label: "오늘의집",   short: "⌂",  bg: "#35C5F0", fg: "#FFFFFF", kind: "mall" },
    musinsa:    { label: "무신사",     short: "M",  bg: "#111315", fg: "#FFFFFF", kind: "mall" },
    oliveyoung: { label: "올리브영",   short: "OY", bg: "#9BCE26", fg: "#111315", kind: "mall" },
    kakao:      { label: "카카오",     short: "K",  bg: "#FEE500", fg: "#191919", kind: "mall" },
    toss:       { label: "토스",       short: "T",  bg: "#0064FF", fg: "#FFFFFF", kind: "mall" },
    himart:     { label: "하이마트",   short: "HM", bg: "#E60012", fg: "#FFFFFF", kind: "mall" },
    steam:      { label: "스팀",       short: "S",  bg: "#1B2838", fg: "#66C0F4", kind: "mall" },
    epic:       { label: "에픽",       short: "E",  bg: "#2A2A2A", fg: "#FFFFFF", kind: "mall" },
    gog:        { label: "GOG",        short: "G",  bg: "#86328A", fg: "#FFFFFF", kind: "mall" },
    thirty:     { label: "떠리몰",     short: "30", bg: "#FF6B00", fg: "#FFFFFF", kind: "mall" },
    daiso:      { label: "다이소",     short: "D",  bg: "#E60012", fg: "#FFFFFF", kind: "mall" },
    costco:     { label: "코스트코",   short: "C",  bg: "#005DAA", fg: "#FFFFFF", kind: "mall" },
    megamart:   { label: "메가마트",   short: "M",  bg: "#E11D48", fg: "#FFFFFF", kind: "mall" },
    gsshop:     { label: "GS샵",       short: "GS", bg: "#00A88F", fg: "#FFFFFF", kind: "mall" },
    cjonstyle:  { label: "CJ온스타일", short: "CJ", bg: "#6D28D9", fg: "#FFFFFF", kind: "mall" },
    hmall:      { label: "Hmall",      short: "H",  bg: "#00704A", fg: "#FFFFFF", kind: "mall" },
    kyobo:      { label: "교보문고",   short: "교", bg: "#0054A6", fg: "#FFFFFF", kind: "mall" },
    aladin:     { label: "알라딘",     short: "알", bg: "#0078D7", fg: "#FFFFFF", kind: "mall" },
    yes24:      { label: "예스24",     short: "24", bg: "#0080FF", fg: "#FFFFFF", kind: "mall" },
    baemin:     { label: "배민",       short: "배", bg: "#2AC1BC", fg: "#FFFFFF", kind: "mall" },
    "29cm":     { label: "29CM",       short: "29", bg: "#111315", fg: "#FFFFFF", kind: "mall" },
    wconcept:   { label: "W컨셉",      short: "W",  bg: "#111315", fg: "#FFFFFF", kind: "mall" },
    daesang:    { label: "대상웰라이프", short: "대", bg: "#16A34A", fg: "#FFFFFF", kind: "mall" },
    danawa:     { label: "다나와",     short: "다", bg: "#0066CC", fg: "#FFFFFF", kind: "spec" },
    enuri:      { label: "에누리",     short: "에", bg: "#00A859", fg: "#FFFFFF", kind: "spec" },
    ppomppu:    { label: "뽐뿌",       short: "뽐", bg: "#2B6CB0", fg: "#FFFFFF", kind: "comm" },
    ppomppu2:   { label: "뽐뿌(휴대폰)", short: "뽐", bg: "#1E40AF", fg: "#FFFFFF", kind: "comm" },
    fmkorea:    { label: "에펨코리아", short: "펨", bg: "#1D4ED8", fg: "#FFFFFF", kind: "comm" },
    ruliweb:    { label: "루리웹",     short: "루", bg: "#1E3A8A", fg: "#FFFFFF", kind: "comm" },
    algumon:    { label: "알구몬",     short: "알", bg: "#FF5A36", fg: "#FFFFFF", kind: "comm" },
    dealbada:   { label: "딜바다",     short: "딜", bg: "#0284C7", fg: "#FFFFFF", kind: "comm" },
    clien:      { label: "클리앙",     short: "클", bg: "#243B53", fg: "#FFFFFF", kind: "comm" },
    eomisae:    { label: "어미새",     short: "어", bg: "#18181B", fg: "#FFFFFF", kind: "comm" },
    quasarzone: { label: "퀘이사존",   short: "퀘", bg: "#F97316", fg: "#FFFFFF", kind: "comm" },
    arca:       { label: "아카라이브", short: "아", bg: "#3B82F6", fg: "#FFFFFF", kind: "comm" },
    bunjang:    { label: "번개장터",   short: "⚡", bg: "#D80C18", fg: "#FFFFFF", kind: "used" },
    daangn:     { label: "당근",       short: "당", bg: "#FF6F0F", fg: "#FFFFFF", kind: "used" },
    joongna:    { label: "중고나라",   short: "중", bg: "#00C73C", fg: "#FFFFFF", kind: "used" },
    hellomarket:{ label: "헬로마켓",   short: "헬", bg: "#00B5AD", fg: "#FFFFFF", kind: "used" },
    kream:      { label: "크림",       short: "K",  bg: "#222222", fg: "#FFFFFF", kind: "used" }
  };

  var ALIASES = [
    [/coupang|쿠팡|로켓/i, "coupang"],
    [/naver|네이버|스마트스토어|네쇼/i, "naver"],
    [/kurly|컬리|마켓컬리/i, "kurly"],
    [/gmarket|지마켓|g마켓/i, "gmarket"],
    [/auction|옥션/i, "auction"],
    [/11st|11번가/i, "11st"],
    [/ssg|쓱닷컴|신세계몰/i, "ssg"],
    [/emart|이마트/i, "emart"],
    [/lotteon|롯데온|롯데몰/i, "lotteon"],
    [/homeplus|홈플러스/i, "homeplus"],
    [/ali|알리/i, "ali"],
    [/amazon|아마존/i, "amazon"],
    [/ohouse|오늘의집/i, "ohouse"],
    [/musinsa|무신사/i, "musinsa"],
    [/oliveyoung|올리브영/i, "oliveyoung"],
    [/kakao|카카오|톡딜/i, "kakao"],
    [/toss|토스/i, "toss"],
    [/himart|하이마트/i, "himart"],
    [/steam|스팀/i, "steam"],
    [/epic|에픽/i, "epic"],
    [/^gog$/i, "gog"],
    [/thirty|떠리몰/i, "thirty"],
    [/daiso|다이소/i, "daiso"],
    [/costco|코스트코/i, "costco"],
    [/megamart|메가마트/i, "megamart"],
    [/gsshop|gs샵|gs홈/i, "gsshop"],
    [/cjonstyle|cj온/i, "cjonstyle"],
    [/hmall|현대몰/i, "hmall"],
    [/kyobo|교보/i, "kyobo"],
    [/aladin|알라딘/i, "aladin"],
    [/yes24|예스24/i, "yes24"],
    [/baemin|배민|배달의민족/i, "baemin"],
    [/29cm/i, "29cm"],
    [/wconcept|w컨셉/i, "wconcept"],
    [/daesang|대상웰/i, "daesang"],
    [/danawa|다나와/i, "danawa"],
    [/enuri|에누리/i, "enuri"],
    [/ppomppu2|뽐뿌(휴대폰)/i, "ppomppu2"],
    [/ppomppu|뽐뿌/i, "ppomppu"],
    [/fmkorea|에펨|펨코/i, "fmkorea"],
    [/ruliweb|루리웹/i, "ruliweb"],
    [/algumon|알구몬/i, "algumon"],
    [/dealbada|딜바다/i, "dealbada"],
    [/clien|클리앙/i, "clien"],
    [/eomisae|어미새/i, "eomisae"],
    [/quasarzone|퀘이사존/i, "quasarzone"],
    [/arca|아카라이브/i, "arca"],
    [/bunjang|번개장터/i, "bunjang"],
    [/daangn|당근/i, "daangn"],
    [/joongna|중고나라/i, "joongna"],
    [/hellomarket|헬로마켓/i, "hellomarket"],
    [/kream|크림/i, "kream"]
  ];

  function resolveKey(raw) {
    var s = String(raw || "").trim();
    if (!s) return null;
    var low = s.toLowerCase();
    if (BRANDS[low]) return low;
    for (var i = 0; i < ALIASES.length; i++) {
      if (ALIASES[i][0].test(s)) return ALIASES[i][1];
    }
    return null;
  }

  function brandInfo(raw) {
    var k = resolveKey(raw);
    if (k && BRANDS[k]) {
      var b = BRANDS[k];
      return { key: k, label: b.label, short: b.short, bg: b.bg, fg: b.fg, kind: b.kind };
    }
    var txt = String(raw || "").trim();
    var ch = txt ? txt.slice(0, 1).toUpperCase() : "•";
    return { key: null, label: txt || "기타", short: ch, bg: "#5A6058", fg: "#FFFFFF", kind: "other" };
  }

  function symbolSvg(raw, size, cls) {
    var info = brandInfo(raw);
    var sz = Number(size) || 16;
    var fs = info.short.length > 1 ? Math.round(sz * 0.44) : Math.round(sz * 0.58);
    var c = "lc-bsym" + (cls ? " " + esc(cls) : "");
    return '<svg class="' + c + '" width="' + sz + '" height="' + sz + '" viewBox="0 0 24 24" aria-hidden="true" focusable="false">' +
      '<rect width="24" height="24" rx="6" fill="' + info.bg + '"/>' +
      '<text x="12" y="16.2" text-anchor="middle" fill="' + info.fg + '" font-family="Pretendard,-apple-system,sans-serif" font-weight="900" font-size="' + (info.short.length > 1 ? 10.5 : 13.5) + '">' + esc(info.short) + '</text>' +
      '</svg>';
  }

  function badgeHtml(raw, opts) {
    opts = opts || {};
    var info = brandInfo(raw);
    var label = opts.name || (String(raw || "").trim() || info.label);
    var sz = opts.size || 15;
    var cls = "lc-pbadge" + (opts.compact ? " lc-pbadge--sm" : "") + (opts.cls ? " " + esc(opts.cls) : "");
    return '<span class="' + cls + '" data-brand="' + esc(info.key || "other") + '">' +
      symbolSvg(info.key || raw, sz) + '<span>' + esc(label) + '</span></span>';
  }

  window.LCBrand = {
    BRANDS: BRANDS,
    key: resolveKey,
    info: brandInfo,
    symbol: symbolSvg,
    badge: badgeHtml
  };
  LC.brand = window.LCBrand;

  /* 일관된 상품 썸네일 렌더러 — 이미지 누락/오류 시 카테고리 이모지 플레이스홀더 */
  var IMG_BLOCKED_RE = /^https?:\/\/([a-z0-9-]+\.)?quasarzone\.com\//i;
  LC.__thumbErr = function (img) {
    var wrap = img && img.parentNode;
    if (!wrap) return;
    wrap.classList.add("lc-thumb--ph");
    wrap.innerHTML = '<span class="lc-thumb-em" aria-hidden="true">' + esc(img.getAttribute("data-em") || "🛒") + '</span>';
  };
  LC.thumb = function (opts) {
    opts = opts || {};
    var src = opts.src || "";
    if (src && window.Cart && window.Cart.media && !/^https?:/i.test(src)) src = window.Cart.media(src);
    var em = opts.emoji || "🛒";
    var sz = opts.size || "sm";
    var cls = "lc-thumb lc-thumb--" + esc(sz) + (opts.cls ? " " + esc(opts.cls) : "");
    var alt = opts.alt || "";
    if (src && !IMG_BLOCKED_RE.test(src)) {
      return '<span class="' + cls + '"><img src="' + esc(src) + '" alt="' + esc(alt) +
        '" loading="eager" decoding="async" referrerpolicy="no-referrer" data-em="' + esc(em) +
        '" onerror="window.LC&&LC.__thumbErr(this)"></span>';
    }
    return '<span class="' + cls + ' lc-thumb--ph" aria-hidden="true"><span class="lc-thumb-em">' + esc(em) + '</span></span>';
  };

  /* 에누리·다나와 스펙 검색 URL 생성 */
  LC.specSearchUrls = function (productName, brand) {
    var s = String(productName || "").trim();
    s = s
      .replace(/\[[^\]]*\]/g, " ")
      .replace(/【[^】]*】/g, " ")
      .replace(/\([^)]*(원|무배|유배|배송|할인|쿠폰|체감|최종|적립|스토어|특가|무료|카드|만)[^)]*\)/gi, " ")
      .replace(/\b\d{1,3}(?:,\d{3})+\s*원?\b/g, " ")
      .replace(/\b\d+(?:\.\d+)?\s*만\s*원?\b/g, " ")
      .replace(/\b(무배|무료배송|로켓배송|로켓와우|특가|초특가|역대가|최저가|체감가|최종가|할인|쿠폰적용|카드할인|당일발송|사은품|증정|국내정발)\b/gi, " ")
      .replace(/[\/|·•~!?*+,]+/g, " ")
      .replace(/\s+/g, " ")
      .trim();
    var cb = String(brand || "").trim();
    if (cb && !/^(기타|불명|\[불명\]|없음|-)$/i.test(cb) && s.toLowerCase().indexOf(cb.toLowerCase()) < 0) {
      s = (cb + " " + s).trim();
    }
    if (s.length > 52) {
      var ws = s.split(" "), acc = "";
      for (var i = 0; i < ws.length; i++) {
        if ((acc + " " + ws[i]).trim().length > 52) break;
        acc = (acc + " " + ws[i]).trim();
      }
      if (acc.length >= 4) s = acc;
    }
    var q = s || String(productName || "").trim().slice(0, 48);
    return {
      query: q,
      enuri: "https://www.enuri.com/search.jsp?keyword=" + encodeURIComponent(q),
      danawa: "https://search.danawa.com/dsearch.php?query=" + encodeURIComponent(q)
    };
  };

  LC.specLinksHtml = function (productName, brand, opts) {
    opts = opts || {};
    var urls = LC.specSearchUrls(productName, brand);
    var compact = !!opts.compact;
    if (compact) {
      return '<span class="lc-spec-links lc-spec-links--sm">' +
        '<a class="lc-spec-pill" href="' + esc(urls.enuri) + '" target="_blank" rel="noopener" title="에누리에서 상품 스펙 검색">' + symbolSvg("enuri", 13) + '<span>에누리 스펙</span></a>' +
        '<a class="lc-spec-pill" href="' + esc(urls.danawa) + '" target="_blank" rel="noopener" title="다나와에서 상품 스펙 검색">' + symbolSvg("danawa", 13) + '<span>다나와 스펙</span></a>' +
        '</span>';
    }
    return '<div class="lc-spec-links">' +
      '<a class="lc-spec-btn" href="' + esc(urls.enuri) + '" target="_blank" rel="noopener">' + symbolSvg("enuri", 16) + '<span>에누리에서 스펙 보기</span></a>' +
      '<a class="lc-spec-btn" href="' + esc(urls.danawa) + '" target="_blank" rel="noopener">' + symbolSvg("danawa", 16) + '<span>다나와에서 스펙 보기</span></a>' +
      '</div>';
  };

  /* ==========================================================================
     상품 스펙 스마트 그룹핑 (LC.groupSpecs) & 다나와형 상품 직접 비교 (window.LCCompare)
     ========================================================================== */
  var SPEC_GROUPS = [
    { id: "basic", title: "기본 정보", icon: "📋", re: /브랜드|제조사|품목|유형|종류|형태|맛|향|색상|컬러|모델|시리즈|등급|용도|대상|연령|성별|피부|구분|제품명|카테고리|분류|부위|원두|로스팅/i },
    { id: "pack", title: "용량 · 구성", icon: "📦", re: /용량|중량|무게|수량|개수|구성|포장|입수|개당|총중량|크기|사이즈|규격|치수|길이|너비|높이|두께|매수|롤|복용기간|일분|인분|단위|부피|캡슐수|정수/i },
    { id: "usage", title: "섭취 · 사용 정보", icon: "✨", re: /섭취|복용|사용|조리|보관|유통|소비기한|제조일|세탁|세척|주의|권장|방법|횟수|기능성|효능|효과|개봉|해동|가열|냉장|냉동/i },
    { id: "origin", title: "원산지 · 인증", icon: "🛡️", re: /원산지|제조국|생산지|수입|인증|haccp|해썹|무항생제|유기농|친환경|건강기능식품|kc|안전|원재료|주원료|원료|성분명|알레르기|표시|품목보고/i },
    { id: "nutri", title: "영양성분", icon: "🧪", re: /열량|칼로리|kcal|탄수화물|당류|단백질|지방|포화|트랜스|콜레스테롤|나트륨|비타민|칼슘|철분|아연|마그네슘|엽산|나이아신|판토텐산|비오틴|오메가|유산균|식이섬유|루테인|셀렌|구리|망간|요오드|크롬|몰리브덴|칼륨|카페인|타우린|콜라겐|단위당|영양/i },
    { id: "detail", title: "상세 사양", icon: "⚙️", re: /.*/ }
  ];

  LC.groupSpecs = function (rows) {
    var tags = [];
    var buckets = {};
    SPEC_GROUPS.forEach(function (g) { buckets[g.id] = []; });
    var inNutri = false;
    (rows || []).forEach(function (r) {
      var k = String(Array.isArray(r) ? r[0] : (r && r.k != null ? r.k : "")).trim();
      var v = String(Array.isArray(r) ? r[1] : (r && r.v != null ? r.v : "")).trim();
      if (!v || v === "-" || v === "–") return;
      if (!k && /^\[.*\]$/.test(v)) { inNutri = /영양/.test(v); return; }
      if (!k) { if (tags.indexOf(v) < 0) tags.push(v); return; }
      if (inNutri) { buckets.nutri.push({ k: k, v: v }); return; }
      for (var i = 0; i < SPEC_GROUPS.length; i++) {
        if (SPEC_GROUPS[i].re.test(k)) {
          buckets[SPEC_GROUPS[i].id].push({ k: k, v: v });
          break;
        }
      }
    });
    var groups = SPEC_GROUPS.filter(function (g) { return buckets[g.id].length > 0; }).map(function (g) {
      return { id: g.id, title: g.title, icon: g.icon, rows: buckets[g.id] };
    });
    return { tags: tags, groups: groups };
  };

  /* ---------------------------------------------------------------- 비교함 (LCCompare) */
  (function initCompare() {
    var KEY = "lc_compare_v1";
    var MAX = 4;
    var REG = {};
    var DATA_CACHE = {};

    function baseUrl(rel) {
      if (window.Cart && typeof window.Cart.url === "function") return window.Cart.url(rel);
      var p = (typeof location !== "undefined" && location.pathname) || "/";
      var depth = /\/(catalog|hotdeal|used|me|my|hub|local|tracker|admin)\//.test(p) ? "../" : "";
      return depth + rel;
    }

    function loadList() {
      try {
        var raw = localStorage.getItem(KEY);
        var arr = raw ? JSON.parse(raw) : [];
        return Array.isArray(arr) ? arr.slice(0, MAX) : [];
      } catch (e) { return []; }
    }
    function saveList(arr) {
      try { localStorage.setItem(KEY, JSON.stringify((arr || []).slice(0, MAX))); } catch (e) {}
    }

    function normalizeItem(it) {
      if (!it) return null;
      var id = String(it.id || it.clusterId || it.key || it.name || "").trim();
      if (!id) return null;
      var up = LC.splitUnitPrice(it.unitLabel || "");
      var unitNum = it.unitPrice != null && isFinite(Number(it.unitPrice)) ? Number(it.unitPrice) : up.num;
      var pts = Array.isArray(it.points) ? it.points.slice(-30) : [];
      return {
        id: id,
        rawId: String(it.rawId || it.id || "").replace(/^(c:|t:|hd:)/, ""),
        src: it.src || "catalog",
        name: String(it.name || it.title || it.canonicalTitle || "상품"),
        brand: String(it.brand || ""),
        image: String(it.image || ""),
        emoji: String(it.emoji || "🛒"),
        group: String(it.group || ""),
        price: it.price != null && isFinite(Number(it.price)) ? Number(it.price) : null,
        unitLabel: String(it.unitLabel || ""),
        unitPrice: unitNum,
        rating: it.rating != null && isFinite(Number(it.rating)) ? Number(it.rating) : null,
        reviews: it.reviews != null && isFinite(Number(it.reviews)) ? Number(it.reviews) : null,
        mall: String(it.mall || it.shop || it.latestMarketLabel || ""),
        url: String(it.url || ""),
        points: pts,
        priceMin: it.priceMin != null ? Number(it.priceMin) : null,
        priceAvg: it.priceAvg != null ? Number(it.priceAvg) : null,
        priceMax: it.priceMax != null ? Number(it.priceMax) : null,
        specs: Array.isArray(it.specs) ? it.specs : [],
        tags: Array.isArray(it.tags) ? it.tags : []
      };
    }

    function fetchJsonOnce(key, rel) {
      if (!DATA_CACHE[key]) {
        DATA_CACHE[key] = fetch(baseUrl(rel), { cache: "default" })
          .then(function (r) { if (!r.ok) throw new Error(r.status); return r.json(); })
          .catch(function () { DATA_CACHE[key] = null; return null; });
      }
      return DATA_CACHE[key];
    }

    function enrichItems(items) {
      var needCat = items.some(function (x) { return (!x.specs || !x.specs.length) && x.src === "catalog"; });
      var needTr = items.some(function (x) { return (!x.specs || !x.specs.length) && x.src === "trending"; });
      var ps = [
        needCat ? fetchJsonOnce("catalog", "data/catalog.json") : Promise.resolve(null),
        needTr ? fetchJsonOnce("trending", "data/trending_details.json") : Promise.resolve(null)
      ];
      return Promise.all(ps).then(function (res) {
        var cat = res[0], tr = res[1];
        return items.map(function (it) {
          var copy = Object.assign({}, it);
          if ((!copy.specs || !copy.specs.length) && copy.src === "catalog" && cat && cat.products) {
            var p = cat.products.filter(function (x) { return x.id === copy.rawId || x.id === copy.id || x.name === copy.name; })[0];
            if (p) {
              if (p.specTable && p.specTable.length) copy.specs = p.specTable.map(function (s) { return { k: s.k, v: s.v }; });
              if (!copy.points.length && p.points) copy.points = p.points.slice(-30);
              if (p.rebuy) {
                if (copy.priceMin == null && p.rebuy.min) copy.priceMin = p.rebuy.min;
                if (copy.priceAvg == null && p.rebuy.avg) copy.priceAvg = p.rebuy.avg;
                if (copy.priceMax == null && p.rebuy.max) copy.priceMax = p.rebuy.max;
                if (!copy.unitLabel && p.rebuy.unitAvg != null) {
                  copy.unitLabel = (p.rebuy.unitLabel || "단위당") + " " + LC.won(p.rebuy.unitAvg);
                  copy.unitPrice = p.rebuy.unitAvg;
                }
              }
            }
          }
          if ((!copy.specs || !copy.specs.length) && copy.src === "trending" && tr && tr.items) {
            var d = tr.items[copy.rawId] || tr.items[copy.id];
            if (d && d.specs && d.specs.length) {
              copy.specs = d.specs.map(function (s) { return { k: s.k, v: s.v }; });
            }
          }
          if ((!copy.specs || !copy.specs.length) && copy.group) {
            copy.specs = [{ k: "카테고리", v: copy.group }];
          }
          return copy;
        });
      });
    }

    function miniLineSvg(pts) {
      var list = (pts || []).map(function (x) {
        return Array.isArray(x) ? Number(x[1]) : Number(x && (x.p || x.price));
      }).filter(function (v) { return isFinite(v) && v > 0; });
      if (list.length < 2) return '<span class="lc-cmp-muted">추이 데이터 없음</span>';
      var W = 132, H = 34, P = 4;
      var lo = Math.min.apply(null, list), hi = Math.max.apply(null, list);
      var span = Math.max(1, hi - lo);
      var coords = list.map(function (v, i) {
        var x = P + (i / (list.length - 1)) * (W - P * 2);
        var y = H - P - ((v - lo) / span) * (H - P * 2);
        return [x, y];
      });
      var d = coords.map(function (c, i) { return (i ? "L" : "M") + c[0].toFixed(1) + "," + c[1].toFixed(1); }).join(" ");
      var area = d + " L" + coords[coords.length - 1][0].toFixed(1) + "," + (H - P) + " L" + coords[0][0].toFixed(1) + "," + (H - P) + " Z";
      var last = coords[coords.length - 1];
      var stroke = list[list.length - 1] < list[0] ? "#3f7400" : list[list.length - 1] > list[0] ? "#c9382b" : "#4b5563";
      return '<svg class="lc-cmp-spark" width="' + W + '" height="' + H + '" viewBox="0 0 ' + W + ' ' + H + '" role="img" aria-label="가격 추이">' +
        '<path d="' + area + '" fill="' + stroke + '" fill-opacity="0.1"/>' +
        '<path d="' + d + '" fill="none" stroke="' + stroke + '" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"/>' +
        '<circle cx="' + last[0].toFixed(1) + '" cy="' + last[1].toFixed(1) + '" r="3" fill="' + stroke + '"/>' +
        '</svg>';
    }

    function syncButtons() {
      var ids = {};
      loadList().forEach(function (x) { ids[x.id] = true; });
      var btns = document.querySelectorAll("[data-compare-id]");
      Array.prototype.forEach.call(btns, function (b) {
        var on = !!ids[b.getAttribute("data-compare-id")];
        b.setAttribute("aria-pressed", on ? "true" : "false");
        b.classList.toggle("is-on", on);
        var lbl = b.querySelector(".lc-cmp-lbl");
        if (lbl) lbl.textContent = on ? "비교중" : "비교";
      });
    }

    function renderBar() {
      var list = loadList();
      var bar = document.getElementById("lcCompareBar");
      if (!list.length) {
        if (bar) bar.remove();
        return;
      }
      if (!bar) {
        bar = document.createElement("div");
        bar.id = "lcCompareBar";
        bar.className = "lc-cmp-bar";
        bar.setAttribute("role", "region");
        bar.setAttribute("aria-label", "상품 비교함");
        document.body.appendChild(bar);
      }
      var thumbs = list.map(function (it) {
        var img = LC.thumb ? LC.thumb({ src: it.image, emoji: it.emoji, size: "xs", alt: it.name }) : "";
        return '<div class="lc-cmp-chip" title="' + esc(it.name) + '">' + img +
          '<span class="lc-cmp-chip-nm">' + esc(it.name) + '</span>' +
          '<button type="button" class="lc-cmp-chip-x" data-cmp-rm="' + esc(it.id) + '" aria-label="비교함에서 제거">×</button></div>';
      }).join("");
      bar.innerHTML =
        '<div class="lc-cmp-bar-in">' +
          '<div class="lc-cmp-bar-head"><b>비교함</b><span>' + list.length + '/' + MAX + '</span></div>' +
          '<div class="lc-cmp-chips">' + thumbs + '</div>' +
          '<div class="lc-cmp-bar-acts">' +
            '<button type="button" class="lc-cmp-clear" data-cmp-clear="1">비우기</button>' +
            '<button type="button" class="lc-cmp-go" data-cmp-open="1"' + (list.length < 2 ? ' title="2개 이상 담으면 더 정확히 비교할 수 있어요"' : '') + '>비교표 보기 (' + list.length + ')</button>' +
          '</div>' +
        '</div>';
    }

    var diffOnly = false;
    function renderModal(enriched) {
      var modal = document.getElementById("lcCompareModal");
      if (!modal) {
        modal = document.createElement("div");
        modal.id = "lcCompareModal";
        modal.className = "lc-cmp-modal";
        modal.setAttribute("role", "dialog");
        modal.setAttribute("aria-modal", "true");
        modal.setAttribute("aria-label", "상품 직접 비교");
        document.body.appendChild(modal);
      }
      if (!enriched.length) { modal.remove(); return; }

      var prices = enriched.map(function (x) { return x.price; }).filter(function (v) { return v != null && v > 0; });
      var minPrice = prices.length ? Math.min.apply(null, prices) : null;
      var uPrices = enriched.map(function (x) { return x.unitPrice; }).filter(function (v) { return v != null && v > 0; });
      var minUnit = uPrices.length ? Math.min.apply(null, uPrices) : null;
      var ratings = enriched.map(function (x) { return x.rating; }).filter(function (v) { return v != null && v > 0; });
      var maxRating = ratings.length ? Math.max.apply(null, ratings) : null;

      // Group specs across all products
      var parsed = enriched.map(function (x) { return LC.groupSpecs(x.specs || []); });
      var groupMap = {};
      SPEC_GROUPS.forEach(function (g) { groupMap[g.id] = { meta: g, keys: [] }; });
      parsed.forEach(function (pg) {
        pg.groups.forEach(function (g) {
          g.rows.forEach(function (r) {
            if (groupMap[g.id].keys.indexOf(r.k) < 0) groupMap[g.id].keys.push(r.k);
          });
        });
      });

      var colHead = enriched.map(function (it) {
        var img = LC.thumb ? LC.thumb({ src: it.image, emoji: it.emoji, size: "lg", alt: it.name, cls: "lc-cmp-th-img" }) : "";
        var cleanB = it.brand && !/^\[?불명\]?$/.test(it.brand) ? '<span class="lc-cmp-brand">' + esc(it.brand) + "</span>" : "";
        var urls = LC.specSearchUrls ? LC.specSearchUrls(it.name, it.brand) : null;
        return '<th class="lc-cmp-col">' +
          '<button type="button" class="lc-cmp-col-rm" data-cmp-rm="' + esc(it.id) + '" aria-label="제거">×</button>' +
          '<div class="lc-cmp-col-top">' + img + cleanB + '<div class="lc-cmp-col-nm">' + esc(it.name) + '</div></div>' +
          '<div class="lc-cmp-col-links">' +
            (it.url ? '<a class="lc-cmp-buy" href="' + esc(it.url) + '" target="_blank" rel="noopener sponsored">판매처</a>' : "") +
            (urls ? '<a class="lc-cmp-ext" href="' + esc(urls.danawa) + '" target="_blank" rel="noopener">다나와</a>' : "") +
          '</div></th>';
      }).join("");

      function rowHtml(label, cells, forceDiff) {
        var norm = cells.map(function (c) { return String(c.raw == null ? "" : c.raw).trim(); });
        var unique = norm.filter(function (v, i) { return v && norm.indexOf(v) === i; });
        var isDiff = forceDiff != null ? forceDiff : (unique.length > 1 || (unique.length === 1 && norm.some(function (v) { return !v; })));
        if (diffOnly && !isDiff) return "";
        return '<tr class="' + (isDiff ? "is-diff" : "") + '"><th>' + esc(label) + "</th>" +
          cells.map(function (c) { return '<td class="' + (c.cls || "") + '">' + c.html + "</td>"; }).join("") + "</tr>";
      }

      var coreRows = [
        rowHtml("현재가 · 최저가", enriched.map(function (it) {
          var isMin = minPrice != null && it.price === minPrice && prices.length > 1;
          return {
            raw: it.price,
            cls: isMin ? "is-best" : "",
            html: it.price != null
              ? '<div class="lc-cmp-price"><b>' + LC.won(it.price) + "</b>" + (isMin ? '<i class="lc-cmp-win">최저가</i>' : "") + "</div>"
              : '<span class="lc-cmp-muted">–</span>'
          };
        }), true),
        rowHtml("단위가격", enriched.map(function (it) {
          var isMin = minUnit != null && it.unitPrice === minUnit && uPrices.length > 1;
          return {
            raw: it.unitLabel,
            cls: isMin ? "is-best" : "",
            html: it.unitLabel
              ? '<div class="lc-cmp-up-cell">' + LC.unitPriceHtml(it.unitLabel) + (isMin ? '<i class="lc-cmp-win">단가 최저</i>' : "") + "</div>"
              : '<span class="lc-cmp-muted">–</span>'
          };
        }), true),
        rowHtml("평점 · 리뷰", enriched.map(function (it) {
          var isBest = maxRating != null && it.rating === maxRating && ratings.length > 1;
          return {
            raw: it.rating ? it.rating.toFixed(1) : "",
            cls: isBest ? "is-best" : "",
            html: it.rating
              ? '<span class="lc-cmp-rate">★ <b>' + it.rating.toFixed(1) + "</b>" + (it.reviews ? "<small> (" + LC.num(it.reviews) + ")</small>" : "") + "</span>"
              : '<span class="lc-cmp-muted">–</span>'
          };
        })),
        rowHtml("가격 추이", enriched.map(function (it) {
          var ps = (it.points || []).map(function (x) { return Array.isArray(x) ? Number(x[1]) : Number(x && (x.p || x.price)); }).filter(function (v) { return isFinite(v) && v > 0; });
          var lo = it.priceMin != null ? it.priceMin : (ps.length ? Math.min.apply(null, ps) : null);
          var hi = it.priceMax != null ? it.priceMax : (ps.length ? Math.max.apply(null, ps) : null);
          var avg = it.priceAvg != null ? it.priceAvg : (ps.length ? Math.round(ps.reduce(function (a, b) { return a + b; }, 0) / ps.length) : null);
          var sub = (lo != null && hi != null) ? '<div class="lc-cmp-range">최저 ' + LC.won(lo) + (avg ? " · 평균 " + LC.won(avg) : "") + " · 최고 " + LC.won(hi) + "</div>" : "";
          return { raw: lo + "-" + hi, html: '<div class="lc-cmp-spark-wrap">' + miniLineSvg(it.points) + sub + "</div>" };
        })),
        rowHtml("판매처", enriched.map(function (it) {
          var b = it.mall && window.LCBrand ? window.LCBrand.badge(it.mall, { compact: true, size: 13 }) : esc(it.mall || "–");
          return { raw: it.mall, html: b };
        }))
      ].join("");

      var specSections = SPEC_GROUPS.map(function (g) {
        var keys = groupMap[g.id].keys;
        if (!keys.length) return "";
        var rowsHtml = keys.map(function (k) {
          return rowHtml(k, parsed.map(function (pg) {
            var grp = pg.groups.filter(function (x) { return x.id === g.id; })[0];
            var found = grp && grp.rows.filter(function (r) { return r.k === k; })[0];
            return { raw: found ? found.v : "", html: found ? esc(found.v) : '<span class="lc-cmp-muted">–</span>' };
          }));
        }).filter(Boolean).join("");
        if (!rowsHtml) return "";
        return '<tr class="lc-cmp-sec"><th colspan="' + (enriched.length + 1) + '"><span>' + g.icon + " " + esc(g.title) + "</span></th></tr>" + rowsHtml;
      }).filter(Boolean).join("");

      modal.innerHTML =
        '<div class="lc-cmp-backdrop" data-cmp-close="1"></div>' +
        '<div class="lc-cmp-dialog">' +
          '<div class="lc-cmp-head">' +
            '<div class="lc-cmp-head-l"><h3>상품 직접 비교</h3><span>' + enriched.length + '종 선택</span></div>' +
            '<div class="lc-cmp-head-r">' +
              '<label class="lc-cmp-diff-toggle"><input type="checkbox" id="lcCmpDiffChk"' + (diffOnly ? " checked" : "") + '/><span>다른 항목만 보기</span></label>' +
              '<button type="button" class="lc-cmp-btn-ghost" data-cmp-clear="1">비우기</button>' +
              '<button type="button" class="lc-cmp-close" data-cmp-close="1" aria-label="닫기">×</button>' +
            '</div>' +
          '</div>' +
          '<div class="lc-cmp-scroll">' +
            '<table class="lc-cmp-table">' +
              '<thead><tr><th class="lc-cmp-corner">비교 항목</th>' + colHead + '</tr></thead>' +
              '<tbody>' + coreRows + specSections + '</tbody>' +
            '</table>' +
          '</div>' +
        '</div>';

      var chk = modal.querySelector("#lcCmpDiffChk");
      if (chk) chk.addEventListener("change", function () { diffOnly = !!chk.checked; renderModal(enriched); });
    }

    var API = {
      list: loadList,
      has: function (id) { return loadList().some(function (x) { return x.id === String(id); }); },
      register: function (item) {
        var n = normalizeItem(item);
        if (n) REG[n.id] = n;
        return n;
      },
      toggle: function (itemOrId) {
        var it = typeof itemOrId === "string" ? REG[itemOrId] : normalizeItem(itemOrId);
        var id = typeof itemOrId === "string" ? itemOrId : (it && it.id);
        if (!id) return false;
        var list = loadList();
        var idx = -1;
        for (var i = 0; i < list.length; i++) if (list[i].id === id) { idx = i; break; }
        if (idx >= 0) {
          list.splice(idx, 1);
          saveList(list);
          syncButtons();
          renderBar();
          if (LC.toast) LC.toast("비교함에서 제거했어요 (" + list.length + "/" + MAX + ")");
          return false;
        }
        if (list.length >= MAX) {
          if (LC.toast) LC.toast("최대 " + MAX + "개까지 비교할 수 있어요");
          return false;
        }
        if (!it) return false;
        list.push(it);
        saveList(list);
        syncButtons();
        renderBar();
        if (LC.toast) LC.toast("비교함에 담았어요 (" + list.length + "/" + MAX + ")");
        return true;
      },
      remove: function (id) {
        var list = loadList().filter(function (x) { return x.id !== String(id); });
        saveList(list);
        syncButtons();
        renderBar();
        var modal = document.getElementById("lcCompareModal");
        if (modal) {
          if (list.length) API.openModal();
          else modal.remove();
        }
      },
      clear: function () {
        saveList([]);
        syncButtons();
        renderBar();
        var modal = document.getElementById("lcCompareModal");
        if (modal) modal.remove();
      },
      openModal: function () {
        var list = loadList();
        if (!list.length) {
          if (LC.toast) LC.toast("비교할 상품을 먼저 담아주세요");
          return;
        }
        enrichItems(list).then(function (enriched) {
          renderModal(enriched);
        });
      },
      btnHtml: function (item, opts) {
        opts = opts || {};
        var n = API.register(item);
        if (!n) return "";
        var on = API.has(n.id);
        var cls = "lc-cmp-btn" + (opts.compact ? " lc-cmp-btn--sm" : "") + (opts.cls ? " " + esc(opts.cls) : "") + (on ? " is-on" : "");
        return '<button type="button" class="' + cls + '" data-compare-id="' + esc(n.id) + '" aria-pressed="' + (on ? "true" : "false") + '" title="상품 직접 비교함에 담기">' +
          '<span class="lc-cmp-ico" aria-hidden="true">⇄</span><span class="lc-cmp-lbl">' + (on ? "비교중" : "비교") + '</span></button>';
      },
      sync: function () { syncButtons(); renderBar(); }
    };

    window.LCCompare = API;
    LC.compare = API;

    document.addEventListener("click", function (e) {
      var btn = e.target && e.target.closest ? e.target.closest("[data-compare-id]") : null;
      if (btn) {
        e.preventDefault();
        e.stopPropagation();
        API.toggle(btn.getAttribute("data-compare-id"));
        return;
      }
      var rm = e.target && e.target.closest ? e.target.closest("[data-cmp-rm]") : null;
      if (rm) {
        e.preventDefault();
        e.stopPropagation();
        API.remove(rm.getAttribute("data-cmp-rm"));
        return;
      }
      if (e.target && e.target.closest && e.target.closest("[data-cmp-clear]")) {
        e.preventDefault();
        API.clear();
        return;
      }
      if (e.target && e.target.closest && e.target.closest("[data-cmp-open]")) {
        e.preventDefault();
        API.openModal();
        return;
      }
      if (e.target && e.target.closest && e.target.closest("[data-cmp-close]")) {
        e.preventDefault();
        var m = document.getElementById("lcCompareModal");
        if (m) m.remove();
      }
    });

    document.addEventListener("keydown", function (e) {
      if (e.key === "Escape") {
        var m = document.getElementById("lcCompareModal");
        if (m) m.remove();
      }
    });

    if (document.readyState === "loading") {
      document.addEventListener("DOMContentLoaded", function () { renderBar(); syncButtons(); });
    } else {
      renderBar();
      syncButtons();
    }
  })();

})();
