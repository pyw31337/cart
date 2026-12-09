/* 렛츠카트 인기 상품(에누리 쇼핑베스트) + 내 구매 카탈로그 — 품목군별 랭킹·가격추이.
   공개 카탈로그(index.html)와 개인 허브(hub/)가 같은 모듈을 쓴다.
   데이터: data/trending.json · data/trending_series.json · data/groups.json (정적 JSON, D1 무관) */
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
    /* 외부 쇼핑몰은 [심볼 이미지 + 텍스트] — 심볼이 없을 때만 색 점으로 떨어뜨린다. */
    var mark = window.LCBrand ? window.LCBrand.symbol(n, 15, "tr-shop-mark") : "";
    if (mark) return mark;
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
    else if (n.indexOf("쿠팡") >= 0) c = "#346AFF";
    return '<i class="tr-dot" style="background:' + c + '"></i>';
  }

  var SORTERS = [
    ["rank", "인기 순위"],
    ["reviews", "리뷰 많은 순"],
    ["rating", "평점 높은 순"],
    ["price-asc", "가격 낮은 순"],
    ["price-desc", "가격 높은 순"]
  ];
  /* 품목군 한 줄을 화면 폭에 맞춰 꽉 채운다(마지막 카드만 다음 줄에 남는 일이 없게). */
  function groupColumns() {
    var w = window.innerWidth;
    return w >= 1240 ? 5 : w >= 1000 ? 4 : w >= 640 ? 3 : 2;
  }
  function perGroup() {
    var c = groupColumns();
    return c >= 4 ? c : c * 3;
  }
  var GROUP_RULE = "품목군 안 순위 = 리뷰 규모 45% + 에누리 HOT 순위 25% + 마켓·카테고리 판매순위 20% + 평점 10%. " +
    "내 구매 상품은 HOT·판매순위가 없어 리뷰·평점만으로 계산하고, 값이 없는 항목은 0으로 둡니다. " +
    "동점은 리뷰수 → 평점 → 가격 순입니다.";

  function mount(root, opts) {
    if (!root) return null;
    opts = opts || {};
    var base = opts.base || "";
    var mode = opts.mode || "catalog";
    var metaEl = opts.metaId ? document.getElementById(opts.metaId) : null;
    var state = {
      data: null, series: {}, groups: null, details: null, detailsPromise: null,
      q: "", cat: "all", shop: "all", sort: "rank", view: "groups",
      shown: 24, groupShown: {}, allExpanded: false,
      err: null, loading: true
    };

    root.classList.add("tr-wrap", "tr-" + mode);
    root.innerHTML =
      '<div class="tr-viewbar">' +
        '<div class="tr-seg" role="group" aria-label="보기 방식">' +
          '<button type="button" class="tr-seg-btn" data-view="groups" aria-pressed="true">' + icon("tag", "icon-sm") + "품목군별 랭킹</button>" +
          '<button type="button" class="tr-seg-btn" data-view="all" aria-pressed="false">' + icon("box", "icon-sm") + "전체 상품</button>" +
        "</div>" +
        '<button type="button" class="tr-expand" aria-pressed="false">전체 펼치기</button>' +
        '<span class="tr-rule">' + (LC.tip ? LC.tip(GROUP_RULE, "품목군 순위 기준") : "") + "</span>" +
      "</div>" +
      '<div class="tr-jump chiprow" role="group" aria-label="품목군 바로가기"></div>' +
      '<div class="tr-controls">' +
        '<div class="search tr-search">' + icon("search", "icon-sm") +
          '<input type="search" inputmode="search" autocomplete="off" placeholder="상품·브랜드·품목군 검색" aria-label="인기 상품 검색" />' +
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
      '<div class="tr-groups" aria-live="polite"></div>' +
      '<div class="tr-grid grid" aria-live="polite"></div>' +
      '<div class="tr-more"></div>';

    var el = {
      viewbar: root.querySelector(".tr-viewbar"),
      seg: root.querySelectorAll(".tr-seg-btn"),
      expand: root.querySelector(".tr-expand"),
      jump: root.querySelector(".tr-jump"),
      q: root.querySelector(".tr-search input"),
      clear: root.querySelector(".search-clear"),
      dd: root.querySelector(".tr-dd"),
      ddBtn: root.querySelector(".tr-dd .dd-btn"),
      cat: root.querySelector('[data-row="cat"]'),
      shop: root.querySelector('[data-row="shop"]'),
      count: root.querySelector(".tr-count"),
      groups: root.querySelector(".tr-groups"),
      grid: root.querySelector(".tr-grid"),
      more: root.querySelector(".tr-more")
    };

    root.classList.add("tr-groups-view");

    function fetchJson(url) {
      return fetch(url, { credentials: "same-origin", cache: "no-cache" }).then(function (r) {
        if (!r.ok) throw new Error("HTTP " + r.status);
        return r.json();
      });
    }

    /* 후기·스펙은 상세 파일에서 처음 상세를 열 때 한 번만 받는다(목록을 가볍게). */
    function ensureDetails() {
      if (state.details) return Promise.resolve(state.details);
      if (!state.detailsPromise) {
        state.detailsPromise = fetchJson(base + "data/trending_details.json").then(function (r) {
          state.details = (r && r.items) || {};
          return state.details;
        }).catch(function () {
          state.detailsPromise = null;
          return {};
        });
      }
      return state.detailsPromise;
    }

    function detailOf(id) {
      return (state.details && state.details[id]) || {};
    }

    function load() {
      state.loading = true;
      Promise.all([
        fetchJson(base + "data/trending.json"),
        fetchJson(base + "data/trending_series.json").catch(function () { return { series: {} }; }),
        fetchJson(base + "data/groups.json").catch(function () { return null; })
      ]).then(function (res) {
        state.data = res[0];
        state.series = (res[1] && res[1].series) || {};
        state.groups = res[2];
        if (!state.groups || !state.groups.groups || !state.groups.groups.length) {
          state.view = "all";
        }
        state.loading = false;
        paintChips();
        render();
        if (metaEl) {
          var t = state.groups && state.groups.totals;
          metaEl.textContent = t
            ? num(t.items) + "개 · " + num(t.groups) + "개 품목군 · " + (state.data.snapshot || "")
            : num(state.data.count) + "개 · " + (state.data.snapshot || "");
        }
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
      var cats = (d.categories || []).map(function (c) { return { code: c.code, name: c.name, count: c.count }; });
      var total = d.count;
      // 품목군 보기에서는 내 구매 상품까지 포함한 수로 칩을 맞춘다(필터 결과와 수가 어긋나지 않게).
      if (state.view === "groups" && state.groups && state.groups.totals) {
        total = state.groups.totals.items;
        var cc = {};
        (state.groups.groups || []).forEach(function (g) { cc[g.category] = (cc[g.category] || 0) + g.count; });
        cats.forEach(function (c) { c.count = cc[c.code] || 0; });
        var names = { coupon: "쿠폰·티켓·서비스", books: "도서·음반", baby: "출산·유아", etc: "기타" };
        Object.keys(cc).forEach(function (code) {
          if (!cc[code]) return;
          var found = false;
          for (var i = 0; i < cats.length; i++) if (cats[i].code === code) found = true;
          if (!found) cats.push({ code: code, name: names[code] || code, count: cc[code] });
        });
        cats = cats.filter(function (c) { return c.count > 0; }).sort(function (a, b) { return b.count - a.count; });
      }
      el.cat.innerHTML = '<button type="button" class="chip" data-value="all" aria-pressed="' +
        (state.cat === "all" ? "true" : "false") + '">전체 <span class="n">' + num(total) + "</span></button>" +
        cats.map(function (c) {
          return '<button type="button" class="chip" data-value="' + esc(c.code) + '" aria-pressed="' +
            (state.cat === c.code ? "true" : "false") + '">' +
            esc(c.name) + ' <span class="n">' + c.count + "</span></button>";
        }).join("");
      var shops = d.shops || [];
      el.shop.innerHTML = '<button type="button" class="chip" data-value="all" aria-pressed="' +
        (state.shop === "all" ? "true" : "false") + '">모든 판매처</button>' +
        shops.map(function (s) {
          return '<button type="button" class="chip" data-value="' + esc(s.code) + '" aria-pressed="' +
            (state.shop === String(s.code) ? "true" : "false") + '">' +
            esc(s.name) + ' <span class="n">' + s.count + "</span></button>";
        }).join("");
    }

    function points(id) {
      var rec = state.series[id];
      return (rec && rec.points) || [];
    }

    /* ---------------------------------------------------------------- 전체 상품 */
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
      var today = (state.data && state.data.date) || "";
      out.sort(function (a, b) {
        if (s === "reviews") return (b.reviewCount || 0) - (a.reviewCount || 0);
        if (s === "rating") return (b.rating || 0) - (a.rating || 0) || (b.reviewCount || 0) - (a.reviewCount || 0);
        if (s === "price-asc") return (a.price || 0) - (b.price || 0);
        if (s === "price-desc") return (b.price || 0) - (a.price || 0);
        return (a.lastSeen === today ? 0 : 1) - (b.lastSeen === today ? 0 : 1) ||
          (a.rank || 99) - (b.rank || 99) || (a.cateRank || 99) - (b.cateRank || 99) ||
          (a.hot || 999) - (b.hot || 999) || (b.reviewCount || 0) - (a.reviewCount || 0);
      });
      return out;
    }

    function sparkSvg(pts, cls) {
      if (!pts || pts.length < 2) return "";
      var vals = pts.map(function (p) { return p[1]; });
      var min = Math.min.apply(null, vals), max = Math.max.apply(null, vals);
      var span = max - min || 1;
      var w = 64, h = 18;
      var d = pts.map(function (p, i) {
        var x = (i / (pts.length - 1)) * w;
        var y = h - ((p[1] - min) / span) * (h - 4) - 2;
        return (i ? "L" : "M") + x.toFixed(1) + " " + y.toFixed(1);
      }).join(" ");
      var dir = vals[vals.length - 1] <= vals[0] ? "down" : "up";
      return '<svg class="tr-spark ' + (cls || dir) + '" viewBox="0 0 ' + w + " " + h +
        '" aria-hidden="true"><path d="' + d + '"/></svg>';
    }

    function sparkline(id) {
      var pts = points(id);
      var vals = pts.map(function (p) { return p[1]; });
      if (pts.length < 2) return "";
      return sparkSvg(pts, vals[vals.length - 1] <= vals[0] ? "down" : "up");
    }

    function seenLabel(it) {
      var today = (state.data && state.data.date) || "";
      if (!it.lastSeen || it.lastSeen === today) return "";
      return ' · <span class="tr-stale">' + esc(it.lastSeen.slice(5)) + " 관측</span>";
    }

    function rankLabel(it) {
      if (it.rank) return (it.shopName || "") + " · " + it.rank + "위";
      if (it.cateRank) return (it.cateName || "카테고리") + " " + it.cateRank + "위";
      return it.shopName || "";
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
            '<div class="card-cat">' + shopDot(it.shopName) + "<span>" + esc(rankLabel(it)) + seenLabel(it) + "</span></div>" +
            '<h3 class="card-name">' + esc(it.title) + "</h3>" +
            '<div class="card-price"><b class="tnum v">' + num(it.price) + '</b><span class="u">원</span></div>' +
            '<div class="card-rating">' + (it.rating ? star(it.rating) : "") +
              (it.reviewCount ? '<span class="muted tnum">(' + compact(it.reviewCount) + ")</span>" : "") +
              sparkline(it.id) + "</div>" +
          "</div>" +
        "</div></article>";
    }

    /* ---------------------------------------------------------------- 품목군별 랭킹 */
    function groupItems() {
      var gs = (state.groups && state.groups.groups) || [];
      var q = state.q.trim().toLowerCase();
      var out = [];
      gs.forEach(function (g) {
        if (state.cat !== "all" && g.category !== state.cat) return;
        var items = (g.items || []).filter(function (it) {
          if (state.shop !== "all" && String(it.shopCode || "") !== String(state.shop)) return false;
          if (q) {
            var hay = (it.name + " " + (it.brand || "") + " " + (it.shop || "") + " " + g.label).toLowerCase();
            if (hay.indexOf(q) < 0) return false;
          }
          return true;
        });
        if (!items.length) return;
        out.push({ group: g, items: items });
      });
      return out;
    }

    function sanePoints(pts) {
      if (!pts || pts.length < 2) return false;
      var vals = pts.map(function (p) { return p[1]; });
      var min = Math.min.apply(null, vals), max = Math.max.apply(null, vals);
      return min > 0 && max / min <= 4;
    }

    function trendCell(it) {
      if (it.src === "catalog") {
        if (sanePoints(it.points)) return sparkSvg(it.points, "neutral");
        if (it.purchases) return '<span class="tr-mini">구매 ' + it.purchases + "회</span>";
        if (it.points && it.points.length === 1) return '<span class="tr-mini">기록 1회</span>';
        return "";
      }
      var pts = points(it.id);
      if (pts.length >= 2) return sparkSvg(pts, pts[pts.length - 1][1] <= pts[0][1] ? "down" : "up");
      return '<span class="tr-mini">관측 1일차</span>';
    }

    function priceRange(items) {
      var vals = items.map(function (x) { return x.price; }).filter(function (x) { return x > 0; });
      if (!vals.length) return "";
      var lo = Math.min.apply(null, vals), hi = Math.max.apply(null, vals);
      return lo === hi ? won(lo) : won(lo) + " ~ " + won(hi);
    }

    function groupCard(it, g) {
      var isCat = it.src === "catalog";
      var img = it.image
        ? '<img src="' + esc(/^https?:/.test(it.image) ? it.image : base + it.image) + '" alt="' + esc(it.name) + '" loading="lazy" decoding="async" width="200" height="200" />'
        : (LC.placeholder ? LC.placeholder("box", "icon-lg") : "");
      var rankTag = '<span class="tr-rank">' + it.groupRank + "위</span>";
      var origin = '<span class="tr-origin ' + (isCat ? "is-buy" : "is-hot") + '">' + (isCat ? "내 구매" : "에누리") + "</span>";
      var price = it.price
        ? '<b class="tnum v">' + num(it.price) + '</b><span class="u">원</span>'
        : '<span class="tr-noprice">가격 기록 없음</span>';
      return '<article class="card tr-card tr-gcard' + (isCat ? " is-buy" : "") + '" tabindex="0" role="button" data-id="' + esc(it.id) +
        '" data-src="' + esc(it.src) + '" aria-label="' + esc(g.label) + " " + it.groupRank + "위 " + esc(it.name) + ' 상세 보기">' +
        '<div class="card-hit">' +
          '<div class="thumb">' + rankTag + origin + img + "</div>" +
          '<div class="card-body">' +
            '<div class="card-cat">' + (isCat ? '<i class="tr-dot tr-dot-buy"></i>' : shopDot(it.shop)) +
              "<span>" + esc(it.shop || (isCat ? "내 구매" : "")) + "</span></div>" +
            '<h3 class="card-name">' + esc(it.name) + "</h3>" +
            '<div class="card-price">' + price + "</div>" +
            '<div class="card-rating">' + (it.rating ? star(it.rating) : "") +
              (it.reviews ? '<span class="muted tnum">(' + compact(it.reviews) + ")</span>" : "") +
              trendCell(it) + "</div>" +
          "</div>" +
        "</div></article>";
    }

    function groupSection(g, items) {
      var shown = Math.min(items.length, state.groupShown[g.slug] || perGroup());
      var cards = items.slice(0, shown).map(function (it) { return groupCard(it, g); }).join("");
      var remain = items.length - shown;
      var tr = items.filter(function (x) { return x.src === "trending"; }).length;
      var cat = items.length - tr;
      var range = priceRange(items);
      return '<section class="tr-group" id="trg-' + esc(g.slug) + '" data-slug="' + esc(g.slug) + '">' +
        '<div class="tr-group-head">' +
          '<h3 class="tr-group-title"><span class="tr-group-emoji" aria-hidden="true">' + esc(g.emoji) + "</span>" +
            esc(g.label) + '<span class="tr-group-top">TOP ' + shown + "</span></h3>" +
          '<p class="tr-group-meta"><b>' + num(items.length) + "</b>개" +
            (range ? ' · <span class="tnum">' + range + "</span>" : "") +
            (tr ? ' · 인기 <b class="hot">' + tr + "</b>" : "") +
            (cat ? ' · 내 구매 <b class="buy">' + cat + "</b>" : "") +
          "</p>" +
        "</div>" +
        '<div class="tr-grid grid tr-group-grid">' + cards + "</div>" +
        (remain > 0
          ? '<div class="tr-group-more"><button type="button" class="btn btn-ghost btn-sm" data-more="' + esc(g.slug) + '">' +
            esc(g.label) + " 나머지 " + num(remain) + "개 보기 " + icon("chevron", "icon-sm") + "</button></div>"
          : "") +
        "</section>";
    }

    function renderJump(list) {
      var total = list.reduce(function (a, x) { return a + x.items.length; }, 0);
      el.jump.innerHTML = '<button type="button" class="chip tr-jump-chip is-top" data-jump="">전체 <span class="n">' + num(total) + "</span></button>" +
        list.map(function (x) {
          return '<button type="button" class="chip tr-jump-chip" data-jump="' + esc(x.group.slug) + '">' +
            '<span class="jump-e" aria-hidden="true">' + esc(x.group.emoji) + "</span>" + esc(x.group.label) +
            ' <span class="n">' + x.items.length + "</span></button>";
        }).join("");
    }

    function renderGroups() {
      var list = groupItems();
      var total = list.reduce(function (a, x) { return a + x.items.length; }, 0);
      var d = state.data || {};
      el.count.innerHTML = "<b>" + num(total) + "</b>개 상품 · <b>" + num(list.length) + "</b>개 품목군" +
        (state.cat !== "all" ? " · " + esc(catName(state.cat)) : "") +
        (state.shop !== "all" ? " · " + esc(shopName(state.shop)) : "") +
        '<span class="tr-src"> · 에누리 인기 + 내 구매 기록 · ' + esc(d.snapshot || "") + "</span>";
      renderJump(list);
      if (!list.length) {
        el.groups.innerHTML = '<div class="empty"><h3>조건에 맞는 상품이 없습니다</h3><p>검색어나 필터를 바꿔 보세요.</p></div>';
        return;
      }
      el.groups.innerHTML = list.map(function (x) { return groupSection(x.group, x.items); }).join("");
    }

    function renderAll() {
      var list = filtered();
      var d = state.data || {};
      el.count.innerHTML = "<b>" + num(list.length) + "</b>개 상품" +
        (d.todayCount ? " · 오늘 " + num(d.todayCount) + "개 관측" : "") +
        (state.cat !== "all" ? " · " + esc(catName(state.cat)) : "") +
        (state.shop !== "all" ? " · " + esc(shopName(state.shop)) : "") +
        '<span class="tr-src"> · 에누리 인기 랭킹 ' + esc(d.snapshot || "") + "</span>";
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

    function render() {
      var groupsView = state.view === "groups" && state.groups && state.groups.groups;
      root.classList.toggle("tr-groups-view", !!groupsView);
      el.groups.hidden = !groupsView;
      el.grid.hidden = !!groupsView;
      if (groupsView) {
        el.more.innerHTML = "";
        renderGroups();
      } else {
        el.jump.innerHTML = "";
        renderAll();
      }
      el.seg.forEach(function (b) { b.setAttribute("aria-pressed", b.dataset.view === state.view ? "true" : "false"); });
      el.expand.hidden = !groupsView;
      el.expand.setAttribute("aria-pressed", state.allExpanded ? "true" : "false");
      el.expand.textContent = state.allExpanded ? "접기" : "전체 펼치기";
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
    function chartPts(pts, opt) {
      opt = opt || {};
      if (!pts || !pts.length) return "";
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
          '<p class="tr-chart-note"><b>관측 1일차 · ' + esc(pts[0][0]) + "</b> — " +
          esc(opt.note || "가격추이는 내일부터 쌓입니다. 매일 같은 시간에 다시 모읍니다.") + "</p></div>";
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
        '<p class="tr-chart-note"><b>' + esc(opt.label || ("관측 " + pts.length + "일")) + "</b> · " + esc(first[0]) + " ~ " + esc(last[0]) +
          " · 최저 " + won(min) + " · 최고 " + won(max) +
          ' · <span class="' + (diff < 0 ? "down" : diff > 0 ? "up" : "") + '">' +
          (diff === 0 ? "변동 없음" : (diff < 0 ? "−" : "+") + num(Math.abs(diff)) + "원 (" + (pct > 0 ? "+" : "") + pct.toFixed(1) + "%)") +
          "</span></p></div>";
    }

    function chart(id) {
      return chartPts(points(id));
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
      var groupLine = it.group ? " · " + it.group + " " + it.groupRank + "위" : "";
      var seenLine = (it.lastSeen && d.date && it.lastSeen !== d.date)
        ? " · 마지막 관측 " + it.lastSeen.slice(5) : "";
      var onlyCatalog = !it.url || it.url === it.catalogUrl;
      LC.sheet({
        title: it.title,
        subtitle: rankLabel(it) + (it.hot ? " · HOT " + it.hot : "") +
          groupLine + seenLine + (it.brand ? " · " + it.brand : ""),
        render: function (body) {
          body.innerHTML =
            '<div class="tr-hero">' +
              '<div class="tr-hero-img">' + (it.image
                ? '<img src="' + esc(base + it.image) + '" alt="' + esc(it.title) + '" width="200" height="200" />'
                : (LC.placeholder ? LC.placeholder("box", "icon-lg") : "")) + "</div>" +
              '<div class="tr-hero-body">' +
                '<div class="tr-cat">' + esc([it.group, it.categoryName, it.subCategory, it.leaf].filter(Boolean).join(" › ")) + "</div>" +
                '<div class="tr-price"><b class="tnum">' + num(it.price) + '</b><span>원</span>' +
                  (it.groupRank ? '<em class="tr-badge">' + esc(it.group) + " " + it.groupRank + "위</em>" : "") +
                  (it.rank ? '<em class="tr-badge tr-badge-plain">' + esc(it.shopName) + " " + it.rank + "위</em>" :
                    (it.cateRank ? '<em class="tr-badge tr-badge-plain">' + esc(it.cateName || "카테고리") + " " + it.cateRank + "위</em>" : "")) + "</div>" +
                (it.lowestPrice && it.lowestPrice < it.price
                  ? '<div class="tr-low">판매처 최저 <b>' + won(it.lowestPrice) + "</b>" + (it.offerCount ? " · " + num(it.offerCount) + "곳" : "") + "</div>"
                  : (it.offerCount ? '<div class="tr-low">판매처 ' + num(it.offerCount) + "곳</div>" : "")) +
                '<div class="tr-rate">' + (it.rating ? star(it.rating) : '<span class="tr-muted">평점 없음</span>') +
                  (it.reviewCount ? '<span class="tr-muted tnum">리뷰 ' + num(it.reviewCount) + "건</span>" : "") + "</div>" +
                '<div class="tr-cta">' +
                  '<a class="btn btn-primary btn-sm" href="' + esc(onlyCatalog ? it.catalogUrl : it.url) + '" target="_blank" rel="noopener noreferrer">' +
                    (onlyCatalog ? "에누리에서 보기" : esc(it.shopName) + "에서 보기") + " " + icon("external", "icon-sm") + "</a>" +
                  (onlyCatalog ? "" : '<a class="btn btn-ghost btn-sm" href="' + esc(it.catalogUrl) + '" target="_blank" rel="noopener noreferrer">에누리 비교</a>') +
                "</div>" +
              "</div>" +
            "</div>" +
            '<section class="tr-sec"><div class="tr-sec-head"><h3>가격 추이</h3><span class="tr-muted">' +
              (it.rank ? esc(it.shopName) + " 판매가" : (it.cateRank ? esc(it.cateName || "카테고리") + " 최저가" : "판매가")) + " · 매일 1회</span></div>" + chart(it.id) + "</section>" +
            '<section class="tr-sec tr-sec-reviews"><div class="tr-sec-head"><h3>구매 후기</h3><span class="tr-muted">불러오는 중…</span></div>' +
              '<div class="tr-sec-body"><p class="tr-muted">후기·스펙을 불러오는 중…</p></div></section>' +
            '<section class="tr-sec tr-sec-specs"><div class="tr-sec-head"><h3>상품 스펙</h3><span class="tr-muted">' + esc(it.brand || "") + "</span></div>" +
              '<div class="tr-sec-body"><p class="tr-muted">불러오는 중…</p></div></section>' +
            '<p class="tr-src-note">출처: ' + esc((d.source && d.source.name) || "에누리 인기 랭킹") + " · " + esc(d.snapshot || "") +
              " 수집. 사진·후기·스펙은 원본 판매처·에누리 표기 그대로입니다." +
              (LC.tip ? " " + LC.tip("가격은 그 판매처의 판매가 또는 에누리 카탈로그 최저가입니다. 정가·할인율은 원본에 없어 표시하지 않습니다.", "가격 기준") : "") +
            "</p>";
          ensureDetails().then(function () {
            var det = detailOf(id);
            var rv = body.querySelector(".tr-sec-reviews .tr-sec-body");
            var sp = body.querySelector(".tr-sec-specs .tr-sec-body");
            var rvHead = body.querySelector(".tr-sec-reviews .tr-muted");
            if (rv) rv.innerHTML = reviewsBlock({ reviews: det.reviews || [] });
            if (sp) sp.innerHTML = specsBlock({ specs: det.specs || [] });
            if (rvHead) rvHead.textContent = ((det.reviews || []).length) + "건 표시 · 에누리 리뷰";
          });
        }
      });
    }

    function srcLabel(s) {
      if (s === "purchase") return "내 구매";
      if (s === "danawa") return "다나와";
      return s || "기록";
    }

    function openCatalogDetail(it) {
      if (!LC.sheet) return;
      var g = state.groups || {};
      LC.sheet({
        title: it.name,
        subtitle: [it.brand, it.group + " " + it.groupRank + "위", "내 구매 기록"].filter(Boolean).join(" · "),
        render: function (body) {
          var hist = (it.history || []).slice().reverse().slice(0, 10);
          body.innerHTML =
            '<div class="tr-hero">' +
              '<div class="tr-hero-img">' + (it.image
                ? '<img src="' + esc(it.image) + '" alt="' + esc(it.name) + '" width="200" height="200" />'
                : (LC.placeholder ? LC.placeholder("box", "icon-lg") : "")) + "</div>" +
              '<div class="tr-hero-body">' +
                '<div class="tr-cat">' + esc(["내 구매", it.group, it.brand].filter(Boolean).join(" › ")) + "</div>" +
                '<div class="tr-price">' + (it.price ? '<b class="tnum">' + num(it.price) + '</b><span>원</span>' :
                  '<span class="tr-noprice-lg">가격 기록 없음</span>') +
                  '<em class="tr-badge">' + esc(it.group) + " " + it.groupRank + "위</em></div>" +
                '<div class="tr-rate">' + (it.rating ? star(it.rating) : '<span class="tr-muted">평점 기록 없음</span>') +
                  (it.reviews ? '<span class="tr-muted tnum">리뷰 ' + num(it.reviews) + "건</span>" : "") +
                  (it.purchases ? '<span class="tr-muted tnum">구매 ' + it.purchases + "회</span>" : "") +
                  (it.dupes > 1 ? '<span class="tr-muted tnum">같은 기록 ' + it.dupes + "건</span>" : "") + "</div>" +
                '<div class="tr-cta">' +
                  (it.url ? '<a class="btn btn-primary btn-sm" href="' + esc(it.url) + '" target="_blank" rel="noopener noreferrer">판매처에서 보기 ' + icon("external", "icon-sm") + "</a>" : "") +
                  (it.catalogUrl ? '<a class="btn btn-ghost btn-sm" href="' + esc(it.catalogUrl) + '" target="_blank" rel="noopener noreferrer">다나와에서 보기</a>' : "") +
                "</div>" +
              "</div>" +
            "</div>" +
            (it.markets && it.markets.length
              ? '<section class="tr-sec"><div class="tr-sec-head"><h3>지금 판매처</h3><span class="tr-muted">' + esc(g.snapshot || "") + " 기준</span></div>" +
                '<div class="tr-offers">' + it.markets.map(function (m) {
                  return '<a class="tr-offer" href="' + esc(m.url || "#") + '" target="_blank" rel="noopener noreferrer">' +
                    "<span>" + (window.LCBrand ? window.LCBrand.symbol(m.label || m.shop || "", 15, "tr-shop-mark") : "") + esc(m.label || "판매처") + "</span><b>" + won(m.price) + "</b>" +
                    (m.status ? '<em>' + esc(m.status) + "</em>" : "") + "</a>";
                }).join("") + "</div></section>"
              : "") +
            '<section class="tr-sec"><div class="tr-sec-head"><h3>가격 기록</h3><span class="tr-muted">내 구매 단가 · 다나와 관측</span></div>' +
              (it.points && it.points.length
                ? chartPts(it.points, { label: "기록 " + it.points.length + "회", note: "이 상품의 가격 기록이 아직 1회뿐입니다." })
                : '<p class="tr-muted">가격 기록이 없습니다. 원본(다나와)에서 확인해 주세요.</p>') +
              (hist.length
                ? '<table class="tr-hist"><tbody>' + hist.map(function (h) {
                  return "<tr><td>" + esc(h[0] || "") + "</td><td class=\"tnum\">" + won(h[1]) + "</td><td><span class=\"tr-src-tag\">" + esc(srcLabel(h[2])) + "</span></td></tr>";
                }).join("") + "</tbody></table>"
                : "") +
            "</section>" +
            '<p class="tr-src-note">내 구매 기록(주문·영수증)과 다나와 카탈로그에서 가져온 상품입니다. ' +
              "구매가는 그때 실제로 낸 단가이고, 다나와 값은 관측 최저가입니다. 후기·스펙은 원본 상품 페이지에서 확인해 주세요." +
              (LC.tip ? " " + LC.tip(GROUP_RULE, "품목군 순위 기준") : "") +
            "</p>";
        }
      });
    }

    function openByItem(src, id) {
      if (src === "catalog") {
        var found = null;
        ((state.groups && state.groups.groups) || []).forEach(function (g) {
          (g.items || []).forEach(function (x) { if (x.id === id) found = x; });
        });
        if (found) openCatalogDetail(found);
      } else {
        openDetail(id);
      }
    }

    /* ---------------------------------------------------------------- 이벤트 */
    function resetShown() {
      state.shown = 24;
      if (!state.allExpanded) state.groupShown = {};
    }

    if (LC.debounce) {
      el.q.addEventListener("input", LC.debounce(function () {
        state.q = el.q.value;
        root.querySelector(".tr-search").classList.toggle("has-value", !!state.q);
        resetShown();
        render();
      }, 160));
    } else {
      el.q.addEventListener("input", function () {
        state.q = el.q.value;
        resetShown();
        render();
      });
    }
    el.clear.addEventListener("click", function () {
      el.q.value = "";
      state.q = "";
      root.querySelector(".tr-search").classList.remove("has-value");
      resetShown();
      render();
      el.q.focus();
    });

    el.viewbar.addEventListener("click", function (e) {
      var b = e.target.closest(".tr-seg-btn");
      if (!b) return;
      state.view = b.dataset.view;
      paintChips();
      if (state.cat !== "all" && !el.cat.querySelector('[data-value="' + state.cat + '"]')) state.cat = "all";
      if (state.shop !== "all" && !el.shop.querySelector('[data-value="' + state.shop + '"]')) state.shop = "all";
      paintChips();
      render();
    });
    el.expand.addEventListener("click", function () {
      state.allExpanded = !state.allExpanded;
      state.groupShown = {};
      if (state.allExpanded) {
        ((state.groups && state.groups.groups) || []).forEach(function (g) {
          state.groupShown[g.slug] = (g.items || []).length;
        });
      }
      render();
    });
    el.jump.addEventListener("click", function (e) {
      var b = e.target.closest(".tr-jump-chip");
      if (!b) return;
      var slug = b.dataset.jump;
      if (!slug) {
        root.scrollIntoView({ behavior: "smooth", block: "start" });
        return;
      }
      var target = document.getElementById("trg-" + slug);
      if (target) target.scrollIntoView({ behavior: "smooth", block: "start" });
    });
    el.groups.addEventListener("click", function (e) {
      var more = e.target.closest("[data-more]");
      if (more) {
        var slug = more.dataset.more;
        var g = null;
        ((state.groups && state.groups.groups) || []).forEach(function (x) { if (x.slug === slug) g = x; });
        state.groupShown[slug] = g ? (g.items || []).length : perGroup();
        render();
        return;
      }
      var c = e.target.closest(".tr-card");
      if (c) openByItem(c.dataset.src || "trending", c.dataset.id);
    });
    el.groups.addEventListener("keydown", function (e) {
      if (e.key !== "Enter" && e.key !== " ") return;
      var c = e.target.closest(".tr-card");
      if (c) { e.preventDefault(); openByItem(c.dataset.src || "trending", c.dataset.id); }
    });

    el.cat.addEventListener("click", function (e) {
      var c = e.target.closest(".chip");
      if (!c) return;
      state.cat = c.dataset.value;
      resetShown();
      el.cat.querySelectorAll(".chip").forEach(function (x) { x.setAttribute("aria-pressed", "false"); });
      c.setAttribute("aria-pressed", "true");
      render();
    });
    el.shop.addEventListener("click", function (e) {
      var c = e.target.closest(".chip");
      if (!c) return;
      state.shop = c.dataset.value;
      resetShown();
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

    var resizeTimer = null;
    window.addEventListener("resize", function () {
      if (resizeTimer) clearTimeout(resizeTimer);
      resizeTimer = setTimeout(function () {
        if (state.allExpanded) return;
        state.groupShown = {};
        if (state.view === "groups") render();
      }, 180);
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
