// tests/renewal.js — 공개 산출물 개인정보 제거 검증
// 반복구매·개인평균·다음구매일 등 개인 필드는 공개 파일에 없고 인증 API 전용이다.
const fs = require('fs');
const path = require('path');
const ROOT = path.join(__dirname, '..');
const json = (f) => JSON.parse(fs.readFileSync(path.join(ROOT, f), 'utf8'));
let n = 0, fails = 0;
function ok(cond, msg) { n++; if (!cond) { fails++; console.log('  FAIL ' + msg); } }
const catalog = json('data/catalog.json');
const renewal = json('data/renewal.json');
const alerts = json('data/renewal_alerts.json');
const groups = json('data/groups.json');
const trending = json('data/trending.json');
const details = json('data/trending_details.json').items || {};
const series = json('data/trending_series.json').series || {};
const products = catalog.products || [];
ok(products.length >= 440, 'catalog 상품 수 440 이상');
ok(products.every((p) => !p.rebuy && !p.tracker), 'catalog에 rebuy/tracker 개인 집계 없음');
ok(Array.isArray(renewal.products) && renewal.products.length === 0, 'renewal 공개 반복구매 목록 비어 있음');
ok(renewal.visibility === 'private-api', 'renewal은 인증 API 전용 표시');
ok(Array.isArray(alerts.alerts) && alerts.alerts.length === 0, 'renewal_alerts 공개 목록 비어 있음');
ok(Array.isArray(groups.groups) && groups.groups.length > 0, 'groups 존재');
ok(trending && typeof trending === 'object', 'trending 존재');
ok(details && typeof details === 'object', 'trending_details 존재');
ok(series && typeof series === 'object', 'trending_series 존재');
console.log('renewal: ' + (n - fails) + '/' + n + ' 통과');
if (fails) process.exit(1);
