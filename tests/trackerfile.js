// tests/trackerfile.js — 옛 폴더와 저장소 중 최근에 확인한 가격 파일을 고르는지
const fs = require('fs');
const os = require('os');
const path = require('path');
const ROOT = path.join(__dirname, '..');
let fails = 0;
const ok = (c, m) => { console.log(c ? 'ok  ' : 'FAIL', m); if (!c) fails++; };
(async () => {
  const { trackerFile } = await import(path.join(ROOT, 'scripts/lib/tracker-file.mjs'));
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'cart-tracker-'));
  const w = (n, d) => { const f = path.join(dir, n); fs.writeFileSync(f, typeof d === 'string' ? d : JSON.stringify(d.map((x) => ({ liveDate: x })))); return f; };
  const repo = w('repo.json', ['2026-12-06', '2026-12-23']);
  const old = w('old.json', ['2026-12-22']);
  ok(trackerFile([repo, old]) === repo, '옮긴 뒤: 저장소 파일이 최신이면 저장소');
  ok(trackerFile([old, repo]) === repo, '순서와 무관하게 최신');
  ok(trackerFile([w('r2.json', ['2026-12-22']), w('o2.json', ['2026-12-23'])]).endsWith('o2.json'), '옮기기 전: 옛 폴더가 최신이면 옛 폴더');
  ok(trackerFile([w('r3.json', ['2026-12-23']), w('o3.json', ['2026-12-23'])]).endsWith('r3.json'), '같으면 저장소');
  ok(trackerFile([repo, path.join(dir, 'none.json')]) === repo && trackerFile([repo, w('bad.json', '{')]) === repo, '없거나 깨진 파일은 건너뜀');
  for (const f of ['scripts/eval_alerts.mjs', 'scripts/check_watch_parity.mjs', 'scripts/lib/mail-digest.mjs']) {
    ok(!fs.readFileSync(path.join(ROOT, f), 'utf8').includes('/workspace/coupang-price-tracker/data.json'), f + ' 에 옛 경로 고정 없음');
  }
  fs.rmSync(dir, { recursive: true, force: true });
  console.log(fails ? fails + ' FAILED' : 'ALL PASS');
  process.exit(fails ? 1 : 0);
})();
