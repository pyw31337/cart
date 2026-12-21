// G마켓 검색 결과 파서 + 설화수 자음 2종 매칭: node tests/gmarket_search.js
// ※ 마크업은 G마켓 검색 화면(box__item-container / text__item / box__price-seller)을 가정한 것이다.
//   실제 화면과 다르면 확장의 진단 기록(prices: fails)에 G마켓이 계속 실패로 남는다.
const assert = require("node:assert");
const core = require("../extension/core.js");
const fs = require("node:fs");

const card = (title, price, id) => `<div class="box__item-container"><div class="box__image"><a href="https://item.gmarket.co.kr/Item?goodscode=${id}"><img src="//gdimg.gmarket.co.kr/${id}/still/300"></a></div>
<div class="box__information"><div class="box__item-title"><a href="https://item.gmarket.co.kr/Item?goodscode=${id}"><span class="text__item">${title}</span></a></div>
<div class="box__information-price"><div class="box__price-original"><span class="text__value">99,000</span></div><div class="box__price-seller"><strong class="text__value">${price}</strong><span class="text__unit">원</span></div></div></div></div>`;
const html = card("설화수 자음 2종 세트 자음수 150ml 자음유액 125ml 외", "59,710", 4868672246)
  + card("오휘 미라클 모이스처 핑크 베리어 2종 단품 세트", "36,490", 111)
  + card("설화수 에센셜 데일리 2종 기획 세트 (자음 2종) 백화점동일", "87,220", 222);

const list = core.parseSearch("G마켓", html);
assert.strictEqual(list.length, 3);
assert.strictEqual(list[0].price, 59710, "판매가(box__price-seller)를 읽는다 — 정가 99,000 이 아니다");
assert.ok(/gdimg\.gmarket/.test(list[0].img) && /goodscode=4868672246/.test(list[0].url));

const m = core.bestMatch("설화수 자음 2종 세트", list);
assert.ok(m && m.price === 59710, "내가 사는 설화수 자음 2종 세트의 G마켓 최저가를 고른다: " + JSON.stringify(m));
assert.ok(!core.bestMatch("설화수 자음 2종 세트", [list[1]]), "오휘는 매칭되지 않는다");

// 확장 연결: 가격 수집원·콘텐츠 스크립트·권한
const bg = fs.readFileSync(__dirname + "/../extension/background.js", "utf8");
const mf = JSON.parse(fs.readFileSync(__dirname + "/../extension/manifest.json", "utf8"));
const shops = bg.slice(bg.indexOf("const SHOPS"), bg.indexOf("const waiters"));
assert.ok(/name: 'G마켓'/.test(shops), "SHOPS 에 G마켓");
assert.ok(mf.content_scripts.some((c) => c.js.includes("price-page.js") && c.matches.some((u) => /browse\.gmarket/.test(u))), "G마켓 검색 화면에서 price-page.js 가 돈다");
assert.ok(mf.host_permissions.includes("https://browse.gmarket.co.kr/*"));
console.log("GMARKET SEARCH PASS");
