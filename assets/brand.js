/* 렛츠카트 — 외부 플랫폼 심볼 배지 (LDS v5 §8, 공용 풀 SSOT)
 *
 * 이름만 텍스트로 두면 어느 마켓인지 한눈에 안 들어온다. 공용 풀(lets)의
 * 16px 심볼을 이름 앞에 붙이고, 풀이 아직 배포되지 않았거나 실패하면
 * 저장소 안의 로컬 파일(assets/logos/*.webp)로 폴백한다.
 *
 *   LCBrand.symbol('coupang')      → <img class="lc-brand__mark" …>
 *   LCBrand.badge('쿠팡')          → <span class="lc-brand"><img>쿠팡</span>
 */
(function () {
  "use strict";
  var SHARED = "https://pyw31337.github.io/lets/assets/shared/brands/";
  /* 로컬 폴백은 이 파일 옆 logos/ — GitHub Pages 의 /cart/ 처럼 하위 경로에서도 맞는다. */
  var LOCAL = (function () {
    var src = (document.currentScript && document.currentScript.src) || "";
    return src ? src.replace(/[^/]*$/, "") + "logos/" : "/assets/logos/";
  })();
  var MAP = {
    coupang: { k: "coupang", local: "coupang.webp" },
    kurly: { k: "kurly", local: "kurly.webp" },
    gmarket: { k: "gmarket", local: "gmarket.webp" },
    naver: { k: "naver", local: "naver.webp" },
    naverpay: { k: "naver", local: "npay.webp" },
    npay: { k: "npay", local: "npay.webp" },
    "11st": { k: "11st", local: "11st.webp" },
    lotteon: { k: "lotteon", local: "lotteon.webp" },
    ohou: { k: "ohou", local: "ohou.webp" },
    ssg: { k: "ssg", local: "ssg.webp" },
    auction: { k: "auction", local: "auction.webp" },
    megamart: { k: "megamart", local: "megamart.webp" },
    baemin: { k: "baemin", local: "baemin.webp" },
    danawa: { k: "danawa", local: "danawa.webp" },
    enuri: { k: "enuri", local: "enuri.webp" },
    aliexpress: { k: "ali" }, ali: { k: "ali" }, amazon: { k: "amazon" },
    ppomppu: { k: "ppomppu" }, clien: { k: "clien" }, ruliweb: { k: "ruliweb" },
    quasarzone: { k: "quasarzone" }, bunjang: { k: "bunjang" }, joongna: { k: "joongna" },
    dilbada: { k: "dilbada" }, algumon: { k: "algumon" }, eomisae: { k: "eomisae" }
  };
  var ALIAS = {
    "쿠팡": "coupang", "컬리": "kurly", "마켓컬리": "kurly", "지마켓": "gmarket", "g마켓": "gmarket",
    "네이버": "naver", "네이버쇼핑": "naver", "네이버페이": "naverpay", "11번가": "11st",
    "롯데온": "lotteon", "오늘의집": "ohou", "ssg닷컴": "ssg", "SSG": "ssg", "옥션": "auction",
    "메가마트": "megamart", "배달의민족": "baemin", "다나와": "danawa", "에누리": "enuri",
    "알리익스프레스": "aliexpress", "아마존": "amazon", "뽐뿌": "ppomppu", "클리앙": "clien",
    "루리웹": "ruliweb", "퀘이사존": "quasarzone", "번개장터": "bunjang", "중고나라": "joongna",
    "딜바다": "dilbada", "알구몬": "algumon", "어미새": "eomisae"
  };

  function key(v) {
    if (!v) return null;
    var s = String(v).trim();
    if (ALIAS[s]) return ALIAS[s];
    var lower = s.toLowerCase().replace(/[\s_-]/g, "");
    if (MAP[lower]) return lower;
    for (var k in MAP) if (MAP[k].k === lower) return k;
    return null;
  }

  function esc(s) {
    return String(s == null ? "" : s).replace(/[&<>"]/g, function (c) {
      return ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;" })[c];
    });
  }

  /* 공용 풀에 심볼 파일이 없는 브랜드 — 요청해 404 를 남기지 않고 모노그램 타일로 그린다. */
  var NO_SYMBOL = { dilbada: 1 };

  function symbol(v, size, cls) {
    var k = key(v);
    var px = size || 16;
    if (!k || NO_SYMBOL[k]) return letter(v, px, cls);
    var m = MAP[k];
    var src = SHARED + m.k + "/symbol.png";
    var fb = m.local ? LOCAL + m.local : "";
    var style = "width:" + px + "px;height:" + px + "px;border-radius:" + (px >= 18 ? 5 : 4) + "px;object-fit:contain;flex:none";
    return '<img class="lc-brand__mark ' + (cls || "") + '" src="' + src + '" alt="" width="' + px + '" height="' + px +
      '" loading="lazy" decoding="async" style="' + style + '"' +
      (fb ? ' onerror="this.onerror=null;this.src=\'' + fb + '\'"' : ' onerror="this.style.display=\'none\'"') + ">";
  }

  /* 심볼 자산이 없는 쇼핑몰·언론사 — 이름 첫 글자 모노그램 타일. 텍스트만 두지 않기 위한
     최소한의 심볼이다(로고를 지어내지 않는다). */
  function letter(v, px, cls) {
    var name = String(v == null ? "" : v).trim();
    if (!name) return "";
    var ch = name.replace(/[^0-9A-Za-z가-힣]/, "").charAt(0) || "?";
    var fs = Math.round(px * 0.58);
    var svg = '<svg xmlns="http://www.w3.org/2000/svg" width="' + px + '" height="' + px + '" viewBox="0 0 ' + px + " " + px + '">' +
      '<rect width="' + px + '" height="' + px + '" rx="' + (px >= 18 ? 5 : 4) + '" fill="#E9ECE1"/>' +
      '<text x="50%" y="52%" dominant-baseline="middle" text-anchor="middle" font-family="-apple-system,BlinkMacSystemFont,Pretendard,sans-serif" ' +
      'font-size="' + fs + '" font-weight="800" fill="#4B5147">' + esc(ch) + "</text></svg>";
    var style = "width:" + px + "px;height:" + px + "px;border-radius:" + (px >= 18 ? 5 : 4) + "px;flex:none";
    return '<img class="lc-brand__mark lc-brand__mark--mono ' + (cls || "") + '" src="data:image/svg+xml;charset=utf-8,' +
      encodeURIComponent(svg) + '" alt="" width="' + px + '" height="' + px + '" style="' + style + '">';
  }

  function badge(v, opts) {
    var o = opts || {};
    var px = o.size || 16;
    var name = o.name || v;
    return '<span class="lc-brand"' + (o.className ? ' ' + o.className : "") + ">" + symbol(v, px) +
      '<span class="lc-brand__name">' + esc(name) + "</span></span>";
  }

  window.LCBrand = { symbol: symbol, badge: badge, key: key, SHARED: SHARED, letter: letter };
})();
