/* 렛츠카트 홈 — assets/home.js
   짧은 첫 화면: 핵심 수치 → 내 것 한 줄 → 오늘의 핫딜 4 → 잘 팔리는 품목 8.
   설명은 전부 ⓘ 툴팁(§21). 목록은 구분선 덩어리(§22). */
(function () {
  "use strict";
  var C = window.Cart, LC = window.LC || {};
  var $ = function (id) { return document.getElementById(id); };
  var esc = C.esc;

  /* ---------------------------------------------------------------- 수치 */
  fetch(C.url("data/totals.json"), { cache: "no-cache" })
    .then(function (r) { if (!r.ok) throw new Error("HTTP " + r.status); return r.json(); })
    .then(function (t) {
      var set = function (id, v, unit) {
        var el = $(id);
        if (!el) return;
        /* LDS §32-5 숫자 굴리기 — 숫자만 data-lds-roll 안에 두고 단위는 밖에 둔다 */
        el.innerHTML = '<span data-lds-roll>' + C.num(v) + '</span>' + (unit ? "<small>" + unit + "</small>" : "");
      };
      set("kpiProducts", t.products, "개");
      set("kpiGroups", t.groups, "개");
      set("kpiDeals", t.hotdeals, "건");
      var info = $("infoTotals");
      if (info) {
        info.setAttribute("data-info",
          "상품 " + C.num(t.products) + "개 · 품목군 " + t.groups + "개 · 오늘 핫딜 " + t.hotdeals + "건. " +
          "수집 " + C.kstTime(t.generatedAt) + " · 가격은 에누리·판매처 공개 가격, 핫딜은 뽐뿌·루리웹·클리앙·퀘이사존·딜바다·알구몬·어미새.");
      }
    })
    .catch(function () {
      var s = $("heroKpis");
      if (s) s.innerHTML = '<div class="kpi"><div class="k">오늘의 수치를 불러오지 못했습니다</div></div>';
    });

  /* ---------------------------------------------------------------- 내 것 한 줄 */
  var strip = $("mystrip");
  C.onAuth(function (user) {
    if (!strip) return;
    if (!user) {
      strip.className = "mystrip off";
      strip.innerHTML = '<div class="m"><b>내 것</b><span>로그인하면 목표가·구매 주기·지출을 함께 봅니다</span></div>' +
        '<button type="button" class="go" data-lauth="login">로그인</button>';
      return;
    }
    strip.className = "mystrip";
    strip.innerHTML = '<div class="m"><b>—</b><span>목표가 이하</span></div>' +
      '<div class="m"><b>—</b><span>주기 도래</span></div>' +
      '<div class="m"><b>—</b><span>이번 달</span></div>' +
      '<a class="go" href="' + C.url("me/") + '">내 것 열기</a>';
    C.me("/summary").then(function (d) {
      var t = d.totals || {}, mo = d.month || {};
      var hits = (d.savings || []).length;
      strip.innerHTML = '<div class="m"><b>' + hits + '</b><span>목표가 이하</span></div>' +
        '<div class="m"><b>' + (t.dueSoon || 0) + '</b><span>2주 내 주기</span></div>' +
        '<div class="m"><b>' + Math.round((mo.orderSum || 0) / 10000) + '</b><span>만원 · 이번 달</span></div>' +
        '<a class="go" href="' + C.url("me/") + '">내 것 열기</a>';
    }).catch(function () {
      strip.innerHTML = '<div class="m"><b>!</b><span>개인 데이터를 불러오지 못했습니다</span></div>' +
        '<a class="go" href="' + C.url("me/") + '">내 것</a>';
    });
  });

  /* ---------------------------------------------------------------- 오늘의 핫딜 */
  var deals = null, dealsReady = null;
  function loadDeals() {
    if (dealsReady) return dealsReady;
    dealsReady = fetch(C.url("data/hotdeals/latest.json"), { cache: "no-cache" })
      .then(function (r) { if (!r.ok) throw new Error("HTTP " + r.status); return r.json(); })
      .then(function (d) { deals = d; return d; });
    return dealsReady;
  }
  function dealPrice(d) {
    var p = d.price != null ? d.price : (d.lastPrice != null ? d.lastPrice : null);
    return p == null ? null : Number(p);
  }
  function srcBadges(d) {
    var list = (d.sources && d.sources.length ? d.sources : [{ label: d.sourceLabel || "출처" }]).slice(0, 3);
    var rest = (d.sources ? d.sources.length : 1) - list.length;
    return list.map(function (s) { return '<span class="src-badge"><i></i>' + esc(s.label) + "</span>"; }).join("") +
      (rest > 0 ? '<span class="tagline">+' + rest + "</span>" : "");
  }
  function dealSearchQ(d) {
    if (d.group && d.group.label) return d.group.label;
    var w = String(d.title || "").replace(/[\[\](){}<>]/g, " ").split(/\s+/).filter(Boolean);
    return w.slice(0, 2).join(" ");
  }
  window.__cartDealImgFail = function (img) {
    var w = img && img.parentNode;
    if (!w) return;
    img.remove();
    if (LC.icon) w.insertAdjacentHTML("afterbegin", LC.icon("box"));
  };
  function dealRow(d) {
    var p = dealPrice(d);
    var img = d.image ? '<img src="' + esc(d.image) + '" alt="" loading="lazy" decoding="async" data-lds-blur onerror="window.__cartDealImgFail&&window.__cartDealImgFail(this)">' : (LC.icon ? LC.icon("box") : "");
    return '<button type="button" class="item" data-deal="' + esc(d.id) + '">' +
      '<span class="thumb">' + img + "</span>" +
      '<span class="body"><span class="t">' + esc(d.title) + "</span>" +
      '<span class="meta">' + srcBadges(d) +
      (d.group && d.group.label ? "<span>" + esc(d.group.label) + "</span>" : "") +
      "<span>" + esc(C.ago(d.firstSeen || d.postedAt)) + "</span></span></span>" +
      '<span class="price"><b>' + (p == null ? "가격 미상" : C.won(p)) + "</b>" +
      (p == null && d.enuri && d.enuri.lowPrice ? "<span>에누리 " + C.won(d.enuri.lowPrice) + "</span>" : "") +
      "</span></button>";
  }
  function paintDeals(d) {
    var box = $("dealList");
    if (!box) return;
    /* 핫딜은 가격이 제일 중요하다: 가격 있는 딜만, 최신순으로 보여준다. 가격 없는 딜로 빈자리를 채우지 않는다 (2026-12-12). */ var all = (d.deals || []).filter(function (x) { return x.primary !== false; });
    /* 최신 12건 중 썸네일이 실제로 있는 딜을 먼저 4건 — 사진 없는 딜로 첫 화면이 회색 상자만 되지 않게. */
    var priced = all.filter(function (x) { return dealPrice(x) != null; });
    var pool = priced.slice(0, 12), pick = pool.filter(function (x) { return !!x.image; }).slice(0, 4);
    if (pick.length < 4) pool.forEach(function (x) { if (pick.length < 4 && pick.indexOf(x) < 0) pick.push(x); });
    pick.sort(function (a, b) { return String(b.firstSeen || b.postedAt || "").localeCompare(String(a.firstSeen || a.postedAt || "")); });
    var list = pick;     box.innerHTML = list.length ? list.map(dealRow).join("") :
      '<div class="empty2"><h3>' + (all.length ? "오늘 가격 있는 딜이 아직 없습니다" : "오늘 수집된 딜이 아직 없습니다") + '</h3><p>' + (all.length ? "가격이 확인된 딜이 아직 없습니다. 전체 목록에서 가격 미상 딜까지 볼 수 있습니다." : "아직 오늘 딜이 모이지 않았습니다.") + '</p>' +
      '<div class="empty-actions"><a class="btn btn-primary" href="' + C.url("hotdeal/") + '">핫딜 전체 보기</a>' +
      '<a class="btn btn-ghost" href="' + C.url("catalog/") + '">카탈로그 보기</a></div></div>';
    var info = $("infoDeals");
    if (info) {
      info.setAttribute("data-info",
        "뽐뿌·루리웹·클리앙·퀘이사존·딜바다·알구몬·어미새를 30분마다 모아 같은 딜은 하나로 묶습니다. " +
        "마지막 수집 " + C.kstTime(d.generatedAt) + " · 오늘 " + (d.totals ? d.totals.deals : (d.deals || []).length) + "건.");
    }
  }
  loadDeals().then(paintDeals).catch(function () {
    var box = $("dealList");
    if (box) box.innerHTML = '<div class="empty2"><h3>핫딜을 불러오지 못했습니다</h3><p>잠시 뒤 다시 열어 주세요.</p>' +
      '<div class="empty-actions"><button type="button" class="btn btn-primary" data-empty-retry="1">다시 불러오기</button>' +
      '<a class="btn btn-ghost" href="' + C.url("hotdeal/") + '">핫딜 전체 보기</a></div></div>';
  });

  /* 빈 상태 다시 불러오기 (핫딜·품목 로딩 실패) */
  document.addEventListener("click", function (e) {
    var r = e.target.closest && e.target.closest("[data-empty-retry]");
    if (r) location.reload();
  });

  /* 딜 상세 드로어 — 가격·출처·에누리 매칭·추이 */
  document.addEventListener("click", function (e) {
    var row = e.target.closest && e.target.closest("[data-deal]");
    if (!row) return;
    var id = row.getAttribute("data-deal");
    var d = deals && (deals.deals || []).filter(function (x) { return x.id === id; })[0];
    if (!d) return;
    var p = dealPrice(d);
    var sources = (d.sources && d.sources.length ? d.sources : [{ label: d.sourceLabel, url: d.url }]);
    C.openDrawer(
      '<div class="draw-head"><h2>핫딜</h2><button type="button" class="draw-close" data-draw-close aria-label="닫기">' +
      (LC.icon ? LC.icon("close", "icon-sm") : "×") + "</button></div>" +
      (d.image ? '<div class="draw-pic"><img src="' + esc(d.image) + '" alt="" data-lds-blur></div>' : "") +
      '<p class="draw-name">' + esc(d.title) + "</p>" +
      '<div class="draw-price"><b>' + (p == null ? "가격 미상" : C.won(p)) + "</b>" +
      (d.shipping ? "<span>배송 " + C.won(d.shipping) + "</span>" : "") + "</div>" +
      (p == null ? '<p class="tagline">원문에서 가격을 확인하지 못했습니다.' +
        (d.enuri && d.enuri.lowPrice ? " 에누리 최저가는 아래에서 확인하세요." : " 가격·재고는 원문에서 확인하세요.") + "</p>" : "") +
      '<div class="draw-sec"><h3>출처</h3>' +
      sources.map(function (s) {
        return '<div class="kv"><span>' + esc(s.label) + "</span><b>" +
          (s.url ? '<a href="' + esc(s.url) + '" target="_blank" rel="noopener">원문 열기 ↗</a>' : "—") + "</b></div>";
      }).join("") +
      (d.enuri && !d.enuri.miss && d.enuri.lowPrice ? '<div class="kv"><span>에누리 최저가</span><b>' + C.won(d.enuri.lowPrice) + "</b></div>" : "") +
      (d.enuri && d.enuri.url ? '<div class="kv"><span>에누리 카탈로그</span><b><a href="' + esc(d.enuri.url) + '" target="_blank" rel="noopener">열기 ↗</a></b></div>' : "") +
      (d.group && d.group.label ? '<div class="kv"><span>품목군</span><b>' + esc(d.group.label) + "</b></div>" : "") +
      '<div class="kv"><span>처음 본 때</span><b>' + esc(C.kstTime(d.firstSeen)) + "</b></div>" +
      "</div>" +
      '<div class="draw-actions"><a class="btn btn-dark" href="' + esc(d.url || "#") + '" target="_blank" rel="noopener">원문에서 보기</a>' +
      '<a class="btn btn-ghost" href="' + C.url("catalog/?q=" + encodeURIComponent(dealSearchQ(d))) + '">카탈로그에서 찾기</a></div>' +
      '<div class="draw-sec"><p class="tagline">가격·재고는 원문에서 확인하세요. 딜은 3일간 보관합니다.</p></div>'
      , row);
  });

  /* ---------------------------------------------------------------- 잘 팔리는 품목 */
  fetch(C.url("data/groups.json"), { cache: "no-cache" })
    .then(function (r) { if (!r.ok) throw new Error("HTTP " + r.status); return r.json(); })
    .then(function (g) {
      var groups = (g.groups || []).slice();
      var picked = [], used = {};
      C.L1.forEach(function (l1) {
        var cand = groups.filter(function (x) { return (C.TAXO ? C.TAXO.l1OfGroup(x.slug) : C.l1Of(x.category)) === l1.code && !used[x.slug]; })
          .sort(function (a, b) { return (b.heatMax || 0) - (a.heatMax || 0) || b.count - a.count; });
        if (cand.length) { picked.push(cand[0]); used[cand[0].slug] = 1; }
      });
      groups.filter(function (x) { return !used[x.slug]; })
        .sort(function (a, b) { return (b.heatMax || 0) - (a.heatMax || 0); })
        .forEach(function (x) { if (picked.length < 8) { picked.push(x); used[x.slug] = 1; } });

      var box = $("topGrid");
      if (!box) return;
      box.innerHTML = picked.map(function (grp) {
        var it = (grp.items || [])[0];
        if (!it) return "";
        return '<button type="button" class="ptile" data-item="' + esc(it.id) + '" data-group="' + esc(grp.slug) + '">' +
          '<span class="pic">' + (it.image ? '<img src="' + esc(C.media(it.image)) + '" alt="" loading="lazy" decoding="async" data-lds-blur>' : (LC.icon ? LC.icon("box") : "")) +
          '<span class="grp">' + esc(grp.label) + "</span></span>" +
          '<span class="nm">' + esc(it.name) + "</span>" +
          '<span class="pr"><b>' + C.won(it.price) + "</b>" +
          (it.reviews ? "<span>리뷰 " + C.num(it.reviews) + "</span>" : "") + "</span></button>";
      }).join("");

      var info = $("infoTop");
      if (info && g.totals) {
        info.setAttribute("data-info",
          "에누리 판매 인기와 마켓 카테고리 순위에서 모은 " + C.num(g.totals.items) + "개 상품을 " +
          g.totals.groups + "개 품목군으로 묶었습니다. 순위 = 리뷰 규모 45% + 에누리 HOT 25% + 판매순위 20% + 평점 10%.");
      }

      /* 타일 → 상세 */
      box.addEventListener("click", function (e) {
        var t = e.target.closest && e.target.closest("[data-item]");
        if (!t) return;
        var slug = t.getAttribute("data-group");
        var grp = groups.filter(function (x) { return x.slug === slug; })[0];
        var it = grp && (grp.items || []).filter(function (x) { return x.id === t.getAttribute("data-item"); })[0];
        if (!it) return;
        (C.showItem || function (a, b) { C.openDrawer(C.itemDrawer(a, b), t); })(it, grp, t);
      });
    })
    .catch(function () {
      var box = $("topGrid");
      if (box) box.innerHTML = '<div class="empty2" style="grid-column:1/-1"><h3>품목을 불러오지 못했습니다</h3><p>잠시 뒤 다시 열어 주세요.</p>' +
        '<div class="empty-actions"><button type="button" class="btn btn-primary" data-empty-retry="1">다시 불러오기</button>' +
        '<a class="btn btn-ghost" href="' + C.url("catalog/") + '">카탈로그 보기</a></div></div>';
    });

  if (LC.paintIcons) LC.paintIcons(document);
})();
