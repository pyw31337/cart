// tests/hub.js — 2026-12-11 통합 이후: 한 사이트(5메뉴) · 정본 리다이렉트 · 개인 조회 게이트
//
// · 미들웨어(functions/_middleware.js)를 실제로 불러 next() 를 스텁으로 세워 라우팅을 확인한다.
// · Access/lets-account 검증은 서명·네트워크라 흉내낼 수 없으므로 이 테스트에서만 통과/거부 스텁을 쓴다.
//   (라우팅·CORS·응답 헤더 코드는 그대로 실행된다.)
const fs = require('fs');
const os = require('os');
const path = require('path');

const ROOT = path.join(__dirname, '..');
const TMP = fs.mkdtempSync(path.join(os.tmpdir(), 'cart-unified-'));

function copyTree(src, dst) {
  fs.mkdirSync(dst, { recursive: true });
  for (const ent of fs.readdirSync(src, { withFileTypes: true })) {
    const s = path.join(src, ent.name);
    const d = path.join(dst, ent.name);
    if (ent.isDirectory()) copyTree(s, d);
    else if (ent.name.endsWith('.mjs')) {
      fs.writeFileSync(d, fs.readFileSync(s));
    } else if (ent.name.endsWith('.js')) {
      const code = fs.readFileSync(s, 'utf8').replace(/(from\s+['"])(\.[^'"]+)\.js(['"])/g, '$1$2.mjs$3');
      fs.writeFileSync(d.replace(/\.js$/, '.mjs'), code);
    }
  }
}
copyTree(path.join(ROOT, 'functions'), path.join(TMP, 'functions'));

let fail = 0;
const ok = (cond, msg) => { if (!cond) { fail++; console.log('FAIL', msg); } else console.log('ok  ', msg); };
const read = (p) => fs.readFileSync(path.join(ROOT, p), 'utf8');

const pages = {
  home: read('index.html'),
  catalog: read('catalog/index.html'),
  hotdeal: read('hotdeal/index.html'),
  used: read('used/index.html'),
  me: read('me/index.html'),
};
const cartjs = read('assets/cart.js');
const cartcss = read('assets/cart.css');
const mw = read('functions/_middleware.js');
const idx = read('functions/index.js');
const gateway = read('functions/tracker/api/me/[[path]].js');
const auth = read('functions/_lib/auth.js');

