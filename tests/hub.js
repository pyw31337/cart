// tests/hub.js — Phase 4 개인 허브: 라우팅·보안 경계·PWA·화면 구조 테스트.
//
// · functions/_middleware.js 를 실제로 불러 `next()` 를 스텁으로 세워 라우팅을 확인한다.
// · Access 검증은 Cloudflare 서명이라 흉내낼 수 없으므로 이 테스트에서만 통과/거부 스텁을 쓴다.
//   (핸들러·미들웨어 코드는 그대로 실행된다.)
const fs = require('fs');
const os = require('os');
const path = require('path');

const ROOT = path.join(__dirname, '..');
const TMP = fs.mkdtempSync(path.join(os.tmpdir(), 'cart-hub-'));

function copyTree(src, dst) {
  fs.mkdirSync(dst, { recursive: true });
  for (const ent of fs.readdirSync(src, { withFileTypes: true })) {
    const s = path.join(src, ent.name);
    const d = path.join(dst, ent.name);
    if (ent.isDirectory()) copyTree(s, d);
    else if (ent.name.endsWith('.js')) {
      const code = fs.readFileSync(s, 'utf8').replace(/(from\s+['"])(\.[^'"]+)\.js(['"])/g, '$1$2.mjs$3');
      fs.writeFileSync(d.replace(/\.js$/, '.mjs'), code);
    }
  }
}
copyTree(path.join(ROOT, 'functions'), path.join(TMP, 'functions'));

let fail = 0;
const ok = (cond, msg) => { if (!cond) { fail++; console.log('FAIL', msg); } else console.log('ok  ', msg); };

const html = fs.readFileSync(path.join(ROOT, 'hub/index.html'), 'utf8');
const hubjs = fs.readFileSync(path.join(ROOT, 'hub/hub.js'), 'utf8');
const watchjs = fs.readFileSync(path.join(ROOT, 'hub/watch.js'), 'utf8');
const css = fs.readFileSync(path.join(ROOT, 'hub/hub.css'), 'utf8');
const sw = fs.readFileSync(path.join(ROOT, 'sw.js'), 'utf8');
const mw = fs.readFileSync(path.join(ROOT, 'functions/_middleware.js'), 'utf8');
const idx = fs.readFileSync(path.join(ROOT, 'functions/index.js'), 'utf8');

