/* cart-watch 회귀: 썸네일 오매칭·구매 링크·데일리 가격 통계·메뉴 구성 */
const assert = require('node:assert');
const fs = require('node:fs');
const path = require('node:path');
const read = (p) => fs.readFileSync(path.join(__dirname, '..', p), 'utf8');

const me = read('assets/me-page.js');
assert.ok(!me.includes('LCThumbs.attr'), 'me: 이름 기반 썸네일 매칭이 남아 있다');
assert.ok(!me.includes('LCThumbs.prime'), 'me: 이름 기반 썸네일 prime 이 남아 있다');
assert.ok(me.includes('역대 최저가') && me.includes('평균 대비 절약액') && me.includes('현재가'), 'me: 가격 세분화 표기 누락');
assert.ok(me.includes('buy(CN.display(w.name), w.url)'), 'me: 목표가 구매 링크 누락');

const cart = read('assets/cart.js');
assert.ok(cart.includes('C.buyLink(it.name, it.url'), 'cart: 드로어 구매 링크가 항상 있지 않다');
assert.ok(cart.includes('coupang.com/np/search'), 'cart: 쿠팡 폴백 링크 누락');
assert.ok(cart.includes('데일리 가격 추이') && cart.includes('역대 최저가'), 'cart: 데일리 추이 표기 누락');
// 메뉴 마크업은 각 페이지 HTML 이 그린다(cart.js 는 aria-current 만 맡는다)
const pages = ['index.html', 'catalog/index.html'];
for (const pg of pages) {
  const html = read(pg);
  for (const label of ['카탈로그', '핫딜', '중고']) {
    assert.ok(html.includes(label), pg + ': 메뉴 ' + label + ' 누락');
  }
  assert.ok(html.includes('data-nav'), pg + ': data-nav 메뉴 표식 누락');
}

(async () => {
  const db = await import('../functions/_lib/watch-db.js');
  const st = db.dailyPriceStats([
    { observed_at: '2026-12-01', price_krw: 12000 },
    { observed_at: '2026-12-01', price_krw: 11000 },
    { observed_at: '2026-12-02', price_krw: 9000 },
    { observed_at: '2026-12-03', price_krw: 10000 },
  ]);
  assert.deepStrictEqual(st.history, [
    { d: '2026-12-01', p: 11000 },
    { d: '2026-12-02', p: 9000 },
    { d: '2026-12-03', p: 10000 },
  ]);
  assert.strictEqual(st.current, 10000);
  assert.strictEqual(st.average, 10000);
  assert.strictEqual(st.low, 9000);
  assert.strictEqual(st.lowDate, '2026-12-02');
  assert.strictEqual(db.buyUrlFor({ offer_url: 'https://example.com/p' }), 'https://example.com/p');
  assert.strictEqual(db.buyUrlFor({ market_code: 'coupang', market_item_id: '123' }), 'https://www.coupang.com/vp/products/123');
  assert.ok(db.buyUrlFor({ canonical_name: '설화수 자음 2종' }).includes('coupang.com/np/search'));
  console.log('cart-watch ok');
})().catch((e) => { console.error(e); process.exit(1); });
