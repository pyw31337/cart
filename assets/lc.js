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
  LC.date = function (s) {
    if (!s) return "–";
    return String(s).slice(0, 10).replace(/-/g, ".");
  };
  LC.shortDate = function (s) {
    if (!s) return "";
    var p = String(s).slice(0, 10).split("-");
    return p[0].slice(2) + "." + p[1] + "." + p[2];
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
    home: '<path d="M3.5 10.5 12 3.8l8.5 6.7"/><path d="M5.5 9.2V20h13V9.2"/><path d="M10 20v-5.5h4V20"/>',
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