/* ---------------------------------------------------------------- 1. 5탭 구조 */
for (const v of ['today', 'watch', 'find', 'ledger', 'insight']) {
  ok(html.includes(`data-tab="${v}"`), `탭 ${v} 있음`);
  ok(html.includes(`id="view-${v}"`), `화면 ${v} 있음`);
}
ok(/<nav class="tabbar"/.test(html) && (html.match(/class="tabbar"/g) || []).length === 1, '모바일 하단 탭바 1개');
ok((watchjs.match(/\n/g) || []).length > 100, '추적 모듈 포함(Phase 2 이식)');
for (const id of ['wkGrid', 'wkSummary', 'wkFilter', 'wkAdd', 'wkPush', 'rcpList', 'rcpPick', 'rcpPreview', 'rcpConfirm']) {
  ok(html.includes(`id="${id}"`), `Phase 2/3 요소 ${id} 이식`);
}
ok(!/<select[\s>]/i.test(html), 'OS 기본 select 없음');
ok(!/(^|[^.\w])(alert|confirm|prompt)\s*\(/.test(hubjs), 'OS 기본 alert/confirm/prompt 없음');
ok(/class="info"/.test(html) && /data-tip=/.test(html), 'ⓘ 툴팁 사용');
ok(html.includes('/manifest.webmanifest'), 'manifest 링크');
ok(!/onclick=/i.test(html) && !/<style/.test(html), '인라인 핸들러·스타일 없음');

/* ---------------------------------------------------------------- 2. API 계약 */
const apiCalls = [...hubjs.matchAll(/api\("([a-z]+)"/g)].map((m) => m[1]);
const unique = [...new Set(apiCalls)];
for (const name of unique) {
  ok(fs.existsSync(path.join(ROOT, 'functions/api/private', name + '.js')), `api ${name} 핸들러 존재`);
}
ok(unique.includes('summary') && unique.includes('orders') && unique.includes('ledger') && unique.includes('rebuy') && unique.includes('watch') && unique.includes('search'), '핵심 API 호출 확인');
ok(/credentials:\s*"include"/.test(hubjs), 'API 요청에 Access 쿠키 포함');

/* ---------------------------------------------------------------- 3. PWA */
const manifest = JSON.parse(fs.readFileSync(path.join(ROOT, 'manifest.webmanifest'), 'utf8'));
ok(manifest.display === 'standalone', 'manifest display standalone');
ok(manifest.start_url && manifest.start_url.startsWith('/'), 'manifest start_url 루트');
ok(manifest.scope === '/', 'manifest scope /');
for (const icon of manifest.icons) {
  const p = path.join(ROOT, icon.src.replace(/^\//, ''));
  ok(fs.existsSync(p), `아이콘 파일 ${icon.src}`);
}
ok(manifest.icons.some((i) => i.purpose === 'maskable'), 'maskable 아이콘');
ok(/self\.addEventListener\('install'/.test(sw) && /caches\.open/.test(sw), 'SW 셸 캐시');
ok(/self\.addEventListener\('push'/.test(sw) && /notificationclick/.test(sw), 'SW 푸시 핸들러 유지');
ok(/isApi\(url\)/.test(sw) && /API_MAX_AGE = 7 \* 24 \* 3600 \* 1000/.test(sw), 'SW 개인 API 7일 캐시');
ok(/req\.method !== 'GET'/.test(sw), 'SW 는 쓰기 요청을 캐시하지 않음');
ok(/X-LC-Offline/.test(sw) && /X-LC-Offline/.test(hubjs), '오프라인 캐시 표식 공유');
ok(/navigator\.serviceWorker\.register\("\/sw\.js"/.test(hubjs), '허브에서 SW 등록');

/* ---------------------------------------------------------------- 4. 반응형 규칙 */
ok(/@media \(max-width: 359px\)/.test(css) && /320/.test(css), '320px 보정 규칙');
ok(/min-height: 44px|height: 44px/.test(css), '44px 터치 타깃 규칙');
ok(!/overflow-x:\s*scroll/.test(css) || /overflow-x: auto/.test(css), '가로 스크롤은 의도된 스크롤러에만');
ok(/position: fixed[\s\S]{0,80}\.tabbar/.test(css) || /\.tabbar \{[\s\S]{0,120}position: fixed/.test(css), '하단 탭바 고정');

/* ---------------------------------------------------------------- 5. 미들웨어 라우팅 (실행) */
(async () => {
  // Access 스텁: 헤더가 있으면 통과, 없으면 401 HttpError
  fs.writeFileSync(path.join(TMP, 'functions/_lib/access.mjs'), `
import { HttpError } from './http.mjs';
export async function requireAccess(request) {
  const jwt = request.headers.get('cf-access-jwt-assertion');
  if (!jwt) throw new HttpError(401, 'Cloudflare Access 인증이 필요합니다');
  return { email: 'test@letscart.local', via: 'test' };
}
`);
  const mod = await import(path.join(TMP, 'functions/_middleware.mjs'));
  const call = async (url, headers, nextStatus) => {
    const req = new Request(url, { headers: headers || {} });
    let nextCalled = false;
    const res = await mod.onRequest({
      request: req,
      env: { ACCESS_TEAM_DOMAIN: 'test.cloudflareaccess.com', ACCESS_AUD: 'aud' },
      next: async () => { nextCalled = true; return new Response('NEXT', { status: nextStatus || 200, headers: { 'Content-Type': 'text/plain' } }); },
    });
    return { res, nextCalled, body: await res.text() };
  };

  let r = await call('https://letscart.pages.dev/');
  ok(!r.nextCalled && r.res.status === 401, '무인증 / 는 401 (허브 접근 차단)');
  ok(/인증이 필요/.test(r.body), '무인증 / 는 안내 화면');

  r = await call('https://letscart.pages.dev/', { 'cf-access-jwt-assertion': 'x' });
  ok(r.nextCalled && r.res.status === 200, '인증된 / 는 통과');
  ok(r.res.headers.get('cache-control') === 'no-store', '허브 응답 no-store');
  ok(r.res.headers.get('x-letscart-identity-via') === 'test', '신원 경로 헤더');

  r = await call('https://letscart.pages.dev/api/private/summary');
  ok(!r.nextCalled && r.res.status === 401, '무인증 /api/private 401');
  ok((r.res.headers.get('www-authenticate') || '') === 'Cloudflare-Access', 'private API WWW-Authenticate');

  r = await call('https://letscart.pages.dev/my');
  ok(r.res.status === 301 && r.res.headers.get('location') === '/', '/my → / 301');
  r = await call('https://letscart.pages.dev/my/?x=1');
  ok(r.res.status === 301 && r.res.headers.get('location') === '/?x=1', '/my/?x=1 → /?x=1 301');
  r = await call('https://letscart.pages.dev/my/index.html');
  ok(r.res.status === 301, '/my/* 301');
  r = await call('https://letscart.pages.dev/catalog');
  ok(r.res.status === 302 && /pyw31337\.github\.io\/cart\//.test(r.res.headers.get('location') || ''), '/catalog → 공개 카탈로그 302');
  r = await call('https://letscart.pages.dev/assets/lc.css');
  ok(r.nextCalled && r.body === 'NEXT', '공개 자산은 그대로');
  r = await call('https://letscart.pages.dev/api/link/v2/state');
  ok(r.nextCalled, 'link v2 는 미들웨어가 가로막지 않음');
  ok(r.res.headers.get('cache-control') !== 'no-store', 'link v2 캐시 지시자 보존');
  r = await call('https://letscart.pages.dev/thumbs/t/x.webp', {}, 201);
  ok(r.nextCalled && r.res.status === 201, '/thumbs PUT 경로 통과(자체 인증)');

  /* -------------------------------------------------------------- 6. 허브 함수 */
  ok(/requireAccess\(request, env\)/.test(idx), '허브 함수가 Access 를 한 번 더 검증');
  ok(/\/hub\/index\.html/.test(idx) && /env\.ASSETS\.fetch/.test(idx), '허브 함수가 정적 자산을 그대로 사용');

  const hub = await import(path.join(TMP, 'functions/index.mjs'));
  let assetsCalled = '';
  const res = await hub.onRequestGet({
    request: new Request('https://letscart.pages.dev/', { headers: { 'cf-access-jwt-assertion': 'x' } }),
    env: { ASSETS: { fetch: async (u) => { assetsCalled = String(u); return new Response(html, { headers: { 'Content-Type': 'text/html' } }); } }, ACCESS_TEAM_DOMAIN: 'test.cloudflareaccess.com', ACCESS_AUD: 'aud' },
    next: async () => new Response('', { status: 404 }),
  });
  ok(res.status === 200 && /\/hub\/index\.html$/.test(assetsCalled), '허브 함수는 /hub/index.html 을 응답');
  ok(res.headers.get('x-letscart-hub') === '1' && res.headers.get('cache-control') === 'no-store', '허브 응답 헤더');

  const denied = await hub.onRequestGet({
    request: new Request('https://letscart.pages.dev/'),
    env: { ASSETS: { fetch: async () => new Response('x') }, ACCESS_TEAM_DOMAIN: 'test.cloudflareaccess.com', ACCESS_AUD: 'aud' },
    next: async () => new Response('', { status: 404 }),
  });
  ok(denied.status === 401, '허브 함수도 무인증 401');

  console.log(fail ? `\n${fail} FAILED` : '\nALL PASS (hub)');
  process.exit(fail ? 1 : 0);
})().catch((e) => { console.log('FAIL 실행 오류', e && e.message); process.exit(1); });
