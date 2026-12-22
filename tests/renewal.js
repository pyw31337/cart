// tests/renewal.js — 2026-12-20 렛츠카트 전면 리뉴얼 검증
//   ① 2회 이상 구매한 생필품 전수 편입(catalog.rebuy 252) ② 동종 타사 실매칭(catalog.rivals, withRivals>0)
//   ③ 내 평균가·동종 타사 평균가 이하 알림 ④ 갈아타기 절약액 계산 ⑤ 후기·스펙·시계열 연결
//   ⑥ 쇼핑 지출 분석 API(spend.js SQL 문법·컬럼) ⑦ 홈·카탈로그·마이페이지 화면 연결 ⑧ D1 읽기 전용
const fs = require('fs');
const path = require('path');

const ROOT = path.join(__dirname, '..');
const P = (f) => path.join(ROOT, f);
const read = (f) => fs.readFileSync(P(f), 'utf8');
const json = (f) => JSON.parse(read(f));

let n = 0, fails = 0;
function ok(cond, msg) { n++; if (!cond) { fails++; console.log('  FAIL ' + msg); } }

const catalog = json('data/catalog.json');
const renewal = json('data/renewal.json');
const alerts = json('data/renewal_alerts.json');
const groups = json('data/groups.json');
const trending = json('data/trending.json');
const details = json('data/trending_details.json').items || {};
const series = json('data/trending_series.json').series || {};
const products = catalog.products || [];
const byId = new Map(products.map((p) => [p.id, p]));
const rebuyProducts = products.filter((p) => p.rebuy);
const withRivals = rebuyProducts.filter((p) => p.rivals && p.rivals.length);

// ---------------------------------------------------------------- ① 반복구매 전수 편입
ok(products.length >= 440, 'catalog 상품 수 440 이상 (' + products.length + ')');
ok(rebuyProducts.length >= 250, '반복구매 상품 250 이상 (' + rebuyProducts.length + ')');
ok(catalog.stats.rebuy === rebuyProducts.length, 'stats.rebuy = 실제 rebuy 상품 수');
ok(catalog.stats.rebuyWithUnit >= 220, '단위가격(unitAvg) 있는 반복구매 220 이상 (' + catalog.stats.rebuyWithUnit + ')');
ok(rebuyProducts.every((p) => p.rebuy.count >= 2), '반복구매는 모두 2회 이상 구매');
ok(rebuyProducts.every((p) => p.rebuy.unitAvg == null || p.rebuy.unitAvg > 0), 'unitAvg 는 양수이거나 없음');
ok(rebuyProducts.every((p) => ['g', 'ml', 'ea', 'roll', 'sheet'].includes(p.rebuy.unitKind) || p.rebuy.unitKind == null), 'unitKind 허용값');
const donga = products.find((p) => p.name === '네이버플러스 연간 이용권');
ok(donga && donga.rebuy === null, '구독(네이버플러스 이용권)은 반복구매에서 제외');
const tax = products.find((p) => /부동산등기|수수료/.test(p.name));
ok(tax && tax.rebuy === null, '비용성(등기 수수료)은 반복구매에서 제외');
const excludedWithRebuy = rebuyProducts.filter((p) => /(보험|자동차세|캠핑장|월간 이용권|연간 이용권)/.test(p.name));
ok(excludedWithRebuy.length === 0, '보험·세금·예약·구독은 rebuy 로 남아 있지 않음');

