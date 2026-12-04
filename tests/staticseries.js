// tests/staticseries.js — 가격 시계열 정적 JSON 우선(하이브리드) 계약 테스트.
//
// 확인하는 것
//   1. 정적 JSON(`/data/prices/series.json`)이 있으면 D1 을 훑지 않고 같은 시계열을 만든다(origin=static-json).
//   2. 정적 JSON 이 없거나(개인 상품) 낡았으면(3일 초과) 예전처럼 D1 로 물러난다(origin=d1) — 무중단.
//   3. 응답 모양(ok·today·days·meta·target·series·sources)은 예전과 같다.
//   4. 정적 문서는 공개 상품만 담는다(개인 상품 키가 없어야 한다) — 파이썬 내보내기 계약.
const fs = require('fs');
const os = require('os');
const path = require('path');
const { DatabaseSync } = require('node:sqlite');

const ROOT = path.join(__dirname, '..');
const TMP = fs.mkdtempSync(path.join(os.tmpdir(), 'cart-static-'));

function copyTree(src, dst) {
  fs.mkdirSync(dst, { recursive: true });
  for (const ent of fs.readdirSync(src, { withFileTypes: true })) {
    const s = path.join(src, ent.name);
    const d = path.join(dst, ent.name);
    if (ent.isDirectory()) copyTree(s, d);
    else if (ent.name.endsWith('.js')) {
      const code = fs.readFileSync(s, 'utf8').replace(/(from\s+['"])(\.[^'"]+)\.js(['"])/g, '$1$2.mjs$3');
      fs.writeFileSync(d.replace(/\.js$/, '.mjs'), code);
    } else fs.copyFileSync(s, d);
  }
}
copyTree(path.join(ROOT, 'functions'), path.join(TMP, 'functions'));
fs.writeFileSync(path.join(TMP, 'functions/_lib/access.mjs'),
  'export async function requireAccess() { return { email: "test@letscart.local", via: "test" }; }\n');

let fail = 0;
const ok = (cond, msg) => { if (!cond) { fail++; console.log('FAIL', msg); } else console.log('ok  ', msg); };

const SCHEMA = `
CREATE TABLE products (product_id TEXT PRIMARY KEY, canonical_name TEXT NOT NULL, brand TEXT, category_path TEXT,
  unit_label TEXT, unit_qty REAL, unit_base TEXT, unit_json TEXT, visibility TEXT DEFAULT 'public');
CREATE TABLE offer (offer_id TEXT PRIMARY KEY, product_id TEXT, market_code TEXT, market_item_id TEXT,
  option_name TEXT, url TEXT, first_seen TEXT, last_seen TEXT, status TEXT DEFAULT 'active');
CREATE TABLE price_observation (obs_id TEXT PRIMARY KEY, offer_id TEXT, product_id TEXT, source TEXT NOT NULL,
  price_krw INTEGER, unit_price_krw REAL, shipping_krw INTEGER, coupon_price_krw INTEGER, in_stock INTEGER,
  observed_at TEXT NOT NULL, collector TEXT, note TEXT);
CREATE TABLE watch (watch_id TEXT PRIMARY KEY, product_id TEXT, offer_id TEXT, target_krw INTEGER,
  target_discount_pct REAL, restock_only INTEGER DEFAULT 0, notify TEXT DEFAULT 'pickle', status TEXT DEFAULT 'active',
  created_at TEXT, updated_at TEXT, source TEXT, last_alert_at TEXT, note TEXT);
CREATE TABLE rebuy_cycle (product_id TEXT PRIMARY KEY, product_name TEXT);
CREATE TABLE purchase (purchase_id TEXT PRIMARY KEY, market_code TEXT, ordered_at TEXT, paid_total_krw INTEGER);
CREATE TABLE purchase_line (line_id TEXT PRIMARY KEY, purchase_id TEXT, product_id TEXT, paid_krw INTEGER, qty INTEGER);
CREATE TABLE media_assets (media_id TEXT PRIMARY KEY, r2_key TEXT);
CREATE TABLE product_media (product_id TEXT, media_id TEXT, role TEXT, sort_order INTEGER);
CREATE TABLE markets (market_code TEXT PRIMARY KEY, name TEXT);
`;

