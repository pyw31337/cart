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

  // 관리 상태 생성기(scripts/admin_status.py + admin/service.json)가 매 6시간 다시 쓰는 KPI·링크 키는
  // 공개 allowlist·개인 키 패턴을 통과해야 한다. 여기서 걸리면 생성 직후 public-history 가 파일을 벗겨
  // Unit tests 가 실패하는 왕복이 반복된다(2026-12-28 tracker·personal 키).
  const svc = JSON.parse(fs.readFileSync(path.join(ROOT, 'admin/service.json'), 'utf8'));
  const keyAllowed = (k, file) => !mod.isPersonalKey(k, file) && (mod.ALLOWLIST.has(k) || mod.isDynamicKey(k));
  const badKpiKeys = (svc.datasets || []).map((d) => d.id)
    .filter((id) => !keyAllowed(id, 'data/admin/history.json'));
  ok(badKpiKeys.length === 0, '관리 상태 KPI(데이터셋 id)가 공개 검사에 걸리지 않음 ' + badKpiKeys.join(','));
  const badLinkKeys = Object.keys(svc.links || {})
    .filter((k) => !keyAllowed(k, 'data/admin/status.json'));
  ok(badLinkKeys.length === 0, '관리 상태 링크 키가 공개 검사에 걸리지 않음 ' + badLinkKeys.join(','));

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

  // 한글 파일명도 core.quotePath 설정과 무관하게 검사해야 한다(번개장터 harvest 56개가 검사에서 빠지던 문제).
  {
    const repo = fs.mkdtempSync(path.join(os.tmpdir(), 'cart-public-ko-'));
    const rel = 'data/hotdeals/harvest/bunjang-테스트-20261208-0000.json';
    fs.mkdirSync(path.join(repo, 'data/hotdeals/harvest'), { recursive: true });
    const git = (...a) => spawnSync('git', ['-c', 'user.name=t', '-c', 'user.email=t@t', ...a], { cwd: repo, encoding: 'utf8' });
    git('init', '-q');
    fs.writeFileSync(path.join(repo, rel), JSON.stringify({ source: 'bunjang', listings: [{ id: '1', ad: false, purchases: 3 }] }));
    git('add', '-A');
    const chk = mod.run({ root: repo, check: true, log: quiet });
    ok(chk.violations.some((v) => v.includes('bunjang-테스트') && v.includes('personal key purchases')), '한글 파일명의 공개 파일도 개인 키를 잡아낸다 ' + chk.violations.join(' | '));
    fs.writeFileSync(path.join(repo, rel), JSON.stringify({ source: 'bunjang', listings: [{ id: '1', ad: false }] }));
    const chk2 = mod.run({ root: repo, check: true, log: quiet });
    ok(chk2.violations.length === 0, '번개장터 매물 광고 표시(ad, 불리언)는 공개 허용 ' + chk2.violations.join(' | '));
    fs.rmSync(repo, { recursive: true, force: true });
  }
  console.log(fails ? `${fails} FAILED` : 'ALL PASS');
  process.exit(fails ? 1 : 0);
})();
