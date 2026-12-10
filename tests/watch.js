// tests/watch.js — Phase 2 추적·알림 규칙과 /api/private API 계약 테스트.
//
// · 순수 규칙(watch-core.mjs): URL 파싱·중복키·쿨다운·판정·시계열.
// · API(functions/api/private/*.js): 실제 파일을 .mjs 로 복사해 부르고, D1 은 node:sqlite
//   인메모리 DB 로 대신한다(miniflare 없이 SQL 을 실제로 돌린다).
//   Access 검증만 테스트용 스텁으로 바꾼다(핸들러 코드는 그대로).
const fs = require('fs');
const os = require('os');
const path = require('path');
const { DatabaseSync } = require('node:sqlite');

const ROOT = path.join(__dirname, '..');
const TMP = fs.mkdtempSync(path.join(os.tmpdir(), 'cart-watch-'));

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
// Access 는 Cloudflare 서명 검증이라 테스트에서 흉내낼 수 없다 — 이 테스트에서만 통과 스텁.
fs.writeFileSync(path.join(TMP, 'functions/_lib/access.mjs'),
  'export async function requireAccess() { return { email: "test@letscart.local", via: "test" }; }\n');

let fail = 0;
const ok = (cond, msg) => { if (!cond) { fail++; console.log('FAIL', msg); } else console.log('ok  ', msg); };

/* ------------------------------------------------------------------ SQLite ↔ D1 어댑터 */
const SCHEMA = `
CREATE TABLE products (product_id TEXT PRIMARY KEY, canonical_name TEXT NOT NULL, brand TEXT, category_path TEXT,
  unit_label TEXT, unit_qty REAL, unit_base TEXT, unit_json TEXT, visibility TEXT DEFAULT 'public',
  source TEXT, first_seen TEXT, updated_at TEXT);
CREATE TABLE offer (offer_id TEXT PRIMARY KEY, product_id TEXT, market_code TEXT, market_item_id TEXT,
  option_name TEXT, url TEXT, unit_multiplier REAL DEFAULT 1, first_seen TEXT, last_seen TEXT, status TEXT DEFAULT 'active');
CREATE TABLE price_observation (obs_id TEXT PRIMARY KEY, offer_id TEXT, product_id TEXT, source TEXT NOT NULL,
  price_krw INTEGER, unit_price_krw REAL, shipping_krw INTEGER, coupon_price_krw INTEGER, in_stock INTEGER,
  observed_at TEXT NOT NULL, collector TEXT, note TEXT);
CREATE TABLE watch (watch_id TEXT PRIMARY KEY, product_id TEXT, offer_id TEXT, target_krw INTEGER,
  target_discount_pct REAL, restock_only INTEGER DEFAULT 0, notify TEXT DEFAULT 'pickle',
  status TEXT DEFAULT 'active', created_at TEXT, updated_at TEXT, source TEXT, last_alert_at TEXT, note TEXT);
CREATE TABLE alert_event (alert_id TEXT PRIMARY KEY, watch_id TEXT, kind TEXT, payload_json TEXT,
  dedupe_key TEXT UNIQUE, created_at TEXT, sent_at TEXT, channel TEXT);
CREATE TABLE rebuy_cycle (product_id TEXT PRIMARY KEY, product_name TEXT, buy_count INTEGER, purchase_days INTEGER,
  avg_cycle_days REAL, median_cycle_days REAL, first_bought TEXT, last_bought TEXT, next_expected TEXT,
  avg_price_krw INTEGER, min_price_krw INTEGER, max_price_krw INTEGER, markets_json TEXT, computed_at TEXT);
CREATE TABLE purchase (purchase_id TEXT PRIMARY KEY, market_code TEXT, order_no TEXT, ordered_at TEXT,
  paid_total_krw INTEGER, line_count INTEGER, status TEXT, source TEXT, source_ref TEXT, raw_hash TEXT, created_at TEXT);
CREATE TABLE purchase_line (line_id TEXT PRIMARY KEY, purchase_id TEXT, product_id TEXT, offer_id TEXT,
  product_raw TEXT, option_name TEXT, qty INTEGER, unit_price_krw INTEGER, paid_krw INTEGER, discount_krw INTEGER,
  unit_json TEXT, item_status TEXT, match_confidence REAL, raw_json TEXT);
CREATE TABLE markets (market_code TEXT PRIMARY KEY, name TEXT, name_en TEXT, kind TEXT, domain TEXT,
  home_url TEXT, sort_order INTEGER, note TEXT);
CREATE TABLE product_media (product_id TEXT, media_id TEXT, role TEXT, sort_order INTEGER);
CREATE TABLE media_assets (media_id TEXT PRIMARY KEY, r2_key TEXT, sha256 TEXT, mime TEXT);
CREATE TABLE ledger_shopping (entry_id TEXT PRIMARY KEY, tx_date TEXT, market_code TEXT, amount_krw INTEGER, payment_method TEXT);
CREATE TABLE ledger_matches (entry_id TEXT, order_id TEXT);
CREATE TABLE link_state (id INTEGER PRIMARY KEY, revision INTEGER NOT NULL, base_rev INTEGER, generated_at TEXT,
  checksum TEXT, counts_json TEXT);
CREATE TABLE link_change (rev INTEGER NOT NULL, kind TEXT NOT NULL, id TEXT NOT NULL,
  op TEXT NOT NULL DEFAULT 'upsert', at TEXT, PRIMARY KEY (rev, kind, id));
CREATE TABLE push_subscription (endpoint TEXT PRIMARY KEY, p256dh TEXT NOT NULL, auth TEXT NOT NULL,
  device TEXT, user_agent TEXT, created_at TEXT NOT NULL, last_sent_at TEXT, fail_count INTEGER NOT NULL DEFAULT 0);
CREATE TABLE app_setting (key TEXT PRIMARY KEY, value TEXT, updated_at TEXT);
`;

