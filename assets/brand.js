/* 렛츠카트 브랜드관 — assets/brand.js
   상품마다 '보여줄 브랜드'를 정한다. 수집기의 brand 칸은 제조사·판매사(아모레퍼시픽, LG생활건강, LF …)인 경우가 많고
   비어 있거나 [불명] 인 것도 있어서, 쇼핑몰의 브랜드관처럼 묶으려면 상품명의 브랜드(설화수·헤라·닥스 …)를 써야 한다.

   brandOf(item, index)  → 브랜드 이름(없으면 "")
   buildIndex(items)     → 이름 첫 단어가 몇 번 나오는지 센 표. 한 번만 나오는 단어는 브랜드로 믿지 않는다.
*/
(function (root) {
  "use strict";

  /* 제조사·판매사 — 이 이름이 brand 칸에 있으면 상품명 첫 단어(하위 브랜드)를 우선한다 */
  var PARENTS = {
    "아모레퍼시픽": 1, "LG생활건강": 1, "애경": 1, "유니레버": 1, "LF": 1, "엠에이치앤코": 1, "이랜드": 1, "이랜드리테일": 1,
    "신성통상": 1, "CJ제일제당": 1, "대상": 1, "롯데웰푸드": 1, "롯데칠성음료": 1, "코카콜라음료": 1, "한국P&G": 1, "P&G": 1,
    "삼성물산": 1, "한섬": 1, "코오롱인더스트리": 1, "F&F": 1, "아이패밀리에스씨": 1, "현대백화점": 1, "신세계인터내셔날": 1,
  };
  /* 상품명 첫 단어로 쓰면 안 되는 말(브랜드가 아니라 수식어·산지·상태) */
  var GENERIC = /^(국내산|국산|수입산|무항생제|친환경|유기농|어린이|아동|키즈|간편|제주|당도선별|고당도|프리미엄|신선|신선집중|햇|생|냉동|냉장|특가|초특가|공식|정품|병행|남자|여자|남성|여성|남녀공용|공용|대용량|오리지널|오리지날|new|best|set|\d.*|\[.*|\(.*|.*[+\/].*)$/i;
  var JUNK = { "[불명]": 1, "불명": 1, "기타": 1, "없음": 1, "-": 1 };

  function clean(s) { return String(s == null ? "" : s).replace(/\s+/g, " ").trim(); }
  function firstWord(name) {
    var n = clean(name).replace(/^(\[[^\]]*\]|\([^)]*\)|【[^】]*】)\s*/g, "");
    n = n.replace(/^(\[[^\]]*\]|\([^)]*\))\s*/g, "");
    var w = n.split(" ")[0] || "";
    return w.replace(/^[\[(]+|[\])]+$/g, "");
  }
  function key(s) { return clean(s).toLowerCase(); }

  function buildIndex(items) {
    var count = {};
    (items || []).forEach(function (it) {
      var w = firstWord(it && it.name);
      if (w && !GENERIC.test(w)) count[key(w)] = (count[key(w)] || 0) + 1;
    });
    return count;
  }

  function brandOf(item, index) {
    index = index || {};
    var field = clean(item && item.brand);
    if (JUNK[field]) field = "";
    var w = firstWord(item && item.name);
    var wordOk = w && w.length >= 2 && !GENERIC.test(w) && (index[key(w)] || 0) >= 2;
    if (field) {
      /* 제조사·판매사가 brand 칸에 있으면, 이름 첫 단어가 따로 있는 하위 브랜드일 때 그것을 쓴다 */
      if (PARENTS[field] && wordOk && key(w) !== key(field)) return w;
      return field;
    }
    return wordOk ? w : "";
  }

  var api = { brandOf: brandOf, buildIndex: buildIndex, firstWord: firstWord, PARENTS: PARENTS };
  if (typeof module !== "undefined" && module.exports) module.exports = api;
  else root.CartBrand = api;
})(typeof self !== "undefined" ? self : this);