/* ---------------------------------------------------------------- 1. 5메뉴 한 사이트 */
const MENUS = ['home', 'catalog', 'hotdeal', 'used', 'me'];
for (const [name, html] of Object.entries(pages)) {
  ok(new RegExp(`data-page="${name}"`).test(html), `${name} 페이지 표식`);
  ok(/class="appbar"/.test(html) && /class="tabbar"/.test(html), `${name}: 상단 앱바 + 하단 탭바`);
  const navs = [...html.matchAll(/data-nav="([a-z]+)"/g)].map((m) => m[1]);
  ok(MENUS.every((v) => navs.includes(v)), `${name}: 5개 메뉴 모두 있음`);
  ok((html.match(/class="tb"/g) || []).length === 5, `${name}: 하단 메뉴 정확히 5개`);
  ok(html.includes('lets-auth.js?v=20261220a'), `${name}: SDK v20261220a`);
  ok(html.includes('assets/cart.css'), `${name}: 공통 셸 CSS`);
  ok(html.includes('lds-info.js') && html.includes('lds-info.css'), `${name}: LDS ⓘ 부품`);
  ok(!/<select[\s>]/i.test(html), `${name}: OS 기본 select 없음`);
  ok(!/onclick=/i.test(html), `${name}: 인라인 핸들러 없음`);
}
ok(!/data-theme="dark"/.test(cartcss) && /data-lets-theme="dark"/.test(cartcss), '다크 선택자는 data-lets-theme 만');
ok(!/data-theme="dark"/.test(read('assets/lc.css')), 'lc.css 다크 선택자 전환');
ok(!/FAB|플로팅/.test(cartjs) || !/createElement\(['"]button['"]\)[\s\S]{0,40}fab/i.test(cartjs), '플로팅 버튼 없음');

/* ---------------------------------------------------------------- 2. 1·2차 카테고리 계층 */
ok(/C\.L1 = \[/.test(cartjs), '대분류 표 정의');
ok((cartjs.match(/\{ code: "/g) || []).length >= 7, '대분류 7개 이상');
ok(/C\.l1Of = function/.test(cartjs), '소분류 → 대분류 매핑 함수');
ok(/chiprow-scroll/.test(read('catalog/index.html')) && /paintL2/.test(read('assets/catalog-page.js')), '2차 소분류는 한 줄 가로 스크롤');
ok(/60개|55개|품목군/.test(pages.catalog), '카탈로그가 품목군을 설명');

/* ---------------------------------------------------------------- 3. 개인 데이터 경계 */
ok(/requireUser\(request, env\)/.test(auth) && /lets-account\.pages\.dev/.test(auth), 'auth: lets-account 토큰 검증');
ok(/CART_OWNER_EMAILS/.test(auth) && /pyw31337@gmail\.com/.test(auth), 'auth: 허용 계정 목록');
for (const f of ['summary', 'watch', 'rebuy', 'orders']) {
  ok(/requireUser/.test(read(`functions/api/private/${f}.js`)), `${f} 핸들러가 requireUser 사용`);
}
ok(/Access-Control-Allow-Origin/.test(read('functions/_lib/auth.js')), 'CORS 허용 origin');
ok(/OPTIONS/.test(gateway) && /204/.test(gateway), '게이트웨이 preflight 204');
ok(!/access-control-allow-origin['"]?\s*,\s*['"]\*/.test(gateway), 'CORS 와일드카드 아님');
ok(/summary[\s\S]{0,400}watch[\s\S]{0,400}rebuy[\s\S]{0,400}orders/.test(gateway), '게이트웨이 4개 조회 연결');

/* ---------------------------------------------------------------- 4. 정본 리다이렉트 */
ok(/canonicalFor/.test(mw) && /pyw31337\.github\.io\/cart\//.test(mw), '미들웨어가 정본 주소를 안다');
ok(/SITE \+ 'me\/'/.test(mw) && /SITE \+ 'catalog\/'/.test(mw), '/me·/catalog → 정본');
ok(/function onRequest\(\)/.test(idx) && /pyw31337\.github\.io\/cart\//.test(idx), '루트 함수도 정본으로');
const hubStub = read('hub/index.html');
ok(/location\.replace\("\.\.\/me\//.test(hubStub) && /canonical/.test(hubStub), '구 허브 주소는 내 것 으로');
const myStub = read('my/index.html');
ok(/location\.replace\("\.\.\/me\//.test(myStub), '구 /my 주소는 내 것 으로');

/* ---------------------------------------------------------------- 5. PWA */
const manifest = JSON.parse(read('manifest.webmanifest'));
ok(manifest.display === 'standalone', 'manifest display standalone');
ok(manifest.start_url && manifest.start_url.startsWith('./'), 'manifest start_url 상대경로(하위 배포)');
ok(manifest.scope === './', 'manifest scope 상대경로');
for (const icon of manifest.icons) {
  ok(fs.existsSync(path.join(ROOT, icon.src.replace(/^\.?\//, ''))), `아이콘 파일 ${icon.src}`);
}
ok(manifest.icons.some((i) => i.purpose === 'maskable'), 'maskable 아이콘');
ok(manifest.shortcuts.every((s) => /catalog|hotdeal|me/.test(s.url)), 'manifest 단축키가 새 메뉴');

/* ---------------------------------------------------------------- 6. 미들웨어 실행 */
(async () => {
  fs.writeFileSync(path.join(TMP, 'functions/_lib/access.mjs'), `
import { HttpError } from './http.mjs';
export async function requireAccess(request) {
  const jwt = request.headers.get('cf-access-jwt-assertion');
  if (!jwt) throw new HttpError(401, 'Cloudflare Access 인증이 필요합니다');
  return { email: 'pyw31337@gmail.com', via: 'test' };
}
`);
  const mod = await import(path.join(TMP, 'functions/_middleware.mjs'));
  const BASE = 'https://letscart.pages.dev';
  const call = async (url, headers, nextStatus) => {
    const req = new Request(BASE + url, { headers: headers || {} });
    let nextCalled = false;
    const res = await mod.onRequest({
      request: req,
      env: { ACCESS_TEAM_DOMAIN: 'test.cloudflareaccess.com', ACCESS_AUD: 'aud' },
      next: async () => { nextCalled = true; return new Response('NEXT', { status: nextStatus || 200, headers: { 'Content-Type': 'text/plain' } }); },
    });
    return { res, nextCalled, body: await res.text() };
  };
  const loc = (r) => r.res.headers.get('location') || '';

  let r = await call('/');
  ok(r.res.status === 302 && loc(r) === 'https://pyw31337.github.io/cart/', '/ → 정본 302');
  r = await call('/?src=pwa');
  ok(r.res.status === 302 && /src=pwa/.test(loc(r)), '쿼리 보존');
  r = await call('/hub/');
  ok(loc(r) === 'https://pyw31337.github.io/cart/me/', '/hub/ → 내 것');
  r = await call('/my');
  ok(loc(r) === 'https://pyw31337.github.io/cart/me/', '/my → 내 것');
  r = await call('/catalog/');
  ok(loc(r) === 'https://pyw31337.github.io/cart/catalog/', '/catalog/ → 정본 카탈로그');
  r = await call('/used/');
  ok(loc(r) === 'https://pyw31337.github.io/cart/used/', '/used/ → 정본 중고시세');
  r = await call('/hotdeal/product.html?id=x');
  ok(loc(r) === 'https://pyw31337.github.io/cart/hotdeal/product.html?id=x', '핫딜 딥링크 경로 보존');
  r = await call('/taste.html');
  ok(loc(r) === 'https://pyw31337.github.io/cart/taste.html', '취향 화면 → 정본');

  r = await call('/data/groups.json');
  ok(r.nextCalled && r.body === 'NEXT', '/data 공개 유지');
  r = await call('/media/products/00/x.webp');
  ok(r.nextCalled, '/media 공개 유지');
  r = await call('/tracker/');
  ok(r.nextCalled, '/tracker 공개 유지');
  r = await call('/tracker/api/me/summary');
  ok(r.nextCalled, '/tracker/api/me 는 Access 없이 함수로');
  r = await call('/api/link/v2/state');
  ok(r.nextCalled, 'link v2 는 미들웨어가 가로막지 않음');
  r = await call('/api/link/v2/state');
  ok(r.res.headers.get('cache-control') !== 'no-store', 'link v2 캐시 지시자 보존');

  r = await call('/api/private/summary');
  ok(!r.nextCalled && r.res.status === 401, 'private API 는 미들웨어가 검증');
  ok((r.res.headers.get('www-authenticate') || '') === 'Cloudflare-Access', 'private API WWW-Authenticate');
  r = await call('/api/private/summary', { 'cf-access-jwt-assertion': 'x' });
  ok(r.nextCalled, '인증된 private API 통과');
  ok(r.res.headers.get('x-letscart-identity-via') === 'test', '신원 경로 헤더');

  /* -------------------------------------------------------------- 7. 루트 함수 */
  const root = await import(path.join(TMP, 'functions/index.mjs'));
  const rr = await root.onRequest();
  ok(rr.status === 302 && (rr.headers.get('location') || '').includes('pyw31337.github.io/cart/'), '루트 함수 302');

  /* -------------------------------------------------------------- 8. 개인 조회 게이트 실행 */
  fs.writeFileSync(path.join(TMP, 'functions/_lib/auth.mjs'), `
import { HttpError } from './http.mjs';
export async function requireUser(request, env) {
  const auth = request.headers.get('authorization') || '';
  if (!auth) throw new HttpError(401, '로그인이 필요합니다');
  if (auth.indexOf('Bearer owner') === 0) return { email: 'pyw31337@gmail.com', via: 'lets-account' };
  if (auth.indexOf('Bearer other') === 0) throw new HttpError(403, '이 계정에는 렛츠카트 개인 데이터가 없습니다');
  throw new HttpError(401, '로그인이 만료되었습니다');
}
export function corsHeaders(request) {
  const origin = request.headers.get('Origin') || '';
  const h = new Headers({ Vary: 'Origin', 'Access-Control-Allow-Methods': 'GET, OPTIONS',
    'Access-Control-Allow-Headers': 'Authorization, Content-Type, Accept' });
  if (origin === 'https://pyw31337.github.io') h.set('Access-Control-Allow-Origin', origin);
  return h;
}
`);
  const gw = await import(path.join(TMP, 'functions/tracker/api/me/[[path]].mjs'));
  const gwCall = async (sub, opts) => {
    const o = opts || {};
    const req = new Request(`${BASE}/tracker/api/me/${sub}`, {
      method: o.method || 'GET',
      headers: o.headers || {},
    });
    const res = await gw.onRequest({ request: req, env: {}, params: { path: sub.split('/') } });
    return { res, body: await res.text() };
  };
  const ORIGIN = { Origin: 'https://pyw31337.github.io' };

  let g = await gwCall('summary', { method: 'OPTIONS', headers: ORIGIN });
  ok(g.res.status === 204 && g.res.headers.get('access-control-allow-origin') === 'https://pyw31337.github.io', 'preflight 204 + CORS');
  g = await gwCall('summary', { headers: ORIGIN });
  ok(g.res.status === 401, '토큰 없으면 401');
  ok(g.res.headers.get('access-control-allow-origin') === 'https://pyw31337.github.io', '401 에도 CORS 헤더');
  g = await gwCall('summary', { headers: { ...ORIGIN, Authorization: 'Bearer other' } });
  ok(g.res.status === 403, '허용되지 않은 계정 403');
  g = await gwCall('summary', { headers: { ...ORIGIN, Authorization: 'Bearer owner' } });
  ok(g.res.status !== 401 && g.res.status !== 403, '허용 계정은 핸들러까지 감');
  g = await gwCall('nope', { headers: { ...ORIGIN, Authorization: 'Bearer owner' } });
  ok(g.res.status === 404, '없는 조회 404');
  g = await gwCall('summary', { method: 'POST', headers: { ...ORIGIN, Authorization: 'Bearer owner' } });
  ok(g.res.status === 405, '쓰기는 405');
  // 예외는 이 기기의 알림 구독(push)뿐 — 본인 확인은 똑같이 거친다
  g = await gwCall('push', { method: 'OPTIONS', headers: ORIGIN });
  ok(/POST/.test(g.res.headers.get('access-control-allow-methods') || '') && /DELETE/.test(g.res.headers.get('access-control-allow-methods') || ''), 'push 사전 요청이 POST·DELETE 허용');
  g = await gwCall('push', { method: 'POST', headers: ORIGIN });
  ok(g.res.status === 401, 'push 등록도 로그인 없으면 401');
  g = await gwCall('push', { method: 'POST', headers: { ...ORIGIN, Authorization: 'Bearer other' } });
  ok(g.res.status === 403, 'push 등록은 다른 계정이면 403');
  g = await gwCall('constructor', { method: 'POST', headers: { ...ORIGIN, Authorization: 'Bearer owner' } });
  ok(g.res.status === 404, '객체 기본 속성 이름은 경로가 아니다');
  g = await gwCall('summary', { headers: { Origin: 'https://evil.example', Authorization: 'Bearer owner' } });
  ok(!g.res.headers.get('access-control-allow-origin'), '다른 origin 에는 CORS 미허용');
  ok(g.res.headers.get('cache-control') === 'no-store', '개인 응답 no-store');

  console.log(fail ? `\n${fail} FAILED` : '\nALL PASS (unified hub)');
  process.exit(fail ? 1 : 0);
})().catch((e) => { console.log('FAIL 실행 오류', e && e.message); process.exit(1); });