// ---------------------------------------------------------------- ② 동종 타사 실매칭
ok(catalog.stats.withRivals === withRivals.length, 'stats.withRivals = rivals 있는 상품 수');
// 2026-12-22: 품목군만 같으면 붙이던 때는 173개였지만 식빵↔시리얼 같은 짝이 절반 넘게 섞여 있었다.
// 품종이 같은 것만 남기므로 수가 줄어든다 — 개수 대신 짝이 맞는지를 아래에서 검사한다.
ok(withRivals.length >= 20, '동종 타사 매칭 상품 20 이상 (' + withRivals.length + ')');
ok(withRivals.every((p) => p.rivals.every((r) => r.id && r.name && r.price > 0 && r.unitPrice > 0)), '동종 타사 행 필수값');
ok(withRivals.every((p) => p.rivals.every((r) => r.unitLabel === (p.rebuy.unitLabel || p.unit && p.unit.label))), '동종 타사는 내 상품과 같은 단위 라벨');
let mathBad = 0, mathChecked = 0;
for (const p of withRivals) {
  for (const r of p.rivals) {
    const per = /^100/.test(r.unitLabel || '') ? 100 : 1;
    const expect = r.price / r.unitQty * per;
    mathChecked++;
    if (Math.abs(expect - r.unitPrice) > Math.max(2, expect * 0.01)) mathBad++;
  }
}
ok(mathChecked > 50, '단위가격 검산 표본 50 이상 (' + mathChecked + ')');
ok(mathBad === 0, '단위가격 = 판매가 ÷ 용량 × 100(또는 1) 검산 (' + mathBad + ' 불일치)');
ok(withRivals.every((p) => p.rivals.every((r) => trending.items.some((t) => t.id === r.id))), '동종 타사는 모두 에누리 인기 상품 id');
ok(withRivals.every((p) => p.rivals.every((r) => r.avg >= r.low && r.avg <= r.high)), '동종 타사 평균가가 최저~최고 사이');
ok(withRivals.every((p) => p.rivals.every((r) => r.belowAvg === (r.avgN >= 2 && r.price < r.avg))), 'belowAvg = (2일 이상 관측 && 현재가 < 평균가)');

// ---------------------------------------------------------------- ③④ 알림·절약액
const myAlerts = renewal.products.filter((e) => e.belowAvg);
ok(myAlerts.length === renewal.stats.myBelowAvg && alerts.myAlerts.length === myAlerts.length, '내 평균가 이하 알림 수 일치 (' + myAlerts.length + ')');
ok(myAlerts.every((e) => e.price > 0 && e.price < e.avgRef && e.saving === e.avgRef - e.price && e.saving > 0), '내 평균가 이하: 지금가 < 같은 용량의 내 평균가, saving = 그 차이');
ok(renewal.products.every((e) => e.rebuy.avg <= 3 * (e.price || Infinity) || !e.belowAvg), '평균가가 최저가의 3배를 넘는 이상치는 평균가 이하 알림에서 제외');
ok(renewal.stats.rivalAlerts >= renewal.rivalAlerts.length && renewal.rivalAlerts.length === Math.min(60, renewal.stats.rivalAlerts) && alerts.rivalAlerts.length === renewal.rivalAlerts.length, '동종 타사 알림 수 일치 (전체 ' + renewal.stats.rivalAlerts + ' / 상한 60)');
ok(renewal.rivalAlerts.every((a) => a.price < a.avg && a.belowPct > 0), '동종 타사 알림: 현재가 < 평균가');
ok(renewal.rivalAlerts.every((a) => { const p = byId.get(a.productId); const r = p && (p.rivals || []).find((x) => x.id === a.rivalId); return r && r.belowAvg === true; }), '동종 타사 알림은 catalog.rivals 의 belowAvg 행과 대응');
ok(alerts.myAlerts.every((a) => a.saving > 0 && a.price < a.avg && /^\d{4}-\d{2}-\d{2}$/.test(a.priceDate)), 'renewal_alerts.json 내 알림 행');
ok(alerts.rivalAlerts.length === renewal.rivalAlerts.length, 'renewal_alerts.json 동종 알림 수 일치');

const s = renewal.stats;
const gapSum = renewal.products.filter((e) => e.rivalBest && e.current).reduce((t, e) => t + e.rivalBest.perBuy, 0);
ok(s.rebuyValue === gapSum, 'stats.rebuyValue = rivalBest.perBuy 합 (' + s.rebuyValue + ' / ' + gapSum + ')');
ok(s.monthlySavePotential === renewal.products.reduce((t, e) => t + ((e.rivalBest && e.rivalBest.monthly) || 0), 0), 'stats.monthlySavePotential = 월 절약 합');
ok(s.yearlySavePotential === renewal.products.reduce((t, e) => t + ((e.rivalBest && e.rivalBest.yearly) || 0), 0), 'stats.yearlySavePotential = 연 절약 합');
let saveBad = 0, saveChecked = 0;
for (const e of renewal.products) {
  const b = e.rivalBest;
  if (!b) continue;
  const per = /^100/.test(e.unitLabel || '') ? 100 : 1;
  saveChecked++;
  const gap = e.unitAvg - b.unitPrice;
  if (!(gap > 0)) { saveBad++; continue; }
  const perBuy = Math.round(gap * b.refQty / per);
  if (Math.abs(perBuy - b.perBuy) > 1) saveBad++;
  if (b.cycle && (Math.abs(Math.round(b.perBuy * 30.44 / b.cycle) - b.monthly) > 1 || Math.abs(Math.round(b.perBuy * 365.25 / b.cycle) - b.yearly) > 1)) saveBad++;
  if (!b.cycle && (b.monthly != null || b.yearly != null)) saveBad++;
}
ok(saveChecked >= 15, '절약액 검산 표본 15 이상 (' + saveChecked + ')');
ok(saveBad === 0, '절약액 = (내 평균 단위가 − 타사 단위가) × 한 번 사는 양, 월·연 = 주기 환산 (' + saveBad + ' 불일치)');
ok(renewal.products.filter((e) => e.rivalBest).every((e) => e.rivalBest.unitPrice < e.unitAvg), 'rivalBest 는 내 평균 단위가격보다 싼 타사만');

