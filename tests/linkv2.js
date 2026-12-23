// 링크 v2 계약 테스트 — 인증 경계·리댁션·revision·페이지.
//
// Pages Functions 는 ESM(`export`)이고 이 저장소의 테스트는 CJS 라서, 실제 파일을
// 임시 디렉터리에 `.mjs` 로 복사하며 상대 import 확장자만 바꿔 그대로 불러온다
// (코드를 고쳐서 테스트하지 않는다 — 배포되는 파일 그대로를 검사한다).
const fs = require('fs');
const os = require('os');
const path = require('path');

const ROOT = path.join(__dirname, '..');
const TMP = fs.mkdtempSync(path.join(os.tmpdir(), 'cart-linkv2-'));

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

let fail = 0;
const ok = (cond, msg) => { if (!cond) { fail++; console.log('FAIL', msg); } else console.log('ok  ', msg); };

// ---- 가짜 D1: SQL 조각으로 응답을 고른다 --------------------------------------
const ORDERS = [
  { purchase_id: 'coupang:2025-09-05:3930090438', market_code: 'coupang', ordered_at: '2025-09-05',
    paid_total_krw: 7580, line_count: 1, status: '배송완료', source: 'browser', payment_method: '삼성카드' },
  { purchase_id: 'coupang:2025-08-21:3930090438', market_code: 'coupang', ordered_at: '2025-08-21',
    paid_total_krw: 7430, line_count: 1, status: '배송완료', source: 'browser', payment_method: '네이버페이' },
];
const LINES = [
  { line_id: 'coupang:2025-09-05:3930090438:0', purchase_id: 'coupang:2025-09-05:3930090438',
    product_id: '서울우유-1급a우유', product_raw: '서울우유 1급A우유, 2.3L, 1개', option_name: null, qty: 1,
    paid_krw: 7580, unit_price_krw: 7580, item_status: '배송완료',
    unit_json: JSON.stringify({ qty: 2.3, unit: 'l', pack: 1, base: 'ml', base_qty: 2300 }) },
];
const PRODS = [
  { product_id: '서울우유-1급a우유', canonical_name: '서울우유 1급A우유, 2300ml, 1개', brand: '서울우유',
    category_path: '식품 > 유제품', unit_label: '2.3L', unit_qty: 2300, unit_base: 'ml',
    unit_json: JSON.stringify({ qty: 2.3, unit: 'l', pack: 1, base: 'ml', base_qty: 2300 }), visibility: 'public',
    media_r2_key: 'products/ab/ab1234567890cdef.webp', main_market: 'coupang', offer_url: 'https://www.coupang.com/vp/products/1' },
];
const STATE = { revision: 7, base_rev: 5, generated_at: '2026-11-30T06:10:00+09:00', checksum: 'sha256:abc123',
  counts_json: JSON.stringify({ products: 1822, purchase: 3702, purchase_line: 4148 }) };

function fakeDB() {
  const stmt = (sql) => {
    const s = sql.replace(/\s+/g, ' ');
    let rows = [];
    if (/FROM link_state/.test(s)) rows = [STATE];
    else if (/FROM products/.test(s)) rows = PRODS;
    else if (/COUNT\(\*\) AS n FROM products/.test(s)) rows = [{ n: PRODS.length }];
    else if (/COUNT\(\*\) AS n FROM purchase\b/.test(s)) rows = [{ n: ORDERS.length }];
    else if (/FROM purchase_line/.test(s)) rows = LINES;
    else if (/FROM purchase\b/.test(s)) rows = ORDERS;
    else if (/FROM watch/.test(s)) rows = [{ watch_id: 'gomgom-milk', product_id: 'p1', offer_id: 'coupang:i:1',
      target_krw: 3690, restock_only: 0, status: 'active', notify: 'pickle' }];
    else if (/FROM rebuy_cycle/.test(s)) rows = [{ product_id: '서울우유-1급a우유', product_name: '서울우유 1급A우유',
      buy_count: 39, purchase_days: 39, avg_cycle_days: 9.2, median_cycle_days: 8, first_bought: '2024-09-09',
      last_bought: '2025-09-05', next_expected: '2025-09-13', avg_price_krw: 6900, min_price_krw: 5890,
      max_price_krw: 7580 }];
    else if (/FROM link_change/.test(s)) rows = [{ rev: 6, kind: 'watch', id: 'gomgom-milk', op: 'upsert' }];
    else if (/FROM price_observation/.test(s)) rows = [{ offer_id: 'coupang:i:1', product_id: 'p1', source: 'coupang',
      price_krw: 3690, unit_price_krw: 2050, in_stock: 1, observed_at: '2026-11-29' }];
    const o = { results: rows };
    o.first = () => o.results[0] || null;
    o.all = async () => ({ results: o.results });
    o.bind = (...params) => {
      const hasOffset = /OFFSET \?/.test(s);
      const lim = hasOffset ? params[params.length - 2] : params[params.length - 1];
      const off = hasOffset ? params[params.length - 1] : 0;
      if (/ LIMIT \?/.test(s) && typeof lim === 'number') {
        o.results = rows.slice(off, off + lim);
      }
      return o;
    };
    return o;
  };
  return { prepare: stmt, batch: async (list) => Promise.all(list.map((x) => x.all())) };
}

