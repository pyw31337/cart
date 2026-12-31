// tests/ledger.js — 렛츠카트 공개 원장(cart_product) 규격·SDK 호환·개인정보 검사
// 규격: pyw31337/all docs/ledger-link-contract.md §3.1, lets/sdk/lets-entity.js
const fs = require('fs');
const path = require('path');
const ROOT = path.join(__dirname, '..');
let fails = 0;
const ok = (c, m) => { console.log(c ? 'ok  ' : 'FAIL', m); if (!c) fails++; };

function searchText(v) { let s = v == null ? '' : String(v); s = s.normalize('NFKC').toLowerCase(); const t = s.trim(); return t === '' ? '' : t.replace(/\s+/g, ' '); }
function shardOf(v) { const s = searchText(v); let h = 0; for (let i = 0; i < s.length;) { const cp = s.codePointAt(i); h = (h * 31 + cp) % 256; i += cp > 0xffff ? 2 : 1; } return h.toString(16).padStart(2, '0'); }

(async () => {
  const builder = await import(path.join(ROOT, 'scripts/ledger/build_ledger.mjs'));
  const privacy = await import(path.join(ROOT, 'scripts/strip_public_purchase_history.mjs'));
  const index = JSON.parse(fs.readFileSync(path.join(ROOT, 'ledger/index.json'), 'utf8'));

  // 1) index 규격
  ok(index.schema === 'lets.ledger_index.v1', 'index schema lets.ledger_index.v1');
  ok(index.owner === 'cart', 'index owner cart');
  ok(/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}\+09:00$/.test(index.updated_at), 'updated_at KST ISO');
  const kp = index.kinds && index.kinds.cart_product;
  ok(!!kp, 'kinds.cart_product 존재');
  ok(kp && kp.buckets === 256 && kp.shard_template === 'ledger/name-shards/product/{shard}.json', 'shard_template·buckets 규격');
  ok(kp && kp.landing_template === 'cart/detail.html?id={id}', 'landing_template cart/detail.html?id={id}');
  ok(Object.keys(index.kinds).join() === 'cart_product', 'cart_product 외 엔티티 없음');

  // 2) 샤드 규격
  const dir = path.join(ROOT, 'ledger/name-shards/product');
  const files = fs.readdirSync(dir).sort();
  ok(files.length === 256 && files.every((f, i) => f === i.toString(16).padStart(2, '0') + '.json'), '샤드 256개 00~ff');
  const ID = /^[a-z0-9][a-z0-9_-]*$/;
  const ALLOWED = new Set(builder.PUBLIC_FIELDS);
  const ids = new Map();
  let keys = 0, badShard = 0, badKey = 0, badId = 0, extraField = 0, badShape = 0;
  for (const f of files) {
    const sh = f.slice(0, 2);
    const table = JSON.parse(fs.readFileSync(path.join(dir, f), 'utf8'));
    if (!table || typeof table !== 'object' || Array.isArray(table)) { badShape++; continue; }
    for (const [k, rows] of Object.entries(table)) {
      keys++;
      if (k !== searchText(k)) badKey++;
      if (shardOf(k) !== sh) badShard++;
      if (!Array.isArray(rows) || !rows.length) { badShape++; continue; }
      for (const r of rows) {
        if (!r || typeof r !== 'object' || !ID.test(r.id || '') || typeof r.label !== 'string') badId++;
        for (const rk of Object.keys(r)) if (!ALLOWED.has(rk)) extraField++;
        ids.set(r.id, r);
      }
    }
  }
  ok(badShape === 0, '샤드는 {정규화이름: [레코드]} 형태');
  ok(badKey === 0, '샤드 키는 정규화된 이름');
  ok(badShard === 0, '모든 키가 해시 규칙대로 해당 버킷에 있음');
  ok(badId === 0, '모든 id가 cart_product id_pattern ^[a-z0-9][a-z0-9_-]*$ 충족');
  ok(extraField === 0, '레코드 필드는 공개 허용 목록뿐 ' + builder.PUBLIC_FIELDS.join(','));
  ok(kp && kp.count === ids.size, `index count(${kp && kp.count}) = 고유 id 수(${ids.size})`);
  ok(kp && kp.indexed_keys === keys, `index indexed_keys(${kp && kp.indexed_keys}) = 키 수(${keys})`);

  // 3) 원천: 공개 트렌딩(에누리)만. 구매 이력 기반 catalog 상품은 없어야 한다.
  const trending = JSON.parse(fs.readFileSync(path.join(ROOT, 'data/trending.json'), 'utf8'));
  const tIds = new Set(trending.items.map((x) => x.id));
  ok([...ids.keys()].every((id) => tIds.has(id) && id.startsWith('enuri-')), '모든 원장 id가 data/trending.json(에누리 공개 인기상품)에서 옴');
  const catalog = JSON.parse(fs.readFileSync(path.join(ROOT, 'data/catalog.json'), 'utf8'));
  const catIds = new Set(catalog.products.map((p) => p.id));
  ok([...ids.keys()].every((id) => !catIds.has(id)), '구매 이력 기반 catalog.json 상품 id 미포함');
  const catNames = new Set(catalog.products.map((p) => searchText(p.name)));
  const ledgerNames = new Set([...ids.values()].map((r) => searchText(r.label)));
  const overlap = [...catNames].filter((n) => ledgerNames.has(n));
  console.log('info catalog 상품명과 이름이 같은 공개 트렌딩 상품:', overlap.length);
  const probs = builder.checkLedger();
  ok(probs.length === 0, 'ledger/ 가 현재 원천으로 다시 만든 결과와 같음 ' + probs.slice(0, 3).join('; '));

  // 4) 개인정보: 원장 파일 전체에서 개인 키 0건 + 공개 검사 통과
  const personal = [];
  const walk = (n, file) => {
    if (Array.isArray(n)) return n.forEach((x) => walk(x, file));
    if (!n || typeof n !== 'object') return;
    for (const [k, v] of Object.entries(n)) { if (privacy.isPersonalKey(k, file)) personal.push(file + ':' + k); walk(v, file); }
  };
  const ledgerFiles = ['ledger/index.json', ...files.map((f) => 'ledger/name-shards/product/' + f)];
  for (const f of ledgerFiles) walk(JSON.parse(fs.readFileSync(path.join(ROOT, f), 'utf8')), f);
  ok(personal.length === 0, '원장에 개인 키 없음 ' + personal.slice(0, 5).join(','));
  const scan = [];
  for (const f of ledgerFiles) privacy.scanData(JSON.parse(fs.readFileSync(path.join(ROOT, f), 'utf8')), f, scan);
  ok(scan.length === 0, '원장 파일이 공개 산출물 검사(scanData) 통과 ' + scan.slice(0, 3).join('; '));
  // 일부러 개인 키를 넣으면 잡히는지
  const probe = [];
  privacy.scanData({ '테스트 상품': [{ id: 'enuri-1', label: 'x', purchaseCount: 2 }] }, 'ledger/name-shards/product/00.json', probe);
  privacy.scanData({ kinds: { cart_product: { orders: [] } } }, 'ledger/index.json', probe);
  ok(probe.length === 2, '원장에 개인 키(purchaseCount·orders)를 넣으면 검사가 잡아냄');
  const listed = require('child_process').execSync('git -c core.quotePath=false ls-files ledger', { cwd: ROOT, encoding: 'utf8' });
  ok(listed.includes('ledger/index.json'), 'ledger/ 가 git 추적 대상(공개 검사 목록에 포함)');

  // 5) SDK(lets-entity.js)로 읽기 — 저장소에 복사본이 있으면 그것, 없으면 내려받은 SDK
  let sdkPath = process.env.LETS_ENTITY_SDK;
  if (!sdkPath) {
    const local = path.join(ROOT, 'assets/lets-entity.js');
    sdkPath = fs.existsSync(local) ? local : null;
  }
  if (!sdkPath) {
    const cache = path.join(require('os').tmpdir(), 'lets-entity-sdk.js');
    if (!fs.existsSync(cache)) {
      const res = await fetch('https://pyw31337.github.io/lets-sdk/sdk/lets-entity.js');
      fs.writeFileSync(cache, await res.text());
    }
    sdkPath = cache;
  }
  const LE = require(sdkPath);
  ok(LE.registry.kinds.cart_product.name_index.template === 'cart/ledger/name-shards/product/{shard}.json', 'SDK name_index 경로 = 발행 경로');
  const localFetch = async (u) => {
    const rel = String(u).replace(/^https:\/\/pyw31337\.github\.io\/cart\//, '');
    const p = path.join(ROOT, rel);
    return { ok: fs.existsSync(p), status: fs.existsSync(p) ? 200 : 404, json: async () => JSON.parse(fs.readFileSync(p, 'utf8')) };
  };
  const sample = [...ids.values()].slice(0, 50);
  let byName = 0, byId = 0;
  for (const r of sample) {
    const res = await LE.resolve('cart_product', r.label, { fetch: localFetch });
    if (res.found && !res.ambiguous && res.id === r.id && res.url === 'https://pyw31337.github.io/cart/detail.html?id=' + r.id) byName++;
    if (LE.url('cart_product', r.id) === 'https://pyw31337.github.io/cart/detail.html?id=' + r.id) byId++;
  }
  ok(byName === sample.length, `SDK resolve(이름 샤드) ${byName}/${sample.length} 상세 URL 해석`);
  ok(byId === sample.length, `SDK url(id) ${byId}/${sample.length} 상세 URL 생성`);
  const miss = await LE.resolve('cart_product', '존재하지않는상품명xyz', { fetch: localFetch });
  ok(!miss.found && miss.url && miss.url.startsWith('https://pyw31337.github.io/cart/catalog/?q='), '미등록 이름은 catalog/?q= 폴백');

  console.log(fails ? `${fails} FAILED` : 'ALL PASS');
  process.exit(fails ? 1 : 0);
})().catch((e) => { console.error(e); process.exit(1); });
