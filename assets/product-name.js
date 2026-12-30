/* 렛츠카트 상품명 표시 정제 — assets/product-name.js
   data/catalog.json · data/groups.json 의 원본(raw) 상품명은 그대로 두고, 화면에 그릴 때만 다듬는다.
   (표시 표준: lets docs/DATA_DISPLAY_STANDARD.md 「상품·시세 (cart)」 · data-format-normalization-audit-20261230)

   display(raw)  → 정리된 '텍스트' (DOM 에 넣을 때는 html() 또는 esc() 로 한 번 더 감싼다)
   html(raw)     → 정리 + HTML 이스케이프 (innerHTML 에 바로 넣을 때)

   정리 규칙
     1. HTML 엔티티 해석(&amp; → &, &nbsp; → 공백), 제로폭 문자 제거, 연속 공백·줄바꿈 → 한 칸
     2. 앞말 꼬리표 [빠른배송] [농심] [KF365] (신선집중) (신세계강남점) |한가위빅세일| … 제거
        — (주)·(유) 같은 법인 표기는 남긴다. 꼬리표 뒤에 남은 -·:·, 같은 구분자도 정리
     3. 목록 구분자로 쓰인 단독 소문자 ` l ` → ` · `  (설화수 … l 탄력크림 → 설화수 … · 탄력크림)
     4. 브랜드 중복: 첫 단어가 앞쪽 4단어 안에 다시 나오면 뒤엣것 제거
        (설화수 설화수 자음… → 설화수 자음…, 설화수 NEW 설화수 … → 설화수 NEW …)
*/
(function (root) {
  "use strict";

  var ENTITY = { amp: "&", lt: "<", gt: ">", quot: "\"", apos: "'", nbsp: " ", middot: "·", "#39": "'" };
  var ZERO_WIDTH = /[\u200b-\u200d\u2060\ufeff]/g;
  var LEAD_TAG = /^(?:\[[^\]]{1,40}\]|\([^)]{1,40}\)|【[^】]{1,40}】|\|[^|]{1,30}\|)\s*/;
  var CORPORATE = /^\((?:주|유|사|재|합|협)\)$/;
  var LEAD_SEP = /^[\s\-–—:·,|]+/;

  function decodeEntities(s) {
    return String(s).replace(/&(amp|lt|gt|quot|apos|nbsp|middot|#39);/gi, function (m, body) {
      var key = body.toLowerCase();
      return Object.prototype.hasOwnProperty.call(ENTITY, key) ? ENTITY[key] : m;
    });
  }

  function stripLeadTags(s) {
    var removed = false;
    for (var guard = 0; guard < 4; guard++) {
      var m = LEAD_TAG.exec(s);
      if (!m) break;
      if (CORPORATE.test(m[0].trim())) break;
      s = s.slice(m[0].length);
      removed = true;
    }
    if (removed) s = s.replace(LEAD_SEP, "");
    return s;
  }

  function dropRepeatedBrand(s) {
    var t = s.split(" ");
    if (t.length < 2 || t[0].length < 2 || /\d/.test(t[0])) return s;
    var first = t[0].toLowerCase();
    for (var i = 1; i < Math.min(4, t.length); i++) {
      if (t[i].toLowerCase() === first) { t.splice(i, 1); break; }
    }
    return t.join(" ");
  }

  function display(raw) {
    if (raw == null) return "";
    var s = decodeEntities(String(raw)).replace(ZERO_WIDTH, "").replace(/\u00a0/g, " ");
    s = s.replace(/\s+/g, " ").trim();
    s = stripLeadTags(s);
    s = s.replace(/\s+l\s+/g, " · ");
    s = dropRepeatedBrand(s);
    return s.replace(/\s+/g, " ").trim();
  }

  function esc(s) {
    return String(s == null ? "" : s)
      .replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;")
      .replace(/"/g, "&quot;").replace(/'/g, "&#39;");
  }

  function html(raw) { return esc(display(raw)); }

  var api = { display: display, html: html, esc: esc };
  if (typeof module !== "undefined" && module.exports) module.exports = api;
  if (root) root.CartName = api;
})(typeof window !== "undefined" ? window : (typeof globalThis !== "undefined" ? globalThis : this));
