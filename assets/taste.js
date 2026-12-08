/* 렛츠카트 — 내 취향 (taste.js)
   좋아요(렛츠 통합 계정 D1 반응, app:cart)를 품목군·가격대·마켓·브랜드로 겹쳐
   취향 프로필을 만들고, 왜 추천하는지 이유를 붙여 상품·핫딜을 골라 준다.
   계산은 브라우저에서 한다 — 서버는 좋아요만 저장해 무료 한도 안에서 돈다. */
(function () {
  "use strict";

  var LC = window.LC;
  var A = window.LetsAuth;
  var $ = function (s, r) { return (r || document).querySelector(s); };
  var esc = function (s) { return LC && LC.esc ? LC.esc(s) : String(s == null ? "" : s); };

  var KIND_W = { group: 1.0, brand: 0.62, market: 0.5, price: 0.45, discount: 0.3, type: 0.15 };
  var KIND_LABEL = { group: "품목군", brand: "브랜드", market: "마켓", price: "가격대", discount: "할인", type: "종류" };

  var S = { catalog: null, products: [], deals: [], reactions: [], likes: 0, ready: false, signed: false };

  function num(n) { return LC && LC.num ? LC.num(n) : Number(n || 0).toLocaleString("ko-KR"); }

  /* 데일리 로테이션 — 한국 시간 날짜를 시드로 쓴다. 같은 날 새로고침은 같고, 자정이 지나면 새 묶음. */
  function dayKey() { return new Date(Date.now() + 9 * 3600 * 1000).toISOString().slice(0, 10); }
  function hash32(str) {
    var h = 2166136261;
    for (var i = 0; i < str.length; i++) { h ^= str.charCodeAt(i); h = Math.imul(h, 16777619); }
    return h >>> 0;
  }
  function dailyNoise(id) { return (hash32(dayKey() + "|cart|" + id) % 1000) / 1000; }
  function won(n) { return n == null ? "가격 확인" : num(n) + "원"; }

  function priceBand(p) {
    if (p == null || !isFinite(p)) return "가격 미상";
    if (p < 10000) return "1만원 미만";
    if (p < 30000) return "1~3만원";
    if (p < 50000) return "3~5만원";
    if (p < 100000) return "5~10만원";
    if (p < 300000) return "10~30만원";
    return "30만원 이상";
  }
  function priceBandIndex(p) {
    var b = priceBand(p);
    return ["1만원 미만", "1~3만원", "3~5만원", "5~10만원", "10~30만원", "30만원 이상"].indexOf(b);
  }

  function facetsOfProduct(p) {
    var f = [];
    if (p.group) f.push("group:" + p.group);
    if (p.brand) f.push("brand:" + p.brand);
    f.push("price:" + priceBand(p.price));
    f.push("type:상품");
    return f;
  }
  function facetsOfDeal(d) {
    var f = [];
    if (d.group && d.group.label) f.push("group:" + d.group.label);
    if (d.marketLabel && d.marketLabel !== "기타") f.push("market:" + d.marketLabel);
    if (d.price != null) f.push("price:" + priceBand(d.price));
    if (d.discountPct >= 25) f.push("discount:25% 이상 할인");
    else if (d.discountPct >= 15) f.push("discount:15~24% 할인");
    f.push("type:핫딜");
    return f;
  }
  function labelOf(f) {
    var i = f.indexOf(":");
    var kind = f.slice(0, i), v = f.slice(i + 1);
    return { label: v, kind: kind, kindLabel: KIND_LABEL[kind] || kind };
  }

  /* ---------------------------------------------------------------- data */
  function loadData() {
    return Promise.all([
      fetch("data/catalog.json", { cache: "no-cache" }).then(function (r) { if (!r.ok) throw new Error("catalog " + r.status); return r.json(); }),
      fetch("data/hotdeals/latest.json", { cache: "no-cache" }).then(function (r) { if (!r.ok) return { deals: [] }; return r.json(); }).catch(function () { return { deals: [] }; })
    ]).then(function (res) {
      S.catalog = res[0];
      S.products = (res[0].products || []).filter(function (p) { return p && p.id && p.name; });
      var ds = res[1].deals;
      S.deals = (Array.isArray(ds) ? ds : Object.keys(ds || {}).map(function (k) { return ds[k]; }))
        .filter(function (d) { return d && d.id && d.title; });
    });
  }

  function norm(s) { return String(s || "").toLowerCase().replace(/\s+/g, "").replace(/[\[\](){}·,./\-_+]/g, ""); }

  function findLiked(r) {
    var item = String(r.item || r.item_id || "");
    var title = String(r.title || "");
    var pool = item.indexOf("d:") === 0 ? "deal" : (item.indexOf("p:") === 0 ? "product" : "");
    var raw = item.replace(/^[pd]:/, "");
    var p = null, d = null;
    if (pool !== "deal") p = S.products.filter(function (x) { return x.id === raw; })[0] || null;
    if (pool !== "product") d = S.deals.filter(function (x) { return x.id === raw; })[0] || null;
    if (!p && !d && title) {
      var key = norm(title);
      p = S.products.filter(function (x) { return norm(x.name) === key; })[0] || null;
      if (!p) d = S.deals.filter(function (x) { return norm(x.title) === key; })[0] || null;
    }
    if (p) return { kind: "p", obj: p, facets: facetsOfProduct(p), title: p.name, image: mediaOf(p), url: productUrl(p) };
    if (d) return { kind: "d", obj: d, facets: facetsOfDeal(d), title: d.title, image: d.image || "", url: dealUrl(d) };
    if (title) return { kind: "?", obj: { title: title, price: null }, facets: [], title: title, image: r.image_url || "", url: r.target_url || "" };
    return null;
  }

  function mediaOf(p) {
    if (!p.media || !S.catalog) return "";
    try { return LC.mediaUrl(S.catalog.mediaBase, p.media); } catch (e) { return ""; }
  }
  function productUrl(p) { return "https://pyw31337.github.io/cart/#catalog"; }
  function dealUrl(d) { return "https://pyw31337.github.io/cart/hotdeal/#" + encodeURIComponent(d.id); }

  /* ---------------------------------------------------------------- 취향 */
  function compute(likedRows) {
    var counts = new Map(), total = likedRows.length;
    likedRows.forEach(function (row) {
      row.facets.forEach(function (f) {
        var c = counts.get(f) || { n: 0 };
        c.n += 1;
        counts.set(f, c);
      });
    });
    var weights = [];
    counts.forEach(function (c, f) {
      var kind = f.split(":")[0];
      var share = c.n / Math.max(1, total);
      var w = share * (KIND_W[kind] || 0.3) + (c.n >= 2 ? 0.04 : 0);
      if (w > 0.02) weights.push({ f: f, w: w, share: share, n: c.n, kind: kind });
    });
    weights.sort(function (a, b) { return b.w - a.w; });
    var wmap = {};
    weights.forEach(function (x) { wmap[x.f] = x.w; });
    return { weights: weights, wmap: wmap, counts: counts, total: total };
  }

  function sentence(t, likedRows) {
    if (!t.total) return "";
    var top = function (kind, n) {
      return t.weights.filter(function (x) { return x.kind === kind; }).slice(0, n).map(function (x) { return x.f.slice(x.f.indexOf(":") + 1); });
    };
    var groups = top("group", 2), brands = top("brand", 1), prices = top("price", 1), markets = top("market", 1);
    var parts = [];
    if (groups.length) parts.push(groups.join(" · ") + " 쪽을 자주 봅니다");
    if (brands.length) parts.push(brands[0] + "에 끌립니다");
    if (prices.length) parts.push(prices[0] + "대를 삽니다");
    if (markets.length) parts.push(markets[0] + "에서 자주 담습니다");
    var dealShare = likedRows.filter(function (r) { return r.kind === "d"; }).length / t.total;
    if (dealShare >= 0.4) parts.push("핫딜을 놓치지 않습니다");
    return parts.length ? parts.join(", ") + "." : "좋아요를 조금 더 모으면 취향이 또렷해집니다.";
  }

  function scoreCandidate(facets, wmap) {
    var score = 0, reasons = [];
    facets.forEach(function (f) {
      var w = wmap[f];
      if (!w) return;
      score += w;
      reasons.push({ f: f, w: w, label: labelOf(f) });
    });
    reasons.sort(function (a, b) { return b.w - a.w; });
    return { score: score, reasons: reasons };
  }

  function recommendProducts(t, likedIds) {
    var scored = S.products.filter(function (p) { return !likedIds["p:" + p.id]; }).map(function (p) {
      var r = scoreCandidate(facetsOfProduct(p), t.wmap);
      var quality = (p.rating || 0) / 5 * 0.05 + (p.reviews ? Math.log10(p.reviews + 10) * 0.012 : 0);
      return { p: p, score: r.score + quality + dailyNoise(p.id) * 0.55, reasons: r.reasons };
    }).filter(function (x) { return x.score > 0.12; }).sort(function (a, b) { return b.score - a.score; });
    return diversify(scored, function (x) { return x.p.group || "기타"; }, 2, 12);
  }

  function recommendDeals(t, likedIds) {
    var now = Date.now();
    var scored = S.deals.filter(function (d) { return !likedIds["d:" + d.id]; }).map(function (d) {
      var r = scoreCandidate(facetsOfDeal(d), t.wmap);
      var fresh = 0;
      var ts = Date.parse(d.postedAt || d.firstSeen || "");
      if (isFinite(ts)) fresh = Math.max(0, 1 - (now - ts) / (1000 * 60 * 60 * 48)) * 0.08;
      var off = (d.discountPct || 0) >= 20 ? 0.04 : 0;
      return { d: d, score: r.score + fresh + off + dailyNoise(d.id) * 0.5, reasons: r.reasons };
    }).filter(function (x) { return x.score > 0.1; }).sort(function (a, b) { return b.score - a.score; });
    return diversify(scored, function (x) { return (x.d.group && x.d.group.label) || "기타"; }, 2, 10);
  }

  function diversify(list, keyOf, cap, limit) {
    var out = [], by = {};
    for (var i = 0; i < list.length && out.length < limit; i++) {
      var k = keyOf(list[i]);
      if ((by[k] || 0) >= cap) continue;
      by[k] = (by[k] || 0) + 1;
      out.push(list[i]);
    }
    return out;
  }

  /* ---------------------------------------------------------------- 아이콘 */
  var HEART = '<svg viewBox="0 0 24 24" aria-hidden="true"><path d="M12 20.2s-7.4-4.6-9.2-9.1C1.2 7.6 3.4 4.6 6.6 4.6c2 0 3.6 1.1 4.4 2.7.8-1.6 2.4-2.7 4.4-2.7 3.2 0 5.4 3 4.8 6.5-1.8 4.5-9.2 9.1-9.2 9.1z"/></svg>';
  function heartBtn(id, title, image, url, cls) {
    return '<button type="button" class="' + (cls || "lc-like") + '" data-lets-like="' + esc(id) + '"' +
      ' data-lets-title="' + esc(title) + '" data-lets-image="' + esc(image || "") + '"' +
      ' data-lets-url="' + esc(url || "") + '" aria-pressed="false" aria-label="좋아요 — ' + esc(title) + '">' + HEART + "</button>";
  }

  /* ---------------------------------------------------------------- 렌더 */
  function render() {
    var root = $("#tasteRoot");
    if (!root) return;
    var signed = !!(A && A.token && A.user);
    S.signed = signed;

    if (!signed) {
      var gsum = $("#tasteSummary");
      if (gsum) gsum.innerHTML = "<b>로그인 전</b> · 좋아요 0개";
      root.innerHTML = guestHTML("로그인하면 좋아요가 쌓이고, 취향에 맞는 상품·핫딜을 골라 드립니다.") + sectionPopular();
      return;
    }
    var rows = (A.reactions && Object.keys(A.reactions).length)
      ? Object.keys(A.reactions).filter(function (k) { return k.indexOf("cart:") === 0 && A.reactions[k].value === 1; })
        .map(function (k) { var m = A.reactions[k].meta || {}; return Object.assign({ item: k.slice(5) }, m); })
      : [];
    S.reactions = rows;
    var likedRows = rows.map(findLiked).filter(Boolean);
    S.likes = likedRows.length;
    var likedIds = {};
    rows.forEach(function (r) { likedIds[String(r.item)] = 1; });

    if (!likedRows.length) {
      var nsum = $("#tasteSummary");
      if (nsum) nsum.innerHTML = "<b>좋아요 0개</b> · 인기 상품부터";
      root.innerHTML = guestHTML("아직 좋아요가 없습니다. 상품 카드나 핫딜의 ♥를 눌러 보세요.") +
        sectionPopular();
      return;
    }
    var t = compute(likedRows);
    var sp = sentence(t, likedRows);
    var sum = $("#tasteSummary");
    if (sum) sum.innerHTML = "<b>" + num(t.total) + "개 좋아요</b>로 만든 취향";

    root.innerHTML = '<div class="taste-sentence">' + sentenceHTML(sp) + "</div>" +
      '<section class="tsec"><div class="tsec-h"><h2>취향 요소</h2><span class="hint">' + num(t.weights.length) + "개 축</span></div>" + barsHTML(t) + "</section>" +
      '<section class="tsec"><div class="tsec-h"><h2>오늘의 맞춤 상품</h2><span class="hint">' + dayKey().replace(/-/g, ".") + ' · 매일 0시 새로 골라집니다</span></div>' + recProductsHTML(recommendProducts(t, likedIds)) + "</section>" +
      '<section class="tsec"><div class="tsec-h"><h2>오늘의 맞춤 핫딜</h2><span class="hint">' + num(S.deals.length) + "개 딜 · 매일 0시 갱신</span></div>" + recDealsHTML(recommendDeals(t, likedIds)) + "</section>" +
      '<p class="tnote">좋아요는 렛츠 통합 계정에 저장됩니다. ♥를 누르거나 취소하면 이 화면이 바로 다시 계산됩니다. 좋아요 데이터는 <a href="https://lets-account.pages.dev" target="_blank" rel="noopener">lets-account</a>에만 쌓입니다.</p>';
  }

  function sentenceHTML(sp) {
    var html = esc(sp);
    var parts = sp.split(",");
    if (parts.length > 1) {
      var first = parts.shift();
      html = "<em>" + esc(first) + "</em>," + esc(parts.join(","));
    }
    return html;
  }

  function barsHTML(t) {
    var top = t.weights.slice(0, 10);
    var max = top.length ? top[0].w : 1;
    return '<div class="tbars">' + top.map(function (x, i) {
      var l = labelOf(x.f);
      var pct = Math.round(x.share * 100);
      return '<div class="tbar"><span class="k" title="' + esc(l.kindLabel) + '">' + esc(l.kindLabel) + " · " + esc(l.label) + "</span>" +
        '<span class="t"><i class="' + (i < 3 ? "lime" : "") + '" style="width:' + Math.max(8, Math.round(x.w / max * 100)) + '%"></i></span>' +
        '<span class="p">' + pct + "%</span></div>";
    }).join("") + "</div>";
  }

  function reasonsHTML(reasons) {
    if (!reasons || !reasons.length) return "";
    return '<div class="reasons">' + reasons.slice(0, 3).map(function (r, i) {
      return '<span class="reason ' + (i === 0 ? "strong" : "") + '">' + esc(r.label.kindLabel) + " · " + esc(r.label.label) + "</span>";
    }).join("") + "</div>";
  }

  function recProductsHTML(list) {
    if (!list.length) return '<p class="tempty">추천할 상품을 찾지 못했습니다. 좋아요를 몇 개 더 눌러 보세요.</p>';
    return '<div class="recs">' + list.map(function (x) {
      var p = x.p;
      var img = mediaOf(p);
      var id = "p:" + p.id;
      return '<article class="rec">' +
        '<div class="rimg">' + (img ? '<img src="' + esc(img) + '" alt="" loading="lazy" onerror="this.style.display=\'none\'">' : '<span class="ph">□</span>') + heartBtn(id, p.name, img, productUrl(p)) + "</div>" +
        '<h3 class="rname">' + esc(p.name) + "</h3>" +
        '<div class="rprice">' + num(p.price) + "<small>원</small></div>" +
        '<div class="rmeta">' + esc(p.group || "기타") + (p.brand ? " · " + esc(p.brand) : "") + "</div>" +
        reasonsHTML(x.reasons) + "</article>";
    }).join("") + "</div>";
  }

  function recDealsHTML(list) {
    if (!list.length) return '<p class="tempty">맞춤 핫딜이 아직 없습니다. 잠시 뒤 다시 열어 보세요.</p>';
    return '<div class="tdeals">' + list.map(function (x) {
      var d = x.d;
      var id = "d:" + d.id;
      return '<article class="tdeal">' +
        '<div class="td-main"><div class="td-top">' +
          (d.group && d.group.label ? '<span class="td-group">' + esc((d.group.emoji || "") + " " + d.group.label) + "</span>" : "") +
          (d.marketLabel ? "<span>" + esc(d.marketLabel) + "</span>" : "") +
        "</div><h3>" + esc(d.title) + "</h3>" + reasonsHTML(x.reasons) + "</div>" +
        '<div class="td-price"><b>' + won(d.price) + "</b>" + (d.listPrice && d.listPrice > d.price ? '<span class="was">' + won(d.listPrice) + "</span>" : "") + (d.discountPct ? '<span class="off">' + d.discountPct + "% 할인</span>" : "") + "</div>" +
        heartBtn(id, d.title, d.image || "", dealUrl(d), "t-like") + "</article>";
    }).join("") + "</div>";
  }

  function popularProducts() {
    return S.products.slice().sort(function (a, b) {
      var qa = Math.log10((a.reviews || 0) + 10) * (a.rating || 0) + dailyNoise(a.id) * 6;
      var qb = Math.log10((b.reviews || 0) + 10) * (b.rating || 0) + dailyNoise(b.id) * 6;
      return qb - qa;
    }).slice(0, 8);
  }
  function popularDeals() {
    return S.deals.slice().filter(function (d) { return d.price != null; })
      .sort(function (a, b) { return dailyNoise(b.id) - dailyNoise(a.id); }).slice(0, 6);
  }

  function guestHTML(msg) {
    var login = A ? '<button type="button" class="tcta" data-lauth="login">로그인하고 취향 만들기</button>' : "";
    return '<div class="tempty"><h3>좋아요로 취향을 만듭니다</h3><p>' + esc(msg) + " 좋아요는 품목군·가격대·마켓·브랜드 가중치로 바뀌고, 그 위에 이유가 붙은 추천이 붙습니다.</p>" + login + "</div>";
  }

  function sectionPopular() {
    var ps = popularProducts();
    var ds = popularDeals();
    return '<section class="tsec"><div class="tsec-h"><h2>지금 많이 보는 상품</h2><span class="hint">좋아요가 없어도 둘러보기</span></div>' +
      '<div class="recs">' + ps.map(function (p) {
        var img = mediaOf(p);
        return '<article class="rec"><div class="rimg">' + (img ? '<img src="' + esc(img) + '" alt="" loading="lazy">' : '<span class="ph">□</span>') + heartBtn("p:" + p.id, p.name, img, productUrl(p)) + "</div>" +
          '<h3 class="rname">' + esc(p.name) + "</h3><div class=\"rprice\">" + num(p.price) + "<small>원</small></div><div class=\"rmeta\">" + esc(p.group || "기타") + "</div></article>";
      }).join("") + "</div></section>" +
      '<section class="tsec"><div class="tsec-h"><h2>최신 핫딜</h2><span class="hint">♥를 누르면 취향에 반영됩니다</span></div>' +
      '<div class="tdeals">' + ds.map(function (d) {
        return '<article class="tdeal"><div class="td-main"><div class="td-top">' + (d.group && d.group.label ? '<span class="td-group">' + esc((d.group.emoji || "") + " " + d.group.label) + "</span>" : "") + (d.marketLabel ? "<span>" + esc(d.marketLabel) + "</span>" : "") + "</div><h3>" + esc(d.title) + "</h3></div>" +
          '<div class="td-price"><b>' + won(d.price) + "</b></div>" + heartBtn("d:" + d.id, d.title, d.image || "", dealUrl(d), "t-like") + "</article>";
      }).join("") + "</div></section>";
  }

  function boot() {
    loadData().then(function () {
      S.ready = true;
      render();
    }).catch(function (e) {
      var root = $("#tasteRoot");
      if (root) root.innerHTML = '<div class="tempty"><h3>취향 데이터를 불러오지 못했습니다</h3><p>' + esc(e.message) + " · 잠시 뒤 새로고침해 주세요.</p></div>";
    });
    if (A) {
      A.on("ready", function () { render(); });
      A.on("auth", function () { render(); });
      A.on("reactions", function () { render(); });
      document.addEventListener("lets:reactions", function () { render(); });
    }
  }

  if (document.readyState === "loading") document.addEventListener("DOMContentLoaded", boot);
  else boot();
})();
