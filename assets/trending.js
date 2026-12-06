/* 렛츠카트 인기 상품(에누리 쇼핑베스트) — 카드 그리드 + 상세(사진·가격추이·후기·스펙)
   공개 카탈로그(index.html)와 개인 허브(hub/)가 같은 모듈을 쓴다.
   데이터: data/trending.json · data/trending_series.json (정적 JSON, D1 무관) */
(function () {
  "use strict";
  var LC = window.LC || {};
  var esc = LC.esc || function (s) {
    return String(s == null ? "" : s).replace(/[&<>"']/g, function (c) {
      return { "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[c];
    });
  };
  function num(n) {
    if (n == null || isNaN(n)) return "–";
    return Number(n).toLocaleString("ko-KR");
  }
  function won(n) { return n == null ? "–" : num(n) + "원"; }
  function compact(n) {
    if (n == null) return "";
    if (n >= 10000) return (n / 10000).toFixed(n >= 100000 ? 0 : 1).replace(/\.0$/, "") + "만";
    return num(n);
  }
  function icon(name, cls) {
    return LC.icon ? LC.icon(name, cls) : "";
  }
  function star(r) {
    return '<span class="star">' + icon("star", "icon-sm") + "</span>" +
      '<span class="tnum">' + Number(r).toFixed(1) + "</span>";
  }
  function shopDot(name) {
    var n = String(name || "");
    var c = "#7C827A";
    if (n.indexOf("G마켓") >= 0) c = "#0B8A4B";
    else if (n.indexOf("옥션") >= 0) c = "#E52528";
    else if (n.indexOf("11번가") >= 0) c = "#FF0038";
    else if (n.indexOf("GS") >= 0) c = "#E60013";
    else if (n.indexOf("롯데") >= 0) c = "#E60013";
    else if (n.indexOf("현대") >= 0) c = "#111315";
    else if (n.indexOf("동원") >= 0) c = "#0072BC";
    else if (n.indexOf("이랜드") >= 0) c = "#00A0E9";
    else if (n.indexOf("LG") >= 0) c = "#A50034";
    return '<i class="tr-dot" style="background:' + c + '"></i>';
  }

  var SORTERS = [
    ["rank", "인기 순위"],
    ["reviews", "리뷰 많은 순"],
    ["rating", "평점 높은 순"],
    ["price-asc", "가격 낮은 순"],
    ["price-desc", "가격 높은 순"]
  ];

  function mount(root, opts) {
    if (!root) return null;
    opts = opts || {};
    var base = opts.base || "";
    var mode = opts.mode || "catalog";
    var metaEl = opts.metaId ? document.getElementById(opts.metaId) : null;
    var state = { data: null, series: {}, q: "", cat: "all", shop: "all", sort: "rank", shown: 24, err: null, loading: true };

    root.classList.add("tr-wrap", "tr-" + mode);
    root.innerHTML =
      '<div class="tr-controls">' +
        '<div class="search tr-search">' + icon("search", "icon-sm") +
          '<input type="search" inputmode="search" autocomplete="off" placeholder="상품·브랜드 검색" aria-label="인기 상품 검색" />' +
          '<button type="button" class="search-clear" aria-label="검색어 지우기">' + icon("close", "icon-sm") + "</button>" +
        "</div>" +
        '<div class="dd tr-dd">' +
          '<button type="button" class="dd-btn" aria-expanded="false" aria-haspopup="true">' +
            icon("sort", "icon-sm") + '<span data-dd-label>인기 순위</span>' + icon("chevron", "icon-sm") +
          "</button>" +
          '<div class="dd-menu" role="menu">' + SORTERS.map(function (s, i) {
            return '<button type="button" class="dd-item" role="menuitemradio" data-value="' + s[0] + '" aria-checked="' + (i === 0) +
              '">' + s[1] + icon("check", "icon-sm") + "</button>";
          }).join("") + "</div>" +
        "</div>" +
      "</div>" +
      '<div class="chiprow tr-chips" data-row="cat" role="group" aria-label="분류 필터"></div>' +
      '<div class="chiprow tr-chips" data-row="shop" role="group" aria-label="판매처 필터"></div>' +
      '<div class="result-count tr-count" aria-live="polite">불러오는 중…</div>' +
      '<div class="tr-grid grid" aria-live="polite"></div>' +
      '<div class="tr-more"></div>';

    var el = {
      q: root.querySelector(".tr-search input"),
      clear: root.querySelector(".search-clear"),
      dd: root.querySelector(".tr-dd"),
      ddBtn: root.querySelector(".tr-dd .dd-btn"),
      cat: root.querySelector('[data-row="cat"]'),
      shop: root.querySelector('[data-row="shop"]'),
      count: root.querySelector(".tr-count"),
      grid: root.querySelector(".tr-grid"),
      more: root.querySelector(".tr-more")
    };

    function fetchJson(url) {
      return fetch(url, { credentials: "same-origin", cache: "no-cache" }).then(function (r) {
        if (!r.ok) throw new Error("HTTP " + r.status);
        return r.json();
      });
    }

    function load() {
      state.loading = true;
      Promise.all([
        fetchJson(base + "data/trending.json"),
        fetchJson(base + "data/trending_series.json").catch(function () { return { series: {} }; })
      ]).then(function (res) {
        state.data = res[0];
        state.series = (res[1] && res[1].series) || {};
        state.loading = false;
        paintChips();
        render();
        if (metaEl) metaEl.textContent = num(state.data.count) + "개 · " + (state.data.snapshot || "");
        if (opts.onLoaded) opts.onLoaded(state.data);
      }).catch(function (e) {
        state.loading = false;
        state.err = e && e.message;
        el.count.textContent = "인기 상품을 불러오지 못했습니다";
        el.grid.innerHTML = '<div class="empty" style="grid-column:1/-1"><h3>데이터를 불러오지 못했습니다</h3>' +
          "<p>" + esc(e && e.message ? e.message : "네트워크 오류") + "</p></div>";
      });
    }

    function paintChips() {
      var d = state.data || {};
      var cats = d.categories || [];
      el.cat.innerHTML = '<button type="button" class="chip" data-value="all" aria-pressed="true">전체 <span class="n">' +
        num(d.count) + "</span></button>" + cats.map(function (c) {
          return '<button type="button" class="chip" data-value="' + esc(c.code) + '" aria-pressed="false">' +
            esc(c.name) + ' <span class="n">' + c.count + "</span></button>";
        }).join("");
      var shops = d.shops || [];
      el.shop.innerHTML = '<button type="button" class="chip" data-value="all" aria-pressed="true">모든 판매처</button>' +
        shops.map(function (s) {
          return '<button type="button" class="chip" data-value="' + esc(s.code) + '" aria-pressed="false">' +
            esc(s.name) + ' <span class="n">' + s.count + "</span></button>";
        }).join("");
    }

    function points(id) {
      var rec = state.series[id];
      return (rec && rec.points) || [];
    }

    function filtered() {
      var items = (state.data && state.data.items) || [];
      var q = state.q.trim().toLowerCase();
      var out = items.filter(function (it) {
        if (state.cat !== "all" && it.category !== state.cat) return false;
        if (state.shop !== "all" && String(it.shop) !== state.shop) return false;
        if (q) {
          var hay = (it.title + " " + (it.brand || "") + " " + (it.leaf || "") + " " + it.shopName).toLowerCase();
          if (hay.indexOf(q) < 0) return false;
        }
        return true;
      });
      var s = state.sort;
      out.sort(function (a, b) {
        if (s === "reviews") return (b.reviewCount || 0) - (a.reviewCount || 0);
        if (s === "rating") return (b.rating || 0) - (a.rating || 0) || (b.reviewCount || 0) - (a.reviewCount || 0);
        if (s === "price-asc") return (a.price || 0) - (b.price || 0);
        if (s === "price-desc") return (b.price || 0) - (a.price || 0);
        return (a.rank || 99) - (b.rank || 99) || (a.hot || 999) - (b.hot || 999);
      });
      return out;
    }

    function sparkline(id) {
      var pts = points(id);
      if (pts.length < 2) return "";
      var vals = pts.map(function (p) { return p[1]; });
      var min = Math.min.apply(null, vals), max = Math.max.apply(null, vals);
      var span = max - min || 1;
      var w = 64, h = 18;
      var d = pts.map(function (p, i) {
        var x = (i / (pts.length - 1)) * w;
        var y = h - ((p[1] - min) / span) * (h - 4) - 2;
        return (i ? "L" : "M") + x.toFixed(1) + " " + y.toFixed(1);
      }).join(" ");
      var cls = vals[vals.length - 1] <= vals[0] ? "down" : "up";
      return '<svg class="tr-spark ' + cls + '" viewBox="0 0 ' + w + " " + h + '" aria-hidden="true"><path d="' + d + '" /></svg>';
    }

    function card(it) {
      var img = it.image
        ? '<img src="' + esc(base + it.image) + '" alt="' + esc(it.title) + '" loading="lazy" decoding="async" width="200" height="200" />'
        : (LC.placeholder ? LC.placeholder("box", "icon-lg") : "");
      var rankTag = it.rank && it.rank <= 3
        ? '<span class="tr-rank">' + it.rank + "위</span>"
        : (it.hot && it.hot <= 6 ? '<span class="tr-rank tr-rank-hot">HOT</span>' : "");
      return '<article class="card tr-card" tabindex="0" role="button" data-id="' + esc(it.id) + '" aria-label="' + esc(it.title) + ' 상세 보기">' +
        '<div class="card-hit">' +
          '<div class="thumb">' + rankTag + img + "</div>" +
          '<div class="card-body">' +
            '<div class="card-cat">' + shopDot(it.shopName) + '<span>' + esc(it.shopName) +
              (it.rank ? " · " + it.rank + "위" : "") + "</span></div>" +
            '<h3 class="card-name">' + esc(it.title) + "</h3>" +
            '<div class="card-price"><b class="tnum v">' + num(it.price) + '</b><span class="u">원</span></div>' +
            '<div class="card-rating">' + (it.rating ? star(it.rating) : "") +
              (it.reviewCount ? '<span class="muted tnum">(' + compact(it.reviewCount) + ")</span>" : "") +
              sparkline(it.id) + "</div>" +
          "</div>" +
        "</div></article>";
    }

    function render() {
      var list = filtered();
      var d = state.data || {};
      el.count.innerHTML = "<b>" + num(list.length) + "</b>개 상품" +
        (state.cat !== "all" ? " · " + esc(catName(state.cat)) : "") +
        (state.shop !== "all" ? " · " + esc(shopName(state.shop)) : "") +
        '<span class="tr-src"> · 에누리 쇼핑베스트 ' + esc(d.snapshot || "") + "</span>";
      if (!list.length) {
        el.grid.innerHTML = '<div class="empty" style="grid-column:1/-1"><h3>조건에 맞는 상품이 없습니다</h3><p>검색어나 필터를 바꿔 보세요.</p></div>';
        el.more.innerHTML = "";
        return;
      }
      el.grid.innerHTML = list.slice(0, state.shown).map(card).join("");
      el.more.innerHTML = list.length > state.shown
        ? '<button type="button" class="btn btn-ghost tr-more-btn">더 보기 (' + num(list.length - state.shown) + "개)</button>"
        : "";
    }

    function catName(code) {
      var cs = (state.data && state.data.categories) || [];
      for (var i = 0; i < cs.length; i++) if (cs[i].code === code) return cs[i].name;
      return code;
    }
    function shopName(code) {
      var ss = (state.data && state.data.shops) || [];
      for (var i = 0; i < ss.length; i++) if (String(ss[i].code) === String(code)) return ss[i].name;
      return code;
    }

    /* ---------------------------------------------------------------- 상세 */
    function chart(id) {
      var pts = points(id);
      if (!pts.length) return "";
      var vals = pts.map(function (p) { return p[1]; });
      var min = Math.min.apply(null, vals), max = Math.max.apply(null, vals);
      var W = 340, H = 128, padL = 6, padR = 6, padT = 12, padB = 22;
      var span = max - min || Math.max(1, max * 0.05);
      var lo = min - span * 0.15, hi = max + span * 0.15;
      function x(i) { return padL + (pts.length === 1 ? (W - padL - padR) / 2 : (i / (pts.length - 1)) * (W - padL - padR)); }
      function y(v) { return padT + (1 - (v - lo) / (hi - lo)) * (H - padT - padB); }
      if (pts.length < 2) {
        return '<div class="tr-chart tr-chart-empty">' +
          '<svg viewBox="0 0 ' + W + " " + H + '" role="img" aria-label="가격 추이 관측 시작">' +
          '<line x1="' + padL + '" y1="' + y(vals[0]).toFixed(1) + '" x2="' + (W - padR) + '" y2="' + y(vals[0]).toFixed(1) +
          '" stroke="#CFD4C4" stroke-dasharray="4 4" stroke-width="1.5"/>' +
          '<circle cx="' + x(0).toFixed(1) + '" cy="' + y(vals[0]).toFixed(1) + '" r="4" fill="#84F000" stroke="#111315" stroke-width="1.5"/>' +
          "</svg>" +
          '<p class="tr-chart-note"><b>관측 1일차 · ' + esc(pts[0][0]) + "</b> — 가격추이는 내일부터 쌓입니다. 매일 같은 시간에 다시 모읍니다.</p></div>";
      }
      var d = pts.map(function (p, i) { return (i ? "L" : "M") + x(i).toFixed(1) + " " + y(p[1]).toFixed(1); }).join(" ");
      var area = d + " L" + x(pts.length - 1).toFixed(1) + " " + (H - padB) + " L" + x(0).toFixed(1) + " " + (H - padB) + " Z";
      var last = pts[pts.length - 1], first = pts[0];
      var diff = last[1] - first[1];
      var pct = first[1] ? (diff / first[1]) * 100 : 0;
      return '<div class="tr-chart">' +
        '<svg viewBox="0 0 ' + W + " " + H + '" role="img" aria-label="가격 추이 ' + pts.length + '일">' +
          '<path class="tr-area" d="' + area + '"/>' +
          '<path class="tr-line" d="' + d + '"/>' +
          '<circle cx="' + x(pts.length - 1).toFixed(1) + '" cy="' + y(last[1]).toFixed(1) + '" r="4" fill="#84F000" stroke="#111315" stroke-width="1.5"/>' +
          '<text class="tr-tick" x="' + padL + '" y="' + (H - 6) + '">' + esc(first[0].slice(2)) + "</text>" +
          '<text class="tr-tick" x="' + (W - padR) + '" y="' + (H - 6) + '" text-anchor="end">' + esc(last[0].slice(2)) + "</text>" +
          '<text class="tr-tick" x="' + padL + '" y="' + (padT - 2) + '">' + num(max) + "</text>" +
        "</svg>" +
        '<p class="tr-chart-note"><b>관측 ' + pts.length + "일</b> · " + esc(first[0]) + " ~ " + esc(last[0]) +
          ' · 최저 ' + won(min) + " · 최고 " + won(max) +
          ' · <span class="' + (diff < 0 ? "down" : diff > 0 ? "up" : "") + '">' +
          (diff === 0 ? "변동 없음" : (diff < 0 ? "−" : "+") + num(Math.abs(diff)) + "원 (" + (pct > 0 ? "+" : "") + pct.toFixed(1) + "%)") +
        "</span></p></div>";
    }

    function specsBlock(it) {
      var specs = it.specs || [];
      if (!specs.length) return '<p class="tr-muted">스펙 정보가 원본에 없습니다.</p>';
      var bare = specs.filter(function (s) { return !s.k; }).map(function (s) { return s.v; });
      var rows = specs.filter(function (s) { return s.k; });
      return (bare.length ? '<p class="tr-bare">' + esc(bare.join(" · ")) + "</p>" : "") +
        (rows.length ? '<table class="tr-spec"><tbody>' + rows.map(function (s) {
          return "<tr><th>" + esc(s.k) + "</th><td>" + esc(s.v) + "</td></tr>";
        }).join("") + "</tbody></table>" : "");
    }

    function reviewsBlock(it) {
      var rs = it.reviews || [];
      if (!rs.length) return '<p class="tr-muted">원본에 실린 후기가 없습니다.</p>';
      return '<div class="tr-rv">' + rs.map(function (r) {
        return '<div class="tr-rv-row">' +
          '<div class="tr-rv-top">' + (r.rating ? star(r.rating) : "") +
            '<span class="tr-muted">' + esc(r.date || "") + (r.author ? " · " + esc(r.author) : "") + "</span></div>" +
          '<p class="tr-rv-text">' + esc(r.text) + "</p>" +
        "</div>";
      }).join("") + "</div>";
    }

    function openDetail(id) {
      var it = null;
      ((state.data && state.data.items) || []).forEach(function (x) { if (x.id === id) it = x; });
      if (!it || !LC.sheet) return;
      var d = state.data || {};
      LC.sheet({
        title: it.title,
        subtitle: (it.shopName || "") + (it.rank ? " · " + it.shopName + " 인기 " + it.rank + "위" : "") +
          (it.hot ? " · HOT " + it.hot : "") + (it.brand ? " · " + it.brand : ""),
        render: function (body) {
          body.innerHTML =
            '<div class="tr-hero">' +
              '<div class="tr-hero-img">' + (it.image
                ? '<img src="' + esc(base + it.image) + '" alt="' + esc(it.title) + '" width="200" height="200" />'
                : (LC.placeholder ? LC.placeholder("box", "icon-lg") : "")) + "</div>" +
              '<div class="tr-hero-body">' +
                '<div class="tr-cat">' + esc([it.categoryName, it.subCategory, it.leaf].filter(Boolean).join(" › ")) + "</div>" +
                '<div class="tr-price"><b class="tnum">' + num(it.price) + '</b><span>원</span>' +
                  (it.rank ? '<em class="tr-badge">' + esc(it.shopName) + " " + it.rank + "위</em>" : "") + "</div>" +
                (it.lowestPrice && it.lowestPrice < it.price
                  ? '<div class="tr-low">판매처 최저 <b>' + won(it.lowestPrice) + "</b>" + (it.offerCount ? " · " + num(it.offerCount) + "곳" : "") + "</div>"
                  : (it.offerCount ? '<div class="tr-low">판매처 ' + num(it.offerCount) + "곳</div>" : "")) +
                '<div class="tr-rate">' + (it.rating ? star(it.rating) : '<span class="tr-muted">평점 없음</span>') +
                  (it.reviewCount ? '<span class="tr-muted tnum">리뷰 ' + num(it.reviewCount) + "건</span>" : "") + "</div>" +
                '<div class="tr-cta">' +
                  '<a class="btn btn-primary btn-sm" href="' + esc(it.url) + '" target="_blank" rel="noopener noreferrer">' +
                    esc(it.shopName) + "에서 보기 " + icon("external", "icon-sm") + "</a>" +
                  '<a class="btn btn-ghost btn-sm" href="' + esc(it.catalogUrl) + '" target="_blank" rel="noopener noreferrer">에누리 비교</a>' +
                "</div>" +
              "</div>" +
            "</div>" +
            '<section class="tr-sec"><div class="tr-sec-head"><h3>가격 추이</h3><span class="tr-muted">' +
              (it.shopName ? esc(it.shopName) + " 판매가" : "판매가") + " · 매일 1회</span></div>" + chart(it.id) + "</section>" +
            '<section class="tr-sec"><div class="tr-sec-head"><h3>구매 후기</h3><span class="tr-muted">' +
              (it.reviews ? it.reviews.length : 0) + "건 표시 · 에누리 리뷰</span></div>" + reviewsBlock(it) + "</section>" +
            '<section class="tr-sec"><div class="tr-sec-head"><h3>상품 스펙</h3><span class="tr-muted">' + esc(it.brand || "") + "</span></div>" +
              specsBlock(it) + "</section>" +
            '<p class="tr-src-note">출처: ' + esc((d.source && d.source.name) || "에누리 쇼핑베스트") + " · " + esc(d.snapshot || "") +
              " 수집. 사진·후기·스펙은 원본 판매처·에누리 표기 그대로입니다." +
              (LC.tip ? " " + LC.tip("가격은 그 마켓의 판매가입니다. 정가·할인율은 원본에 없어 표시하지 않습니다.", "가격 기준") : "") +
            "</p>";
        }
      });
    }

    /* ---------------------------------------------------------------- 이벤트 */
    el.q.addEventListener("input", LC.debounce ? LC.debounce(function () {
      state.q = el.q.value;
      root.querySelector(".tr-search").classList.toggle("has-value", !!state.q);
      state.shown = 24;
      render();
    }, 160) : function () { state.q = el.q.value; render(); });
    el.clear.addEventListener("click", function () {
      el.q.value = "";
      state.q = "";
      root.querySelector(".tr-search").classList.remove("has-value");
      render();
      el.q.focus();
    });

    el.cat.addEventListener("click", function (e) {
      var c = e.target.closest(".chip");
      if (!c) return;
      state.cat = c.dataset.value;
      state.shown = 24;
      el.cat.querySelectorAll(".chip").forEach(function (x) { x.setAttribute("aria-pressed", "false"); });
      c.setAttribute("aria-pressed", "true");
      render();
    });
    el.shop.addEventListener("click", function (e) {
      var c = e.target.closest(".chip");
      if (!c) return;
      state.shop = c.dataset.value;
      state.shown = 24;
      el.shop.querySelectorAll(".chip").forEach(function (x) { x.setAttribute("aria-pressed", "false"); });
      c.setAttribute("aria-pressed", "true");
      render();
    });

    el.ddBtn.addEventListener("click", function () {
      var open = el.dd.querySelector(".dd-menu").classList.toggle("open");
      el.ddBtn.setAttribute("aria-expanded", open ? "true" : "false");
    });
    el.dd.addEventListener("click", function (e) {
      var it = e.target.closest(".dd-item");
      if (!it) return;
      state.sort = it.dataset.value;
      state.shown = 24;
      el.dd.querySelectorAll(".dd-item").forEach(function (x) { x.setAttribute("aria-checked", "false"); });
      it.setAttribute("aria-checked", "true");
      el.dd.querySelector("[data-dd-label]").textContent = it.textContent.trim();
      el.dd.querySelector(".dd-menu").classList.remove("open");
      el.ddBtn.setAttribute("aria-expanded", "false");
      render();
    });
    document.addEventListener("click", function (e) {
      if (!el.dd.contains(e.target)) {
        el.dd.querySelector(".dd-menu").classList.remove("open");
        el.ddBtn.setAttribute("aria-expanded", "false");
      }
    });

    el.grid.addEventListener("click", function (e) {
      var c = e.target.closest(".tr-card");
      if (c) openDetail(c.dataset.id);
    });
    el.grid.addEventListener("keydown", function (e) {
      if (e.key !== "Enter" && e.key !== " ") return;
      var c = e.target.closest(".tr-card");
      if (c) { e.preventDefault(); openDetail(c.dataset.id); }
    });
    el.more.addEventListener("click", function () {
      state.shown += 24;
      render();
    });

    load();

    return {
      reload: load,
      state: state,
      open: openDetail
    };
  }

  window.LCTrending = { mount: mount };

  /* index.html 처럼 [data-trending] 만 두면 자동으로 붙는다(허브는 hub.js 가 직접 mount). */
  function boot() {
    var nodes = document.querySelectorAll("[data-trending]");
    for (var i = 0; i < nodes.length; i++) {
      var el = nodes[i];
      if (el.getAttribute("data-manual") !== null || el.dataset.booted) continue;
      el.dataset.booted = "1";
      mount(el, {
        base: el.getAttribute("data-base") || "",
        mode: el.getAttribute("data-mode") || "catalog",
        metaId: el.getAttribute("data-meta") || ""
      });
    }
  }
  if (document.readyState === "loading") document.addEventListener("DOMContentLoaded", boot);
  else boot();
})();
