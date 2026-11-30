// tests/receipts.js — Phase 3 오프라인 영수증 파이프라인 테스트.
//
// · 순수 로직(receipt-core.mjs): OCR 텍스트 파싱 · 초안 검증 · 구매행 변환.
// · API(functions/api/private/receipts.js): 실제 파일을 .mjs 로 복사해 부르고,
//   D1 은 node:sqlite 인메모리로 대신한다(Access 검증만 테스트용 스텁).
const fs = require('fs');
const os = require('os');
const path = require('path');
const { DatabaseSync } = require('node:sqlite');

const ROOT = path.join(__dirname, '..');
const TMP = fs.mkdtempSync(path.join(os.tmpdir(), 'cart-receipt-'));

function copyTree(src, dst) {
  fs.mkdirSync(dst, { recursive: true });
  for (const ent of fs.readdirSync(src, { withFileTypes: true })) {
    const s = path.join(src, ent.name);
    const d = path.join(dst, ent.name);
    if (ent.isDirectory()) copyTree(s, d);
    else if (ent.name.endsWith('.js') || ent.name.endsWith('.mjs')) {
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
CREATE TABLE purchase (purchase_id TEXT PRIMARY KEY, market_code TEXT, order_no TEXT, ordered_at TEXT,
  paid_total_krw INTEGER, line_count INTEGER, status TEXT, source TEXT, source_ref TEXT, raw_hash TEXT,
  superseded_by TEXT, created_at TEXT);
CREATE TABLE purchase_line (line_id TEXT PRIMARY KEY, purchase_id TEXT, product_id TEXT, offer_id TEXT,
  product_raw TEXT, option_name TEXT, qty INTEGER, unit_price_krw INTEGER, paid_krw INTEGER,
  discount_krw INTEGER, unit_json TEXT, item_status TEXT, match_confidence REAL, raw_json TEXT);
CREATE TABLE receipt (receipt_id TEXT PRIMARY KEY, status TEXT, market_code TEXT, store_name TEXT,
  purchased_at TEXT, total_krw INTEGER, item_count INTEGER, image_key TEXT, image_bytes INTEGER,
  ocr_engine TEXT, ocr_confidence REAL, ocr_text TEXT, purchase_id TEXT, created_at TEXT, updated_at TEXT);
CREATE TABLE receipt_line (line_id TEXT PRIMARY KEY, receipt_id TEXT, seq INTEGER, product_raw TEXT,
  qty INTEGER, unit_price_krw INTEGER, paid_krw INTEGER, is_discount INTEGER, note TEXT);
CREATE TABLE products (product_id TEXT PRIMARY KEY, canonical_name TEXT);
CREATE TABLE watch (watch_id TEXT PRIMARY KEY, product_id TEXT, status TEXT);
CREATE TABLE price_observation (obs_id TEXT PRIMARY KEY, product_id TEXT);
CREATE TABLE link_state (id INTEGER PRIMARY KEY, revision INTEGER NOT NULL, base_rev INTEGER,
  generated_at TEXT, checksum TEXT, counts_json TEXT);
CREATE TABLE link_change (rev INTEGER NOT NULL, kind TEXT NOT NULL, id TEXT NOT NULL,
  op TEXT NOT NULL DEFAULT 'upsert', at TEXT, PRIMARY KEY (rev, kind, id));
`;

function makeDB() {
  const sq = new DatabaseSync(':memory:');
  sq.exec(SCHEMA);
  const norm = (sql) => sql.replace(/\s+/g, ' ').trim();
  function prep(sql) {
    const s = norm(sql);
    let params = [];
    const api = {
      bind(...p) { params = p; return api; },
      all() { try { return { results: sq.prepare(s).all(...params) }; } catch (e) { throw new Error('SQL all: ' + e.message + ' :: ' + s); } },
      first() { try { return sq.prepare(s).all(...params)[0] || null; } catch (e) { throw new Error('SQL first: ' + e.message + ' :: ' + s); } },
      run() { try { const r = sq.prepare(s).run(...params); return { meta: { changes: Number(r.changes) } }; } catch (e) { throw new Error('SQL run: ' + e.message + ' :: ' + s); } },
    };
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

const RECEIPT_TEXT = `이마트 포천점
2026-11-07 14:32
사업자번호 123-45-67890
대표 김대표
TEL 031-000-0000
노브랜드 미네랄워터 2L*6    2   2,990   5,980
델몬트 제주감귤 1.5L      1   3,480   3,480
해태 홈런볼 초코 128g      3   1,250   3,750
포인트 적립            120
합계                 13,210
카드    13,210
TOTAL 13,210
`;

(async () => {
  const core = await import(path.join(TMP, 'functions/_lib/receipt-core.mjs'));
  const api = await import(path.join(TMP, 'functions/api/private/receipts.mjs'));
  const db = makeDB();
  db.__sq.prepare('INSERT INTO link_state (id,revision,base_rev,generated_at) VALUES (1,7,0,?)')
    .run(new Date().toISOString());
  const env = { DB: db };  // R2 없음 — 이미지 없이도 초안/적재가 되어야 한다
  const call = (method, body, qs) => api[
    method === 'GET' ? 'onRequestGet' : method === 'POST' ? 'onRequestPost' : 'onRequestDelete'
  ]({
    request: new Request('https://x/api/private/receipts' + (qs || ''), {
      method, headers: { 'Content-Type': 'application/json' },
      body: body ? JSON.stringify(body) : undefined,
    }),
    env,
  }).then(async (r) => ({ status: r.status, body: await r.json() }));

  /* ---------------------------------------------------------- 1. 파싱 */
  const parsed = core.parseReceiptText(RECEIPT_TEXT);
  ok(parsed.marketCode === 'emart', 'OCR 텍스트에서 마트를 읽는다(이마트)');
  ok(parsed.purchasedAt === '2026-11-07', '구매일을 읽는다');
  ok(parsed.totalKrw === 13210, '합계를 읽는다(13,210)');
  ok(parsed.lines.length === 3, '상품 줄 3개만 남는다(헤더·적립·카드 제외) — ' + parsed.lines.length);
  const water = parsed.lines[0];
  ok(water.name.startsWith('노브랜드') && water.qty === 2 && water.unitKrw === 2990 && water.paidKrw === 5980,
    '수량·단가·금액을 나눠 읽는다');
  ok(parsed.lines.reduce((s, l) => s + l.paidKrw, 0) === 13210, '줄 합계가 합계와 같다');
  ok(!parsed.lines.some((l) => /사업자|TEL|카드/.test(l.name)), '사업자·전화·카드 줄은 상품이 아니다');

  const discountText = `메가마트 부산점\n2026.10.02\n사과 1.5kg   1   7,900   7,900\n쿠폰 할인            -1,000\n합계            6,900`;
  const d2 = core.parseReceiptText(discountText);
  ok(d2.marketCode === 'megamart', '메가마트도 읽는다');
  ok(d2.purchasedAt === '2026-10-02', '점 표기 날짜를 읽는다');
  ok(d2.lines.length === 2 && d2.lines[1].paidKrw === -1000 && d2.lines[1].isDiscount,
    '할인 줄은 음수·isDiscount 로 남는다');
  ok(d2.totalKrw === 6900, '할인 후 합계를 읽는다');

  /* ---------------------------------------------------------- 2. 검증 */
  const bad = core.validateDraft({ marketCode: '', purchasedAt: '2026-13-40', totalKrw: -5, lines: [] });
  ok(!bad.ok && bad.errors.length >= 3, '마트·날짜·금액 오류를 모두 잡는다');
  const good = core.validateDraft({ marketCode: 'emart', purchasedAt: '2026-11-07', totalKrw: 13210, lines: parsed.lines });
  ok(good.ok, '정상 초안은 통과한다');
  const mismatch = core.validateDraft({ marketCode: 'emart', purchasedAt: '2026-11-07', totalKrw: 90000, lines: parsed.lines });
  ok(mismatch.ok && mismatch.warnings.length > 0, '줄 합계와 다르면 경고만 남긴다');

  /* ---------------------------------------------------------- 3. parse 액션 */
  const p = await call('POST', { action: 'parse', text: RECEIPT_TEXT });
  ok(p.status === 200 && p.body.draft.totalKrw === 13210, 'API parse 가 초안을 돌려준다');

  /* ---------------------------------------------------------- 4. 초안 저장 */
  const saved = await call('POST', {
    action: 'save',
    draft: { marketCode: 'emart', storeName: '이마트 포천점', purchasedAt: '2026-11-07', totalKrw: 13210,
      ocrEngine: 'tesseract-js', ocrText: RECEIPT_TEXT, lines: parsed.lines },
  });
  ok(saved.status === 200 && /^rcpt_[0-9a-f]{16}$/.test(saved.body.receiptId), '초안 ID 를 만든다');
  const rid = saved.body.receiptId;
  const list1 = await call('GET');
  ok(list1.body.receipts.length === 1 && list1.body.receipts[0].status === 'draft', '목록에 초안이 보인다');
  ok(list1.body.markets.emart === '이마트', '마트 이름표를 함께 준다(코드 노출 방지)');

  const one = await call('GET', null, '?id=' + rid);
  ok(one.body.receipt.lines.length === 3, '초안 상세에 라인 3개');
  ok(one.body.receipt.hasImage === false, 'R2 가 없으면 이미지 없이 저장된다');

  /* ---------------------------------------------------------- 5. 수정 */
  const edited = parsed.lines.slice(0, 2).concat([{ name: '초콜릿 과자 128g', qty: 3, unitKrw: 1250, paidKrw: 3750 }]);
  const save2 = await call('POST', {
    action: 'save', receiptId: rid,
    draft: { marketCode: 'emart', storeName: '이마트 포천점', purchasedAt: '2026-11-07', totalKrw: 13210, lines: edited },
  });
  ok(save2.status === 200 && save2.body.receiptId === rid, '같은 ID 로 초안을 고친다');
  const one2 = await call('GET', null, '?id=' + rid);
  ok(one2.body.receipt.lines[2].name === '초콜릿 과자 128g', '고친 라인이 반영된다');

  /* ---------------------------------------------------------- 6. 확인 적재 */
  const c1 = await call('POST', { action: 'confirm', receiptId: rid });
  ok(c1.status === 200 && c1.body.status === 'confirmed', '확인하면 적재된다');
  ok(c1.body.purchaseId === 'receipt:' + rid, '구매 ID 는 영수증에서 결정적으로 만든다');
  const rows = db.__sq.prepare("SELECT * FROM purchase WHERE purchase_id=?").all(c1.body.purchaseId);
  ok(rows.length === 1 && rows[0].market_code === 'emart' && rows[0].paid_total_krw === 13210,
    'purchase 행의 마트·금액이 초안과 같다');
  ok(rows[0].source === 'receipt' && rows[0].status === 'receipt', '원천은 receipt 로 남는다');
  const lines = db.__sq.prepare("SELECT * FROM purchase_line WHERE purchase_id=?").all(c1.body.purchaseId);
  ok(lines.length === 3, '라인 3개가 적재된다');
  ok(lines.reduce((s, l) => s + l.paid_krw, 0) === 13210, '라인 금액 합이 총액과 같다');
  const rev = db.__sq.prepare('SELECT revision FROM link_state WHERE id=1').get().revision;
  ok(rev === 8, '적재 시 링크 revision 을 올린다 — ' + rev);

  const c2 = await call('POST', { action: 'confirm', receiptId: rid });
  ok(c2.status === 200 && c2.body.already === true, '두 번 확인해도 한 번만 적재된다');
  ok(db.__sq.prepare('SELECT COUNT(*) n FROM purchase').get().n === 1, '구매 행이 중복되지 않는다');
  ok(db.__sq.prepare('SELECT COUNT(*) n FROM purchase_line').get().n === 3, '라인도 중복되지 않는다');

  const editAfter = await call('POST', {
    action: 'save', receiptId: rid,
    draft: { marketCode: 'emart', purchasedAt: '2026-11-07', totalKrw: 13210, lines: parsed.lines },
  });
  ok(editAfter.status === 409, '적재된 영수증은 고칠 수 없다');
  const delConfirmed = await call('DELETE', null, '?id=' + rid);
  ok(delConfirmed.status === 409, '적재된 영수증은 버릴 수 없다');

  /* ---------------------------------------------------------- 7. 초안 버리기 */
  const draft2 = await call('POST', {
    action: 'save',
    draft: { marketCode: 'homeplus', purchasedAt: '2026-11-20', totalKrw: 4500,
      lines: [{ name: '우유 1L', qty: 1, paidKrw: 4500 }] },
  });
  const rid2 = draft2.body.receiptId;
  const del = await call('DELETE', null, '?id=' + rid2);
  ok(del.status === 200, '초안은 버릴 수 있다');
  const list2 = await call('GET');
  ok(!list2.body.receipts.some((r) => r.receiptId === rid2), '버린 초안은 목록에서 빠진다');
  ok(db.__sq.prepare('SELECT COUNT(*) n FROM receipt WHERE receipt_id=?').get(rid2).n === 1,
    '행은 지우지 않고 status 로만 남긴다');

  /* ---------------------------------------------------------- 8. 잘못된 입력 */
  const badSave = await call('POST', { action: 'save', draft: { marketCode: 'nope', purchasedAt: 'x', totalKrw: 1, lines: [] } });
  ok(badSave.status === 400, '마트·날짜가 틀리면 400');
  const badConfirm = await call('POST', { action: 'confirm', receiptId: 'rcpt_zzzz' });
  ok(badConfirm.status === 400, 'ID 형식이 틀리면 400');
  const missing = await call('GET', null, '?id=rcpt_0000000000000000');
  ok(missing.status === 404, '없는 영수증은 404');

  /* ---------------------------------------------------------- 9. 화면 구조 */
  const html = fs.readFileSync(path.join(ROOT, 'my/index.html'), 'utf8');
  ok(/data-tab="receipts"/.test(html), '탭에 영수증 버튼이 있다');
  ok(/id="view-receipts"/.test(html), '영수증 화면 섹션이 있다');
  const ids = ['rcpFile', 'rcpPick', 'rcpPreview', 'rcpMarkets', 'rcpStore', 'rcpDate', 'rcpTotal',
    'rcpLines', 'rcpAddLine', 'rcpSave', 'rcpConfirm', 'rcpDiscard', 'rcpList', 'rcpStatus'];
  const missingIds = ids.filter((id) => !new RegExp('id="' + id + '"').test(html));
  ok(!missingIds.length, '영수증 화면에 필요한 요소가 모두 있다' + (missingIds.length ? ' — 없음: ' + missingIds : ''));
  ok(/receipt\.js/.test(html), '영수증 스크립트가 페이지에 연결돼 있다');
  const js = fs.readFileSync(path.join(ROOT, 'my/my.js'), 'utf8');
  ok(/tab === "receipts" && window\.LCReceipt/.test(js), '탭을 열 때 영수증 모듈을 부른다');
  ok(/"receipts"\]/.test(js), '탭 전환 목록에 영수증이 들어 있다');

  console.log(fail ? 'RECEIPTS FAIL ' + fail : 'RECEIPTS ALL PASS');
  process.exit(fail ? 1 : 0);
})();
