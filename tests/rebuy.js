// tests/rebuy.js — 2026-12-16: 재구매 알림에서 비생필품 제외 + 절감액 기준(평균 − 현재 최저가) 검증.
//
// · 순수 판정기(functions/_lib/rebuy-filter.js): 보험·세금·구독·예약·내구재·의류는 제외,
//   소모품 가드(세제·리필·…용)와 카테고리 오분류 예외(여행·예약인데 식품)는 유지되는지.
// · API(functions/api/private/rebuy.js·summary.js): 실제 파일을 .mjs 로 복사해 부르고,
//   D1 은 node:sqlite 인메모리 DB 로 대신한다. Access 검증만 테스트용 스텁.
const fs = require('fs');
const os = require('os');
const path = require('path');
const { DatabaseSync } = require('node:sqlite');

const ROOT = path.join(__dirname, '..');
const TMP = fs.mkdtempSync(path.join(os.tmpdir(), 'cart-rebuy-'));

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
CREATE TABLE danawa_specs (product_id TEXT PRIMARY KEY, danawa_name TEXT, spec_summary TEXT, rating REAL,
  review_count INTEGER, low_price_krw INTEGER, product_url TEXT, collected_at TEXT);
CREATE TABLE rebuy_alerts (product_id TEXT PRIMARY KEY, match_product_id TEXT, market_code TEXT, buy_count INTEGER,
  avg_cycle_days REAL, last_bought TEXT, next_expected TEXT, avg_price_krw INTEGER, min_price_krw INTEGER,
  max_price_krw INTEGER, target_price_krw INTEGER, alert_state TEXT);
CREATE TABLE product_media (product_id TEXT, media_id TEXT, role TEXT, sort_order INTEGER);
CREATE TABLE media_assets (media_id TEXT PRIMARY KEY, r2_key TEXT, sha256 TEXT, mime TEXT);
CREATE TABLE orders (order_id TEXT PRIMARY KEY, market_code TEXT, order_date TEXT, paid_total_krw INTEGER);
CREATE TABLE order_items (line_id TEXT PRIMARY KEY, product_id TEXT, valid INTEGER DEFAULT 1);
CREATE TABLE ledger_shopping (entry_id TEXT PRIMARY KEY, tx_date TEXT, market_code TEXT, amount_krw INTEGER, payment_method TEXT);
CREATE TABLE ledger_matches (entry_id TEXT, order_id TEXT, market_code TEXT);
CREATE TABLE market_collection_status (market_code TEXT PRIMARY KEY, attempted_at TEXT, last_ok TEXT, rows INTEGER);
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
    };
    return api;
  }
  const wrap = (o) => ({
    all: async () => o.all(),
    bind: (...p) => wrap(o.bind(...p)),
  });
  return {
    __sq: sq,
    prepare: (sql) => wrap(prep(sql)),
    batch: async (list) => Promise.all(list.map((x) => x.all())),
  };
}

/* 오늘 기준 상대 날짜 — daysLeft 가 실행일에 흔들리지 않게 */
const TODAY = new Date(Date.now() + 9 * 3600e3).toISOString().slice(0, 10);
const dayStr = (n) => {
  const d = new Date(TODAY + 'T00:00:00Z');
  d.setUTCDate(d.getUTCDate() + n);
  return d.toISOString().slice(0, 10);
};

