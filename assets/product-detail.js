/* 렛츠카트 — 상품 상세 (assets/product-detail.js)
   에누리·다나와의 상품 페이지처럼 한 상품을 네 탭으로 보여 준다.
     가격 추이(그래프·최저/최고/평균) · 상품 스펙(표) · 판매처별 가격 · 리뷰
   - 가격은 목록 데이터(it.points / it.history)에서 바로 그린다.
   - 스펙·리뷰는 data/trending_details.json(에누리), 스펙·판매처는 data/catalog.json(다나와)에서
     열 때 한 번만 받아 온다(브라우저가 캐시). 받는 동안에는 탭 안에 '불러오는 중'을 보여 준다.
   - 홈·카탈로그는 C.showItem(item, group) 하나만 부르면 된다. */
(function () {
  "use strict";
  var C = window.Cart, LC = window.LC || {};
  if (!C) return;
  var esc = C.esc;
  var store = {};

  function getJson(key, path) {
    if (!store[key]) {
      store[key] = fetch(C.url(path), { cache: "default" })
        .then(function (r) { if (!r.ok) throw new Error("HTTP " + r.status); return r.json(); })
        .catch(function () { store[key] = null; return null; });
    }
    return store[key];
  }

  /* ---------------------------------------------------------------- 가격 그래프 */
  function toPts(raw) {
    return (raw || []).map(function (x) {
      return Array.isArray(x) ? { d: x[0], p: Number(x[1]) } : { d: x.d || x.date, p: Number(x.p || x.price) };
    }).filter(function (x) { return x.d && isFinite(x.p) && x.p > 0; })
      .sort(function (a, b) { return a.d < b.d ? -1 : a.d > b.d ? 1 : 0; });
  }
  function dayNum(d) { return Math.round(new Date(d + "T00:00:00Z").getTime() / 86400000); }
  function shortDate(d) { return d && LC.fmtDate ? LC.fmtDate(d) : String(d || "").slice(0, 10).replace(/-/g, "."); }

  /* 하루 한 점(그날 최저)으로 줄인다 */
  function daily(pts) {
    var by = {};
    pts.forEach(function (x) { if (by[x.d] == null || x.p < by[x.d]) by[x.d] = x.p; });
    return Object.keys(by).sort().map(function (d) { return { d: d, p: by[d] }; });
  }

  function chartSvg(pts, color) {
    var W = 320, H = 168, L = 8, R = 52, T = 14, B = 24;
    var iw = W - L - R, ih = H - T - B;
    var ps = pts.map(function (x) { return x.p; });
    var lo = Math.min.apply(null, ps), hi = Math.max.apply(null, ps);
    var mid = (lo + hi) / 2, minRange = Math.max(mid * 0.12, 1);
    var yLo = lo, yHi = hi;
    if (hi - lo < minRange) { yLo = mid - minRange / 2; yHi = mid + minRange / 2; }
    var pad = (yHi - yLo) * 0.12; yLo = Math.max(0, yLo - pad); yHi += pad;
    var d0 = dayNum(pts[0].d), d1 = dayNum(pts[pts.length - 1].d), span = Math.max(1, d1 - d0);
    var X = function (d) { return L + (pts.length === 1 ? iw / 2 : ((dayNum(d) - d0) / span) * iw); };
    var Y = function (p) { return T + ih - ((p - yLo) / (yHi - yLo)) * ih; };
    var line = pts.map(function (x, i) { return (i ? "L" : "M") + X(x.d).toFixed(1) + " " + Y(x.p).toFixed(1); }).join(" ");
    var area = line + " L" + X(pts[pts.length - 1].d).toFixed(1) + " " + (T + ih) + " L" + X(pts[0].d).toFixed(1) + " " + (T + ih) + " Z";
    var id = "pg" + Math.random().toString(36).slice(2, 7);
    var ticks = [yHi - pad, (yHi + yLo) / 2, yLo + pad].map(function (v, i) {
      var y = Y(v);
      return '<line x1="' + L + '" x2="' + (L + iw) + '" y1="' + y.toFixed(1) + '" y2="' + y.toFixed(1) + '" stroke="var(--c-border)" stroke-width="1"' + (i === 1 ? ' stroke-dasharray="3 3"' : "") + "/>" +
        '<text x="' + (L + iw + 6) + '" y="' + (y + 3.5).toFixed(1) + '" class="pd-tick">' + esc(C.num(Math.round(v / 10) * 10)) + "</text>";
    }).join("");
    var lowIdx = 0;
    pts.forEach(function (x, i) { if (x.p < pts[lowIdx].p) lowIdx = i; });
    var last = pts[pts.length - 1];
    var dots = pts.length <= 60 ? pts.map(function (x) {
      return '<circle cx="' + X(x.d).toFixed(1) + '" cy="' + Y(x.p).toFixed(1) + '" r="2.2" fill="#fff" stroke="' + color + '" stroke-width="1.4"/>';
    }).join("") : "";
    return '<svg class="pd-svg" viewBox="0 0 ' + W + " " + H + '" role="img" aria-label="가격 추이 그래프">' +
      '<defs><linearGradient id="' + id + '" x1="0" y1="0" x2="0" y2="1"><stop offset="0" stop-color="' + color + '" stop-opacity=".2"/><stop offset="1" stop-color="' + color + '" stop-opacity="0"/></linearGradient></defs>' +
      ticks +
      (pts.length > 1 ? '<path d="' + area + '" fill="url(#' + id + ')"/>' : "") +
      (pts.length > 1 ? '<path d="' + line + '" fill="none" stroke="' + color + '" stroke-width="2" stroke-linejoin="round" stroke-linecap="round"/>' : "") +
      dots +
      '<circle cx="' + X(pts[lowIdx].d).toFixed(1) + '" cy="' + Y(pts[lowIdx].p).toFixed(1) + '" r="4" fill="#4f8f00"/>' +
      '<circle cx="' + X(last.d).toFixed(1) + '" cy="' + Y(last.p).toFixed(1) + '" r="4" fill="' + color + '"/>' +
      '<text x="' + L + '" y="' + (H - 6) + '" class="pd-tick">' + esc(shortDate(pts[0].d)) + "</text>" +
      (pts.length > 1 ? '<text x="' + (L + iw) + '" y="' + (H - 6) + '" text-anchor="end" class="pd-tick">' + esc(shortDate(last.d)) + "</text>" : "") +
      '<line class="pd-guide" x1="0" x2="0" y1="' + T + '" y2="' + (T + ih) + '" stroke="var(--c-text-3)" stroke-dasharray="3 3" visibility="hidden"/>' +
      "</svg>";
  }

  function periodPts(all, key) {
    if (key === "all" || !all.length) return all;
    var days = key === "1m" ? 31 : key === "3m" ? 92 : 366;
    var end = dayNum(all[all.length - 1].d);
    var cut = all.filter(function (x) { return end - dayNum(x.d) <= days; });
    return cut.length ? cut : all;
  }

  function statGrid(pts, current) {
    var ps = pts.map(function (x) { return x.p; });
    var lo = Math.min.apply(null, ps), hi = Math.max.apply(null, ps);
    var avg = Math.round(ps.reduce(function (s, v) { return s + v; }, 0) / ps.length);
    var lowAt = pts.filter(function (x) { return x.p === lo; })[0];
    var diff = current && avg ? current - avg : null;
    var cell = function (k, v, sub, cls) {
      return '<div class="pd-stat"><span>' + k + "</span><b" + (cls ? ' class="' + cls + '"' : "") + ">" + v + "</b>" + (sub ? "<em>" + sub + "</em>" : "") + "</div>";
    };
    return '<div class="pd-stats">' +
      cell("현재가", current ? C.won(current) : "—", "") +
      cell("최저가", C.won(lo), lowAt ? shortDate(lowAt.d) : "", "down") +
      cell("최고가", C.won(hi), "") +
      cell("평균가", C.won(avg), diff == null ? "" : diff === 0 ? "평균과 같음" : (diff < 0 ? C.won(-diff) + " 저렴" : C.won(diff) + " 비쌈"), diff != null && diff < 0 ? "down" : "") +
      "</div>";
  }

  function pricePane(it, pts) {
    var cur = it.price != null ? Number(it.price) : (pts.length ? pts[pts.length - 1].p : null);
    if (!pts.length) {
      return '<div class="pd-empty">아직 수집된 가격이 없습니다.</div>';
    }
    var span = dayNum(pts[pts.length - 1].d) - dayNum(pts[0].d) + 1;
    var chips = span > 31
      ? '<div class="pd-chips" role="group" aria-label="기간">' +
        [["1m", "1개월"], ["3m", "3개월"], ["1y", "1년"], ["all", "전체"]].map(function (c, i) {
          return '<button type="button" class="pd-chip" data-period="' + c[0] + '" aria-pressed="' + (c[0] === "all") + '">' + c[1] + "</button>";
        }).join("") + "</div>"
      : "";
    var note = pts.length < 2
      ? '<p class="pd-note">가격 수집을 시작한 지 얼마 되지 않아 변동 내역이 아직 한 번뿐입니다. 매일 갱신되면 그래프가 채워집니다.</p>'
      : '<p class="pd-note">' + esc(shortDate(pts[0].d)) + " ~ " + esc(shortDate(pts[pts.length - 1].d)) + " · 수집 " + pts.length + "일 · 그래프에 손가락이나 마우스를 올리면 그날 가격이 보입니다.</p>";
    return chips + '<div class="pd-chart" data-chart>' + chartSvg(pts, "#d7263d") + '<div class="pd-tip" hidden></div></div>' +
      statGrid(pts, cur) + note;
  }

  /* ---------------------------------------------------------------- 스펙 */
  function specPane(specs, source, it) {
    var name = (it && it.name) || "";
    var brand = (it && it.brand) || "";
    var specLinks = (window.LC && LC.specLinksHtml && name) ? LC.specLinksHtml(name, brand) : "";
    if (!specs || !specs.length) {
      return '<div class="pd-empty pd-empty--spec">' +
        '<p>아직 수집된 상품 스펙이 없습니다.</p>' +
        '<p class="pd-empty-sub">에누리·다나와에서 원문 상품 스펙을 바로 확인할 수 있어요.</p>' +
        specLinks + '</div>';
    }
    var grouped = (window.LC && LC.groupSpecs) ? LC.groupSpecs(specs) : { tags: [], groups: [{ id: "detail", title: "상세 사양", icon: "⚙️", rows: specs }] };
    var tagsHtml = grouped.tags.length
      ? '<div class="pd-tags">' + grouped.tags.map(function (t) { return "<span>" + esc(t) + "</span>"; }).join("") + "</div>"
      : "";
    var groupsHtml = '<div class="pd-spec-groups">' + grouped.groups.map(function (g) {
      var body = "";
      if (g.id === "nutri" && g.rows.length >= 2) {
        body = '<div class="pd-spec-nutri-grid">' + g.rows.map(function (r) {
          return '<div class="pd-spec-nutri-cell"><span>' + esc(r.k) + '</span><b>' + esc(r.v) + '</b></div>';
        }).join("") + '</div>';
      } else {
        body = '<table class="pd-spec"><tbody>' + g.rows.map(function (r) {
          return "<tr><th>" + esc(r.k) + "</th><td>" + esc(r.v) + "</td></tr>";
        }).join("") + "</tbody></table>";
      }
      return '<section class="pd-spec-group"><header class="pd-spec-gh"><span>' + g.icon + " " + esc(g.title) + "</span><small>" + g.rows.length + "항목</small></header>" + body + "</section>";
    }).join("") + "</div>";
    return tagsHtml + groupsHtml +
      (source ? '<p class="pd-note">출처: ' + esc(source) + "</p>" : "") +
      (specLinks ? '<div class="pd-spec-foot"><span>더 자세한 상품 스펙 보기</span>' + (window.LC && LC.specLinksHtml ? LC.specLinksHtml(name, brand, { compact: true }) : specLinks) + "</div>" : "");
  }

  /* ---------------------------------------------------------------- 판매처 */
  function sellerPane(it, offers) {
    var rows = [];
    (offers || []).forEach(function (m) { if (m && Number(m.price) > 0) rows.push({ name: m.label || m.name, price: Number(m.price), url: m.url, note: m.status || "", date: m.date || "" }); });
    if (!rows.length && it.price) rows.push({ name: it.shop || "판매처", price: Number(it.price), url: it.url, note: "", date: "" });
    if (!rows.length) return '<div class="pd-empty">판매처 정보가 없습니다.</div>';
    rows.sort(function (a, b) { return a.price - b.price; });
    var lowest = rows[0].price;
    return '<ul class="pd-sellers">' + rows.map(function (r, i) {
      var sym = window.LCBrand ? window.LCBrand.symbol(r.name, 16) : "";
      return "<li><span class=\"pd-shop\"><span class=\"pd-shop-head\">" + sym + "<span>" + esc(r.name) + "</span>" + (i === 0 && rows.length > 1 ? ' <i class="pd-best">최저가</i>' : "") + "</span>" +
        (r.note || r.date ? "<em>" + esc([r.note, r.date && shortDate(r.date)].filter(Boolean).join(" · ")) + "</em>" : "") + "</span>" +
        '<b class="' + (r.price === lowest ? "down" : "") + '">' + C.won(r.price) + "</b>" +
        (r.url ? '<a class="btn btn-ghost pd-go" href="' + esc(r.url) + '" target="_blank" rel="noopener sponsored">보러 가기</a>' : "") + "</li>";
    }).join("") + "</ul>" +
      (it.catalogUrl ? '<p class="pd-note"><a href="' + esc(it.catalogUrl) + '" target="_blank" rel="noopener">에누리·다나와에서 판매처 전체 보기</a></p>' : "");
  }

  /* ---------------------------------------------------------------- 리뷰 */
  function reviewPane(it, list) {
    var head = it.rating
      ? '<div class="pd-rate"><b>' + esc(Number(it.rating).toFixed(1)) + "</b><span>" + stars(Number(it.rating)) + "</span><em>리뷰 " + C.num(it.reviews || 0) + "개</em></div>"
      : "";
    if (!list || !list.length) return head + '<div class="pd-empty">미리 볼 수 있는 리뷰가 없습니다.</div>';
    return head + '<ul class="pd-reviews">' + list.slice(0, 6).map(function (r) {
      var t = String(r.text || "").replace(/\s+/g, " ").trim();
      return "<li><div><span>" + stars(Number(r.rating)) + "</span><em>" + esc([r.author, r.date].filter(Boolean).join(" · ")) + (r.mall && window.LCBrand ? " " + window.LCBrand.badge(r.mall, { compact: true, size: 12 }) : (r.mall ? " · " + esc(r.mall) : "")) + "</em></div>" +
        "<p>" + esc(t.length > 180 ? t.slice(0, 180) + "…" : t) + "</p></li>";
    }).join("") + "</ul>";
  }
  function stars(n) {
    if (!isFinite(n)) return "";
    var f = Math.round(n);
    return '<i class="pd-stars" aria-label="별점 ' + n.toFixed(1) + '">' + "★★★★★".slice(0, f) + '<u>' + "★★★★★".slice(f) + "</u></i>";
  }

  /* ---------------------------------------------------------------- 동종 타사 비교 (2026-12-23 개선) */
  function cleanBrand(b) {
    var s = String(b || '').trim();
    if (!s || /^[?불명]?$/i.test(s) || s === '기타 브랜드' || s === '알수없음') return '';
    return s;
  }
  function formatRefBasis(p, b) {
    if (p && p.unit && p.unit.text) return p.unit.text + ' 1회 구매 기준';
    var rl = String((b && b.refLabel) || '').replace(/당$/, '').trim();
    var rq = b && b.refQty;
    if (rq && rl) {
      if (/^100(g|ml)$/i.test(rl)) return C.num(rq) + rl.slice(3) + ' 1회 구매 기준';
      return C.num(rq) + rl + ' 1회 구매 기준';
    }
    return '1회 구매량 기준';
  }
  function rivalPane(p) {
    if (!p) return '<div class="pd-empty"><span class="lds-skeleton lds-skeleton--text" aria-hidden="true"></span></div>';
    var rivals = p.rivals || [];
    if (!rivals.length) {
      return '<div class="pd-empty">품종과 단위가 같은 타사 상품이 아직 없습니다.</div>' +
        (p.rebuy ? '<p class="pd-note">비교는 품종(식빵은 식빵끼리)과 용량이 확인된 상품만 합니다. 내 구매 평균가 ' + C.won(p.rebuy.avg) + ' · ' + C.num(p.rebuy.count) + '회.</p>' : '');
    }
    var b = p.rivalBest;
    var kindChip = p.kind ? '<div class="pd-tags" style="margin-bottom:8px"><span>매칭 품목 <b>' + esc(p.kind) + '</b></span>' +
      (p.unit && p.unit.text ? '<span>비교 기준 <b>' + esc(p.unit.text) + '</b></span>' : '') + '</div>' : '';
    var sum = '';
    if (b) {
      sum = '<div class="rn-rival-sum">' +
        '<div class="s"><span>내 평균 단위가격</span><b>' + (p.rebuy && p.rebuy.unitAvg != null ? C.won(p.rebuy.unitAvg) : '—') + '</b><span>' + esc(p.rebuy && p.rebuy.unitLabel || '') + '</span></div>' +
        '<div class="s"><span>가장 싼 동종 타사</span><b class="save">' + C.won(b.unitPrice) + '</b><span>' + esc(b.unitLabel || '') + ' · ' + esc(String(b.name || '').slice(0, 24)) + '</span></div>' +
        '<div class="s"><span>갈아타면 1회</span><b class="save">' + C.won(b.perBuy) + '</b><span>' + (b.savePct || 0) + '%↓ · ' + esc(formatRefBasis(p, b)) + '</span></div>' +
        '<div class="s"><span>월·연 예상</span><b class="save">' + (b.monthly != null ? C.won(b.monthly) + ' / ' + C.won(b.yearly) : '1회 기준') + '</b><span>' + (b.cycle ? '구매 주기 ' + Math.round(b.cycle) + '일' : '비정기 구매 · 최근 3회 이상 시 환산') + '</span></div>' +
        '</div>';
    }
    var rows = rivals.map(function (r) {
      var below = r.belowAvg ? ' <span class="below">평균 ' + Math.abs(r.vsAvgPct || 0) + '%↓</span>' : '';
      var br = cleanBrand(r.brand);
      var metaParts = [br, r.rating ? '★ ' + Number(r.rating).toFixed(1) : '', r.reviews ? '후기 ' + C.num(r.reviews) + '건' : '', r.unitText || ''].filter(Boolean);
      return '<li><span class="shot">' + (r.image ? '<img src="' + esc(C.media(r.image)) + '" alt="" loading="lazy" decoding="async" data-lds-blur>' : (LC.icon ? LC.icon('box', 'icon-sm') : '')) + '</span>' +
        '<div><div class="nm">' + esc(r.name) + '</div>' +
        '<div class="sub">' + esc(metaParts.join(' · ')) + '</div></div>' +
        '<div class="pr">' + (LC.unitPriceHtml ? LC.unitPriceHtml((r.unitLabel || '') + ' ' + C.won(r.unitPrice)) : '<b>' + esc(r.unitLabel || '') + ' ' + C.won(r.unitPrice) + '</b>') + '<small>판매가 ' + C.won(r.price) + below + '</small>' +
        (r.url ? '<a class="btn btn-ghost pd-go" href="' + esc(r.url) + '" target="_blank" rel="noopener sponsored">보러 가기</a>' : '') + '</div></li>';
    }).join('');
    var best = rivals.filter(function (r) { return r.belowAvg; }).length;
    return kindChip + sum + '<ul class="rn-rivals">' + rows + '</ul>' +
      '<p class="pd-note">같은 품종·같은 단위의 동종 타사 상품입니다. 단위가격 = 판매가 ÷ 용량(수량). ' +
      (best ? '이 중 ' + best + '개는 자기 시계열 평균가보다 지금 싸졌습니다.' : '평균가는 각 상품의 수집 시계열 평균입니다.') + '</p>';
  }
  function reviewsUl(list) {
    return '<ul class="pd-reviews">' + list.slice(0, 6).map(function (r) {
      var t = String(r.text || "").replace(/\s+/g, " ").trim();
      return "<li><div><span>" + stars(Number(r.rating)) + "</span><em>" + esc([r.author, r.date, r.mall].filter(Boolean).join(" · ")) + "</em></div>" +
        "<p>" + esc(t.length > 180 ? t.slice(0, 180) + "…" : t) + "</p></li>";
    }).join("") + "</ul>";
  }

  /* ---------------------------------------------------------------- 판매처별 오퍼(카드할인·배송비·직구) */
  /* data/offers/<xx>.json 조각 — scripts/prices/merge_offers.py 와 같은 해시(FNV-1a 하위 1바이트) */
  function offerShard(id) {
    var h = 0x811c9dc5;
    for (var i = 0; i < id.length; i++) { h ^= id.charCodeAt(i); h = Math.imul(h, 0x01000193) >>> 0; }
    return ("0" + (h & 255).toString(16)).slice(-2);
  }
  function offersPane(rec) {
    var offers = ((rec && rec.offers) || []).slice().sort(function (a, b) { return (a.bestPrice || a.price) - (b.bestPrice || b.price); });
    if (!offers.length) return "";
    var best = Math.min.apply(null, offers.map(function (o) { return o.bestPrice || o.price; }));
    var originTag = function (o) {
      return o.origin === "overseas" ? '<i class="pd-tag warn">해외직구</i>' : o.origin === "domestic" ? '<i class="pd-tag">국내배송</i>' : '<i class="pd-tag mute">배송지 미확인</i>';
    };
    return '<h4 class="pd-h4">판매처별 가격 · ' + esc(shortDate(rec.date)) + ' 기준' + (rec.offerCount ? " · 전체 " + C.num(rec.offerCount) + "곳 중 상위" : "") + "</h4>" +
      '<ul class="pd-sellers pd-offers">' + offers.map(function (o) {
        var sub = [];
        if (o.card) sub.push((o.card.name || "카드") + " " + C.won(o.card.price));
        if (o.member) sub.push((o.member.name || "멤버십") + " " + C.won(o.member.price));
        if (o.points) sub.push("적립 " + C.num(o.points) + "점");
        if (o.quick) sub.push("빠른배송");
        var ship = o.shipping === 0 ? "무료배송" : (o.shipping != null ? "배송비 " + C.won(o.shipping) : (o.shippingText || "배송비 미확인"));
        var bp = o.bestPrice || o.price;
        return "<li><span class=\"pd-shop\">" + esc(o.shop) + (bp === best ? ' <i class="pd-best">최저가</i>' : "") + " " + originTag(o) +
          "<em>" + esc([ship].concat(sub).join(" · ")) + "</em></span>" +
          '<b class="' + (bp === best ? "down" : "") + '">' + C.won(bp) + "</b></li>";
      }).join("") + "</ul>" +
      '<p class="pd-note">카드·멤버십 할인은 해당 조건이 있을 때만 적용됩니다. 구매 수량 제한은 에누리에 없어 표시하지 못합니다. 직구/국내는 판매처 이름·배송 문구로 구분합니다.</p>';
  }
  function mergeLow(pts, low) {
    var seen = {};
    pts.forEach(function (p) { seen[p.d] = 1; });
    var add = (low || []).filter(function (r) { return !seen[r[0]]; }).map(function (r) { return [r[0], r[1]]; });
    return add.length ? daily(toPts(pts.map(function (p) { return [p.d, p.p]; }).concat(add))) : pts;
  }

  /* ---------------------------------------------------------------- 조립 */
  function crumb(it, grp) {
    var T = C.TAXO;
    if (T && it._p) {
      var s = T.split(it._p);
      return T.label1(s.l1) + " › " + T.label2(it._p) + (it._b && it._b !== "기타 브랜드" ? " › " + it._b : "");
    }
    return grp ? grp.label : "상품";
  }

  function build(it, grp) {
    var pts = daily(toPts((it.history && it.history.length ? it.history.map(function (h) { return [h[0], h[1]]; }) : []).concat(it.points || [])));
    if (!pts.length && it.price) pts = [{ d: new Date().toISOString().slice(0, 10), p: Number(it.price) }];
    it.__pts = pts;
    if (!it._p && C.TAXO) it._p = C.TAXO.classify(it);
    var icon = function (n) { return LC.icon ? LC.icon(n, "icon-sm") : "×"; };
    var cur = it.price != null ? Number(it.price) : null;
    var low = pts.length ? Math.min.apply(null, pts.map(function (x) { return x.p; })) : null;
    return '<div class="draw-head"><h2>' + esc(crumb(it, grp)) + "</h2>" +
      '<button type="button" class="draw-close" data-draw-close aria-label="닫기">' + icon("close") + "</button></div>" +
      '<div class="pd-top">' +
      '<div class="pd-pic">' + (it.image ? '<img src="' + esc(C.media(it.image)) + '" alt="" data-lds-blur>' : "") + "</div>" +
      '<div class="pd-meta">' +
      (it.brand ? '<span class="pd-brand">' + esc(it.brand) + "</span>" : "") +
      '<p class="pd-name">' + esc(it.name) + "</p>" +
      (it.rating ? '<div class="pd-rate sm"><b>' + esc(Number(it.rating).toFixed(1)) + "</b>" + stars(Number(it.rating)) + "<em>리뷰 " + C.num(it.reviews || 0) + "</em></div>" : "") +
      '<div class="pd-price"><span>최저가</span><b>' + (cur ? C.won(cur) : "가격 없음") + "</b>" +
      (it.shop ? "<em>" + esc(it.shop) + "</em>" : "") + "</div>" +
      (low && cur && low < cur ? '<div class="pd-sub">수집 기간 최저 ' + C.won(low) + "</div>" : "") +
      "</div></div>" +
      '<div class="draw-actions">' + C.buyLink(it.name, it.url, "btn btn-dark") +
      (window.LetsAuth && window.LetsAuth.likeButton ? window.LetsAuth.likeButton("p:" + it.id, { title: it.name, subtitle: it.brand || "", image: it.image ? C.media(it.image) : "", url: "https://pyw31337.github.io/cart/#catalog" }) : "") +
      (window.LCCompare ? window.LCCompare.btnHtml({
        id: (it.src === "catalog" ? "c:" : "t:") + it.id,
        rawId: it.id,
        src: it.src || "catalog",
        name: it.name,
        brand: it.brand || "",
        image: it.image ? C.media(it.image) : "",
        group: grp ? grp.label : "",
        price: cur,
        rating: it.rating,
        reviews: it.reviews,
        mall: it.shop || "",
        url: it.url || "",
        points: pts.map(function (x) { return [x.d, x.p]; })
      }) : "") +
      (it.catalogUrl && it.catalogUrl !== it.url ? '<a class="btn btn-ghost" href="' + esc(it.catalogUrl) + '" target="_blank" rel="noopener">에누리·다나와</a>' : "") + "</div>" +
      '<div class="pd-tabs" role="tablist">' +
      ([["price", "가격 추이"], ["spec", "상품 스펙"], ["seller", "판매처별 가격"], ["review", "리뷰"]].concat(it.src === "catalog" ? [["rival", "동종 비교"]] : [])).map(function (t, i) {
        return '<button type="button" role="tab" class="pd-tab" data-tab="' + t[0] + '" aria-selected="' + (i === 0) + '">' + t[1] + "</button>";
      }).join("") + "</div>" +
      '<div class="pd-pane" data-pane="price">' + pricePane(it, pts) + "</div>" +
      '<div class="pd-pane" data-pane="spec" hidden><div class="pd-empty"><span class="lds-skeleton lds-skeleton--text" aria-hidden="true"></span></div></div>' +
      '<div class="pd-pane" data-pane="seller" hidden>' + sellerPane(it, it.markets) + "</div>" +
      '<div class="pd-pane" data-pane="review" hidden><div class="pd-empty"><span class="lds-skeleton lds-skeleton--text" aria-hidden="true"></span></div></div>' +
      (it.src === "catalog" ? '<div class="pd-pane" data-pane="rival" hidden><div class="pd-empty"><span class="lds-skeleton lds-skeleton--text" aria-hidden="true"></span></div></div>' : "") +
      (grp ? '<div class="draw-sec"><a class="btn btn-ghost" style="width:100%" href="' + C.url("catalog/?group=" + encodeURIComponent(grp.slug)) + '">' + esc(grp.label) + " 전체 보기</a></div>" : "");
  }

  function hydrate(root, it) {
    var tabs = root.querySelectorAll(".pd-tab");
    var panes = root.querySelectorAll(".pd-pane");
    Array.prototype.forEach.call(tabs, function (b) {
      b.addEventListener("click", function () {
        var k = b.getAttribute("data-tab");
        Array.prototype.forEach.call(tabs, function (x) { x.setAttribute("aria-selected", x === b ? "true" : "false"); });
        Array.prototype.forEach.call(panes, function (p) { p.hidden = p.getAttribute("data-pane") !== k; });
      });
    });
    bindChart(root, it);

    var pane = function (k) { return root.querySelector('[data-pane="' + k + '"]'); };
    var isCatalog = it.src === "catalog";
    if (isCatalog) {
      getJson("catalog", "data/catalog.json").then(function (d) {
        var p = d && (d.products || []).filter(function (x) { return x.id === it.id; })[0];
        var st = (p && (p.specTable || [])) || [];
        var tags = "";
        if (p && p.rebuy) {
          tags = '<div class="pd-tags">' +
            (p.rebuy.unitAvg != null ? '<span>' + esc(p.rebuy.unitLabel || '단위가격') + ' <b>' + C.won(p.rebuy.unitAvg) + '</b></span>' : '') +
            '<span>평균 구매가 <b>' + C.won(p.rebuy.avg) + '</b></span><span>' + C.num(p.rebuy.count) + '회 구매</span>' +
            (p.rebuy.cycle ? '<span>주기 ' + Math.round(p.rebuy.cycle) + '일</span>' : '') +
            (p.belowAvg ? '<span>평균가보다 <b>' + C.won(p.belowAvg.saving) + '</b> 저렴</span>' : '') + '</div>';
        }
        pane("spec").innerHTML = tags + specPane(st.map(function (s) { return { k: s.k, v: s.v }; }), "다나와", it);
        if (p && p.markets && p.markets.length) pane("seller").innerHTML = sellerPane(it, p.markets);
        pane("review").innerHTML = reviewPane(it, []);
        var rp = pane("rival");
        if (rp) rp.innerHTML = rivalPane(p);
        // 이 제품의 실제 후기 본문은 다나와에 없다 — 같은 품종 동종 타사의 에누리 후기에서 보여 준다
        if (p && p.rivals && p.rivals.length) {
          var rid = (p.rivalBest && p.rivalBest.id) || p.rivals[0].id;
          var rname = ((p.rivals.filter(function (r) { return r.id === rid; })[0] || {}).name) || "";
          getJson("details", "data/trending_details.json").then(function (dd) {
            var x = dd && dd.items && dd.items[rid];
            if (x && x.reviews && x.reviews.length) {
              pane("review").innerHTML += '<h4 class="pd-h4">동종 타사 최근 후기 · ' + esc(rname) + '</h4>' + reviewsUl(x.reviews);
            }
          });
        }
      });
    } else {
      getJson("details", "data/trending_details.json").then(function (d) {
        var x = d && d.items && d.items[it.id];
        pane("spec").innerHTML = specPane(x && x.specs, "에누리", it);
        pane("review").innerHTML = reviewPane(it, x && x.reviews);
      });
      // 판매처별 가격(카드할인·배송비·직구 구분) — iMac 이 매일 에누리에서 읽어 data/offers/ 에 쌓는다
      fetch(C.url("data/offers/" + offerShard(it.id) + ".json"), { cache: "no-cache" }).then(function (r) { return r.ok ? r.json() : null; }).catch(function () { return null; }).then(function (sh) {
        var rec = sh && sh[it.id];
        if (!rec) return;
        var sp = pane("seller");
        if (sp) sp.innerHTML = offersPane(rec) + (it.catalogUrl ? '<p class="pd-note"><a href="' + esc(it.catalogUrl) + '" target="_blank" rel="noopener">에누리에서 판매처 전체 보기</a></p>' : "");
        it.__low = rec.low || [];
        if (rec.low && rec.low.length) {
          it.__pts = mergeLow(it.__pts || [], rec.low);
          var pe2 = pane("price");
          if (pe2 && it.__pts.length >= 2) { pe2.innerHTML = pricePane(it, it.__pts); bindChart(root, it); }
        }
      });
      // 에누리 상품은 일별 가격 시계열을 따로 보관한다 — 상세를 열 때 그린다
      getJson("series", "data/trending_series.json").then(function (s) {
        var pts = (s && s.series && s.series[it.id] && s.series[it.id].points) || [];
        if (pts.length >= 2) {
          it.__pts = mergeLow(daily(toPts(pts.map(function (p) { return [p[0], p[1]]; }))), it.__low);
          var pe = pane("price");
          if (pe) { pe.innerHTML = pricePane(it, it.__pts); bindChart(root, it); }
        }
      });
    }
  }

  function bindChart(root, it) {
    var wrap = root.querySelector("[data-chart]");
    if (!wrap) return;
    var all = it.__pts || [];
    var current = "all";
    var tip = wrap.querySelector(".pd-tip");

    function paint(key) {
      current = key;
      var pts = periodPts(all, key);
      wrap.querySelector("svg").outerHTML = chartSvg(pts, "#d7263d");
      wire(pts);
    }
    function wire(pts) {
      var svg = wrap.querySelector("svg");
      var guide = svg.querySelector(".pd-guide");
      if (!pts.length) return;
      var vb = svg.viewBox.baseVal;
      var L = 8, R = 52, iw = vb.width - L - R;
      var d0 = dayNum(pts[0].d), span = Math.max(1, dayNum(pts[pts.length - 1].d) - d0);
      var xs = pts.map(function (x) { return pts.length === 1 ? L + iw / 2 : L + ((dayNum(x.d) - d0) / span) * iw; });
      function move(e) {
        var r = svg.getBoundingClientRect();
        var px = ((e.clientX - r.left) / r.width) * vb.width;
        var best = 0;
        xs.forEach(function (x, i) { if (Math.abs(x - px) < Math.abs(xs[best] - px)) best = i; });
        guide.setAttribute("x1", xs[best]); guide.setAttribute("x2", xs[best]); guide.setAttribute("visibility", "visible");
        tip.hidden = false;
        tip.textContent = shortDate(pts[best].d) + " · " + C.won(pts[best].p);
        var left = (xs[best] / vb.width) * r.width;
        tip.style.left = Math.min(Math.max(left, 50), r.width - 50) + "px";
      }
      function leave() { guide.setAttribute("visibility", "hidden"); tip.hidden = true; }
      svg.addEventListener("pointermove", move);
      svg.addEventListener("pointerdown", move);
      svg.addEventListener("pointerleave", leave);
    }
    wire(all);
    var chips = root.querySelectorAll(".pd-chip");
    Array.prototype.forEach.call(chips, function (c) {
      c.addEventListener("click", function () {
        Array.prototype.forEach.call(chips, function (x) { x.setAttribute("aria-pressed", x === c ? "true" : "false"); });
        paint(c.getAttribute("data-period"));
      });
    });
  }

  /* 홈·카탈로그가 부르는 진입점 — from(누른 타일)을 주면 그 자리에서 펼쳐진다 */
  C.showItem = function (it, grp, from) {
    var d = C.openDrawer(build(it, grp), from);
    hydrate(d.querySelector("#drawBody"), it);
  };
})();
