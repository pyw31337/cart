/* 렛츠카트 카탈로그 — assets/catalog-page.js
   55개 품목군을 1차 대분류(7) → 2차 소분류로 나눈다(§23). 소분류가 7개를 넘으면 '전체 보기'로 접는다.
   상품은 data/groups.json 한 곳에서 온다(에누리 인기 + 내 구매 상품). */
(function () {
  "use strict";
  var C = window.Cart, LC = window.LC || {};
  var $ = function (id) { return document.getElementById(id); };
  var esc = C.esc;
  /* 상품명 표시 정제 — 원본 data/groups.json 은 그대로 두고 화면에 그릴 때만 (assets/product-name.js) */
  var CN = window.CartName || { display: function (s) { return String(s == null ? "" : s); }, html: esc };
  var PAGE = 50;
  var OTHER = "기타 브랜드";

  var S = {
    groups: [], items: [], byGroup: {}, l1: "", group: "", brand: "", q: "", sort: "heat",
    page: 1, rebuy: {}, onlyRebuy: false,
  };

  var SORTS = [
    { v: "heat", label: "인기 순" },
    { v: "reviews", label: "리뷰 많은 순" },
    { v: "price-asc", label: "가격 낮은 순" },
    { v: "price-desc", label: "가격 높은 순" },
    { v: "name", label: "이름 순" },
  ];

  /* 칩 한 줄 단일 선택 — .chip2 는 lc.js 의 .chip 규칙을 쓰지 않는다 */
  function chipGroup2(root, cb) {
    root.addEventListener("click", function (e) {
      var c = e.target.closest && e.target.closest(".chip2");
      if (!c || !root.contains(c)) return;
      root.querySelectorAll(".chip2").forEach(function (x) { x.setAttribute("aria-pressed", "false"); });
      c.setAttribute("aria-pressed", "true");
      cb();
    });
  }

  /* ---------------------------------------------------------------- 시작 */
  /* 빈 상태 다시 불러오기 (카탈로그 로딩 실패) */
  document.addEventListener("click", function (e) {
    var r = e.target.closest && e.target.closest("[data-empty-retry]");
    if (r) location.reload();
  });

  var qs = new URLSearchParams(location.search);
  S.q = (qs.get("q") || "").trim();
  S.group = qs.get("group") || "";
  S.l1 = qs.get("l1") || "";
  S.brand = qs.get("brand") || "";
  S.page = Math.max(1, parseInt(qs.get("page"), 10) || 1);
  S.onlyRebuy = qs.get("rebuy") === "1";
  if (S.group) {
    S.l1 = "";
  }

  $("q").value = S.q;
  $("qClear").hidden = !S.q;

  Promise.all([
    fetch(C.url("data/groups.json"), { cache: "no-cache" }).then(function (r) { if (!r.ok) throw new Error("HTTP " + r.status); return r.json(); }),
    fetch(C.url("data/renewal.json"), { cache: "no-cache" }).then(function (r) { return r.ok ? r.json() : null; }).catch(function () { return null; })
  ])
    .then(function (res) {
      var d = res[0], rn = res[1];
      if (rn && rn.products) rn.products.forEach(function (e) { S.rebuy[e.id] = e; });
      /* 수집기의 품목군(56개)은 그대로 두고, 화면의 분류는 쇼핑몰 표준(대분류 16 · 소분류)으로 상품마다 다시 매긴다. */
      var T = C.TAXO, virtual = {};
      (d.groups || []).forEach(function (g) {
        (g.items || []).forEach(function (it) {
          var path = T.classify(it), sp = T.split(path);
          it._p = path;
          var vg = virtual[path];
          if (!vg) vg = virtual[path] = { slug: path, label: T.label2(path), l1: sp.l1, items: [] };
          vg.items.push(it);
          it._g = vg;
          S.items.push(it);
        });
      });
      /* 브랜드관: 상품명의 브랜드(설화수·헤라 …)로 묶는다 — 수집기의 brand 칸은 제조사인 경우가 많다 */
      var B = window.CartBrand, bix = B ? B.buildIndex(S.items) : {};
      S.items.forEach(function (it) { it._b = (B && B.brandOf(it, bix)) || OTHER; });
      /* 표준 순서(대분류 → 소분류)로 늘어놓는다 */
      T.CATS.forEach(function (c) {
        c.subs.forEach(function (sub) {
          var vg = virtual[c.code + "." + sub[0]];
          if (vg) { S.groups.push(vg); S.byGroup[vg.slug] = vg; }
        });
      });
      /* 예전 주소(?group=fruit 같은 품목군 코드)도 열리게 */
      if (S.group && !S.byGroup[S.group] && T.BY_GROUP[S.group]) S.group = T.BY_GROUP[S.group];
      if (S.group && S.byGroup[S.group]) S.l1 = S.byGroup[S.group].l1;
      else S.group = "";
      paintHead(d);
      paintL1();
      paintL2();
      paintBrands();
      wire();
      render();
    })
    .catch(function (e) {
      $("grid").innerHTML = '<div class="empty2" style="grid-column:1/-1"><h3>카탈로그를 불러오지 못했습니다</h3><p>' + esc(e.message) + "</p>" +
        '<div class="empty-actions"><button type="button" class="btn btn-primary" data-empty-retry="1">다시 불러오기</button>' +
        '<a class="btn btn-ghost" href="../">홈으로 가기</a></div></div>';
    });

  function paintHead(d) {
    var t = d.totals || {};
    $("catSub").innerHTML = C.num(S.items.length) + "개 상품 · " + S.groups.length + "개 소분류" + (S.onlyRebuy ? " · 반복구매만" : "");
    var info = $("catInfo");
    if (info) {
      info.setAttribute("data-info",
        "에누리 판매 인기 순위와 마켓 카테고리 순위에서 모은 상품을 품목군으로 묶었습니다. " +
        "순위 = 리뷰 규모 45% + 에누리 HOT 25% + 판매순위 20% + 평점 10%. " +
        "기준 " + (d.snapshot || d.date || "") + ".");
    }
  }

  /* ---------------------------------------------------------------- 1차 대분류 */
  function countOfL1(code) {
    return S.groups.filter(function (g) { return g.l1 === code; })
      .reduce(function (s, g) { return s + (g.items || []).length; }, 0);
  }
  function paintL1() {
    var box = $("l1");
    var html = '<button type="button" class="chip2" data-l1="" data-count="' + S.items.length + '" aria-pressed="' + (!S.l1) + '">전체</button>';
    html += C.L1.filter(function (l) { return countOfL1(l.code) > 0; }).map(function (l) {
      return '<button type="button" class="chip2" data-l1="' + l.code + '" data-count="' + countOfL1(l.code) + '" aria-pressed="' + (S.l1 === l.code) + '">' +
        esc(l.label) + "</button>";
    }).join("");
    box.innerHTML = html;
    chipGroup2(box, function () {
      var on = box.querySelector('.chip2[aria-pressed="true"]');
      S.l1 = on ? on.getAttribute("data-l1") : "";
      S.group = "";
      S.brand = "";
      S.page = 1;
      paintL1();
      paintL2();
      paintBrands();
      render();
      setUrl();
    });
    /* 고른 칩이 가로 레일 밖이면 보이게 (다시 그린 뒤 스크롤이 맨 앞으로 돌아가므로) */
    var sel = box.querySelector('.chip2[aria-pressed="true"]');
    if (sel && sel.scrollIntoView) sel.scrollIntoView({ block: "nearest", inline: "nearest" });
  }

  /* ---------------------------------------------------------------- 2차 소분류 */
  function l2Groups() {
    /* 표준 분류 순서를 그대로 쓴다(개수순으로 흔들리지 않게) */
    return S.groups.filter(function (g) { return !S.l1 || g.l1 === S.l1; });
  }
  function paintL2() {
    var row = $("l2row"), box = $("l2");
    var list = l2Groups();
    if (!S.l1) { row.hidden = true; return; }
    row.hidden = false;
    /* 소분류는 한 줄 가로 스크롤 — 390px에서 여러 줄로 접히지 않게(§23) */
    var l2Total = list.reduce(function (s, g) { return s + (g.items || []).length; }, 0);
    var html = '<button type="button" class="chip2" data-group="" data-count="' + l2Total + '" aria-pressed="' + (!S.group) + '">' + esc(C.l1Label(S.l1)) + " 전체</button>";
    html += list.map(function (g) {
      return '<button type="button" class="chip2" data-group="' + esc(g.slug) + '" aria-pressed="' + (S.group === g.slug) + '">' + esc(g.label) + ' <span class="cnt">' + (g.items || []).length + "</span></button>";
    }).join("");
    box.innerHTML = html;
    chipGroup2(box, function () {
      var on = box.querySelector('.chip2[aria-pressed="true"]');
      S.group = on ? on.getAttribute("data-group") : "";
      S.brand = "";
      S.page = 1;
      paintBrands();
      render();
      setUrl();
    });
    /* 고른 칩이 화면 밖이면 보이게 */
    var on = box.querySelector('.chip2[aria-pressed="true"]');
    if (on && on.scrollIntoView) on.scrollIntoView({ block: "nearest", inline: "nearest" });
  }

  /* ---------------------------------------------------------------- 3차 브랜드관 */
  /* 고른 대분류·소분류 안의 브랜드. 상품이 1개뿐인 브랜드는 '기타 브랜드'로 모은다. */
  function inScope() {
    return S.items.filter(function (it) {
      if (S.onlyRebuy && !S.rebuy[it.id]) return false;
      if (S.group) return it._g.slug === S.group;
      return !S.l1 || it._g.l1 === S.l1;
    });
  }
  function paintBrands() {
    var row = $("brow"), box = $("brands");
    if (!row || !box) return;
    if (!S.l1) { row.hidden = true; return; }
    var cnt = {};
    inScope().forEach(function (it) { cnt[it._b] = (cnt[it._b] || 0) + 1; });
    var names = Object.keys(cnt).filter(function (n) { return n !== OTHER && cnt[n] >= 2; })
      .sort(function (a, b) { return cnt[b] - cnt[a] || a.localeCompare(b, "ko"); });
    /* 한 번밖에 안 나온 브랜드와 브랜드 미상은 '기타 브랜드'로 합친다 */
    var other = 0;
    Object.keys(cnt).forEach(function (n) { if (n === OTHER || cnt[n] < 2) other += cnt[n]; });
    S.brandOther = {};
    Object.keys(cnt).forEach(function (n) { if (n === OTHER || cnt[n] < 2) S.brandOther[n] = 1; });
    if (S.brand && S.brand !== OTHER && names.indexOf(S.brand) < 0) S.brand = "";
    if (!names.length) { row.hidden = true; S.brand = ""; return; }
    row.hidden = false;
    var total = names.reduce(function (s, n) { return s + cnt[n]; }, other);
    var html = '<button type="button" class="chip2" data-brand="" aria-pressed="' + (!S.brand) + '">전체 <span class="cnt">' + total + "</span></button>";
    html += names.map(function (n) {
      return '<button type="button" class="chip2" data-brand="' + esc(n) + '" aria-pressed="' + (S.brand === n) + '">' + esc(n) + ' <span class="cnt">' + cnt[n] + "</span></button>";
    }).join("");
    if (other) html += '<button type="button" class="chip2" data-brand="' + esc(OTHER) + '" aria-pressed="' + (S.brand === OTHER) + '">' + esc(OTHER) + ' <span class="cnt">' + other + "</span></button>";
    box.innerHTML = html;
    chipGroup2(box, function () {
      var on = box.querySelector('.chip2[aria-pressed="true"]');
      S.brand = on ? on.getAttribute("data-brand") : "";
      S.page = 1;
      render();
      setUrl();
    });
    var sel = box.querySelector('.chip2[aria-pressed="true"]');
    if (sel && sel.scrollIntoView) sel.scrollIntoView({ block: "nearest", inline: "nearest" });
  }

  /* ---------------------------------------------------------------- 목록 */
  function pick() {
    var q = S.q.toLowerCase();
    return S.items.filter(function (it) {
      if (S.onlyRebuy && !S.rebuy[it.id]) return false;
      if (S.group && it._g.slug !== S.group) return false;
      if (!S.group && S.l1 && it._g.l1 !== S.l1) return false;
      if (S.brand) {
        if (S.brand === OTHER ? !(S.brandOther && S.brandOther[it._b]) : it._b !== S.brand) return false;
      }
      if (q) {
        var hay = (it.name || "") + " " + CN.display(it.name) + " " + (it.brand || "") + " " + (it._g.label || "");
        if (hay.toLowerCase().indexOf(q) < 0) return false;
      }
      return true;
    });
  }
  function sorted(list) {
    var arr = list.slice();
    var by = S.sort;
    arr.sort(function (a, b) {
      if (by === "price-asc" || by === "price-desc") {
        var pa = Number(a.price) || Infinity, pb = Number(b.price) || Infinity;
        if (by === "price-desc") { pa = Number(a.price) || -1; pb = Number(b.price) || -1; }
        return pa - pb;
      }
      if (by === "reviews") return (Number(b.reviews) || 0) - (Number(a.reviews) || 0);
      if (by === "name") return CN.display(a.name).localeCompare(CN.display(b.name), "ko");
      return (Number(b.heat) || 0) - (Number(a.heat) || 0) || (Number(a.groupRank) || 99) - (Number(b.groupRank) || 99);
    });
    return arr;
  }
  function shortDay(d) {
    var m = /^\d{4}-(\d{2})-(\d{2})/.exec(d);
    return m ? Number(m[1]) + "월 " + Number(m[2]) + "일" : "이전";
  }
  function buildPriceTrend(it) {
    var raw = Array.isArray(it.points) ? it.points : [];
    var pts = [], days = [];
    for (var i = 0; i < raw.length; i++) {
      var p = raw[i];
      if (Array.isArray(p) && p.length >= 2) {
        var v = Number(p[1]);
        if (v > 0 && isFinite(v)) { pts.push(v); days.push(String(p[0] || "")); }
      }
    }
    if (pts.length < 2) return "";
    var last = pts[pts.length - 1];
    var prev = pts[pts.length - 2];
    var diff = last - prev;
    if (diff !== 0 && prev > 0) {
      var pct = Math.abs((diff / prev) * 100);
      var isDown = diff < 0;
      var arrow = isDown ? "▼" : "▲";
      var label = pct >= 0.1
        ? (arrow + " " + pct.toFixed(pct >= 10 ? 0 : 1) + "%")
        : (arrow + " " + C.num(Math.abs(diff)) + "원");
      /* 관측은 매일 있지 않다 — "전일"이라 하지 않고 비교한 두 날짜를 그대로 적는다 */
      var tip = shortDay(days[days.length - 2]) + " → " + shortDay(days[days.length - 1]) + " " + (diff > 0 ? "+" : "-") + C.num(Math.abs(diff)) + "원 (" + (diff > 0 ? "+" : "-") + pct.toFixed(1) + "%)";
      return '<span class="pr-delta ' + (isDown ? "is-down" : "is-up") + '" title="' + esc(tip) + '" aria-label="' + esc(tip) + '">' + esc(label) + "</span>";
    }
    var series = pts.slice(-12);
    var min = series[0], max = series[0];
    for (var j = 1; j < series.length; j++) {
      if (series[j] < min) min = series[j];
      if (series[j] > max) max = series[j];
    }
    var span = max - min;
    var w = 44, h = 16, padX = 2, padY = 3;
    var coords = series.map(function (v, idx) {
      var x = padX + (series.length > 1 ? (idx / (series.length - 1)) * (w - padX * 2) : (w - padX * 2) / 2);
      var y = span === 0 ? (h / 2) : (h - padY - ((v - min) / span) * (h - padY * 2));
      return x.toFixed(1) + "," + y.toFixed(1);
    });
    var lastCoord = coords[coords.length - 1].split(",");
    var tipSpark = "최근 " + series.length + "회 가격 추이 (최저 " + C.won(min) + " · 최고 " + C.won(max) + ")";
    return '<span class="pr-spark" title="' + esc(tipSpark) + '" aria-label="' + esc(tipSpark) + '">' +
      '<svg width="44" height="16" viewBox="0 0 44 16" fill="none" aria-hidden="true">' +
      '<polyline points="' + coords.join(" ") + '" stroke="currentColor" stroke-width="1.5" stroke-linecap="round" stroke-linejoin="round" />' +
      '<circle cx="' + lastCoord[0] + '" cy="' + lastCoord[1] + '" r="2" fill="currentColor" />' +
      "</svg></span>";
  }
  function tile(it) {
    var g = it._g, rb = S.rebuy[it.id];
    var badges = "";
    if (rb) {
      if (rb.belowAvg) badges += '<span class="badge-state hit">평균가 ' + (rb.savePct || 0) + "%↓</span>";
      if (rb.rivalBest) badges += '<span class="badge-state mute">동종 ' + (rb.rivalBest.savePct || 0) + "%↓</span>";
      if (rb.unitAvg != null) badges += '<span class="tagline">' + esc(rb.unitLabel || "") + " " + C.won(rb.unitAvg) + "</span>";
    }
    return '<button type="button" class="ptile" data-item="' + esc(it.id) + '" data-group="' + esc(g.slug) + '">' +
      '<span class="pic">' +
      (it.image ? '<img src="' + esc(C.media(it.image)) + '" alt="" loading="lazy" decoding="async" data-lds-blur>' : (LC.icon ? LC.icon("box") : "")) +
      "</span>" +
      '<span class="grp">' + esc(g.label) + "</span>" +
      '<span class="nm">' + CN.html(it.name) + "</span>" +
      (badges ? '<span class="rn-meta">' + badges + "</span>" : "") +
      '<span class="pr"><b class="pr-val">' + C.won(it.price) + "</b>" +
      buildPriceTrend(it) + "</span>" +
      (it.reviews ? '<span class="pr-rev">리뷰 ' + C.num(it.reviews) + "</span>" : "") + "</button>";
  }
  function render() {
    var list = sorted(pick());
    var box = $("grid");
    var head = S.group ? (S.byGroup[S.group] || {}).label : (S.l1 ? C.l1Label(S.l1) : "전체");
    if (S.brand) head += " › " + S.brand;
    $("countLine").innerHTML = "<b>" + esc(head) + "</b> " + C.num(list.length) + "개";
    if (!list.length) {
      var clearBtn = S.q
        ? '<button type="button" class="btn btn-primary" data-empty="clear-q">검색어 지우기</button>' : "";
      box.innerHTML = '<div class="empty2" style="grid-column:1/-1"><h3>조건에 맞는 상품이 없습니다</h3><p>' +
        (S.q ? "\u201c" + esc(S.q) + "\u201d에 맞는 상품이 없습니다. " : "") + "검색어를 줄이거나 분류를 바꿔 보세요.</p>" +
        '<div class="empty-actions">' + clearBtn +
        '<button type="button" class="btn btn-ghost" data-empty="reset-all">전체 카탈로그 보기</button></div></div>';
      box.querySelectorAll("[data-empty]").forEach(function (b) {
        b.addEventListener("click", function () {
          if (b.dataset.empty === "clear-q") {
            S.q = ""; $("q").value = ""; $("qClear").hidden = true;
          } else {
            S.q = ""; S.l1 = ""; S.group = ""; S.brand = ""; $("q").value = ""; $("qClear").hidden = true;
            paintL1(); paintL2(); paintBrands();
          }
          S.page = 1; render(); setUrl();
        });
      });
      if ($("pager")) { $("pager").hidden = true; }
      return;
    }
    var pages = Math.max(1, Math.ceil(list.length / PAGE));
    if (S.page > pages) S.page = pages;
    if (S.page < 1) S.page = 1;
    box.innerHTML = list.slice((S.page - 1) * PAGE, S.page * PAGE).map(tile).join("");
    paintPager(pages, list.length);
  }

  /* 페이지 번호: 처음·끝 + 현재 앞뒤 2쪽, 사이는 … */
  function paintPager(pages, total) {
    var nav = $("pager");
    if (!nav) return;
    if (pages <= 1) { nav.hidden = true; nav.innerHTML = ""; return; }
    var cur = S.page, show = {};
    [1, pages].forEach(function (n) { show[n] = 1; });
    for (var i = cur - 2; i <= cur + 2; i++) if (i >= 1 && i <= pages) show[i] = 1;
    var nums = Object.keys(show).map(Number).sort(function (a, b) { return a - b; });
    var html = '<button type="button" class="pg pg-nav" data-pg="' + (cur - 1) + '"' + (cur <= 1 ? " disabled" : "") + ' aria-label="이전 페이지">‹</button>';
    var prev = 0;
    nums.forEach(function (n) {
      if (prev && n - prev > 1) html += '<span class="pg-gap" aria-hidden="true">…</span>';
      html += '<button type="button" class="pg' + (n === cur ? " on" : "") + '" data-pg="' + n + '"' + (n === cur ? ' aria-current="page"' : "") + ">" + n + "</button>";
      prev = n;
    });
    html += '<button type="button" class="pg pg-nav" data-pg="' + (cur + 1) + '"' + (cur >= pages ? " disabled" : "") + ' aria-label="다음 페이지">›</button>';
    html += '<span class="pg-info">' + C.num((cur - 1) * PAGE + 1) + "–" + C.num(Math.min(cur * PAGE, total)) + " / " + C.num(total) + "</span>";
    nav.innerHTML = html;
    nav.hidden = false;
  }

  function setUrl() {
    var p = new URLSearchParams();
    if (S.l1) p.set("l1", S.l1);
    if (S.group) p.set("group", S.group);
    if (S.brand) p.set("brand", S.brand);
    if (S.q) p.set("q", S.q);
    if (S.page > 1) p.set("page", S.page);
    var s = p.toString();
    try { history.replaceState(null, "", location.pathname + (s ? "?" + s : "")); } catch (e) { /* 무시 */ }
  }

  /* ---------------------------------------------------------------- 도구 */
  function wire() {
    var q = $("q"), clear = $("qClear");
    var onQ = LC.debounce(function () {
      S.q = q.value.trim();
      S.page = 1;
      clear.hidden = !S.q;
      render();
      setUrl();
    }, 170);
    q.addEventListener("input", onQ);
    clear.addEventListener("click", function () { q.value = ""; S.q = ""; clear.hidden = true; S.page = 1; render(); setUrl(); q.focus(); });

    var dd = $("sortDD");
    if (dd) {
      LC.dropdown(dd, function (v) {
        var s = SORTS.filter(function (x) { return x.v === v; })[0];
        S.sort = s ? s.v : "heat";
        S.page = 1;
        render();
      });
    }
    $("pager").addEventListener("click", function (e) {
      var b = e.target.closest && e.target.closest("[data-pg]");
      if (!b || b.disabled) return;
      S.page = +b.getAttribute("data-pg");
      render();
      setUrl();
      var top = $("grid").getBoundingClientRect().top + window.pageYOffset - 140;
      window.scrollTo({ top: Math.max(0, top), behavior: "smooth" });
    });

    $("grid").addEventListener("click", function (e) {
      var t = e.target.closest && e.target.closest("[data-item]");
      if (!t) return;
      var g = S.byGroup[t.getAttribute("data-group")];
      var it = g && (g.items || []).filter(function (x) { return x.id === t.getAttribute("data-item"); })[0];
      if (it) (C.showItem || function (a, b, src) { C.openDrawer(C.itemDrawer(a, b), src); })(it, g, t);
    });

    if (LC.paintIcons) LC.paintIcons(document);
    if (LC.tips) LC.tips();
  }
})();
