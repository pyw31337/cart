// 상품명 표시 정제(assets/product-name.js) 회귀 테스트: node tests/product_name.js
// 원본 데이터(data/catalog.json)는 그대로 두고, 표시 계층(CartName)만 정리하는지 확인한다.
const fs = require("fs");
const path = require("path");
const N = require("../assets/product-name.js");
let n = 0, fails = 0;
function eq(actual, want, msg) {
  n++;
  if (actual !== want) { fails++; console.error("FAIL " + msg + "\n  want: " + JSON.stringify(want) + "\n  got : " + JSON.stringify(actual)); }
}

// 1. 공백 · l 구분자 · 브랜드 중복
eq(N.display("설화수 자음 2종 EX 세트 l  탄력크림 l 쇼핑백 선택가능"), "설화수 자음 2종 EX 세트 · 탄력크림 · 쇼핑백 선택가능", "이중 공백 + l 구분자 → ·");
eq(N.display("설화수 설화수 자음 2종 EX 세트 l 탄력크림 l 쇼핑백 선택가능"), "설화수 자음 2종 EX 세트 · 탄력크림 · 쇼핑백 선택가능", "브랜드 중복 + l 구분자");
eq(N.display("설화수 NEW 설화수 자음2종EX 스킨로션기초세트"), "설화수 NEW 자음2종EX 스킨로션기초세트", "사이에 수식어가 낀 브랜드 중복");
eq(N.display("[라니] 라니- 1 "), "라니- 1", "앞뒤 공백 정리 + 꼬리표 제거");
eq(N.display("  여러   칸 \t 공백  "), "여러 칸 공백", "연속 공백 한 칸");

// 2. 앞말 꼬리표(머리표) 정리 — [빠른배송] [농심] [KF365] (신선집중) … |한가위빅세일|
eq(N.display("[빠른배송] 영진 구론산 스파클링150ml 30입"), "영진 구론산 스파클링150ml 30입", "[빠른배송] 제거");
eq(N.display("[농심] 올리브 짜파게티 5입"), "올리브 짜파게티 5입", "브랜드 머리표 [농심] 정리");
eq(N.display("[KF365] 한돈 삼겹살 구이용 1kg(냉장)"), "한돈 삼겹살 구이용 1kg(냉장)", "[KF365] 제거");
eq(N.display("(신선집중) 청정우 차돌박이 250g×6팩 (1.5kg)"), "청정우 차돌박이 250g×6팩 (1.5kg)", "(신선집중) 제거");
eq(N.display("(네파키즈)(신세계강남점)롱자켓 SIGNATURE 공용덕다운 KLF2051"), "롱자켓 SIGNATURE 공용덕다운 KLF2051", "연속 꼬리표 제거");
eq(N.display("[한국타이어]-265/40R22 Dynapro HPX(다이나프로 프리미엄 컴포트),2654022"), "265/40R22 Dynapro HPX(다이나프로 프리미엄 컴포트),2654022", "꼬리표 뒤 구분자 정리");
eq(N.display("|한가위빅세일| 서울랜드 종일/어린이파크이용권_유효기간 10월 18일까지"), "서울랜드 종일/어린이파크이용권_유효기간 10월 18일까지", "|…| 머리표 제거");
eq(N.display("(주)제이디코리아인터내셔날 조리기능장 임성근의 특 도가니탕 800g [9개]"), "(주)제이디코리아인터내셔날 조리기능장 임성근의 특 도가니탕 800g [9개]", "법인 표기 (주) 는 남김");
eq(N.display("-매직쉐프- 스타일리쉬 음식물처리기 3L"), "-매직쉐프- 스타일리쉬 음식물처리기 3L", "꼬리표 없이 시작하는 - 는 그대로");
eq(N.display("스파클 생수 무라벨 2L [30개]"), "스파클 생수 무라벨 2L [30개]", "뒤쪽 수량 대괄호는 그대로(의미 보존)");

// 3. HTML 엔티티 · 제로폭 문자
eq(N.display("동원F&amp;B 라이트 스탠다드 150g 8개 + 고추 참치 150g 4개"), "동원F&B 라이트 스탠다드 150g 8개 + 고추 참치 150g 4개", "&amp; 엔티티 해석");
eq(N.display("닥터브라이언 비타민 C&amp;D 3000 복숭아맛 100구미 (3개)"), "닥터브라이언 비타민 C&D 3000 복숭아맛 100구미 (3개)", "C&amp;D 해석");
eq(N.display("퓨어비타 캣 그레인프리 치킨&amp;완두콩 5.44kg (1개)"), "퓨어비타 캣 그레인프리 치킨&완두콩 5.44kg (1개)", "치킨&amp;완두콩 해석");
eq(N.display("A&nbsp;B\u200bC"), "A BC", "&nbsp; · 제로폭 문자 정리");
eq(N.html("동원F&amp;B <b>라이트</b>"), "동원F&amp;B &lt;b&gt;라이트&lt;/b&gt;", "html(): 엔티티 해석 후 한 번만 이스케이프");
eq(N.html("크리스피 치킨&오리지널"), "크리스피 치킨&amp;오리지널", "html(): 원본 & 도 HTML 이스케이프");

