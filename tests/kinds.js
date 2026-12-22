// tests/kinds.js — 동종 비교의 품종 판정(scripts/lib/product_kind.py)과 실제 매칭 결과 (2026-12-22)
const fs = require('fs');
const path = require('path');
const { execFileSync } = require('child_process');
const ROOT = path.join(__dirname, '..');
let fails = 0, n = 0;
const ok = (c, m) => { n++; if (!c) { fails++; console.log('FAIL', m); } };

function kinds(names) {
  const py = 'import sys,json; sys.path.insert(0,"scripts/lib"); from product_kind import kind_of; print(json.dumps([kind_of(x) for x in json.load(sys.stdin)]))';
  return JSON.parse(execFileSync('python3', ['-c', py], { cwd: ROOT, input: JSON.stringify(names), encoding: 'utf8' }));
}

// 짝이 되면 안 되는 것 — 앞의 다섯은 예전 화면에 실제로 붙어 있던 유형이다
const DIFFERENT = [
  ['삼립 숙식빵 420g', '켈로그 콘푸로스트 600g'],
  ['호주산 소고기 불고기 1kg', '하림 닭가슴살 1kg'],
  ['당도선별 샤인머스캣 2kg', '영주 홍로 사과 4kg'],
  ['이나바 챠오 츄르 14g 20개', '로얄캐닌 고양이 사료 2kg'],
  ['백설 소갈비 양념 500g', '비비고 사골곰탕 500g'],
  ['신라면 120g 5개', '신라면 컵 65g 6개'],
  ['국내산 양파 1.2kg', '국내산 감자 1kg'],
  ['서울우유 1L', '매일 두유 1L'],
];
const SAME = [
  ['삼립 숙식빵 420g', '뚜레쥬르 우유식빵 400g'],
  ['당도선별 제주 감귤 2.5kg', '노지감귤 로얄과 5kg'],
  ['농심 신라면 120g', '오뚜기 진라면 순한맛 120g 5개'],
  ['햇반 백미밥 210g 12개', 'CJ 햇반 백미 200g 30개'],
];
const NONE = ['극세사 침대패드 1개', '달팽이 마스크팩 10매'];
const flat = [...DIFFERENT.flat(), ...SAME.flat(), ...NONE];
const got = kinds(flat);
const k = (s) => got[flat.indexOf(s)];
DIFFERENT.forEach(([a, b]) => ok(k(a) !== k(b) || k(a) === null, `다른 품종: ${a}(${k(a)}) ↔ ${b}(${k(b)})`));
SAME.forEach(([a, b]) => ok(k(a) && k(a) === k(b), `같은 품종: ${a}(${k(a)}) ↔ ${b}(${k(b)})`));
ok(!['대패삼겹살', '삼겹살'].includes(k(NONE[0])) && !/버섯/.test(k(NONE[1]) || ''), '이름 일부만 겹치는 상품을 식품으로 보지 않음');

// 실제 결과 파일의 모든 짝이 같은 품종인가
const renewal = JSON.parse(fs.readFileSync(path.join(ROOT, 'data/renewal.json'), 'utf8'));
const pairs = renewal.products.flatMap((e) => (e.rivals || []).map((r) => [e.name, r.name, e, r]));
const all = kinds(pairs.flatMap((p) => [p[0], p[1]]));
const bad = pairs.filter((p, i) => !all[2 * i] || all[2 * i] !== all[2 * i + 1]);
ok(pairs.length > 0 && bad.length === 0, `모든 동종 비교 ${pairs.length}쌍이 같은 품종 (어긋남 ${bad.length}: ${bad.slice(0, 3).map((p) => p[0] + ' ↔ ' + p[1]).join(' / ')})`);
ok(pairs.every(([, , e, r]) => !e.unitsPerBuy || r.price / r.unitPrice * (/^100/.test(e.unitLabel) ? 100 : 1) <= 5.05 * e.unitsPerBuy), '평소 사는 양의 5배가 넘는 대용량은 비교하지 않음');

console.log(fails ? `${fails} FAILED` : `ALL PASS (${n} checks)`);
process.exit(fails ? 1 : 0);