function seed(db) {
  const sq = db.__sq;
  const ins = (sql, ...p) => sq.prepare(sql).run(...p);
  const alert = (pid, opts) => ins(
    `INSERT INTO rebuy_alerts (product_id,match_product_id,market_code,buy_count,avg_cycle_days,last_bought,next_expected,
       avg_price_krw,min_price_krw,max_price_krw,target_price_krw,alert_state)
     VALUES (?,?,?,?,?,?,?,?,?,?,?,?)`,
    pid, opts.match === undefined ? pid : opts.match, opts.market || 'coupang', opts.buys || 3, opts.cycle || 30,
    opts.last || dayStr(-30), opts.next === undefined ? dayStr(3) : opts.next,
    opts.avg || null, opts.min || null, opts.max || null, opts.target || null, 'watch');
  const product = (pid, name, cat) => ins('INSERT INTO products (product_id,canonical_name,category_path) VALUES (?,?,?)', pid, name, cat);

  // ── 제외돼야 하는 비생필품 (사용자가 지적한 실제 행)
  product('ani', '애니카다이렉트_개인용', '기타');
  alert('ani', { market: 'naver', buys: 4, cycle: 357, next: dayStr(-1), avg: 592480, min: 465990, max: 700000 });
  product('tax', '자동차세(자동차)', '비용 > 비용·구독');
  alert('tax', { market: 'naver', buys: 3, cycle: null, next: dayStr(3), avg: 358420, min: 287020 });
  product('camp', '너른뜰 캠핑장 (충남 부여군 세도면 대흥로 163) 온수수영장글램핑 D-1 / 3명 / 26.12.25~12.27 2박', '여행·예약 > 예약');
  alert('camp', { market: 'camfit', buys: 2, cycle: 5, next: dayStr(5), avg: 420000, min: 420000 });
  product('vac', '쿠쿠 파워클린 슬림 무선청소기, 노블화이트, CVC-G820NWM', '생활 > 세제·청소');
  alert('vac', { buys: 2, cycle: 121, next: dayStr(2), avg: 400000, min: 380000 });
  product('kf', '네이버플러스 월간 이용권', '여행·예약 > 예약');
  alert('kf', { market: 'naver', buys: 9, cycle: 29, next: dayStr(8), avg: 4900, min: 4900 });

  // ── 남아야 하는 생필품 + 절감 계산 케이스
  product('milk', '곰곰 신선한 1A 우유', '식품 > 유제품');
  ins("INSERT INTO danawa_specs (product_id,danawa_name,low_price_krw) VALUES ('milk','곰곰 우유 1A 900ml',3300)");
  alert('milk', { buys: 26, cycle: 17.3, next: dayStr(1), avg: 3750, min: 3690 });
  product('grape', '당도선별 샤인머스캣, 2kg(2~4수), 1박스', '여행·예약 > 예약');   // 카테고리 오분류(식품)
  alert('grape', { buys: 7, cycle: 16.5, next: dayStr(-2), avg: 13986, min: 9900 });
  product('ramen', '오뚜기 진라면 순한맛 120g, 5개', '식품 > 가공식품');
  alert('ramen', { buys: 2, cycle: 19, next: dayStr(0), avg: 4000, min: 3500 });   // 현재 최저가 없음
  product('dterg', '프로쉬 독일 식기세척기세제 그린레몬, 540g, 2개', '생활 > 세제·청소');
  ins("INSERT INTO danawa_specs (product_id,danawa_name,low_price_krw) VALUES ('dterg','프로쉬 식기세척기세제',12000)");
  alert('dterg', { buys: 4, cycle: 86.7, next: dayStr(-1), avg: 10000, min: 9000 });  // 최저가가 평균보다 비쌈
  product('tv', '삼성 65인치 TV', '가전 > 가전·디지털');
  ins("INSERT INTO danawa_specs (product_id,danawa_name,low_price_krw) VALUES ('tv','삼성 65인치 TV',50000)");
  alert('tv', { buys: 2, cycle: 300, next: dayStr(9), avg: 300000, min: 250000 });   // 3배 초과 이상치

  ins("INSERT INTO product_media (product_id,media_id,role) VALUES ('milk','m1','primary')");
  ins("INSERT INTO media_assets (media_id,r2_key) VALUES ('m1','products/aa/milk.webp')");
  ins("INSERT INTO market_collection_status (market_code,attempted_at,last_ok,rows) VALUES ('coupang','2026-12-16','2026-12-16',10)");
}