// 4. 원본 데이터 불변 + 452건 전수 정리 확인
const cat = JSON.parse(fs.readFileSync(path.join(__dirname, "..", "data", "catalog.json"), "utf8"));
const products = cat.products || [];
n++;
if (products.length !== 452) { fails++; console.error("FAIL catalog 제품 수 " + products.length); }
let changed = 0, danawaChanged = 0;
for (const p of products) {
  const d = N.display(p.name);
  if (d !== p.name) changed++;
  if (p.danawaName && N.display(p.danawaName) !== p.danawaName) danawaChanged++;
  n++;
  if (/\s{2,}|^\s*\[|\s l \s/.test(d)) { fails++; console.error("FAIL 표시명 잔여 패턴: " + JSON.stringify(p.name) + " → " + JSON.stringify(d)); }
  n++;
  if (/^([^\s]+)\s+\1(?:\s|$)/i.test(d)) { fails++; console.error("FAIL 브랜드 중복 잔여: " + JSON.stringify(d)); }
}
eq(changed, 75, "catalog 452건 중 표시명이 달라지는 상품 75건");
eq(danawaChanged, 3, "danawaName &amp; 정리 3건");
// 원본 raw 데이터는 그대로 남아 있어야 한다(표시 계층만 변환)
n++; if (!products.some((p) => p.name === "[빠른배송] 영진 구론산 스파클링150ml 30입")) { fails++; console.error("FAIL raw [빠른배송] 원본이 사라짐"); }
n++; if (!products.some((p) => p.name === "설화수 설화수 자음 2종 EX 세트 l 탄력크림 l 쇼핑백 선택가능")) { fails++; console.error("FAIL raw 설화수 중복 원본이 사라짐"); }
n++; if (!products.some((p) => p.danawaName === "동원F&amp;B 라이트 스탠다드 150g 8개 + 고추 참치 150g 4개")) { fails++; console.error("FAIL raw &amp; danawaName 원본이 사라짐"); }

// 5. groups.json (카탈로그 + 에누리 인기 2,932건) — 표시명 잔여 패턴 없음
const groups = JSON.parse(fs.readFileSync(path.join(__dirname, "..", "data", "groups.json"), "utf8"));
let gbad = 0, gtotal = 0;
for (const g of groups.groups || []) {
  for (const it of g.items || []) {
    gtotal++;
    const d = N.display(it.name);
    if (/\s{2,}|^\s*\[/.test(d)) { gbad++; console.error("FAIL groups 표시명: " + JSON.stringify(it.name) + " → " + JSON.stringify(d)); }
  }
}
n++; if (gtotal !== 2932) { fails++; console.error("FAIL groups 상품 수 " + gtotal); }
n++; if (gbad) { fails++; console.error("FAIL groups 표시명 잔여 " + gbad + "건"); }

// 6. 화면 코드가 원본 이름 대신 CartName 을 거치는지(표시 계층 배선)
const wiring = [
  ["assets/catalog-page.js", "CN.html(it.name)"],
  ["assets/product-detail.js", "CN.html(it.name)"],
  ["assets/home.js", "CN.html(p.name)"],
  ["assets/me-page.js", "CN.html(w.name)"],
  ["assets/taste.js", "CN.html(p.name)"],
  ["local/local.js", "CN.html(o.name)"],
  ["assets/catalog.js", "CN.html(p.danawaName || p.name)"],
  ["extension/widget.js", "cleanName(res.catalog.danawaName)"],
];
for (const [file, needle] of wiring) {
  n++; const src = fs.readFileSync(path.join(__dirname, "..", file), "utf8");
  if (!src.includes(needle)) { fails++; console.error("FAIL 배선 누락 " + file + " :: " + needle); }
}
for (const pg of ["index.html", "catalog/index.html", "me/index.html", "taste.html", "local/index.html"]) {
  n++; const src = fs.readFileSync(path.join(__dirname, "..", pg), "utf8");
  if (!src.includes("assets/product-name.js")) { fails++; console.error("FAIL product-name.js script 누락 " + pg); }
}

console.log("product_name: " + (n - fails) + "/" + n + " 통과");
if (fails) process.exit(1);