// 가격 기준일 — 오래됐거나 날짜를 모르는 가격은 '지금'이라고 하지 않는다
const dayGap = (a, b) => Math.round((Date.parse(b) - Date.parse(a)) / 86400000);
ok(myAlerts.every((e) => e.priceDate && dayGap(e.priceDate, renewal.asOf) <= renewal.priceFreshDays), '평균가 이하 상품은 모두 최근 ' + renewal.priceFreshDays + '일 안에 확인한 가격');
ok(myAlerts.every((e) => { const q = e.unit.qty / e.unitsPerBuy; return e.unit.kind === e.unitKind && q >= 0.5 && q <= 2; }), '평균가 이하 상품은 묶음 크기가 내가 사는 양과 맞음');
// 월 환산 — 이제 안 사는 상품의 차액은 합계에 넣지 않는다
ok(renewal.products.filter((e) => e.rivalBest && e.rivalBest.monthly != null).every((e) => e.current && e.rebuy.count >= 3 && dayGap(e.rebuy.next, renewal.asOf) <= 60), '월 환산은 3회 이상, 예정일을 60일 넘기지 않은 상품만');

// ---------------------------------------------------------------- ⑤ 후기·스펙·시계열 연결
const rated = renewal.products.filter((e) => e.rating && e.reviews > 0);
ok(rated.length >= 10, '평점·후기 수 있는 반복구매 10 이상 (' + rated.length + ')');
ok(renewal.stats.totalReviews >= 1000000, '모은 후기 규모 100만 건 이상 (' + renewal.stats.totalReviews + ')');
ok(Object.keys(details).length >= 1600, 'trending_details 후기·스펙 항목 1,600 이상');
ok(Object.keys(series).length >= 1600, 'trending_series 시계열 항목 1,600 이상');
const pd = read('assets/product-detail.js');
ok(pd.includes('동종 비교') && pd.includes('rivalPane'), '상품 상세에 동종 비교 탭');
ok(pd.includes('data/trending_details.json') && pd.includes('data/trending_series.json'), '상세가 후기·스펙·시계열을 직접 읽음');
ok(pd.includes('reviewsUl') && pd.includes('동종 타사 최근 후기'), '카탈로그 상품 리뷰 탭이 동종 타사 실제 후기를 보여 줌');
ok(pd.includes('rn-rival-sum') && pd.includes('갈아타면 1회'), '동종 비교 탭에 절약액 요약');
const sampleWithDetail = renewal.products.find((e) => (e.rivals || []).some((r) => details[r.id] && (details[r.id].reviews || []).length && details[r.id].specs));
ok(!!sampleWithDetail, '반복구매 상품의 동종 타사에 실제 후기·스펙이 연결되는 사례 존재');