function makeDB() {
  const sq = new DatabaseSync(':memory:');
  sq.exec(SCHEMA);
  const norm = (sql) => sql.replace(/\s+/g, ' ').trim();
  function prep(sql) {
    const s = norm(sql);
    let params = [];
    const api = {
      __sql: s,
      bind(...p) { params = p; return api; },
      all() {
        try { return { results: sq.prepare(s).all(...params) }; }
        catch (e) { throw new Error('SQL all: ' + e.message + ' :: ' + s); }
      },
      first() {
        try { return sq.prepare(s).all(...params)[0] || null; }
        catch (e) { throw new Error('SQL first: ' + e.message + ' :: ' + s); }
      },
      run() {
        try { const r = sq.prepare(s).run(...params); return { meta: { changes: Number(r.changes) } }; }
        catch (e) { throw new Error('SQL run: ' + e.message + ' :: ' + s); }
      },
    };
    // 핸들러는 await 도 붙인다 — Promise 처럼 보이게
    api.all = Object.assign(api.all, { then: undefined });
    return api;
  }
  const wrap = (o) => ({
    all: async () => o.all(),
    first: async () => o.first(),
    run: async () => o.run(),
    bind: (...p) => wrap(o.bind(...p)),
  });
  return {
    __sq: sq,
    prepare: (sql) => wrap(prep(sql)),
    batch: async (list) => Promise.all(list.map((x) => x.all())),
  };
}