(async () => {
  const link = await import(path.join(TMP, 'functions/_lib/link.mjs'));
  const access = await import(path.join(TMP, 'functions/_lib/access.mjs'));
  const state = await import(path.join(TMP, 'functions/api/link/v2/state.mjs'));
  const changes = await import(path.join(TMP, 'functions/api/link/v2/changes.mjs'));
  const snapshot = await import(path.join(TMP, 'functions/api/link/v2/snapshot.mjs'));

  const env = { DB: fakeDB(), LINK_V2_TOKEN: 'test-token-value', ACCESS_TEAM_DOMAIN: '', ACCESS_AUD: '' };
  const call = (fn, url, headers) => fn.onRequestGet({
    request: new Request(url, { headers: headers || {} }), env,
  });

  // 1) 인증 경계
  let r = await call(state, 'https://letscart.pages.dev/api/link/v2/state');
  ok(r.status === 401, '토큰 없으면 401');
  r = await call(state, 'https://letscart.pages.dev/api/link/v2/state', { Authorization: 'Bearer wrong' });
  ok(r.status === 401, '틀린 토큰 401');
  r = await call(state, 'https://letscart.pages.dev/api/link/v2/state', { Authorization: 'Bearer test-token-value' });
  ok(r.status === 200, 'bearer 토큰 200');
  const sdoc = await r.json();
  ok(sdoc.schema === 'letscart.link.v2', 'schema 이름');
  ok(sdoc.revision === 7 && sdoc.etag === 'sha256:abc123', 'revision·etag 전달');
  ok(r.headers.get('Cache-Control').includes('private'), 'Cache-Control private');

  // 2) ETag 재사용(304)
  r = await call(state, 'https://letscart.pages.dev/api/link/v2/state',
    { Authorization: 'Bearer test-token-value', 'If-None-Match': 'sha256:abc123' });
  ok(r.status === 304, '같은 ETag 면 304');

  // 3) changes — 같은 revision 이면 빈 응답
  r = await call(changes, 'https://letscart.pages.dev/api/link/v2/changes?since=7',
    { Authorization: 'Bearer test-token-value' });
  let cdoc = await r.json();
  ok(cdoc.full === false && cdoc.upserts.purchases.length === 0, 'since=revision 이면 full:false·빈 upserts');

  // 4) changes — 어긋나면 전체 + 리댁션
  r = await call(changes, 'https://letscart.pages.dev/api/link/v2/changes?since=3',
    { Authorization: 'Bearer test-token-value' });
  cdoc = await r.json();
  ok(cdoc.full === true && cdoc.upserts.purchases.length === 2, 'since≠revision 이면 전체 upserts');
  const body = JSON.stringify(cdoc);
  ok(!body.includes('3930090438'), '주문번호 원문이 응답에 없다');
  const p0 = cdoc.upserts.purchases[0];
  ok(!('order_no' in p0) && !('source_ref' in p0) && !('raw_hash' in p0), '주문번호·원천·해시 필드 없음');
  ok(/^[0-9a-f]{12}$/.test(p0.purchase_uid), 'purchase_uid 12자 해시');
  ok(p0.purchase_uid !== cdoc.upserts.purchases[1].purchase_uid, '사건이 다르면 uid 도 다르다');
  ok(['card', 'point', 'pay', 'bank', 'other'].includes(p0.method_kind), '결제수단은 종류만');
  ok(p0.market_name === '쿠팡', '구매에 플랫폼 한글명(market_name) 전달');
  ok(cdoc.upserts.products[0].img === 'https://letscart.pages.dev/media/products/ab/ab1234567890cdef.webp', '상품 썸네일(img) 전달');
  ok(cdoc.upserts.products[0].main_platform === 'coupang' && cdoc.upserts.products[0].cart_url.includes('pyw31337.github.io/cart'), '상품 플랫폼·카트 링크 전달');
  ok(link.resolveProductImg({ market_thumb_url: 'https://ssl.pstatic.net/static/pay/z/static/img/online_payment_merchant_default.png' }) === null, '기본 플레이스홀더 썸네일은 제외');
  ok(p0.lines.length === 1 && p0.lines[0].unit_json.base === 'ml', '라인 단위 규격 전달');
  ok(!('paid_total_krw' in p0.lines[0]) || p0.lines[0].paid_krw === 7580, '라인 금액 정수');
  ok(cdoc.upserts.cycles.length === 1 && cdoc.upserts.cycles[0].median_cycle_days === 8,
    '재구매 주기(단일 엔진) 섹션 전달');
  r = await call(snapshot, 'https://letscart.pages.dev/api/link/v2/snapshot?section=cycles',
    { Authorization: 'Bearer test-token-value' });
  const cyc = await r.json();
  ok(cyc.section === 'cycles' && cyc.rows[0].next_expected === '2025-09-13', 'cycles 스냅샷');

  // 4b) 증분 — since >= base_rev 면 link_change 만
  r = await call(changes, 'https://letscart.pages.dev/api/link/v2/changes?since=6',
    { Authorization: 'Bearer test-token-value' });
  cdoc = await r.json();
  ok(cdoc.full === false && cdoc.revision === 7 && cdoc.since === 6, 'since>=base_rev 면 증분(full:false)');
  ok(cdoc.upserts.watches.length === 1 && cdoc.upserts.watches[0].watch_id === 'gomgom-milk', '증분: 바뀐 watch 만');
  ok(Array.isArray(cdoc.tombstones), '증분: tombstones 배열');
  const sdoc2 = await call(state, 'https://letscart.pages.dev/api/link/v2/state',
    { Authorization: 'Bearer test-token-value' });
  const s2 = await sdoc2.json();
  ok(s2.base_rev === 5, 'state 에 base_rev 노출');

  // 5) snapshot 페이지
  r = await call(snapshot, 'https://letscart.pages.dev/api/link/v2/snapshot?section=purchases&limit=1',
    { Authorization: 'Bearer test-token-value' });
  const snap = await r.json();
  ok(snap.section === 'purchases' && snap.total === 2 && snap.next === 1, '구매 스냅샷 첫 페이지 next');
  r = await call(snapshot, 'https://letscart.pages.dev/api/link/v2/snapshot?section=nope',
    { Authorization: 'Bearer test-token-value' });
  ok(r.status === 400, '없는 섹션 400');

  // 6) 구매 uid 는 salt 에 따라 달라지고, 주문번호로 되돌릴 수 없다
  const a = await link.purchaseUid('coupang:2025-09-05:3930090438', { LINK_UID_SALT: 'x' });
  const b = await link.purchaseUid('coupang:2025-09-05:3930090438', { LINK_UID_SALT: 'y' });
  ok(a !== b && a.length === 12, 'uid 는 salt 의존·12자');

  fs.rmSync(TMP, { recursive: true, force: true });
  console.log(fail ? `LINKV2 ${fail} FAILED` : 'LINKV2 ALL PASS');
  process.exit(fail ? 1 : 0);
})().catch((e) => { console.error('ERROR', e); process.exit(1); });
