/* 상품 카드 마크업 회귀: 썸네일 속성 깨짐(트래커)·가격 추이 날짜 표기(카탈로그) */
'use strict';
const fs = require('fs');
const path = require('path');
const vm = require('vm');
const read = (f) => fs.readFileSync(path.join(__dirname, '..', f), 'utf8');
let fail = 0;
const ok = (c, m) => { if (!c) { fail++; console.error('FAIL ' + m); } else console.log('ok ' + m); };

const app = read('tracker/app.js');
ok(!/onerror=/.test(app), '트래커 카드에 인라인 onerror 없음');
ok(/addEventListener\('error'/.test(app) && /\}, true\);/.test(app), '썸네일 오류는 캡처 단계 리스너로 처리');

const page = read('assets/catalog-page.js');
const src = page.slice(page.indexOf('  function shortDay('), page.indexOf('  function tile('));
const C = { num: (n) => String(n), won: (n) => n + '원' };
const trend = vm.runInNewContext('(function(C, esc){' + src + '; return buildPriceTrend; })')(C, String);
const down = trend({ points: [['2026-12-01', 1000], ['2026-12-20', 900]] });
ok(down.includes('12월 1일 → 12월 20일 -100원 (-10.0%)') && down.includes('is-down'), '하락: 비교한 두 날짜 표기');
ok(!page.includes('전일 대비'), '"전일 대비" 단정 표기 없음');
ok(trend({ points: [['2026-12-01', 1000]] }) === '', '관측 1건이면 추이 없음');
ok(trend({ points: [['2026-12-01', 900], ['2026-12-02', 900]] }).includes('pr-spark'), '변동 없으면 꺾은선');
if (fail) process.exit(1);