// ---------------------------------------------------------------- ⑥ 지출 분석 API
const spend = read('functions/api/private/spend.js');
ok(/requireUser\s*\(/.test(spend), 'spend API 는 requireUser 로 보호');
ok(!/address|phone|card_number|order_number/i.test(spend), 'spend API 는 개인 식별·결제 정보 컬럼을 다루지 않음');
ok(spend.includes("FROM orders") && spend.includes("FROM order_items") && spend.includes("FROM ledger_shopping") && spend.includes("FROM purchase_line"), 'spend API 가 주문·주문상품·가계부·구매라인 원장을 사용');
ok(spend.includes('categor') && spend.includes('market_code') && spend.includes('thisMonth'), 'spend API 가 월별·마켓별·카테고리별 분석');
ok(spend.includes('classifyRow'), 'spend API 가 재구매 판정기를 다른 API 와 공유');
const gw = read('functions/tracker/api/me/[[path]].js');
ok(/summary[\s\S]{0,400}watch[\s\S]{0,400}rebuy[\s\S]{0,400}orders[\s\S]{0,400}ledger/.test(gw) && gw.includes('spend'), '/tracker/api/me 에 spend 라우트 등록');
ok(read('functions/_lib/below-avg.js').includes('/data/renewal_alerts.json') && ['summary', 'rebuy', 'spend'].every((f) => /loadRivalDoc\(request, env\)/.test(read('functions/api/private/' + f + '.js'))), 'summary·rebuy API 가 동종 타사 알림 JSON 을 덧붙임');
const evalSrc = read('scripts/eval_alerts.mjs');
ok(evalSrc.includes('loadRivalCandidates') && evalSrc.includes("kind: 'rival'") && evalSrc.includes('renewal_alerts.json'), 'eval_alerts 가 동종 타사 평균가 이하 알림을 판정');
ok(evalSrc.includes('recentRival'), 'eval_alerts 는 같은 동종 알림을 10일 안에 반복하지 않음');
const sendSrc = read('scripts/send_alerts.mjs');
ok(/kinds \|\| 'price,restock,rival'/.test(sendSrc), 'send_alerts 기본 KINDS 에 rival 포함 (목표가·재입고·동종 타사)');
ok(/rival:\s*'동종 타사 평균가 이하'/.test(sendSrc) && /KIND_SHORT\s*=\s*\{[^}]*rival:\s*'동종 타사'/.test(sendSrc), 'send_alerts rival 라벨·푸시 제목');
ok(sendSrc.includes("a.kind === 'rival'") && sendSrc.includes('rival ? \'평균 \''), 'send_alerts rival 분기(평균 표기·판매 링크)');
ok(read('functions/api/private/alerts.js').includes("'rival'"), '/api/private/alerts kind 필터에 rival 허용');

// spend.js SQL 문법·컬럼 검사 (node:sqlite 가 있으면 실행)
try {
  const { DatabaseSync } = require('node:sqlite');
  const db = new DatabaseSync(':memory:');
  db.exec(`
    CREATE TABLE orders(order_id TEXT, order_date TEXT, paid_total_krw INT, market_code TEXT);
    CREATE TABLE products(product_id TEXT, canonical_name TEXT, category_path TEXT);
    CREATE TABLE order_items(order_id TEXT, product_id TEXT, paid_krw INT, valid INT);
    CREATE TABLE danawa_specs(product_id TEXT, status TEXT, low_price_krw INT);
    CREATE TABLE rebuy_alerts(product_id TEXT, buy_count INT, avg_price_krw INT, avg_cycle_days REAL, last_bought TEXT, next_expected TEXT);
    CREATE TABLE rebuy_signals(product_id TEXT, avg_price_krw INT, buy_count INT);
    CREATE TABLE purchase_line(product_id TEXT, paid_krw INT);
    CREATE TABLE ledger_shopping(market_code TEXT, amount_krw INT, category TEXT, tx_date TEXT, year_month TEXT);
    INSERT INTO orders VALUES ('o1','2026-12-03',30000,'coupang');
    INSERT INTO products VALUES ('p1','테스트 우유','식품 > 유제품');
    INSERT INTO order_items VALUES ('o1','p1',30000,1);
    INSERT INTO danawa_specs VALUES ('p1','ok',25000);
    INSERT INTO rebuy_alerts VALUES ('p1',3,32000,14,'2026-12-01','2026-12-15');
    INSERT INTO rebuy_signals VALUES ('p1',32000,3);
    INSERT INTO purchase_line VALUES ('p1',29000);
    INSERT INTO ledger_shopping VALUES ('coupang',20000,'물품','2026-12-02','2026-12');
  `);
  const sqls = [...spend.matchAll(/db\.prepare\(`([\s\S]*?)`\)/g)].map((m) => m[1].replace(/\$\{[\s\S]*?\}/g, ''));
  ok(sqls.length >= 13, 'spend.js SQL 문 13개 이상 (' + sqls.length + ')');
  let sqlFail = 0;
  for (const raw of sqls) {
    const sql = raw.replace(/\?/g, "'2025-07-01'");
    try { db.prepare(sql).all(); } catch (e) { sqlFail++; console.log('  SQL FAIL: ' + e.message.split('\n')[0]); }
  }
  ok(sqlFail === 0, 'spend.js 모든 SQL 이 스키마에서 실행됨 (' + sqlFail + ' 실패)');
  const m = db.prepare(`SELECT COUNT(*) n, COALESCE(SUM(paid_total_krw),0) s FROM orders`).get();
  ok(m.n === 1 && m.s === 30000, '지출 합계 SQL 동작');
} catch (e) {
  if (e && e.code !== 'ERR_UNKNOWN_BUILTIN_MODULE') {
    ok(false, 'spend SQL 검사 오류: ' + e.message);
  }
}

// ---------------------------------------------------------------- ⑦ 화면 연결
const idx = read('index.html');
const home = read('assets/home.js');
ok(idx.includes('id="topGrid"') && idx.includes('id="dealList"') && idx.includes('id="alertGrid"') && idx.includes('id="compareGrid"') && idx.includes('id="rivalAlertList"') && idx.includes('id="spendBox"') && idx.includes('id="reviewGrid"'), '홈에 7개 구역 id');
ok(idx.includes('assets/renewal.css') && idx.includes('manifest.webmanifest') && idx.includes('og:title') && idx.includes('lds-motion.js?v=5.9.0') && idx.includes('lds-common.css?v=20261220a') && idx.includes('lds-tokens.css?v=5.9.0'), '홈 head LDS v5.9.0·PWA·OG 복구');
ok(!idx.includes('쿠팡 수집 중단') && !home.includes('쿠팡 수집 중단'), '"쿠팡 수집 중단" 문구 제거');
ok(!/<select/i.test(idx) && !/onclick=/i.test(idx) && !/onclick=/i.test(home), '홈에 select·인라인 onclick 없음');
ok(home.includes('data/renewal.json') && home.includes('data/groups.json') && home.includes('C.me("/spend")'), 'home.js 가 renewal·groups·개인 지출 API 연결');
ok(home.includes('데모 · 예시') && home.includes('지출이 아닌 예상 절약액'), '비로그인 지출은 데모로 표시하고 예상 절약액과 구분');
ok(idx.includes('id="mystrip"') && home.includes('C.onAuth'), '내 것 한 줄 로그인 상태 연결');
const catPage = read('assets/catalog-page.js');
ok(catPage.includes('data/renewal.json') && catPage.includes('평균가 ') && catPage.includes('동종 ') && catPage.includes('onlyRebuy'), '카탈로그 타일에 평균가 이하·동종 비교 배지와 반복구매 필터');
ok(read('catalog/index.html').includes('assets/renewal.css'), '카탈로그에 renewal.css');
const meHtml = read('me/index.html'), meJs = read('assets/me-page.js');
ok(meHtml.includes('id="spendPanel"') && meHtml.includes('assets/renewal.css') && meJs.includes('C.me("/spend")') && meJs.includes('paintSpend'), '마이페이지 요약에 쇼핑 지출 분석 패널');
ok(read('sw.js').includes('assets/renewal.css') && read('sw.js').includes("lc-v4-7"), '서비스워커 셸에 renewal.css·버전 갱신');
ok(groups.totals.unclassified <= Math.ceil(groups.totals.items * 0.02), '품목군 확인 필요 2% 이하 (' + groups.totals.unclassified + '/' + groups.totals.items + ')');
ok(rebuyProducts.filter((p) => p.rivals).every((p) => (groups.groups.find((g) => g.slug === (renewal.products.find((e) => e.id === p.id) || {}).groupSlug) || { items: [] }).items.some((it) => it.id === p.id)), '반복구매 상품이 품목군에 들어 있음');

// ---------------------------------------------------------------- ⑧ D1 읽기 전용
const exp = read('scripts/export_rebuy_catalog.mjs');
const expSql = exp.match(/query\(`([\s\S]*?)`/g) || [];
ok(expSql.length >= 5 && expSql.every((q) => !/\b(INSERT|UPDATE|DELETE|REPLACE)\b/i.test(q)), 'export_rebuy_catalog 는 SELECT 만 (D1 쓰기 0)');
ok(!/d1|D1/i.test(read('scripts/build_rebuy_intel.py').slice(0, 1200).replace(/D1 쓰기 0/g, '')), 'build_rebuy_intel 은 정적 JSON 만 씀');

console.log((fails ? 'RENEWAL ' + fails + ' FAIL / ' : 'RENEWAL ALL PASS (') + n + (fails ? '' : ' checks)'));
process.exit(fails ? 1 : 0);