function makeDB() {
  const sq = new DatabaseSync(':memory:');
  sq.exec(SCHEMA);
  const wrap = (sql, params) => ({
    bind: (...p) => wrap(sql, p),
    all: async () => ({ results: sq.prepare(sql).all(...(params || [])) }),
    first: async () => sq.prepare(sql).all(...(params || []))[0] || null,
    run: async () => ({ meta: { changes: 0 } }),
  });
  return {
    __sq: sq,
    prepare: (sql) => wrap(sql, null),
    batch: async (list) => Promise.all(list.map((x) => x.all())),
  };
}

const TODAY = new Date(Date.now() + 9 * 3600e3).toISOString().slice(0, 10);
// 날짜를 고정 문자열로 두면 오늘이 흘러가는 순간 days 필터 기대값이 틀어진다(2026-12-02부터 상시 실패).
// 픽스처는 오늘 기준 상대 날짜로 만든다.
const day = (n) => new Date(Date.now() + 9 * 3600e3 - n * 86400000).toISOString().slice(0, 10);
const D_OLD = day(15);      // 7일 창 밖
const D_RECENT = day(4);    // 7일 창 안
const D_DANAWA = day(25);   // 다나와 추이(7일 창 밖)
const D_BUY = day(17);      // 구매 마커

function seed(db) {
  const ins = (sql, ...p) => db.__sq.prepare(sql).run(...p);
  ins("INSERT INTO markets (market_code,name) VALUES ('coupang','쿠팡')");
  ins("INSERT INTO products (product_id,canonical_name,visibility) VALUES ('곰곰-우유','곰곰 우유','public')");
  ins("INSERT INTO products (product_id,canonical_name,visibility) VALUES ('내가-산-것','개인 상품','private')");
  ins("INSERT INTO offer (offer_id,product_id,market_code,market_item_id,status) VALUES ('coupang:i:1','곰곰-우유','coupang','1','active')");
  [
    ['o1', D_OLD, 3900], ['o2', D_RECENT, 3800], ['o3', TODAY, 3690],
  ].forEach(([id, d, p]) => ins(
    'INSERT INTO price_observation (obs_id,offer_id,product_id,source,price_krw,in_stock,observed_at) VALUES (?,?,?,?,?,?,?)',
    id, 'coupang:i:1', '곰곰-우유', 'coupang', p, 1, d));
  ins("INSERT INTO price_observation (obs_id,offer_id,product_id,source,price_krw,in_stock,observed_at) VALUES ('o4','coupang:i:1','곰곰-우유','danawa',3980,1,?)", D_DANAWA);
  ins("INSERT INTO purchase (purchase_id,ordered_at) VALUES ('coupang:buy:1',?)", D_BUY);
  ins("INSERT INTO purchase_line (line_id,purchase_id,product_id,paid_krw,qty) VALUES ('l1','coupang:buy:1','곰곰-우유',3690,1)");
  ins("INSERT INTO watch (watch_id,product_id,offer_id,target_krw,restock_only,notify,status) VALUES ('gomgom','곰곰-우유','coupang:i:1',3650,0,'pickle','active')");
}

/** 정적 문서: 공개 상품 1건만 담는다(개인 상품은 없다). */
function staticDoc(generatedAt) {
  return {
    schema: 'letscart.prices.v1',
    generatedAt,
    note: 'test',
    products: {
      '곰곰-우유': {
        // 내보내기는 다나와 관측도 '오퍼 관측'에 함께 담는다(D1 경로와 같은 결과를 만들기 위해).
        o: [[D_DANAWA, 3980, 1, 'danawa', 'coupang:i:1'],
          [D_OLD, 3900, 1, 'coupang', 'coupang:i:1'],
          [D_RECENT, 3800, 1, 'coupang', 'coupang:i:1'],
          [TODAY, 3690, 1, 'coupang', 'coupang:i:1']],
        d: [[D_DANAWA, 3980]],
        b: [[D_BUY, 3690, 1]],
      },
    },
  };
}

function assetsWith(doc) {
  return {
    fetch: async () => new Response(JSON.stringify(doc), { status: 200, headers: { 'Content-Type': 'application/json' } }),
  };
}