(async () => {
  const filter = await import(path.join(TMP, 'functions/_lib/rebuy-filter.mjs'));
  const rebuy = await import(path.join(TMP, 'functions/api/private/rebuy.mjs'));
  const summary = await import(path.join(TMP, 'functions/api/private/summary.mjs'));
  const db = makeDB();
  seed(db);
  const env = { DB: db, CART_OWNER_EMAILS: 'test@letscart.local' };
  const call = (fn, url) => fn({ request: new Request(url), env });

  /* ---------------------------------------------------------------- 1. 순수 판정기 */
  const c = (name, category) => filter.classifyRebuyItem({ name, category });
  const cases = [
    ['애니카다이렉트_개인용', '기타', false, 'cost'],
    ['자동차세(자동차)', '비용 > 비용·구독', false, 'cost'],
    ['너른뜰 캠핑장 (충남 부여군 세도면 대흥로 163) 온수수영장글램핑 D-1 / 3명', '여행·예약 > 예약', false, 'travel'],
    ['네이버플러스 월간 이용권', '여행·예약 > 예약', false, 'subscription'],
    ['쿠팡안심케어 5년 무상보증II 50', '기타', false, 'service'],
    ['쿠쿠 파워클린 슬림 무선청소기, 노블화이트, CVC-G820NWM', '생활 > 세제·청소', false, 'durable'],
    ['나르왈 Freo X Ultra 흡입 물걸레 겸용 올인원 로봇청소기 + 직배수 키트3.0 세트 방문설치', '생활 > 세제·청소', false, 'service'],
    ['비스포크 1853 550 긴문형 로봇청소기장 빌트인 냉장고틈새장', '생활 > 세제·청소', false, 'durable'],
    ['나이키 우먼스 줌 보메로 프리미엄 러닝화 블루 딘트 (증정품 수납백), HQ2050-300, 275', '생활 > 홈퍼니처', false, 'fashion'],
    ['언탭트 남성용 사계절 빅사이즈 마약 면 스판 원단 바지, 40, 그레이', '패션 > 의류', false, 'fashion'],
    // 소모품 가드 — 기기 이름이 있어도 소모품이면 남긴다
    ['프로쉬 독일 식기세척기세제 그린레몬, 540g, 2개', '생활 > 세제·청소', true, null],
    ['[KF365] 에어프라이어용 미니 돈까스 500g', '가전 > 가전·디지털', true, null],
    ['퓨어퍼스트 나르왈 프레오 X 울트라 더스트백 일회용 교체 리필, 5개', '기타', true, null],
    ['프로그 라텍스 고무장갑 컴포트, 애쉬블루, 대(L), 3세트', '기타', true, null],
    ['탐사 프리미엄 발수코팅 워셔액, 1.8L, 2개', '기타', true, null],
    // 카테고리 오분류(여행·예약인데 식품) — 이름이 식품이면 남긴다. 브랜드 꼬리표([형제식탁])도 오탐 방지
    ['당도선별 샤인머스캣, 2kg(2~4수), 1박스', '여행·예약 > 예약', true, null],
    ['[형제식탁] 세척 해남 초고당도 해남 꿀고구마, 1박스, 3kg(특상)', '여행·예약 > 예약', true, null],
    ['[일상식탁] 부산식 얼큰 낙곱새', '기타', true, null],
    // 평범한 생필품
    ['곰곰 신선한 1A 우유', '식품 > 유제품', true, null],
    ['크리넥스 울트라클린 천연펄프 3겹 고급롤화장지, 27m, 30개입', '생활 > 위생', true, null],
    ['탐사 베이직 프리미엄 고양이 두부모래 7L, 복숭아향, 6개', '생활 > 반려동물', true, null],
  ];
  cases.forEach(([name, cat, keep, reason]) => {
    const v = c(name, cat);
    ok(v.keep === keep && v.reason === reason, `판정 ${keep ? '유지' : '제외'}: ${name.slice(0, 28)} (${v.reason})`);
  });

  /* ---------------------------------------------------------------- 2. /api/private/rebuy */
  const r = await (await call(rebuy.onRequestGet, 'https://letscart.pages.dev/api/private/rebuy')).json();
  ok(r.ok === true, 'rebuy 응답 ok');
  ok(r.count === 5, `rebuy count = 남은 생필품 5 (${r.count})`);
  ok(r.excluded && r.excluded.count === 5, `제외 5건 (${r.excluded && r.excluded.count})`);
  const reasons = (r.excluded && r.excluded.byReason) || {};
  ok(reasons.cost === 2 && reasons.travel === 1 && reasons.durable === 1 && reasons.subscription === 1,
    `제외 사유 집계 ${JSON.stringify(reasons)}`);

  const byId = Object.fromEntries(r.rows.map((x) => [x.id, x]));
  ['ani', 'tax', 'camp', 'vac', 'kf'].forEach((pid) => ok(!byId[pid], `제외 항목이 rows 에 없음: ${pid}`));
  ok(!r.byDue.some((x) => ['ani', 'tax', 'camp', 'vac', 'kf'].includes(x.id)), '주기 도래에 비생필품 없음');
  ok(!r.bySaving.some((x) => ['ani', 'tax', 'camp', 'vac', 'kf'].includes(x.id)), '절감 목록에 비생필품 없음');

  const milk = byId.milk;
  ok(milk && milk.saving === 450, `우유 절감 = 3750 − 3300 = 450 (${milk && milk.saving})`);
  ok(milk && milk.savingPct === 12, `우유 절감률 12% (${milk && milk.savingPct})`);
  ok(milk && milk.min === 3690 && milk.now === 3300, 'min(과거 최저)과 now(현재 최저)를 구분해 내려줌');
  const ramen = byId.ramen;
  ok(ramen && ramen.saving === 0 && ramen.min === 3500, '현재 최저가 없으면 과거 최저(3500)로 절감을 만들지 않음');
  const dterg = byId.dterg;
  ok(dterg && dterg.saving === 0, '현재 최저가가 평균보다 비싸면 절감 0');
  ok(!r.bySaving.some((x) => x.id === 'dterg' || x.id === 'ramen'), '절감 0 은 절감 목록에 없음');
  const tv = byId.tv;
  ok(tv && tv.priceFlagged === true && tv.saving === 0, '3배 초과 이상치는 priceFlagged 로 남고 절감 0 (기록 유지)');
  ok(byId.grape, '카테고리가 여행·예약이어도 식품이면 남김(샤인머스캣)');
  ok(!r.bySaving.some((x) => x.id === 'tv'), '이상치도 절감 목록엔 없음');
  ok(r.bySaving.length === 1 && r.bySaving[0].id === 'milk', 'bySaving 은 실제로 더 싼 것만');
  ok(r.potential === 450, `potential = 450 (${r.potential})`);
  ok(milk && milk.media === 'products/aa/milk.webp', '썸네일 키 유지');
  ok(r.due === 3, `due(주기 도래) 3건 — 샤인머스캣·라면·세제 (${r.due})`);

  /* ---------------------------------------------------------------- 3. /api/private/summary (요약 탭 KPI·절감 목록) */
  const s = await (await call(summary.onRequestGet, 'https://letscart.pages.dev/api/private/summary')).json();
  ok(s.ok === true, 'summary 응답 ok');
  ok(s.totals.rebuy === 5, `summary 재구매 상품군 = 5 (${s.totals.rebuy})`);
  ok(s.totals.savingPotential === 450, `summary 절감액 합계 = 450 (${s.totals.savingPotential})`);
  ok(s.savings.length === 1 && s.savings[0].product_id === 'milk' && s.savings[0].saving === 450, 'summary 절감 목록도 현재 최저가 기준');
  ok(s.savings[0] && s.savings[0].low_price_krw === 3300, 'summary 절감 행에 현재 최저가(low_price_krw) 포함');
  ok(!s.due.some((x) => ['ani', 'tax', 'camp', 'vac'].includes(x.product_id)), 'summary 오늘 챙길 것에서도 비생필품 제외');

  /* ---------------------------------------------------------------- 3-2. 확인된 '평균가 이하' 목록이 있으면 그것만 절감으로 친다 */
  const kstDay = (n) => new Date(Date.now() + 9 * 3600e3 + n * 86400e3).toISOString().slice(0, 10);
  const doc = { stats: {}, rivalAlerts: [], myAlerts: [
    { id: 'grape', price: 11000, avg: 14000, saving: 3000, pct: 21.4, priceDate: kstDay(-1) },
    { id: 'dterg', price: 5000, avg: 9000, saving: 4000, pct: 44.4, priceDate: kstDay(-32) },   // 한 달 전 가격
  ] };
  const env2 = { ...env, ASSETS: { fetch: async () => new Response(JSON.stringify(doc)) } };
  const call2 = async (fn, name) => (await fn({ request: new Request('https://letscart.pages.dev/api/private/' + name), env: env2 })).json();
  const r2 = await call2(rebuy.onRequestGet, 'rebuy');
  const s2 = await call2(summary.onRequestGet, 'summary');
  ok(r2.bySaving.length === 1 && r2.bySaving[0].id === 'grape' && r2.potential === 3000, '기준일·용량을 맞춘 목록만 절감 (오래된 최저가 차액은 제외)');
  ok(r2.bySaving[0].now === 11000 && r2.bySaving[0].nowDate === kstDay(-1), '절감 행에 가격과 확인한 날이 함께 온다');
  ok(s2.totals.savingPotential === 3000 && s2.savings.length === 1 && s2.savings[0].price_date === kstDay(-1), '요약도 같은 목록을 쓴다');

  /* ---------------------------------------------------------------- 4. 화면 문구 */
  const meHtml = fs.readFileSync(path.join(ROOT, 'me/index.html'), 'utf8');
  const meJs = fs.readFileSync(path.join(ROOT, 'assets/me-page.js'), 'utf8');
  ok(/지금 더 싸게 살 수 있는 곳/.test(meHtml), 'me/index.html 제목 = 지금 더 싸게 살 수 있는 곳');
  ok(!/갈아타면 아끼는 곳/.test(meHtml), 'me/index.html 에 갈아타면 문구 없음');
  ok(/내 평균 구매가 − 현재 최저가/.test(meHtml), 'me/index.html 부제 = 내 평균 구매가 − 현재 최저가');
  ok(/지금 더 싸게 살 수 있는 곳/.test(meJs) && !/갈아타면 아끼는 곳/.test(meJs), 'me-page.js 재구매 탭 제목 교체');
  ok(/내 평균 − 현재 최저가/.test(meJs), 'me-page.js 부제 = 내 평균 − 현재 최저가');
  ok(/지금 최저 |현재 최저가/.test(meJs), 'me-page.js 요약 절감 행이 현재 최저가를 보여 줌');
  ok(/me-page\.js\?v=20261222a/.test(meHtml), 'me-page.js 캐시 버전 갱신(구 스크립트가 남지 않게)');

  console.log(fail ? `${fail} FAILED` : 'ALL PASS');
  process.exit(fail ? 1 : 0);
})();