function seed(db) {
  const sq = db.__sq;
  const now = new Date(Date.now() + 9 * 3600e3).toISOString().slice(0, 10);
  const ins = (sql, ...p) => sq.prepare(sql).run(...p);
  ins("INSERT INTO markets (market_code,name) VALUES ('coupang','쿠팡')");
  ins("INSERT INTO markets (market_code,name) VALUES ('kurly','컬리')");
  ins(`INSERT INTO products (product_id,canonical_name,visibility) VALUES ('곰곰-우유','곰곰 신선한 1A 우유','public')`);
  ins(`INSERT INTO products (product_id,canonical_name,visibility) VALUES ('농심-신라면','농심 신라면 120g','public')`);
  ins("INSERT INTO offer (offer_id,product_id,market_code,market_item_id,url,status) VALUES ('coupang:i:111','곰곰-우유','coupang','111','https://mc.coupang.com/ssr/sdp/link?vendorItemId=111','active')");
  ins("INSERT INTO offer (offer_id,product_id,market_code,market_item_id,url,status) VALUES ('coupang:i:222','농심-신라면','coupang','222','https://mc.coupang.com/ssr/sdp/link?vendorItemId=222','active')");
  ins("INSERT INTO product_media (product_id,media_id,role) VALUES ('곰곰-우유','m1','primary')");
  ins("INSERT INTO media_assets (media_id,r2_key) VALUES ('m1','products/aa/aabb.webp')");
  const obs = [
    ['o1', 'coupang:i:111', '곰곰-우유', 'coupang', 3900, 1, '2026-11-20'],
    ['o2', 'coupang:i:111', '곰곰-우유', 'coupang', 3800, 1, '2026-11-24'],
    ['o3', 'coupang:i:111', '곰곰-우유', 'coupang', 3690, 1, now],
    ['o4', 'coupang:i:222', '농심-신라면', 'coupang', 4150, 0, now],
  ];
  obs.forEach((r) => ins('INSERT INTO price_observation (obs_id,offer_id,product_id,source,price_krw,in_stock,observed_at) VALUES (?,?,?,?,?,?,?)', ...r));
  ins("INSERT INTO watch (watch_id,product_id,offer_id,target_krw,restock_only,notify,status) VALUES ('gomgom-milk','곰곰-우유','coupang:i:111',3690,0,'pickle','active')");
  ins("INSERT INTO watch (watch_id,product_id,offer_id,target_krw,restock_only,notify,status) VALUES ('shin-ramyun','농심-신라면','coupang:i:222',3950,0,'pickle','active')");
  ins("INSERT INTO rebuy_cycle (product_id,product_name,buy_count,median_cycle_days,last_bought,next_expected,avg_price_krw,min_price_krw,max_price_krw) VALUES ('곰곰-우유','곰곰 신선한 1A 우유',12,9,'2026-11-22','2026-12-01',3750,3690,3900)");
  ins("INSERT INTO purchase (purchase_id,market_code,ordered_at,paid_total_krw,line_count,status,source) VALUES ('coupang:2026-11-18:111','coupang','2026-11-18',3690,1,'배송완료','browser')");
  ins("INSERT INTO purchase_line (line_id,purchase_id,product_id,offer_id,product_raw,qty,paid_krw) VALUES ('l1','coupang:2026-11-18:111','곰곰-우유','coupang:i:111','곰곰 우유 1.8L',1,3690)");
  ins('INSERT INTO link_state (id,revision,base_rev,generated_at,checksum,counts_json) VALUES (1,10,10,?,?,?)',
    new Date().toISOString(), 'sha256:r10', JSON.stringify({ watch: 2 }));
  ins("INSERT INTO app_setting (key,value) VALUES ('vapid_public_key','BPublic')");
}