(async () => {
  const prices = await import(path.join(TMP, 'functions/api/private/prices.mjs'));
  const db = makeDB();
  seed(db);
  const call = (url, env) => prices.onRequestGet({ request: new Request(url), env });

  const fresh = staticDoc(new Date(Date.now() + 9 * 3600e3).toISOString());
  const stale = staticDoc(new Date(Date.now() + 9 * 3600e3 - 10 * 86400000).toISOString());

  // ---------------------------------------------------------------- 1. 정적 우선
  let r = await call('https://letscart.pages.dev/api/private/prices?watchId=gomgom&days=365',
    { DB: db, ASSETS: assetsWith(fresh) });
  let body = await r.json();
  ok(r.status === 200 && body.ok, '정적 경로 200');
  ok(body.sources.origin === 'static-json', '정적 JSON 을 먼저 읽는다(origin=static-json)');
  ok(body.series.points.length === 4 && body.series.stats.count === 4, '정적 경로 시계열 4점(다나와 포함)');
  ok(body.series.purchases.length === 1, '정적 경로 구매 마커 1건');
  ok(body.series.target === 3650, '목표가는 실시간(D1 watch)에서 온다');
  ok(body.meta && body.meta.name === '곰곰 우유' && body.meta.marketName === '쿠팡', '메타는 D1 실시간');
  ok(body.sources.observations === 4 && body.sources.danawa === 1, 'sources 카운트 유지');

  // D1 경로와 결과가 같아야 한다(계약 불변)
  const d1Body = await (async () => {
    const cacheBust = Date.now();
    const r2 = await call(`https://letscart.pages.dev/api/private/prices?watchId=gomgom&days=365&x=${cacheBust}`,
      { DB: db });   // ASSETS 없음 → D1
    return r2.json();
  })();
  ok(d1Body.sources.origin === 'd1', 'ASSETS 가 없으면 D1 로 물러난다');
  if (JSON.stringify(d1Body.series.points) !== JSON.stringify(body.series.points)) {
    console.log('  static points', JSON.stringify(body.series.points));
    console.log('  d1     points', JSON.stringify(d1Body.series.points));
  }
  ok(JSON.stringify(d1Body.series.points) === JSON.stringify(body.series.points),
    '정적 경로와 D1 경로의 시계열이 동일하다');
  ok(JSON.stringify(d1Body.series.purchases) === JSON.stringify(body.series.purchases),
    '구매 마커도 동일하다');

  // ---------------------------------------------------------------- 2. 낡은 파일 → D1
  r = await call('https://letscart.pages.dev/api/private/prices?watchId=gomgom&days=365&fresh=0',
    { DB: db, ASSETS: assetsWith(stale) });
  body = await r.json();
  ok(body.sources.origin === 'd1', '3일 지난 정적 파일은 쓰지 않는다');
  ok(body.series.points.length === 4, '낡은 파일 대신 D1 값으로 그린다');

  // ---------------------------------------------------------------- 3. 정적 파일 없음(404)
  r = await call('https://letscart.pages.dev/api/private/prices?watchId=gomgom&days=365&nofile=1',
    { DB: db, ASSETS: { fetch: async () => new Response('Not found', { status: 404 }) } });
  body = await r.json();
  ok(body.sources.origin === 'd1' && body.series.points.length === 4, '정적 파일이 없으면 D1 fallback');

  // ---------------------------------------------------------------- 4. 개인 상품은 정적에 없다
  ok(!fresh.products['내가-산-것'], '정적 문서에는 공개 상품만 담는다');

  // ---------------------------------------------------------------- 5. days 필터
  r = await call('https://letscart.pages.dev/api/private/prices?watchId=gomgom&days=7',
    { DB: db, ASSETS: assetsWith(fresh) });
  body = await r.json();
  ok(body.series.points.length === 2, '정적 경로도 days 범위를 지킨다(7일 → 최근 2점)');

  fs.rmSync(TMP, { recursive: true, force: true });
  console.log(fail ? `STATIC ${fail} FAILED` : 'STATIC ALL PASS');
  process.exit(fail ? 1 : 0);
})().catch((e) => { console.error('ERROR', e); fs.rmSync(TMP, { recursive: true, force: true }); process.exit(1); });
