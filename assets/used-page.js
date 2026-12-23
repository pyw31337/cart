/* 렛츠카트 중고시세 — assets/used-page.js
   중고나라·헬로마켓·번개장터에서 모은 모델별 중앙값과 날짜별 추이.
   표본 < 8 은 값 대신 '표본 부족'. 부품·액세서리 글은 뺀 1.5×IQR 트림 중앙값. */
(function () {
  "use strict";
  var C = window.Cart, LC = window.LC || {};
  var $ = function (id) { return document.getElementById(id); };
  var esc = C.esc;
  var S = { models: [], series: {}, policy: null, platformLabels: {} };

  fetch(C.url("data/hotdeals/used/index.json"), { cache: "no-cache" })
    .then(function (r) { if (!r.ok) throw new Error("HTTP " + r.status); return r.json(); })
    .then(function (d) {
      S.models = d.models || [];
      S.policy = d.policy || {};
      S.generatedAt = d.generatedAt;
      (d.platforms || []).forEach(function () { /* 플랫폼 이름은 모델 안 platform 라벨을 쓴다 */ });
      paint();
      /* 날짜별 추이는 카드별로 필요할 때 받는다 */
      S.models.forEach(function (m) { loadSeries(m.model); });
    })
    .catch(function (e) {
      $("usedList").innerHTML = '<div class="empty2">중고 시세를 불러오지 못했습니다.<br>' + esc(e.message) + "</div>";
    });

  function loadSeries(model) {
    return fetch(C.url("data/hotdeals/used/" + encodeURIComponent(model) + ".json"), { cache: "no-cache" })
      .then(function (r) { if (!r.ok) throw new Error("HTTP " + r.status); return r.json(); })
      .then(function (d) {
        var days = d.days || {};
        var pts = Object.keys(days).sort().map(function (k) {
          var a = days[k] && days[k].all;
          return a && a.shown !== false ? { d: k, p: Number(a.median) } : null;
        }).filter(Boolean);
        S.series[model] = pts;
        var box = $("spark-" + model);
        if (box) box.innerHTML = C.spark(pts, { height: 46 });
        var last = pts.length ? days[pts[pts.length - 1].d].all : null;
        var rng = $("range-" + model);
        if (rng && last) {
          rng.innerHTML = "가운데 50% <b>" + C.won(last.p25) + "~" + C.won(last.p75) + "</b> · 최저 <b>" +
            C.won(last.min) + "</b> · 최고 <b>" + C.won(last.max) + "</b>";
        }
        /* 대표 이미지 + 변형별 중앙값 (2026-12-12: 중고시세 이미지 없음·변형 혼합 문제).
           데이터는 히스토리 days[날짜].representative / .variants에 있다. */
        var dayKey = pts.length ? pts[pts.length - 1].d : null;
        var day = dayKey ? days[dayKey] : null;
        var img = $("img-" + model);
        if (img) {
          if (day && day.representative && day.representative.length && day.representative[0].image) {
            var rep0 = day.representative[0];
            img.classList.remove("is-empty");
            img.innerHTML = '<img src="' + esc(rep0.image) + '" alt="' + esc(model) + '" loading="lazy" referrerpolicy="no-referrer" data-lds-blur>';
          } else {
            var phEmoji = /iphone|galaxy|s23|s24|fold|flip/i.test(model) ? "📱" : /macbook|ipad|airpods|watch/i.test(model) ? "💻" : /dyson|다이슨/i.test(model) ? "🌀" : "🏷️";
            img.classList.add("is-empty");
            img.innerHTML = '<div class="uthumb-ph"><b aria-hidden="true">' + phEmoji + '</b><span>대표 이미지 수집 대기</span></div>';
          }
        }
        var vr = $("variants-" + model);
        if (vr && day && day.variants) {
          var parts = Object.keys(day.variants).filter(function (k) {
            var v = day.variants[k];
            return v && v.shown !== false && v.median != null;
          }).map(function (k) {
            var v = day.variants[k];
            var label = k === "기본" ? "기본" : k.replace(/gb$/i, "GB");
            return esc(label) + " " + C.won(v.median);
          });
          vr.textContent = parts.length ? parts.join(" · ") : "";
        }
      })
      .catch(function () { /* 추이는 없어도 값은 보여 준다 */ });
  }

  function platformsHtml(m) {
    var pr = m.platforms || {};
    var keys = Object.keys(pr).filter(function (k) { return pr[k] && pr[k].kept > 0; });
    if (!keys.length) return "";
    return '<p class="meta2" style="display:flex;flex-wrap:wrap;gap:6px;align-items:center">' + keys.map(function (k) {
      var p = pr[k];
      var label = p.label || ({ joongna: "중고나라", hellomarket: "헬로마켓", bunjang: "번개장터" })[k] || k;
      var sym = window.LCBrand ? window.LCBrand.symbol(k, 14) : "";
      if (p.error) return '<span class="lc-pbadge lc-pbadge--sm">' + sym + '<span>' + esc(label) + '</span> <b class="mute">실패</b></span>';
      return '<span class="lc-pbadge lc-pbadge--sm">' + sym + '<span>' + esc(label) + '</span> <b>' + C.num(p.kept) + '</b></span>';
    }).join("") + "</p>";
  }

  var NEW_REF_FALLBACK = {
    "iphone13": [1090000, 0.15], "iphone13-mini": [950000, 0.15],
    "iphone15": [1250000, 0.15], "galaxy-s23": [1155000, 0.15],
    "switch": [410000, 0.20], "dyson-v8": [399000, 0.10],
    "macbook-air-m1": [1290000, 0.15]
  };

  function card(m) {
    var low = m.lowSample || !m.sample || m.sample < 8;
    var fb = NEW_REF_FALLBACK[m.model] || [];
    var newRef = m.newRef || fb[0] || null;
    var sanity = m.sanity || (newRef && m.median != null && fb[1] && m.median / newRef < fb[1]
      ? "below-new-ref" : null);
    return '<article class="ucard">' +
      '<div class="hd"><h3>' + esc(m.label || m.model) + "</h3>" +
      '<span class="n">표본 ' + C.num(m.sample || 0) + "건</span></div>" +
      '<div class="uthumb" id="img-' + esc(m.model) + '"></div>' +
      '<div class="big"><b>' + (sanity ? "확인 필요" : low ? "표본 부족" : C.won(m.median)) + "</b>" +
      (sanity || low ? "" : "<span>중앙값</span>") + "</div>" +
      (newRef ? '<p class="meta2">신제품 기준가 <b>' + C.won(newRef) + "</b></p>" : "") +
      '<div class="spark" id="spark-' + esc(m.model) + '"></div>' +
      '<p class="meta2" id="range-' + esc(m.model) + '"></p>' +
      '<p class="meta2" id="variants-' + esc(m.model) + '"></p>' +
      (sanity ? "" : platformsHtml(m)) +
      '<p class="meta2">관측 <b>' + esc(C.kstTime(m.observedAt || S.generatedAt)) + "</b></p>" +
      (LC.specLinksHtml ? '<div style="margin-top:8px">' + LC.specLinksHtml(m.label || m.model, "", { compact: true }) + '</div>' : "") +
      "</article>";
  }

  function paint() {
    var box = $("usedList");
    box.innerHTML = S.models.length ? S.models.map(card).join("") : '<div class="empty2">오늘 수집된 중고 표본이 없습니다.</div>';
    var info = $("usedInfo");
    if (info) {
      info.setAttribute("data-info",
        "중고나라·헬로마켓·번개장터에서 같은 모델을 모아 1.5×IQR 트림 + 중앙값 0.2~3배 범위 후 중앙값을 냅니다. " +
        (S.policy && S.policy.exclude ? S.policy.exclude + ". " : "") +
        (S.policy && S.policy.lowSample ? S.policy.lowSample + ". " : "") +
        "마지막 관측 " + C.kstTime(S.generatedAt) + ".");
    }
    var sub = $("usedSub");
    if (sub) sub.textContent = S.models.length + "개 모델 · 날짜별 중앙값";
  }
})();
