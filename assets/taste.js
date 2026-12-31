/* 렛츠카트 — 내 취향 (taste.js)
   두 신호를 나눠 쓴다.
     · ♥ 좋아요  — 마이페이지에 모으는 목록(렛츠 계정 bookmarks, /me/likes). 취향 계산에 넣지 않는다.
     · 👍 추천해요 · 👎 별로예요 — 취향 표시(렛츠 계정 reactions, /me/preferences).
   취향 표시의 품목군·가격대·마켓·브랜드를 겹쳐 프로필을 만들고, 이유를 붙여 상품·핫딜을 골라 준다.
   계산은 브라우저에서 한다 — 서버는 표시만 저장해 무료 한도 안에서 돈다. */
(function () {
  "use strict";

  var LC = window.LC;
  var A = window.LetsAuth;
  var $ = function (s, r) { return (r || document).querySelector(s); };
  var esc = function (s) { return LC && LC.esc ? LC.esc(s) : String(s == null ? "" : s); };
  /* 상품명 표시 정제 — 원본 data/catalog.json 은 그대로 두고 화면에 그릴 때만 (assets/product-name.js) */
  var CN = window.CartName || { display: function (s) { return String(s == null ? "" : s); }, html: esc };

  var KIND_W = { group: 1.0, brand: 0.62, market: 0.5, price: 0.45, discount: 0.3, type: 0.15 };
  var DOWN_W = 1.5;   // 별로예요는 같은 축에서 1.5배로 덜어낸다
  var KIND_LABEL = { group: "품목군", brand: "브랜드", market: "마켓", price: "가격대", discount: "할인", type: "종류" };

  var S = { catalog: null, products: [], deals: [], prefs: [], likes: 0, ready: false, signed: false };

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
    if (p) return { kind: "p", obj: p, facets: facetsOfProduct(p), title: CN.display(p.name), image: mediaOf(p), url: productUrl(p) };
    if (d) return { kind: "d", obj: d, facets: facetsOfDeal(d), title: CN.display(d.title), image: d.image || "", url: dealUrl(d) };
    if (title) return { kind: "?", obj: { title: title, price: null }, facets: [], title: CN.display(title), image: r.image_url || "", url: r.target_url || "" };
    return null;
  }

  function mediaOf(p) {
    if (!p.media || !S.catalog) return "";
    try { return LC.mediaUrl(S.catalog.mediaBase, p.media); } catch (e) { return ""; }
  }
  function productUrl(p) { return "https://pyw31337.github.io/cart/#catalog"; }
  function dealUrl(d) { return "https://pyw31337.github.io/cart/hotdeal/#" + encodeURIComponent(d.id); }

  /* ---------------------------------------------------------------- 취향 */
  function compute(rows) {
    var counts = new Map(), total = rows.length, up = 0, down = 0;
    rows.forEach(function (row) {
      var sign = row.value === -1 ? -1 : 1;
      if (sign === -1) down++; else up++;
      row.facets.forEach(function (f) {
        var c = counts.get(f) || { n: 0, up: 0, down: 0, score: 0 };
        c.n += 1;
        if (sign === 1) c.up += 1; else c.down += 1;
        counts.set(f, c);
      });
    });
    var weights = [];
    counts.forEach(function (c, f) {
      var kind = f.split(":")[0];
      var base = (KIND_W[kind] || 0.3);
      var share = c.up / Math.max(1, total);
      var w = c.up * base - c.down * base * DOWN_W;
      if (Math.abs(w) > 0.05) weights.push({ f: f, w: w, share: share, n: c.n, up: c.up, down: c.down, kind: kind });
    });
    weights.sort(function (a, b) { return b.w - a.w; });
    var posSum = weights.reduce(function (m, x) { return x.w > 0 ? m + x.w : m; }, 0) || 1;
    weights.forEach(function (x) { x.share = x.w > 0 ? x.w / posSum : 0; });
    var wmap = {};
    weights.forEach(function (x) { wmap[x.f] = x.w; });
    return { weights: weights, pos: weights.filter(function (x) { return x.w > 0; }), neg: weights.filter(function (x) { return x.w < 0; }), wmap: wmap, counts: counts, total: total, up: up, down: down };
  }

  function sentence(t, likedRows) {
    if (!t.total) return "";
    var top = function (kind, n) {
      return t.pos.filter(function (x) { return x.kind === kind; }).slice(0, n).map(function (x) { return x.f.slice(x.f.indexOf(":") + 1); });
    };
    var groups = top("group", 2), brands = top("brand", 1), prices = top("price", 1), markets = top("market", 1);
    var parts = [];
    if (groups.length) parts.push(groups.join(" · ") + " 쪽을 자주 봅니다");
    if (brands.length) parts.push(brands[0] + "에 끌립니다");
    if (prices.length) parts.push(prices[0] + "대를 삽니다");
    if (markets.length) parts.push(markets[0] + "에서 자주 담습니다");
    var dealShare = (likedRows || []).filter(function (r) { return r.kind === "d"; }).length / Math.max(1, t.total);
    if (dealShare >= 0.4) parts.push("핫딜을 놓치지 않습니다");
    return parts.length ? parts.join(", ") + "." : "추천해요·별로예요를 조금 더 누르면 취향이 또렷해집니다.";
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
  var TUP = '<svg viewBox="0 0 24 24" aria-hidden="true"><path d="M7 21V9l4.2-6 1.3 1a3 3 0 0 1 1 2.3V9h4.2a2 2 0 0 1 2 2.4l-1.2 7A2.2 2.2 0 0 1 16.3 20H7Z"/><path d="M3 9h4v12H3z"/></svg>';
  var TDN = '<svg viewBox="0 0 24 24" aria-hidden="true"><path d="M17 3v12l-4.2 6-1.3-1a3 3 0 0 1-1-2.3V15H6.3a2 2 0 0 1-2-2.4l1.2-7A2.2 2.2 0 0 1 7.7 4H17Z"/><path d="M21 15h-4V3h4z"/></svg>';
  /* 취향 표시(👍/👎) — 좋아요와 다른 버튼. 누른 기록이 추천을 배운다 */
  function prefBar(id, title, tags) {
    return '<span class="lc-pref" data-re="' + esc(id) + '" data-lets-title="' + esc(title) + '" data-lets-tags="' + esc((tags || []).join(",")) + '" role="group" aria-label="취향 표시 — 추천해요·별로예요">' +
      '<button type="button" class="lc-pref-b up" data-re-val="1" aria-pressed="false" aria-label="추천해요" title="추천해요 — 내 취향으로 배워 맞춤 추천에 씁니다">' + TUP + "</button>" +
      '<button type="button" class="lc-pref-b down" data-re-val="-1" aria-pressed="false" aria-label="별로예요" title="별로예요 — 맞춤 추천에서 줄입니다">' + TDN + "</button></span>";
  }
  function productTags(p) {
    var t = [];
    if (p.group) t.push("품목군:" + p.group);
    if (p.brand) t.push("브랜드:" + p.brand);
    if (p.price != null) t.push("가격대:" + priceBand(p.price));
    return t;
  }
  function dealTags(d) {
    var t = [];
    if (d.group && d.group.label) t.push("품목군:" + d.group.label);
    if (d.marketLabel) t.push("마켓:" + d.marketLabel);
    if (d.price != null) t.push("가격대:" + priceBand(d.price));
    return t;
  }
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
      root.innerHTML = guestHTML("로그인하면 좋아요(♥)와 취향 표시(👍/👎)가 계정에 쌓입니다.") + sectionPopular();
      return;
    }
    var rows = (A.prefs && Object.keys(A.prefs).length)
      ? Object.keys(A.prefs).filter(function (k) { return k.indexOf("cart:") === 0 && (A.prefs[k].value === 1 || A.prefs[k].value === -1); })
        .map(function (k) {
          var m = A.prefs[k].meta || {};
          return Object.assign({ item: k.slice(5), value: A.prefs[k].value, tags: A.prefs[k].tags }, m);
        })
      : [];
    S.prefs = rows;
    var prefRows = rows.map(function (r) { var f = findLiked(r); if (f) f.value = r.value; return f; }).filter(Boolean);
    var likeRows = (A.likes && Object.keys(A.likes).length)
      ? Object.keys(A.likes).filter(function (k) { return k.indexOf("cart:") === 0; })
        .map(function (k) { return Object.assign({ item: k.slice(5) }, A.likes[k]); }).map(findLiked).filter(Boolean)
      : [];
    S.likes = likeRows.length;
    var seenIds = {};
    rows.forEach(function (r) { seenIds[String(r.item)] = 1; });
    likeRows.forEach(function (r) { seenIds[String(r.kind === "p" ? "p:" + r.obj.id : "d:" + r.obj.id)] = 1; });

    var tally = $(".tally");
    if (tally) tally.innerHTML = "<b>♥ " + num(S.likes) + "</b>개 좋아요";
    var sum = $("#tasteSummary");
    if (sum) sum.innerHTML = "<b>♥ " + num(S.likes) + "</b>개 좋아요 · 취향 <b>" + prefRows.filter(function (r) { return r.value === 1; }).length + "👍 " + prefRows.filter(function (r) { return r.value === -1; }).length + "👎</b>";

    if (!prefRows.length) {
      root.innerHTML = guestHTML("아직 취향 표시가 없습니다. 상품 카드·상세의 👍/👎으로 알려 주세요.") +
        (likeRows.length ? '<section class="tsec"><div class="tsec-h"><h2>♥ 좋아요로 모은 것</h2><span class="hint">' + num(likeRows.length) + '개</span></div>' + likedHTML(likeRows) + "</section>" : "") +
        sectionPopular();
      return;
    }
    var t = compute(prefRows);
    var sp = sentence(t, prefRows);

    root.innerHTML = '<div class="taste-sentence">' + sentenceHTML(sp) + "</div>" +
      '<section class="tsec"><div class="tsec-h"><h2>취향 요소</h2><span class="hint">' + num(t.pos.length) + "개 축</span></div>" + barsHTML(t) + negHTML(t) + "</section>" +
      '<section class="tsec"><div class="tsec-h"><h2>오늘의 맞춤 상품</h2></div>' + recProductsHTML(recommendProducts(t, seenIds)) + "</section>" +
      '<section class="tsec"><div class="tsec-h"><h2>오늘의 맞춤 핫딜</h2><span class="hint">' + num(S.deals.length) + "개 딜</span></div>" + recDealsHTML(recommendDeals(t, seenIds)) + "</section>" +
      (likeRows.length ? '<section class="tsec"><div class="tsec-h"><h2>♥ 좋아요로 모은 것</h2><span class="hint"><a href="https://pyw31337.github.io/lets-sdk/me.html">마이페이지에서 전체 보기</a></span></div>' + likedHTML(likeRows) + "</section>" : "");
  }

  /* 취향에 안 맞는 결 — 추천에서 덜어낸 축 */
  function negHTML(t) {
    if (!t.neg.length) return "";
    return '<div class="tneg"><span class="k">덜 보여 줄 결</span>' + t.neg.slice(0, 8).map(function (x) {
      return '<span class="chip">' + esc(labelOf(x.f).label) + "</span>";
    }).join("") + "</div>";
  }

  /* 좋아요로 모은 목록 — 하트만 있고 취향 축은 건드리지 않는다 */
  function likedHTML(rows) {
    if (!rows.length) return '<p class="tempty">아직 좋아요한 것이 없습니다. ♥를 누르면 여기 모입니다.</p>';
    return '<div class="recs">' + rows.slice(0, 12).map(function (r) {
      var id = r.kind === "p" ? "p:" + r.obj.id : "d:" + r.obj.id;
      var img = r.image || "";
      return '<article class="rec">' +
        '<div class="rimg">' + (img ? '<img src="' + esc(img) + '" alt="" loading="lazy" data-lds-blur onerror="this.style.display=\'none\'">' : '<span class="ph">□</span>') + heartBtn(id, r.title, img, r.url) + "</div>" +
        '<h3 class="rname">' + CN.html(r.title) + "</h3>" +
        '<div class="rmeta">' + esc(r.kind === "p" ? (r.obj.group || "상품") : "핫딜") + "</div></article>";
    }).join("") + "</div>";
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
    var top = (t.pos || t.weights).slice(0, 10);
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
    if (!list.length) return '<p class="tempty">추천할 상품을 찾지 못했습니다. 👍/👎 취향 표시를 몇 개 더 남겨 보세요.</p>';
    return '<div class="recs">' + list.map(function (x) {
      var p = x.p;
      var img = mediaOf(p);
      var id = "p:" + p.id;
      return '<article class="rec">' +
        '<div class="rimg">' + (img ? '<img src="' + esc(img) + '" alt="" loading="lazy" data-lds-blur onerror="this.style.display=\'none\'">' : '<span class="ph">□</span>') + heartBtn(id, CN.display(p.name), img, productUrl(p)) + "</div>" +
        '<h3 class="rname">' + CN.html(p.name) + "</h3>" +
        '<div class="rprice">' + num(p.price) + "<small>원</small></div>" +
        '<div class="rmeta">' + esc(p.group || "기타") + (p.brand ? " · " + esc(p.brand) : "") + "</div>" +
        reasonsHTML(x.reasons) + '<div class="rfoot">' + prefBar(id, CN.display(p.name), productTags(p)) + "</div></article>";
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
        "</div><h3>" + CN.html(d.title) + "</h3>" + reasonsHTML(x.reasons) + "</div>" +
        '<div class="td-price"><b>' + won(d.price) + "</b>" + (d.listPrice && d.listPrice > d.price ? '<span class="was">' + won(d.listPrice) + "</span>" : "") + (d.discountPct ? '<span class="off">' + d.discountPct + "% 할인</span>" : "") + "</div>" +
        '<div class="td-foot">' + heartBtn(id, d.title, d.image || "", dealUrl(d), "t-like") + prefBar(id, d.title, dealTags(d)) + "</div></article>";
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
    return '<div class="tempty"><h3>취향 표시로 취향을 만듭니다</h3><p>' + esc(msg) + " <b>♥ 좋아요</b>는 마이페이지에 모으는 목록이고, <b>👍 추천해요 · 👎 별로예요</b>가 품목군·가격대·마켓·브랜드 가중치가 되어 이유가 붙은 추천을 만듭니다.</p>" + login + "</div>";
  }

  function sectionPopular() {
    var ps = popularProducts();
    var ds = popularDeals();
    return '<section class="tsec"><div class="tsec-h"><h2>지금 많이 보는 상품</h2><span class="hint">좋아요가 없어도 둘러보기</span></div>' +
      '<div class="recs">' + ps.map(function (p) {
        var img = mediaOf(p);
        return '<article class="rec"><div class="rimg">' + (img ? '<img src="' + esc(img) + '" alt="" loading="lazy" data-lds-blur>' : '<span class="ph">□</span>') + heartBtn("p:" + p.id, CN.display(p.name), img, productUrl(p)) + "</div>" +
          '<h3 class="rname">' + CN.html(p.name) + "</h3><div class=\"rprice\">" + num(p.price) + "<small>원</small></div><div class=\"rmeta\">" + esc(p.group || "기타") + '</div><div class="rfoot">' + prefBar("p:" + p.id, CN.display(p.name), productTags(p)) + "</div></article>";
      }).join("") + "</div></section>" +
      '<section class="tsec"><div class="tsec-h"><h2>최신 핫딜</h2><span class="hint">♥는 모으기 · 👍👎는 취향</span></div>' +
      '<div class="tdeals">' + ds.map(function (d) {
        return '<article class="tdeal"><div class="td-main"><div class="td-top">' + (d.group && d.group.label ? '<span class="td-group">' + esc((d.group.emoji || "") + " " + d.group.label) + "</span>" : "") + (d.marketLabel ? "<span>" + esc(d.marketLabel) + "</span>" : "") + "</div><h3>" + CN.html(d.title) + "</h3></div>" +
          '<div class="td-price"><b>' + won(d.price) + "</b></div>" + '<div class="td-foot">' + heartBtn("d:" + d.id, CN.display(d.title), d.image || "", dealUrl(d), "t-like") + prefBar("d:" + d.id, CN.display(d.title), dealTags(d)) + "</div></article>";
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
      A.on("prefs", function () { render(); });
      A.on("likes", function () { render(); });
      document.addEventListener("lets:prefs", function () { render(); });
      document.addEventListener("lets:likes", function () { render(); });
    }
  }

  if (document.readyState === "loading") document.addEventListener("DOMContentLoaded", boot);
  else boot();
})();
