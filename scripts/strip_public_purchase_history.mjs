// scripts/strip_public_purchase_history.mjs
// 공개 파일(data/catalog.json, data/limery.json)에서 개인 구매 이력 행만 제거한다.
// 집계 평균(rebuy.avg, belowAvg, purchase_count)은 남긴다.
// 사용: node scripts/strip_public_purchase_history.mjs [--check]
import fs from 'node:fs';
const FILES = ['data/catalog.json', 'data/limery.json'];
const check = process.argv.includes('--check');
let removed = 0;
function strip(node) {
  if (Array.isArray(node)) { node.forEach(strip); return; }
  if (!node || typeof node !== 'object') return;
  for (const key of ['history', 'price_history']) {
    if (Array.isArray(node[key])) {
      const before = node[key].length;
      node[key] = node[key].filter((row) => row?.source !== 'purchase');
      removed += before - node[key].length;
    }
  }
  if (Array.isArray(node.purchases) && node.purchases.length) {
    removed += node.purchases.length;
    node.purchases = [];
  }
  if ('last_purchase' in node && node.last_purchase) { removed += 1; node.last_purchase = null; }
  Object.values(node).forEach(strip);
}
for (const file of FILES) {
  if (!fs.existsSync(file)) { console.log(file + ': 없음(건너뜀)'); continue; }
  const doc = JSON.parse(fs.readFileSync(file, 'utf8'));
  const before = removed;
  strip(doc);
  console.log(file + ': 개인 구매 이력 ' + (removed - before) + '건' + (check ? ' 발견' : ' 제거'));
  if (!check && removed > before) fs.writeFileSync(file, JSON.stringify(doc));
}
if (check && removed > 0) { console.error('공개 파일에 개인 구매 이력이 남아 있습니다.'); process.exit(1); }
console.log(check ? '공개 파일 개인 구매 이력 없음' : '완료: 총 ' + removed + '건 제거');
