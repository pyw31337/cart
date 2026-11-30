/* / (허브) — 폴센트형 추적 탭 (Phase 2 → Phase 4 이식)
   목록 · 목표가 수정 · 일시중지 · 소프트 삭제 · URL/검색 추가 · 가격 그래프 · 웹 푸시 켜기.
   OS 기본 UI(alert/confirm/select)를 쓰지 않는다 — LC.sheet·LC.toast·커스텀 칩만 쓴다. */
(function () {
  "use strict";
  var LC = window.LC;
  var API = "/api/private/";
  var MEDIA = "https://letscart.pages.dev/media/";
  var THUMBS = window.LCThumbs || null;

  var state = {
    data: null,
    loading: false,
    filter: "all",
    push: null,
    error: null
  };

  var $ = function (id) { return document.getElementById(id); };
  function api(path, params, opts) {
    var u = new URL(API + path, location.origin);
    Object.keys(params || {}).forEach(function (k) {
      if (params[k] !== "" && params[k] !== null && params[k] !== undefined) u.searchParams.set(k, params[k]);
    });
    var o = opts || {};
    return fetch(u.toString(), {
      method: o.method || "GET",
      credentials: "include",
      headers: o.body ? { "Content-Type": "application/json", Accept: "application/json" } : { Accept: "application/json" },
      body: o.body ? JSON.stringify(o.body) : undefined
    }).then(function (r) {
      return r.json().catch(function () { return {}; }).then(function (b) {
        if (!r.ok) {
          var e = new Error(b.message || ("HTTP " + r.status));
          e.code = b.code || r.status;
          e.status = r.status;
          e.body = b;
          throw e;
        }
        return b;
      });
    });
  }

  /* ---------------------------------------------------------- format */
  function won(n) { return n === null || n === undefined || isNaN(n) ? "–" : LC.num(n) + "원"; }
  function dday(iso) {
    var d = LC.dday(iso);
    if (d === null) return null;
    return d <= 0 ? "D+" + Math.abs(d) : "D-" + d;
  }
  function ago(iso) {
    if (!iso) return "";
    var t = Date.parse(String(iso).slice(0, 10) + "T00:00:00+09:00");
    if (isNaN(t)) return "";
    var d = Math.round((Date.now() + 9 * 3600e3 - t) / 864e5);
    return d <= 0 ? "오늘" : d === 1 ? "어제" : d + "일 전";
  }

  /* ---------------------------------------------------------- spark */
  function sparkSvg(points, target, opts) {
    var o = opts || {};
    var w = o.w || 128, h = o.h || 30, pad = 2;
    var vals = (points || []).map(function (p) { return Number(p.p); }).filter(function (n) { return isFinite(n) && n > 0; });
    if (!vals.length) return '<svg class="wk-spark" viewBox="0 0 ' + w + " " + h + '" aria-hidden="true"></svg>';
    var min = Math.min.apply(null, vals), max = Math.max.apply(null, vals);
    if (target) { min = Math.min(min, target); max = Math.max(max, target); }
    var span = max - min || 1;
    var step = vals.length > 1 ? (w - pad * 2) / (vals.length - 1) : 0;
    var singleX = w / 2;
    var pts = vals.map(function (n, i) { return [vals.length > 1 ? pad + i * step : singleX, pad + (h - pad * 2) * (1 - (n - min) / span)]; });
    var d = pts.map(function (p, i) { return (i ? "L" : "M") + p[0].toFixed(1) + " " + p[1].toFixed(1); }).join(" ");
    var last = pts[pts.length - 1];
    var ty = target ? pad + (h - pad * 2) * (1 - (target - min) / span) : null;
    return '<svg class="wk-spark" viewBox="0 0 ' + w + " " + h + '" preserveAspectRatio="none" aria-hidden="true">' +
      (ty !== null ? '<line x1="0" x2="' + w + '" y1="' + ty.toFixed(1) + '" y2="' + ty.toFixed(1) + '" class="wk-tline" />' : "") +
      (pts.length > 1 ? '<path d="' + d + '" class="wk-spath" />' : "") +
      '<circle cx="' + last[0].toFixed(1) + '" cy="' + last[1].toFixed(1) + '" r="2.2" class="wk-sdot" /></svg>';
  }

  /* ---------------------------------------------------------- chart */
  function chartSvg(series, opts) {
    var o = opts || {};
    var w = Math.max(300, Math.round(o.w || 680)), h = o.h || 230;
    var padL = 50, padR = 16, padT = 16, padB = 28;
    var s = series || {};
    var obs = s.points || [], dan = s.danawa || [], buys = s.purchases || [];
    var all = obs.map(function (p) { return p.p; })
      .concat(dan.map(function (p) { return p.p; }))
      .concat(buys.map(function (p) { return p.p; }));
    if (s.target) all.push(s.target);
    var vals = all.filter(function (n) { return isFinite(n) && n > 0; });
    if (!vals.length) {
      return '<div class="wk-chart-empty">아직 가격 관측이 없습니다 — 내일 수집부터 쌓입니다.</div>';
    }
    var min = Math.min.apply(null, vals), max = Math.max.apply(null, vals);
    var gap = (max - min) || Math.max(100, max * 0.1);
    min = Math.max(0, min - gap * 0.12); max = max + gap * 0.12;
    function xOf(d) {
      var t0 = Date.parse(s.from + "T00:00:00Z"), t1 = Date.parse(s.to + "T00:00:00Z");
      var t = Date.parse(String(d).slice(0, 10) + "T00:00:00Z");
      if (t1 === t0) return (padL + w - padR) / 2;
      return padL + (w - padL - padR) * Math.max(0, Math.min(1, (t - t0) / (t1 - t0)));
    }
    function yOf(v) { return padT + (h - padT - padB) * (1 - (v - min) / (max - min)); }

    var obsPts = obs.map(function (p) { return [xOf(p.d), yOf(p.p)]; });
    var obsPath = obsPts.map(function (p, i) { return (i ? "L" : "M") + p[0].toFixed(1) + " " + p[1].toFixed(1); }).join(" ");
    var danPts = dan.map(function (p) { return [xOf(p.d), yOf(p.p)]; });
    var danPath = danPts.map(function (p, i) { return (i ? "L" : "M") + p[0].toFixed(1) + " " + p[1].toFixed(1); }).join(" ");

    var yTicks = [min, (min + max) / 2, max].map(function (v) {
      return '<g><line x1="' + padL + '" x2="' + (w - padR) + '" y1="' + yOf(v).toFixed(1) + '" y2="' + yOf(v).toFixed(1) + '" class="wk-gridline" />' +
        '<text x="' + (padL - 6) + '" y="' + (yOf(v) + 3.5).toFixed(1) + '" class="wk-axis" text-anchor="end">' + LC.compact(Math.round(v)) + "</text></g>";
    }).join("");
    var xTicks = [];
    for (var i = 0; i <= 3; i++) {
      var t = Date.parse(s.from + "T00:00:00Z") + (Date.parse(s.to + "T00:00:00Z") - Date.parse(s.from + "T00:00:00Z")) * (i / 3);
      var d = new Date(t).toISOString().slice(0, 10);
      var anchor = i === 0 ? 'start' : i === 3 ? 'end' : 'middle';
      xTicks.push('<text x="' + xOf(d).toFixed(1) + '" y="' + (h - 8) + '" class="wk-axis" text-anchor="' + anchor + '">' + LC.shortDate(d) + "</text>");
    }
    var markers = buys.map(function (b) {
      var x = xOf(b.d), y = yOf(b.p);
      return '<g class="wk-buy"><line x1="' + x.toFixed(1) + '" x2="' + x.toFixed(1) + '" y1="' + y.toFixed(1) + '" y2="' + (h - padB) + '" />' +
        '<circle cx="' + x.toFixed(1) + '" cy="' + y.toFixed(1) + '" r="3.2"><title>' + LC.date(b.d) + " 구매 " + won(b.p) + "</title></circle></g>";
    }).join("");
    var lastPt = obsPts.length ? obsPts[obsPts.length - 1] : null;
    var targetLine = s.target ? '<g><line x1="' + padL + '" x2="' + (w - padR) + '" y1="' + yOf(s.target).toFixed(1) + '" y2="' + yOf(s.target).toFixed(1) + '" class="wk-target" />' +
      '<text x="' + (w - padR) + '" y="' + (yOf(s.target) - 5).toFixed(1) + '" class="wk-target-t" text-anchor="end">목표 ' + LC.compact(s.target) + "</text></g>" : "";

    return '<svg class="wk-chart" viewBox="0 0 ' + w + " " + h + '" role="img" aria-label="' +
      LC.esc("가격 추이 " + s.from + "~" + s.to + ", 관측 " + obs.length + "회, 구매 " + buys.length + "회") + '">' +
      yTicks + xTicks.join("") + targetLine +
      (danPts.length > 1 ? '<path d="' + danPath + '" class="wk-dpath" />' : "") +
      (obsPts.length > 1 ? '<path d="' + obsPath + '" class="wk-path" />' : "") +
      obsPts.map(function (p, idx) {
        var src = obs[idx] && obs[idx].inStock === 0;
        return '<circle cx="' + p[0].toFixed(1) + '" cy="' + p[1].toFixed(1) + '" r="2" class="' + (src ? "wk-dot-out" : "wk-dot") + '"><title>' +
          LC.date(obs[idx].d) + " " + won(obs[idx].p) + (src ? " · 품절" : "") + "</title></circle>";
      }).join("") +
      markers +
      (lastPt && obs.length === 1 ? '<circle cx="' + lastPt[0] + '" cy="' + lastPt[1] + '" r="3.4" class="wk-dot" />' : "") +
      "</svg>";
  }

  /* ---------------------------------------------------------- render: summary + grid */
  function counts(d) {
    var c = { all: 0, below: 0, restock: 0, out: 0, paused: 0, cycle: 0 };
    (d.watches || []).forEach(function (w) {
      if (w.status === "deleted") return;
      c.all++;
      if (w.status === "paused") c.paused++;
      if (w.belowTarget) c.below++;
      if (w.latest && w.latest.inStock === 0) c.out++;
      if (w.latest && w.latest.inStock !== 0) c.restock++;
      if (w.cycle && w.cycle.next && !w.cycleStale && LC.dday(w.cycle.next) <= 0) c.cycle++;
    });
    return c;
  }

  // 이름이 상품이 아니라 watch_id(예: kurly-5085771)인 옛 이관 행은 사람이 읽을 수 있게 바꾼다.
  function isRawId(w) {
    var n = String(w.name || "");
    return !n || n === w.watchId || /^[a-z0-9_]+-\d+$/i.test(n) || /^[a-z]+\s\d{8,}$/i.test(n);
  }
  function shownName(w) {
    if (!isRawId(w)) return w.name;
    var mk = w.marketName || w.market || "";
    if (w.marketItemId) return mk + " 상품 " + w.marketItemId;
    return mk ? mk + " 상품" : "이름 미확인 상품";
  }

  function card(w) {
    var price = w.latest ? w.latest.price : null;
    var raw = isRawId(w) ? '<span class="badge">이름 미확인</span>' : "";
    var badge = w.status === "paused" ? '<span class="badge">일시정지</span>'
      : w.latest && w.latest.inStock === 0 ? '<span class="badge badge-red">품절</span>'
        : '<span class="badge badge-green">판매중</span>';
    var delta = (price && w.target) ? Math.round(((price - w.target) / w.target) * 1000) / 10 : null;
    var cycleTxt = w.cycle && w.cycle.next && !w.cycleStale ? "다음 " + dday(w.cycle.next) : (w.cycle ? "주기 근거 오래됨" : "주기 미산출");
    var thumb = w.img
      ? '<img src="' + LC.esc(MEDIA + w.img) + '" alt="" loading="lazy" />'
      : '<span class="wk-ph">' + LC.icon("box", "icon-lg") + "</span>";
    var kinds = (w.todayKinds || []).map(function (k) {
      return { price: "목표가", restock: "재입고", surge: "급등락", cycle: "주기" }[k] || k;
    });
    return '<article class="wk-card' + (w.status === "paused" ? " is-paused" : "") + '" data-wk-card="' + LC.esc(w.watchId) + '">' +
      '<button type="button" class="wk-main" data-wk-open="' + LC.esc(w.watchId) + '">' +
        '<div class="wk-thumb">' + thumb + "</div>" +
        '<div class="wk-body">' +
          '<div class="wk-top"><span class="wk-name">' + LC.text(shownName(w)) + "</span>" + badge + raw + "</div>" +
          '<div class="wk-meta">' + LC.esc(w.marketName || w.market || "판매처 미확인") +
            (w.unit ? " · " + LC.esc(w.unit) : "") + " · " + LC.esc(cycleTxt) + "</div>" +
          '<div class="wk-prow"><b class="tnum">' + won(price) + "</b>" +
            (w.target ? '<span class="wk-target-txt">목표 ' + LC.num(w.target) + "원" +
              (delta !== null ? ' <em class="' + (delta <= 0 ? "down" : "up") + '">' + (delta > 0 ? "+" : "") + delta + "%</em>" : "") + "</span>" : '<span class="wk-target-txt muted">목표가 없음</span>') +
          "</div>" +
          '<div class="wk-sparkrow">' + sparkSvg(w.spark, w.target) +
            '<span class="wk-when">' + (w.latest ? LC.date(w.latest.observedAt).slice(2) : "관측 없음") + "</span></div>" +
          (kinds.length ? '<div class="wk-kinds">' + kinds.map(function (k) { return '<span class="wk-kind">' + LC.esc(k) + "</span>"; }).join("") + "</div>" : "") +
        "</div>" +
      "</button>" +
      '<div class="wk-actions">' +
        '<button type="button" data-wk-edit="' + LC.esc(w.watchId) + '">목표가</button>' +
        '<button type="button" data-wk-pause="' + LC.esc(w.watchId) + '">' + (w.status === "paused" ? "재개" : "일시정지") + "</button>" +
        '<button type="button" data-wk-del="' + LC.esc(w.watchId) + '">삭제</button>' +
      "</div></article>";
  }

  function restockName(w) { return w.latest && w.latest.inStock === 0; }

  function filtered(d) {
    var f = state.filter;
    return (d.watches || []).slice().sort(function (a, b) {
      if (!!a.latest !== !!b.latest) return a.latest ? -1 : 1;
      if (isRawId(a) !== isRawId(b)) return isRawId(a) ? 1 : -1;
      return 0;
    }).filter(function (w) {
      if (w.status === "deleted") return false;
      if (f === "below") return w.belowTarget;
      if (f === "restock") return restockName(w);
      if (f === "paused") return w.status === "paused";
      if (f === "cycle") return w.cycle && w.cycle.next && !w.cycleStale && LC.dday(w.cycle.next) <= 0;
      return true;
    });
  }

  function render() {
    var box = $("wkGrid");
    if (!box) return;
    var d = state.data;
    if (!d) {
      box.innerHTML = '<div class="wk-skel"></div><div class="wk-skel"></div><div class="wk-skel"></div>';
      return;
    }
    var c = counts(d);
    var sum = $("wkSummary");
    if (sum) {
      sum.innerHTML = '<div class="wk-stat"><b class="tnum">' + c.all + '</b><span>추적</span></div>' +
        '<div class="wk-stat' + (c.below ? " hot" : "") + '"><b class="tnum">' + c.below + '</b><span>목표가 이하</span></div>' +
        '<div class="wk-stat' + (c.out ? " warn" : "") + '"><b class="tnum">' + c.out + '</b><span>품절</span></div>' +
        '<div class="wk-stat"><b class="tnum">' + c.paused + '</b><span>일시정지</span></div>';
    }
    var chips = [
      ["all", "전체", c.all], ["below", "목표가 이하", c.below], ["restock", "품절", c.out],
      ["cycle", "주기 도래", c.cycle], ["paused", "일시정지", c.paused]
    ];
    var seg = $("wkFilter");
    if (seg) {
      seg.innerHTML = chips.map(function (x) {
        return '<button type="button" data-wf="' + x[0] + '" aria-pressed="' + (state.filter === x[0] ? "true" : "false") + '">' +
          x[1] + ' <span class="n">' + x[2] + "</span></button>";
      }).join("");
    }
    var rows = filtered(d);
    box.innerHTML = rows.length ? rows.map(card).join("")
      : '<div class="empty"><h3>조건에 맞는 추적이 없습니다</h3><p>필터를 바꾸거나 [+ 추가]로 상품을 붙여 넣어 보세요.</p></div>';
    if (THUMBS) THUMBS.prime(box);
    var hint = $("wkHint");
    if (hint) {
      var withPrice = (d.counts && d.counts.withPrice) || 0;
      var tot = (d.counts && d.counts.total) || c.all;
      hint.textContent = "관측 " + withPrice + "/" + tot + "종 · 매일 09시 수집 · " + LC.date(d.today);
    }
    var pushBtn = $("wkPush");
    if (pushBtn && state.push) {
      pushBtn.textContent = state.push.enabled
        ? (state.push.count ? "푸시 켜짐 · " + state.push.count + "대" : "알림 켜기")
        : "알림 켜기";
    }
  }

  function renderDash() {
    var box = $("alertBoard");
    if (!box) return;
    var d = state.data;
    if (!d) { box.innerHTML = '<div class="wk-line">추적 데이터를 불러오는 중…</div>'; return; }
    var items = [];
    (d.watches || []).forEach(function (w) {
      (w.todayKinds || []).forEach(function (k) {
        if (k === "cycle") return;
        items.push({ w: w, k: k });
      });
    });
    var cycle = (d.watches || []).filter(function (w) { return w.cycle && w.cycle.next && !w.cycleStale && LC.dday(w.cycle.next) <= 0; });
    if (!items.length && !cycle.length) {
      box.innerHTML = '<div class="wk-line"><b>오늘 추적 알림 없음</b> · 목표가·재입고 변화가 없습니다' +
        ' <a href="#watch" data-wk-goto="1">추적 전체 보기</a></div>';
      return;
    }
    box.innerHTML = items.slice(0, 4).map(function (it) {
      var w = it.w, k = it.k;
      var label = k === "price" ? "목표가 이하" : k === "restock" ? "재입고" : "급등락";
      return '<button type="button" class="wk-line" data-wk-open="' + LC.esc(w.watchId) + '"><span class="wl-k wk-' + k + '">' + label + "</span>" +
        '<span class="wl-n">' + LC.text(w.name) + "</span>" +
        '<span class="wl-p tnum">' + won(w.latest ? w.latest.price : null) + "</span></button>";
    }).join("") +
      (cycle.length ? '<button type="button" class="wk-line" data-wk-cycle="1"><span class="wl-k wk-cycle">주기</span>' +
        '<span class="wl-n">구매 주기 도래 ' + cycle.length + "개</span><span class=\"wl-p\">" + LC.esc(cycle.slice(0, 2).map(function (w) { return w.name.slice(0, 12); }).join(" · ")) + "</span></button>" : "");
  }

  /* ---------------------------------------------------------- detail */
  function openDetail(w) {
    var sheet = LC.sheet({
      title: shownName(w),
      subtitle: (w.marketName || w.market || "판매처 미확인") + (w.unit ? " · " + w.unit : "") + (w.status === "paused" ? " · 일시정지" : ""),
      footer: '<a class="btn btn-dark" href="' + LC.esc(w.url || "#") + '" target="_blank" rel="noopener"' + (w.url ? "" : " aria-disabled=\"true\"") + ">상품 페이지</a>" +
        '<button class="btn btn-ghost" data-act="close">닫기</button>',
      render: function (b) {
        b.innerHTML = '<div class="wk-detail">' +
          '<div class="wk-pricehero"><div><span class="k">현재가</span><b class="tnum">' + won(w.latest ? w.latest.price : null) + "</b>" +
            '<em>' + (w.latest ? LC.date(w.latest.observedAt) + " · " + (w.latest.source || "") : "관측 없음") + "</em></div>" +
            '<div><span class="k">목표가</span><b class="tnum">' + (w.target ? LC.num(w.target) + "원" : "–") + "</b>" +
            '<em>' + (w.target && w.latest ? (w.latest.price <= w.target ? "목표 이하" : Math.round((w.latest.price - w.target) / w.target * 100) + "% 위") : "") + "</em></div></div>" +
          '<div class="wk-range" id="wkRange" role="group" aria-label="기간">' +
            '<button data-days="30" aria-pressed="false">30일</button><button data-days="90" aria-pressed="true">90일</button><button data-days="365" aria-pressed="false">1년</button>' +
          "</div>" +
          '<div class="wk-chartbox" id="wkChart"><div class="wk-chart-empty">그래프를 불러오는 중…</div></div>' +
          '<div class="wk-legend"><span class="lg obs">관측</span><span class="lg dan">다나와 주간</span><span class="lg buy">구매</span><span class="lg tgt">목표가</span></div>' +
          '<div class="wk-stats" id="wkStats"></div>' +
          '<div class="wk-section"><h3>목표가·알림</h3>' +
            '<div class="wk-field"><label for="wkTarget">목표가(원)</label><input id="wkTarget" inputmode="numeric" value="' + (w.target || "") + '" placeholder="예: 3690" /></div>' +
            '<div class="wk-toggle"><span>재입고될 때만 알림<small>가격이 목표가 아래여도 품절이면 보내지 않습니다</small></span>' +
              '<button type="button" class="sw' + (w.restockOnly ? " on" : "") + '" id="wkRestock" role="switch" aria-checked="' + (w.restockOnly ? "true" : "false") + '"><i></i></button></div>' +
            '<div class="wk-chips" id="wkNotify">' +
              ["pickle", "push", "mail"].map(function (k) {
                var on = String(w.notify || "").split(",").indexOf(k) >= 0;
                var label = k === "pickle" ? "피클 다이제스트" : k === "push" ? "웹 푸시" : "메일";
                return '<button type="button" data-nk="' + k + '" aria-pressed="' + (on ? "true" : "false") + '">' + label + "</button>";
              }).join("") + "</div>" +
            '<div class="wk-btns"><button type="button" class="btn btn-dark btn-sm" id="wkSave">저장</button>' +
              '<button type="button" class="btn btn-ghost btn-sm" id="wkPause2">' + (w.status === "paused" ? "추적 재개" : "일시정지") + "</button>" +
              '<button type="button" class="btn btn-ghost btn-sm danger" id="wkDel2">삭제</button></div>' +
          "</div>" +
          '<div class="wk-cyclebox">' +
            (w.cycle
              ? '<div class="row"><span>구매 주기</span><b>' + (w.cycle.median ? Math.round(w.cycle.median) + "일" : "–") + "</b></div>" +
                '<div class="row"><span>다음 예상</span><b>' + (w.cycle.next ? LC.date(w.cycle.next) + " " + (dday(w.cycle.next) || "") : "–") + (w.cycleStale ? ' <em class="muted">근거 오래됨</em>' : "") + "</b></div>" +
                '<div class="row"><span>마지막 구매</span><b>' + LC.date(w.cycle.last) + "</b></div>" +
                '<div class="row"><span>내 구매가(최저/평균)</span><b>' + won(w.cycle.min) + " / " + won(w.cycle.avgPrice) + "</b></div>"
              : '<div class="row"><span>구매 주기</span><b>근거 부족 — 구매가 2회 이상 필요</b></div>') +
          "</div>" +
          (w.latest && w.latest.inStock === 0 ? '<div class="wk-note red">지금 품절입니다. 재입고 전이를 잡으면 알립니다.</div>' : "") +
          (w.purchases && w.purchases.length ? '<div class="wk-note">최근 구매 ' + w.purchases.length + "회 · 마지막 " + LC.date(w.purchases[w.purchases.length - 1].d) + " " + won(w.purchases[w.purchases.length - 1].p) + "</div>" : "") +
        "</div>";
        if (THUMBS) THUMBS.prime(b);
        var days = 90;
        function drawChart() {
          api("prices", { watchId: w.watchId, days: days }).then(function (r) {
            var s = r.series;
            var box = b.querySelector("#wkChart");
            if (box) box.innerHTML = chartSvg(s, { h: 210, w: box.clientWidth || 340 });
            var st = b.querySelector("#wkStats");
            if (st) {
              if (!s.stats) { st.innerHTML = '<div class="wk-line">관측이 아직 없습니다. 매일 09시 수집이 쌓입니다.</div>'; return; }
              st.innerHTML = '<div class="wk-st"><span>최저</span><b class="tnum">' + won(s.stats.min) + "</b></div>" +
                '<div class="wk-st"><span>평균</span><b class="tnum">' + won(s.stats.avg) + "</b></div>" +
                '<div class="wk-st"><span>최고</span><b class="tnum">' + won(s.stats.max) + "</b></div>" +
                '<div class="wk-st"><span>관측</span><b class="tnum">' + s.stats.count + "회</b></div>" +
                (s.sparse ? '<div class="wk-note" style="grid-column:1/-1">관측 ' + s.stats.count + "회 — 선은 2회부터 그립니다(관측 시작)</div>" : "") +
                (s.danawa.length ? '<div class="wk-note" style="grid-column:1/-1">다나와 주간 ' + s.danawa.length + "개 · 실구매 " + s.purchases.length + "건을 같은 축에 표시</div>" : '<div class="wk-note" style="grid-column:1/-1">다나와 주간 추이 없음 · 실구매 ' + s.purchases.length + "건 표시</div>");
            }
            var hint = b.querySelector("#wkChartSrc");
            if (hint) hint.textContent = "관측 " + r.sources.observations + " · 다나와 " + r.sources.danawa + " · 구매 " + r.sources.purchases;
          }).catch(function (e) {
            var box = b.querySelector("#wkChart");
            if (box) box.innerHTML = '<div class="wk-chart-empty">그래프를 불러오지 못했습니다 — ' + LC.esc(e.message) + "</div>";
          });
        }
        drawChart();
        b.querySelectorAll("#wkRange button").forEach(function (btn) {
          btn.addEventListener("click", function () {
            days = Number(btn.dataset.days);
            b.querySelectorAll("#wkRange button").forEach(function (x) { x.setAttribute("aria-pressed", x === btn ? "true" : "false"); });
            drawChart();
          });
        });
        b.querySelectorAll("#wkNotify button").forEach(function (btn) {
          btn.addEventListener("click", function () { btn.setAttribute("aria-pressed", btn.getAttribute("aria-pressed") === "true" ? "false" : "true"); });
        });
        b.querySelector("#wkRestock").addEventListener("click", function () {
          var on = this.getAttribute("aria-checked") === "true";
          this.setAttribute("aria-checked", on ? "false" : "true");
          this.classList.toggle("on", !on);
        });
        b.querySelector("#wkSave").addEventListener("click", function () {
          var targetRaw = b.querySelector("#wkTarget").value.replace(/[^\d]/g, "");
          var notify = Array.prototype.filter.call(b.querySelectorAll("#wkNotify button"), function (x) { return x.getAttribute("aria-pressed") === "true"; })
            .map(function (x) { return x.dataset.nk; }).join(",") || "pickle";
          var body = {
            watchId: w.watchId,
            targetKrw: targetRaw ? Number(targetRaw) : null,
            restockOnly: b.querySelector("#wkRestock").getAttribute("aria-checked") === "true",
            notify: notify
          };
          api("watch", {}, { method: "PATCH", body: body }).then(function () {
            LC.toast("저장했습니다");
            sheet.close();
            load(true);
          }).catch(function (e) { LC.toast("저장 실패 — " + e.message); });
        });
        b.querySelector("#wkPause2").addEventListener("click", function () {
          setStatus(w.watchId, w.status === "paused" ? "active" : "paused").then(function () { sheet.close(); });
        });
        b.querySelector("#wkDel2").addEventListener("click", function () { sheet.close(); confirmDelete(w); });
      }
    });
  }

  function confirmDelete(w) {
    LC.sheet({
      title: "추적을 삭제할까요?",
      subtitle: w.name,
      render: function (b) {
        b.innerHTML = '<div class="wk-note">삭제해도 주문·가격 관측·알림 이력은 남습니다(추적 목록에서만 빠집니다). 다시 추가하면 이어서 봅니다.</div>';
      },
      footer: '<button class="btn btn-ghost" data-act="close">취소</button>' +
        '<button class="btn btn-dark" data-act="del">삭제</button>',
      onAction: function (act) {
        if (act !== "del") return;
        api("watch", { watchId: w.watchId }, { method: "DELETE" }).then(function () {
          LC.toast("삭제했습니다");
          load(true);
        }).catch(function (e) { LC.toast("삭제 실패 — " + e.message); });
      }
    });
  }

  function setStatus(watchId, status) {
    return api("watch", {}, { method: "PATCH", body: { watchId: watchId, status: status } }).then(function () {
      LC.toast(status === "paused" ? "일시정지했습니다" : "추적을 재개했습니다");
      load(true);
    }).catch(function (e) { LC.toast("변경 실패 — " + e.message); });
  }

  /* ---------------------------------------------------------- add flow */
  function candidateCard(c, idx) {
    var img = c.img ? '<img src="' + LC.esc(MEDIA + c.img) + '" alt="" loading="lazy" />'
      : c.remoteImage ? '<img src="' + LC.esc(c.remoteImage) + '" alt="" loading="lazy" referrerpolicy="no-referrer" />'
        : '<span class="wk-ph">' + LC.icon("box", "icon-lg") + "</span>";
    return '<button type="button" class="wk-cand" data-cand="' + idx + '"><div class="wk-thumb sm">' + img + "</div>" +
      '<div class="wk-cbody"><div class="wk-name">' + LC.text(c.name) + "</div>" +
      '<div class="wk-meta">' + LC.esc(c.marketName || "판매처 미확인") + (c.buyCount ? " · 내 구매 " + c.buyCount + "회" : "") +
        (c.lastBought ? " · 마지막 " + LC.date(c.lastBought) : "") + "</div>" +
      '<div class="wk-prow"><b class="tnum">' + won(c.price) + "</b>" +
        (c.observedAt ? '<span class="wk-target-txt">' + LC.date(c.observedAt) + "</span>" : '<span class="wk-target-txt">가격 미확인</span>') + "</div></div></button>";
  }

  function addSheet() {
    var cur = { mode: "url", url: "", q: "", cands: [], pick: null };
    var sheet = LC.sheet({
      title: "상품 추가",
      subtitle: "URL 붙여넣기 또는 내 상품 검색 — 저장 전에 목표가를 확인합니다",
      render: function (b) {
        b.innerHTML = '<div class="wk-add">' +
          '<div class="seg wk-modes" id="wkMode"><button data-m="url" aria-pressed="true">URL</button><button data-m="search" aria-pressed="false">검색</button></div>' +
          '<div class="wk-field wk-url"><label for="wkUrl">상품 주소</label><input id="wkUrl" type="url" inputmode="url" placeholder="https://www.kurly.com/goods/1000304161" />' +
            '<button type="button" class="btn btn-dark btn-sm" id="wkUrlGo">확인</button></div>' +
          '<div class="wk-field wk-search" hidden><label for="wkQ">상품 이름</label><input id="wkQ" type="search" placeholder="예: 우유, 퐁츄르, 두부모래" />' +
            '<button type="button" class="btn btn-dark btn-sm" id="wkQGo">검색</button></div>' +
          '<div class="wk-result" id="wkResult"><div class="wk-line">쿠팡·컬리·지마켓·네이버쇼핑·11번가·롯데온·SSG·오늘의집 주소를 지원합니다.</div></div>' +
          '<div id="wkStep2"></div>' +
        "</div>";
        var modeEl = b.querySelector("#wkMode");
        modeEl.addEventListener("click", function (e) {
          var btn = e.target.closest("button"); if (!btn) return;
          cur.mode = btn.dataset.m;
          modeEl.querySelectorAll("button").forEach(function (x) { x.setAttribute("aria-pressed", x === btn ? "true" : "false"); });
          b.querySelector(".wk-url").hidden = cur.mode !== "url";
          b.querySelector(".wk-search").hidden = cur.mode !== "search";
          b.querySelector("#wkStep2").innerHTML = "";
        });

        function showCandidates(cands, note) {
          cur.cands = cands;
          var r = b.querySelector("#wkResult");
          r.innerHTML = (note ? '<div class="wk-line">' + LC.esc(note) + "</div>" : "") +
            (cands.length ? cands.map(candidateCard).join("") : '<div class="wk-line">후보를 찾지 못했습니다. 이름을 더 정확히 적어 보세요.</div>');
          r.querySelectorAll("[data-cand]").forEach(function (el) {
            el.addEventListener("click", function () { pick(cur.cands[Number(el.dataset.cand)]); });
          });
          if (THUMBS) THUMBS.prime(r);
        }

        function pick(c) {
          cur.pick = c;
          var prefill = c.targetSuggestion || c.price || "";
          b.querySelector("#wkStep2").innerHTML = '<div class="wk-step2">' +
            '<div class="wk-step-h">2. 목표가 확인</div>' +
            '<div class="wk-note">' + LC.text(c.name) + "</div>" +
            '<div class="wk-field"><label for="wkT2">목표가(원)</label><input id="wkT2" inputmode="numeric" value="' + LC.esc(prefill) + '" placeholder="예: 3690" /></div>' +
            '<div class="wk-note" id="wkT2hint">' + (c.targetSuggestion && c.targetSuggestion !== c.price
              ? "내 최저 구매가 " + LC.num(c.targetSuggestion) + "원을 제안했습니다."
              : (c.price ? "현재가 " + LC.num(c.price) + "원을 그대로 넣었습니다 — 더 낮게 바꿔도 됩니다." : "목표가를 직접 적어 주세요.")) + "</div>" +
            (!c.productId ? '<div class="wk-field"><label for="wkN2">상품명 확인</label><input id="wkN2" value="' + LC.esc(c.name) + '" /></div>' : "") +
            '<div class="wk-toggle"><span>재입고될 때만 알림<small>품절 중에는 목표가 알림을 보내지 않습니다</small></span>' +
              '<button type="button" class="sw" id="wkR2" role="switch" aria-checked="false"><i></i></button></div>' +
            '<div class="wk-btns"><button type="button" class="btn btn-dark" id="wkCreate">추적 저장</button>' +
              '<button type="button" class="btn btn-ghost" id="wkCancel2">취소</button></div>' +
            "</div>";
          b.querySelector("#wkR2").addEventListener("click", function () {
            var on = this.getAttribute("aria-checked") === "true";
            this.setAttribute("aria-checked", on ? "false" : "true");
            this.classList.toggle("on", !on);
          });
          b.querySelector("#wkCancel2").addEventListener("click", function () { b.querySelector("#wkStep2").innerHTML = ""; });
          b.querySelector("#wkCreate").addEventListener("click", function () {
            var target = b.querySelector("#wkT2").value.replace(/[^\d]/g, "");
            if (!target) { LC.toast("목표가를 적어 주세요"); b.querySelector("#wkT2").focus(); return; }
            var body = {
              targetKrw: Number(target),
              restockOnly: b.querySelector("#wkR2").getAttribute("aria-checked") === "true",
              notify: "pickle,push"
            };
            if (c.offerId) body.offerId = c.offerId;
            else {
              body.url = c.url;
              body.market = c.market;
              body.marketItemId = c.marketItemId || (cur.url && cur.url.marketItemId) || null;
              var nameEl = b.querySelector("#wkN2");
              body.name = nameEl ? nameEl.value.trim() : c.name;
              if (c.price) body.price = c.price;
            }
            var btn = this;
            btn.disabled = true; btn.textContent = "저장 중…";
            api("watch", {}, { method: "POST", body: body }).then(function (res) {
              LC.toast("추적을 추가했습니다");
              sheet.close();
              load(true);
              if (res && res.watch) setTimeout(function () { openDetail(res.watch); }, 260);
            }).catch(function (e) {
              btn.disabled = false; btn.textContent = "추적 저장";
              if (e.code === "already_watching") LC.toast("이미 추적 중인 상품입니다");
              else if (e.code === "needs_product") LC.toast("상품명을 확인해 주세요");
              else LC.toast("추가 실패 — " + e.message);
            });
          });
        }

        b.querySelector("#wkUrlGo").addEventListener("click", function () {
          var v = b.querySelector("#wkUrl").value.trim();
          if (!v) { LC.toast("상품 주소를 붙여넣어 주세요"); return; }
          var r = b.querySelector("#wkResult");
          r.innerHTML = '<div class="wk-line">주소를 확인하는 중…</div>';
          api("search", { url: v }).then(function (res) {
            cur.url = res.parsed;
            if (res.found) showCandidates(res.candidates, "내 기록에서 이 상품을 찾았습니다.");
            else if (res.candidates.length) showCandidates(res.candidates, res.probe && res.probe.ok
              ? "주소에서 상품 정보를 읽었습니다 — 상품명을 확인해 주세요." : "주소에서 이름을 읽지 못했습니다. 상품명을 확인해 주세요.");
            else {
              r.innerHTML = '<div class="wk-line">이 주소에서 상품 정보를 읽지 못했습니다.<br>상품명과 가격을 직접 확인하려면 <b>검색</b> 탭을 쓰거나, 아래에 이름을 적어 주세요.</div>' +
                '<div class="wk-field"><label for="wkManual">상품명</label><input id="wkManual" placeholder="예: 곰곰 신선한 1A 우유 900ml×2" /></div>' +
                '<button type="button" class="btn btn-dark btn-sm" id="wkManualGo">이 이름으로 계속</button>';
              var go = r.querySelector("#wkManualGo");
              if (go) go.addEventListener("click", function () {
                var name = r.querySelector("#wkManual").value.trim();
                if (!name) { LC.toast("상품명을 적어 주세요"); return; }
                pick({ productId: null, offerId: null, name: name, market: res.parsed.market, marketName: null, url: res.parsed.url, price: null, targetSuggestion: null });
              });
            }
          }).catch(function (e) {
            r.innerHTML = '<div class="wk-line">확인 실패 — ' + LC.esc(e.message) + "</div>";
          });
        });
        b.querySelector("#wkQGo").addEventListener("click", function () {
          var q = b.querySelector("#wkQ").value.trim();
          if (q.length < 2) { LC.toast("두 글자 이상 적어 주세요"); return; }
          b.querySelector("#wkResult").innerHTML = '<div class="wk-line">검색 중…</div>';
          api("search", { q: q }).then(function (res) { showCandidates(res.candidates, "내 구매 기록·카탈로그에서 찾은 후보입니다."); })
            .catch(function (e) { b.querySelector("#wkResult").innerHTML = '<div class="wk-line">검색 실패 — ' + LC.esc(e.message) + "</div>"; });
        });
      }
    });
  }

  /* ---------------------------------------------------------- push */
  function b64ToU8(base64) {
    var pad = "=".repeat((4 - (base64.length % 4)) % 4);
    var s = (base64 + pad).replace(/-/g, "+").replace(/_/g, "/");
    var raw = atob(s), arr = new Uint8Array(raw.length);
    for (var i = 0; i < raw.length; i++) arr[i] = raw.charCodeAt(i);
    return arr;
  }

  function pushEnable() {
    api("push", {}).then(function (res) {
      state.push = res;
      if (!res.enabled) { LC.toast("푸시 키가 아직 설정되지 않았습니다 — 피클 다이제스트로 받습니다"); return; }
      if (!("serviceWorker" in navigator) || !("PushManager" in window)) { LC.toast("이 브라우저는 웹 푸시를 지원하지 않습니다"); return; }
      if (Notification.permission !== "granted" && Notification.permission !== "denied") {
        Notification.requestPermission().then(function (p) {
          if (p !== "granted") { LC.toast("알림 권한이 거부되어 피클 다이제스트로만 받습니다"); return; }
          doSubscribe(res.publicKey);
        });
      } else if (Notification.permission === "granted") {
        doSubscribe(res.publicKey);
      } else {
        LC.toast("브라우저 설정에서 알림을 허용해 주세요");
      }
    }).catch(function (e) { LC.toast("알림 상태 확인 실패 — " + e.message); });
  }

  function doSubscribe(publicKey) {
    navigator.serviceWorker.register("/sw.js", { scope: "/" }).then(function (reg) {
      return reg.pushManager.getSubscription().then(function (sub) {
        if (sub) return sub;
        return reg.pushManager.subscribe({ userVisibleOnly: true, applicationServerKey: b64ToU8(publicKey) });
      });
    }).then(function (sub) {
      return api("push", {}, { method: "POST", body: { subscription: sub.toJSON(), device: /Android/i.test(navigator.userAgent) ? "안드로이드 폰" : (/iPhone|iPad/.test(navigator.userAgent) ? "아이폰" : "PC") } });
    }).then(function (r) {
      LC.toast("웹 푸시를 켰습니다 · 구독 " + (r.count || 1) + "대");
      state.push = { enabled: true, count: r.count || 1, publicKey: publicKey };
    }).catch(function (e) {
      LC.toast("웹 푸시를 켜지 못했습니다 — " + (e.message || "브라우저가 거부"));
    });
  }

  /* ---------------------------------------------------------- load + bind */
  function load(silent) {
    if (state.loading) return state.pending;
    state.loading = true;
    if (!silent && $("wkGrid")) $("wkGrid").innerHTML = '<div class="wk-skel"></div><div class="wk-skel"></div><div class="wk-skel"></div>';
    state.pending = api("watch", {}).then(function (d) {
      state.data = d;
      state.error = null;
      render();
      renderDash();
      if ($("nWatch")) $("nWatch").textContent = d.counts.total;
      return d;
    }).catch(function (e) {
      state.error = e;
      if ($("wkGrid")) $("wkGrid").innerHTML = '<div class="empty"><h3>추적을 불러오지 못했습니다</h3><p>' + LC.esc(e.message) + "</p></div>";
      throw e;
    }).then(function (r) { state.loading = false; return r; }, function (e) { state.loading = false; throw e; });
    return state.pending;
  }

  function goWatch() {
    if (window.Hub && window.Hub.go) return window.Hub.go("watch");
    var tab = document.querySelector('[data-tab="watch"]');
    if (tab) tab.click();
  }

  function bind() {
    if (state.bound) return;
    state.bound = true;
    var grid = $("wkGrid");
    if (grid) {
      grid.addEventListener("click", function (e) {
        var open = e.target.closest("[data-wk-open]");
        var edit = e.target.closest("[data-wk-edit]");
        var pause = e.target.closest("[data-wk-pause]");
        var del = e.target.closest("[data-wk-del]");
        var w = function (id) { return (state.data.watches || []).filter(function (x) { return x.watchId === id; })[0]; };
        if (open) { var a = w(open.dataset.wkOpen); if (a) openDetail(a); return; }
        if (edit) { var b = w(edit.dataset.wkEdit); if (b) openDetail(b); return; }
        if (pause) { var c = w(pause.dataset.wkPause); if (c) setStatus(c.watchId, c.status === "paused" ? "active" : "paused"); return; }
        if (del) { var d = w(del.dataset.wkDel); if (d) confirmDelete(d); return; }
      });
    }
    var filter = $("wkFilter");
    if (filter) {
      filter.addEventListener("click", function (e) {
        var b = e.target.closest("[data-wf]");
        if (!b) return;
        state.filter = b.dataset.wf;
        render();
      });
    }
    var add = $("wkAdd");
    if (add) add.addEventListener("click", addSheet);
    var pushBtn = $("wkPush");
    if (pushBtn) pushBtn.addEventListener("click", pushEnable);
    var dash = $("alertBoard");
    if (dash) {
      dash.addEventListener("click", function (e) {
        var open = e.target.closest("[data-wk-open]");
        if (open) { var a = (state.data.watches || []).filter(function (x) { return x.watchId === open.dataset.wkOpen; })[0]; if (a) openDetail(a); return; }
        if (e.target.closest("[data-wk-cycle]")) goWatch();
        if (e.target.closest("[data-wk-goto]")) goWatch();
      });
    }
  }

  window.LCWatch = {
    boot: function () {
      bind();
      if (!state.data) load();
      else { render(); renderDash(); }
      api("push", {}).then(function (r) { state.push = r; render(); }).catch(function () {});
    },
    load: load,
    render: render,
    renderDash: renderDash,
    openDetail: openDetail,
    addSheet: addSheet,
    pushEnable: pushEnable,
    state: state,
    _chart: chartSvg,
    _spark: sparkSvg
  };
})();
