// 상품 사진 신뢰 판정 회귀: node tests/media_trust.js
const assert = require("node:assert");
const fs = require("node:fs");
const { autoTrusted, loadList } = require("../scripts/lib/media_trust.cjs");

// 뷰티세트에 구두가 붙던 사고(다나와 오매칭)
assert.strictEqual(autoTrusted("NEW 컴포트 데일리 뷰티세트 (2종EX 토너 150ml+로션 125ml), 1세트", "비제바노 여성 New S/S 컴포트 데일리 펌프스 하퍼"), false);
assert.strictEqual(autoTrusted("곰곰 무쌈, 350g, 1개", "곰곰 프렌치 버터롤 260g 1개"), false);
assert.strictEqual(autoTrusted("우노 매트 이펙터 왁스×5", "아두이노 우노 키트 0.96 인치 IIC 직렬 백색 OLED"), false);
// 올바른 매칭은 통과
assert.strictEqual(autoTrusted("설화수 자음 2종 EX 세트", "아모레퍼시픽 설화수 자음 2종세트 (2025년형) (기획세트)"), true);
assert.strictEqual(autoTrusted("프로쉬 독일 식기세척기세제 그린레몬", "프로쉬 식기세척기세제 그린레몬 30개입"), true);
assert.strictEqual(autoTrusted("생생우동, 253g, 4개", "농심 생생 우동 253g (4개)"), true);
assert.strictEqual(autoTrusted("아무거나", null), true);

// 정적 데이터에 차단 상품의 사진이 남아 있지 않다
const list = loadList();
const blocked = new Set(list.blocked);
const catalog = JSON.parse(fs.readFileSync(__dirname + "/../data/catalog.json", "utf8"));
for (const p of catalog.products) {
  if (blocked.has(p.id)) assert.ok(!p.media, "차단 상품에 사진이 남음: " + p.id);
}
// 컴포트 뷰티세트는 설화수 스킨로션 세트 사진
const cm = catalog.products.find((p) => p.id === "new-컴포트-데일리-뷰티세트-1세트");
assert.strictEqual(cm.media, list.overrides["new-컴포트-데일리-뷰티세트-1세트"]);
console.log("MEDIA TRUST ALL PASS");
