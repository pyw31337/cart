// tests/publicdata.js — 공개 파일에 개인 구매 이력(구매일·결제가)이 없는지 (2026-12-22)
//   ① 저장소의 공개 파일 8종  ② 일부러 섞어 넣으면 잡아내고 지우는지
const fs = require('fs');
const os = require('os');
const path = require('path');
const { spawnSync } = require('child_process');
const ROOT = path.join(__dirname, '..');
let fails = 0;
const ok = (c, m) => { console.log(c ? 'ok  ' : 'FAIL', m); if (!c) fails++; };

(async () => {
  const mod = await import(path.join(ROOT, 'scripts/strip_public_purchase_history.mjs'));
  const cli = spawnSync('node', ['scripts/strip_public_purchase_history.mjs', '--check'], { cwd: ROOT, encoding: 'utf8' });
  ok(cli.status === 0, '공개 파일에 구매 이력 없음 ' + (cli.status ? cli.stdout.slice(-300) : ''));

  ok(mod.isPublicObservation('2026-11-20', 'danawa') && !mod.isPublicObservation('2026-11-20', 'coupang'), '시세는 공개, 마켓 구매 행은 비공개');
  ok(!mod.isPublicObservation('2026-11-29', 'tracker') && mod.isPublicObservation('2026-11-30', 'tracker'), '추적 가격은 자동 확인을 시작한 11-30 부터만 공개');

  const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'cart-public-'));
  for (const f of mod.FILES) {
    fs.mkdirSync(path.join(tmp, path.dirname(f)), { recursive: true });
    fs.copyFileSync(path.join(ROOT, f), path.join(tmp, f));
  }
  const cat = path.join(tmp, 'data/catalog.json');
  const doc = JSON.parse(fs.readFileSync(cat, 'utf8'));
  const leak = { date: '2025-03-03', price: 12345, source: 'coupang' };
  doc.products[0].history = [...(doc.products[0].history || []), leak];
  fs.writeFileSync(cat, JSON.stringify(doc));
  const count = (r) => (typeof r === 'number' ? r : r && (r.removed ?? r.total));
  const quiet = () => {};
  ok(count(mod.run({ root: tmp, check: true, log: quiet })) > 0, '섞인 구매 행을 검사에서 잡아낸다');
  mod.run({ root: tmp, check: false, log: quiet });
  ok(!fs.readFileSync(cat, 'utf8').includes('"date":"2025-03-03","price":12345'), '정리하면 그 행이 사라진다');
  ok(count(mod.run({ root: tmp, check: true, log: quiet })) === 0, '정리한 뒤에는 0건');
  fs.rmSync(tmp, { recursive: true, force: true });
  console.log(fails ? `${fails} FAILED` : 'ALL PASS');
  process.exit(fails ? 1 : 0);
})();
