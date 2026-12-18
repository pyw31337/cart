// 표준 상품 분류(assets/taxonomy.js) 회귀 테스트: node tests/taxonomy.js
const T = require("../assets/taxonomy.js");
let fail = 0;
const ok = (c, m) => { if (!c) { fail++; console.error("FAIL", m); } else console.log("ok  ", m); };
const is = (name, slug, want) => ok(T.classify({ name, groupSlug: slug }) === want, `${name} (${slug}) → ${want} (실제 ${T.classify({ name, groupSlug: slug })})`);

// 생수는 식품이 아니라 음료
is("동원F&B 동원샘물 무라벨 2L [6개]", "water", "drink.water");
is("농심 백산수 무라벨 2L [24개]", "water", "drink.water");
// 대분류는 품목군을 믿고, 이름은 소분류만 가른다
is("LG전자 디오스 오브제컬렉션 김치톡톡 Z330MEEF11", "kimchi-fridge", "appliance.fridge");
is("비트 실내건조 캡슐세제 28개입", "detergent", "living.laundry");
is("종가 행복이온 전라도 포기김치 10kg", "kimchi", "food.side");
// 섞여 들어오는 품목군은 이름으로 대분류까지
is("나이키 레볼루션 8 남성 러닝화", "sports", "fashion.shoes");
is("삼성전자 990 PRO M.2 NVMe [2TB]", "digital", "digital.pc");
is("닥스 남성 반지갑", "fashion", "fashion.bags");
is("로얄캐닌 독 미니 인도어 어덜트 8.7kg", "hobby", "pet.food");
is("모나미 FX 153 1.0mm [12개]", "hobby", "office.stationery");
is("델코 AGM LN3 [폐배터리 반납]", "auto", "auto.car");
// 오분류 회귀(오리지널≠오리고기, 소스·잼·피자·음료·타 대분류 혼입 등)
is("동원F&B 리챔 오리지널 340g [3개]", "canned", "food.canned");
is("오리온 초코파이 468g", "meat", "food.snack");
is("매일유업 매일우유 오리지널 3.4% (멸균) 200ml", "dairy", "food.dairy");
is("오뚜기 페페로니 디럭스 치즈 크러스트 피자 510g", "frozen-meal", "food.frozen");
is("동원F&B 덴마크 모짜렐라 피자치즈 2.5kg", "dairy", "food.dairy");
is("청정원 토마토 파스타소스 600g", "noodle", "food.sauce");
is("오뚜기 딸기쨈 500g", "fruit", "food.sauce");
is("백설 포도씨유 900ml", "fruit", "food.sauce");
is("동원F&B 고추 참치 150g", "canned", "food.canned");
is("농심 육개장 사발면 86g x 18개 + 김치 사발면", "kimchi", "food.noodle");
is("CJ제일제당 햇반 발아현미밥 210g", "rice", "food.instant");
is("웅진식품 더 빅토리아 플레인 + 청포도 500ml", "fruit", "drink.juice");
is("SK엔무브 지크 X8 5W30 4L", "sauce", "auto.car");
is("폴햄 남성 컴포트 기모 스트레이트핏 데님", "canned", "fashion.clothes");
is("풀리 그린 토마토 클레이 팩 클렌저 120ml", "fruit", "beauty.skin");
is("하기스 2025 매직컴포트 팬티형 3단계", "wet-wipes", "baby.care");
is("마이크론 Crucial P310 M.2 NVMe [1TB]", "digital", "digital.pc");
is("갤럭시 GALAX 지포스 RTX 5070 Ti", "digital", "digital.pc");
is("크로스오버 27QD166CM QHD iPS", "digital", "digital.pc");
is("순수한면 제로 중형 16개 [4팩]", "soda", "living.hygiene");
is("랑방 에끌라 드 아르페쥬 EDP [30ml]", "beauty", "beauty.makeup");
is("노비타 BD-N330T [설치비 별도]", "oral", "living.bath");
is("탐사 고양이 두부모래 7L×6", "pet", "pet.supplies");
// 모든 규칙·기본값이 실제 존재하는 소분류를 가리켜야 한다
const valid = new Set();
T.CATS.forEach((c) => c.subs.forEach((s) => valid.add(c.code + "." + s[0])));
ok(T.RULES.every((r) => valid.has(r[0])), "모든 규칙이 존재하는 소분류를 가리킴");
ok(Object.values(T.BY_GROUP).every((p) => valid.has(p)), "품목군 기본값이 존재하는 소분류를 가리킴");
// 실제 데이터 56개 품목군이 전부 매핑돼 있는지
const g = require("../data/groups.json");
ok(g.groups.every((x) => T.BY_GROUP[x.slug]), "data/groups.json 의 모든 품목군에 기본 소분류가 있음");
if (fail) { console.error(fail + " FAILED"); process.exit(1); }
console.log("TAXONOMY ALL PASS");
