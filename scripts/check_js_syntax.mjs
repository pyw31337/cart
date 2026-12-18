// 추적 중인 모든 JS 파일과 HTML 인라인 <script> 의 문법을 검사한다 (PR 체크용).
// 한 파일의 따옴표 하나가 사이트 전체를 '불러오는 중'에서 멈추게 한 사고(2026-12-17)를 막기 위한 것.
//   node scripts/check_js_syntax.mjs
import { execFileSync, spawnSync } from 'node:child_process';
import { readFileSync, writeFileSync, mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

const tracked = execFileSync('git', ['ls-files', '-z'], { encoding: 'utf8', maxBuffer: 64 * 1024 * 1024 })
  .split('\0').filter(Boolean).filter((f) => !f.startsWith('data/'));
const jsFiles = tracked.filter((f) => /\.(m?js|cjs)$/.test(f));
const htmlFiles = tracked.filter((f) => /\.html?$/.test(f));

const failures = [];
const tmp = mkdtempSync(join(tmpdir(), 'jscheck-'));

function check(file, label) {
  const r = spawnSync(process.execPath, ['--check', file], { encoding: 'utf8' });
  if (r.status !== 0) failures.push({ label, msg: (r.stderr || r.stdout || '').trim().split('\n').slice(0, 6).join('\n') });
}

for (const f of jsFiles) check(f, f);

// HTML 인라인 클래식 스크립트 (src 없음, JSON·module·template 제외)
let inline = 0;
for (const f of htmlFiles) {
  const html = readFileSync(f, 'utf8');
  const re = /<script\b([^>]*)>([\s\S]*?)<\/script>/gi;
  let m, n = 0;
  while ((m = re.exec(html))) {
    n++;
    const attrs = m[1], body = m[2];
    if (/\bsrc\s*=/i.test(attrs) || !body.trim()) continue;
    const type = (attrs.match(/\btype\s*=\s*["']?([^"'\s>]+)/i) || [])[1];
    if (type && !/^(text|application)\/javascript$/i.test(type)) continue;
    const tmpFile = join(tmp, `inline-${inline++}.cjs`);
    writeFileSync(tmpFile, body);
    const r = spawnSync(process.execPath, ['--check', tmpFile], { encoding: 'utf8' });
    if (r.status !== 0) failures.push({ label: `${f} (인라인 script #${n})`, msg: (r.stderr || '').trim().split('\n').slice(0, 6).join('\n') });
  }
}
rmSync(tmp, { recursive: true, force: true });

console.log(`JS 파일 ${jsFiles.length}개, HTML 인라인 스크립트 ${inline}개 검사`);
if (failures.length) {
  for (const f of failures) console.error(`\n✗ ${f.label}\n${f.msg}`);
  console.error(`\n문법 오류 ${failures.length}건`);
  process.exit(1);
}
console.log('문법 오류 없음');
