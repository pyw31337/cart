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