(async () => {
  const core = await import(path.join(TMP, 'functions/_lib/watch-core.mjs'));
  const watch = await import(path.join(TMP, 'functions/api/private/watch.mjs'));
  const prices = await import(path.join(TMP, 'functions/api/private/prices.mjs'));
  const search = await import(path.join(TMP, 'functions/api/private/search.mjs'));
  const push = await import(path.join(TMP, 'functions/api/private/push.mjs'));
  const db = makeDB();
  seed(db);
  /* 통합 로그인 검증(auth.js)은 Access 스텁 신원을 그대로 받아들이도록 허용목록을 맞춘다 */
  const env = { DB: db, CART_OWNER_EMAILS: 'test@letscart.local' };
  const call = (fn, url, opts) => fn({
    request: new Request(url, opts || {}), env,
  });

  /* ---------------------------------------------------------------- 순수 규칙 */
  const u1 = core.parseMarketUrl('https://mc.coupang.com/ssr/sdp/link?vendorItemId=70187605147');
  ok(u1 && u1.market === 'coupang' && u1.marketItemId === '70187605147', 'URL: 쿠팡 vendorItemId');
  const u2 = core.parseMarketUrl('https://www.kurly.com/goods/1000304161');
  ok(u2 && u2.market === 'kurly' && u2.marketItemId === '1000304161', 'URL: 컬리 goods');
  const u3 = core.parseMarketUrl('https://item.gmarket.co.kr/Item?goodscode=1579104167');
  ok(u3 && u3.market === 'gmarket' && u3.marketItemId === '1579104167', 'URL: 지마켓 goodscode');
  const u4 = core.parseMarketUrl('https://smartstore.naver.com/main/products/11288963539');
  ok(u4 && u4.market === 'naver' && u4.marketItemId === '11288963539', 'URL: 네이버 products');
  ok(core.parseMarketUrl('https://example.com/x') === null, 'URL: 모르는 사이트 null');
  ok(core.parseMarketUrl('') === null, 'URL: 빈 값 null');

  ok(core.slugName('[KF365] 에어프라이어용 미니 돈까스 500g') === '에어프라이어용-미니-돈까스-500g', 'slug 규칙(대괄호 브랜드 제거)');
  ok(core.offerIdFor('kurly', '1000304161', 'p') === 'kurly:i:1000304161', 'offer id (마켓 상품ID)');
  ok(core.offerIdFor('kurly', null, 'p') === 'kurly:p:p', 'offer id (상품 대체)');
  ok(core.validateTarget('3690') === 3690, '목표가 숫자 문자열 허용');
  ok(core.validateTarget(50) === undefined, '목표가 100원 미만 거부');
  ok(core.validateTarget('') === null, '목표가 없음 허용');

  const dk = core.dedupeKey({ watchId: 'w', kind: 'price', price: 3680, date: '2026-11-30' });
  ok(dk === 'w|price|3500|2026-11-30', 'dedupe_key = watch|kind|bucket(500)|date');
  const now = Date.parse('2026-11-30T10:00:00+09:00');
  ok(core.isCoolingDown([{ kind: 'price', at: '2026-11-30T01:00:00+09:00' }], { kind: 'price', now }) === true,
    '가격 쿨다운 24시간');
  ok(core.isCoolingDown([{ kind: 'price', at: '2026-11-28T09:00:00+09:00' }], { kind: 'price', now }) === false,
    '24시간 지난 가격 알림은 다시 보낸다');
  ok(core.isCoolingDown([{ kind: 'restock', at: '2026-11-26T09:00:00+09:00' }], { kind: 'restock', now }) === true,
    '재입고 쿨다운 7일');

  const base = { watch_id: 'w1', target_krw: 3690, restock_only: 0, notify: 'pickle,push', status: 'active' };
  const hist = [3900, 3800, 3750].map((p, i) => ({ price_krw: p, in_stock: 1, source: 'tracker', observed_at: '2026-11-' + (10 + i) }));
  let a = core.evaluateWatch({ watch: base, latest: { price_krw: 3690, in_stock: 1, observed_at: '2026-11-30' }, prev: { price_krw: 3800, in_stock: 1 }, history: hist, today: '2026-11-30', recent: [], now });
  ok(a.some((x) => x.kind === 'price'), '목표가 진입(직전 3,800 → 3,690) → price 알림');
  a = core.evaluateWatch({ watch: base, latest: { price_krw: 3690, in_stock: 1, observed_at: '2026-11-30' }, prev: { price_krw: 3690, in_stock: 1 }, history: hist, today: '2026-11-30', recent: [], now });
  ok(!a.some((x) => x.kind === 'price'), '목표가에 머무는 동안에는 다시 알리지 않는다');
  a = core.evaluateWatch({ watch: base, latest: { price_krw: 3690, in_stock: 1 }, prev: null, history: hist, today: '2026-11-30', recent: [], now });
  ok(!a.some((x) => x.kind === 'price'), '첫 관측은 기준선 — 가격 알림 없음');
  a = core.evaluateWatch({ watch: { ...base, restock_only: 1 }, latest: { price_krw: 3690, in_stock: 1 }, prev: { price_krw: 3900, in_stock: 1 }, history: hist, today: '2026-11-30', recent: [], now });
  ok(!a.some((x) => x.kind === 'price'), '재입고 전용이면 가격 알림 없음');
  a = core.evaluateWatch({ watch: base, latest: { price_krw: 3690, in_stock: 0 }, prev: { price_krw: 3900, in_stock: 0 }, history: hist, today: '2026-11-30', recent: [], now });
  ok(!a.some((x) => x.kind === 'price'), '품절이면 가격 알림 없음');
  a = core.evaluateWatch({ watch: base, latest: { price_krw: 3900, in_stock: 1 }, prev: { price_krw: 3900, in_stock: 0 }, history: hist, today: '2026-11-30', recent: [], now });
  ok(a.some((x) => x.kind === 'restock'), '품절→판매중 전이 → restock 알림');
  a = core.evaluateWatch({ watch: base, latest: { price_krw: 5000, in_stock: 1 }, prev: { price_krw: 3900, in_stock: 1 }, history: [3900, 3800, 3900].map((p) => ({ price_krw: p, source: 'tracker', collector: 'tracker-live' })), today: '2026-11-30', recent: [], now });
  ok(a.some((x) => x.kind === 'surge' && x.pct > 20), '직전 중앙값 대비 +20% → surge');
  a = core.evaluateWatch({ watch: base, latest: { price_krw: 5000, in_stock: 1 }, prev: { price_krw: 3900, in_stock: 1 }, history: [3900, 3800, 3900].map((p) => ({ price_krw: p, source: 'coupang', collector: 'purchase' })), today: '2026-11-30', recent: [], now });
  ok(!a.some((x) => x.kind === 'surge'), '구매 기록만으로는 급등락을 판정하지 않는다(묶음 오탐 방지)');
  a = core.evaluateWatch({ watch: base, latest: { price_krw: 5000, in_stock: 0 }, prev: { price_krw: 3900, in_stock: 0 }, history: [3900, 3800, 3900].map((p) => ({ price_krw: p, collector: 'tracker-live' })), today: '2026-11-30', recent: [], now });
  ok(!a.some((x) => x.kind === 'surge'), '품절 중 급등락은 알리지 않는다');
  a = core.evaluateWatch({
    watch: base, latest: { price_krw: 3690, in_stock: 1 }, prev: { price_krw: 3690, in_stock: 1 }, history: hist, today: '2026-01-01', recent: [], now,
    cycle: { median_cycle_days: 9, last_bought: '2025-12-01', next_expected: '2025-12-10' },
  });
  ok(a.some((x) => x.kind === 'cycle'), '주기 도래 → cycle');
  ok(a.find((x) => x.kind === 'cycle').dedupeKey.includes('2025-12-10'), '주기 dedupe 는 예상일 기준(예상일마다 1회)');
  a = core.evaluateWatch({
    watch: base, latest: { price_krw: 3690, in_stock: 1 }, history: hist, today: '2026-11-30', recent: [], now,
    cycle: { median_cycle_days: 9, last_bought: '2022-01-01', next_expected: '2022-01-10' },
  });
  ok(!a.some((x) => x.kind === 'cycle'), '오래된 주기(스테일)는 cycle 알림 없음');
  ok(core.cycleFresh({ median_cycle_days: 2, last_bought: '2026-11-01', next_expected: '2026-11-05' }, '2026-11-30'), 'cycleFresh 정상');
  ok(!core.cycleFresh({ median_cycle_days: 500, last_bought: '2026-11-01', next_expected: '2026-11-05' }, '2026-11-30'), 'cycleFresh 중앙값 400일 초과 거부');

  const s = core.buildSeries({
    obs: [
      { observed_at: '2026-11-01', price_krw: 3900, source: 'tracker', in_stock: 1 },
      { observed_at: '2026-11-01', price_krw: 3800, source: 'coupang', in_stock: 1 },
      { observed_at: '2026-11-10', price_krw: 3700, source: 'tracker', in_stock: 0 },
      { observed_at: '2026-11-20', price_krw: 3690, source: 'tracker', in_stock: 1 },
    ],
    danawa: [{ observed_at: '2026-11-05', price_krw: 3820 }],
    purchases: [{ ordered_at: '2026-11-18', paid_krw: 3690 }],
    target: 3690, from: '2026-11-01', to: '2026-11-30',
  });
  ok(s.points.length === 3, '같은 날 관측은 1점으로 합친다');
  ok(s.points[0].p === 3900, '같은 날 tracker 관측이 우선');
  ok(s.stats.min === 3690 && s.stats.last === 3690 && s.stats.count === 3, '통계 min/last/count');
  ok(s.danawa.length === 1 && s.purchases.length === 1, '다나와·구매 마커 분리');
  ok(s.sparse === false, '2점 이상이면 sparse 아님');
  const one = core.buildSeries({ obs: [{ observed_at: '2026-11-30', price_krw: 3690 }], from: '2026-11-01', to: '2026-11-30' });
  ok(one.sparse === true, '관측 1회면 sparse(관측 시작)');
  const sp = core.sparkline([3900, 3800, 3690], { w: 100, h: 20 });
  ok(sp.d.startsWith('M') && sp.points.length === 3, 'sparkline 경로');

  /* ---------------------------------------------------------------- GET /watch */
  let r = await call(watch.onRequestGet, 'https://letscart.pages.dev/api/private/watch');
  let body = await r.json();
  ok(r.status === 200 && body.ok, 'GET /watch 200');
  ok(body.watches.length === 2, '추적 2건');
  const milk = body.watches.find((w) => w.watchId === 'gomgom-milk');
  ok(milk && milk.latest.price === 3690 && milk.target === 3690, '현재가·목표가');
  ok(milk.belowTarget === true, '목표가 이하 표시');
  ok(milk.spark.length === 3, '카드 스파크 3점');
  ok(milk.img === 'products/aa/aabb.webp', '대표 이미지');
  ok(body.counts.below === 1 && body.counts.restock === 0, '오늘 요약 counts');
  ok(body.watches.find((w) => w.watchId === 'shin-ramyun').latest.inStock === 0, '품절 상태 전달');

  /* ---------------------------------------------------------------- PATCH / DELETE */
  r = await call(watch.onRequestPatch, 'https://letscart.pages.dev/api/private/watch', {
    method: 'PATCH', body: JSON.stringify({ watchId: 'gomgom-milk', targetKrw: 3500 }),
  });
  body = await r.json();
  ok(r.status === 200 && body.ok, 'PATCH 목표가 200');
  ok(body.watch.target === 3500, '목표가 3,500 반영');
  r = await call(watch.onRequestPatch, 'https://letscart.pages.dev/api/private/watch', {
    method: 'PATCH', body: JSON.stringify({ watchId: 'gomgom-milk', targetKrw: 10 }),
  });
  ok(r.status === 400, 'PATCH 잘못된 목표가 400');
  r = await call(watch.onRequestPatch, 'https://letscart.pages.dev/api/private/watch', {
    method: 'PATCH', body: JSON.stringify({ watchId: 'gomgom-milk', status: 'paused' }),
  });
  body = await r.json();
  ok(r.status === 200 && body.watch.status === 'paused', 'PATCH 일시정지');
  r = await call(watch.onRequestPatch, 'https://letscart.pages.dev/api/private/watch', {
    method: 'PATCH', body: JSON.stringify({ watchId: 'gomgom-milk', status: 'active' }),
  });
  ok(r.status === 200, 'PATCH 재개');

  const rev0 = db.__sq.prepare('SELECT revision FROM link_state WHERE id=1').get().revision;
  r = await call(watch.onRequestDelete, 'https://letscart.pages.dev/api/private/watch?watchId=shin-ramyun', { method: 'DELETE' });
  body = await r.json();
  ok(r.status === 200 && body.status === 'deleted', 'DELETE 소프트 삭제');
  ok(db.__sq.prepare('SELECT status FROM watch WHERE watch_id=?').get('shin-ramyun').status === 'deleted', '행은 남고 status=deleted');
  ok(db.__sq.prepare('SELECT revision FROM link_state WHERE id=1').get().revision > rev0, '쓰기 후 revision 증가');
  ok(db.__sq.prepare('SELECT COUNT(*) n FROM link_change WHERE kind=\'watch\'').get().n >= 3, 'link_change 에 watch 개정 기록');

  /* ---------------------------------------------------------------- POST /watch */
  r = await call(watch.onRequestPost, 'https://letscart.pages.dev/api/private/watch', {
    method: 'POST', body: JSON.stringify({ offerId: 'coupang:i:111', targetKrw: 3600 }),
  });
  body = await r.json();
  ok(r.status === 409 && body.code === 'already_watching', '이미 추적 중이면 409');

  db.__sq.prepare("INSERT INTO products (product_id,canonical_name) VALUES ('새상품','새 상품')").run();
  db.__sq.prepare("INSERT INTO offer (offer_id,product_id,market_code,market_item_id,status) VALUES ('coupang:i:999','새상품','coupang','999','active')").run();
  db.__sq.prepare("INSERT INTO price_observation (obs_id,offer_id,product_id,source,price_krw,in_stock,observed_at) VALUES ('n1','coupang:i:999','새상품','coupang',5000,1,'2026-11-29')").run();
  r = await call(watch.onRequestPost, 'https://letscart.pages.dev/api/private/watch', {
    method: 'POST', body: JSON.stringify({ offerId: 'coupang:i:999', targetKrw: 4500, restockOnly: true, notify: 'pickle,push' }),
  });
  body = await r.json();
  ok(r.status === 201 && body.watchId, 'POST 새 추적 201');
  ok(body.watch && body.watch.target === 4500 && body.watch.restockOnly === true, 'POST 목표가·재입고 전용');
  ok(body.watch.market === 'coupang' && body.watch.name === '새 상품', 'POST 상품·마켓 연결');

  /* ---------------------------------------------------------------- GET /prices */
  r = await call(prices.onRequestGet, 'https://letscart.pages.dev/api/private/prices?watchId=gomgom-milk&days=365');
  body = await r.json();
  ok(r.status === 200 && body.ok, 'GET /prices 200');
  ok(body.series.points.length === 3 && body.series.stats.count === 3, '가격 시계열 3점');
  ok(body.series.purchases.length === 1, '구매 마커 1건');
  ok(body.meta.name === '곰곰 신선한 1A 우유', '시계열 메타 이름');
  r = await call(prices.onRequestGet, 'https://letscart.pages.dev/api/private/prices?watchId=nope');
  ok(r.status === 404, '없는 추적 404');

  /* ---------------------------------------------------------------- GET /search */
  r = await call(search.onRequestGet, 'https://letscart.pages.dev/api/private/search?q=' + encodeURIComponent('곰곰'));
  body = await r.json();
  ok(r.status === 200 && body.candidates.length >= 1, '검색 후보');
  ok(body.candidates[0].buyCount >= 1 && body.candidates[0].targetSuggestion === 3690, '검색: 내 구매 횟수·목표가 제안');
  r = await call(search.onRequestGet, 'https://letscart.pages.dev/api/private/search?url=' + encodeURIComponent('https://www.kurly.com/goods/1000304161'));
  body = await r.json();
  ok(r.status === 200 && body.mode === 'url' && body.parsed.marketItemId === '1000304161', 'URL 해석(쓰지 않음)');
  r = await call(search.onRequestGet, 'https://letscart.pages.dev/api/private/search?q=a');
  ok(r.status === 400, '한 글자 검색 400');

  /* ---------------------------------------------------------------- push */
  r = await call(push.onRequestGet, 'https://letscart.pages.dev/api/private/push');
  body = await r.json();
  ok(r.status === 200 && body.enabled === true && body.publicKey === 'BPublic', 'push GET 공개키');
  r = await call(push.onRequestPost, 'https://letscart.pages.dev/api/private/push', {
    method: 'POST', body: JSON.stringify({ subscription: { endpoint: 'https://fcm.googleapis.com/fcm/send/x', keys: { p256dh: 'BKey', auth: 'Auth' } }, device: '테스트' }),
  });
  body = await r.json();
  ok(r.status === 200 && body.count === 1, 'push POST 구독 1건');
  r = await call(push.onRequestDelete, 'https://letscart.pages.dev/api/private/push', { method: 'DELETE', body: JSON.stringify({ all: true }) });
  body = await r.json();
  ok(r.status === 200 && body.count === 0, 'push DELETE all');

  fs.rmSync(TMP, { recursive: true, force: true });
  console.log(fail ? `WATCH ${fail} FAILED` : 'WATCH ALL PASS');
  process.exit(fail ? 1 : 0);
})().catch((e) => { console.error('ERROR', e); fs.rmSync(TMP, { recursive: true, force: true }); process.exit(1); });
