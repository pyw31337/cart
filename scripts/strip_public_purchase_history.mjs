// scripts/strip_public_purchase_history.mjs
// 공개 파일에서 개인 구매 이력(언제 · 얼마에 샀는지)만 제거한다. 집계(평균가·횟수·주기)는 남긴다.
// 사용: node scripts/strip_public_purchase_history.mjs [--check]
//
// 가격 관측의 출처(source) 이름만으로는 구매 여부를 알 수 없다.
//   · coupang/kurly/gmarket/naver/11st/lotteon… 관측은 주문 원장에서 옮겨 온 '구매일 결제가'다.
//   · tracker 관측도 2026-11-30(실시간 확인 시작) 이전 행은 구매 기록을 옮겨 담은 것이다.
// 그래서 허용 목록(isPublicObservation)만 공개한다 — scripts/export_prices_static.py 와 같은 규칙.
import fs from 'node:fs';
import path from 'node:path';
import crypto from 'node:crypto';
import { fileURLToPath, pathToFileURL } from 'node:url';

export const FILES = [
  'data/catalog.json', 'data/limery.json', 'data/groups.json', 'data/price_crosscheck.json',
  'data/prices/series.json', 'data/renewal.json', 'data.json', 'tracker/index.html',
];
export const TRACKER_LIVE_SINCE = '2026-11-30';
const MARKET_SOURCES = new Set(['danawa', 'danawa_trend', 'enuri']);
export function isPublicObservation(date, source) {
  return MARKET_SOURCES.has(source) || (source === 'tracker' && String(date) >= TRACKER_LIVE_SINCE);
}

const rowSource = (r) => (Array.isArray(r) ? r[2] : r && r.source);
const rowKey = (r) => (Array.isArray(r) ? r[0] + '|' + r[1] : r.date + '|' + r.price);

/* 구매 행인가 — 'purchase' 라벨만 막지 않고, 허용한 출처(시세·실시간 확인) 밖은 모두 구매로 본다. */
const TREE_SOURCES = new Set(['live']);
const rowDate = (r) => (Array.isArray(r) ? r[0] : r && r.date);
const isBought = (r) => !TREE_SOURCES.has(rowSource(r)) && !isPublicObservation(rowDate(r), rowSource(r));

/** 카탈로그 계열(객체 트리) — history 의 구매 행·purchases 배열·last_purchase·구매 메모 */
export function stripTree(node) {
  let n = 0;
  if (Array.isArray(node)) { for (const x of node) n += stripTree(x); return n; }
  if (!node || typeof node !== 'object') return 0;
  for (const key of ['history', 'price_history']) {
    if (!Array.isArray(node[key])) continue;
    const bought = node[key].filter(isBought);
    if (!bought.length) continue;
    n += bought.length;
    node[key] = node[key].filter((r) => !isBought(r));
    // groups.json 의 points 는 출처 없이 history 를 합친 값 — 남은 행으로 다시 만든다
    if (key === 'history' && Array.isArray(node.points)) {
      const keep = new Set(node.history.map(rowKey));
      node.points = node.points.filter((r) => keep.has(rowKey(r)));
    }
  }
  if (Array.isArray(node.purchases) && node.purchases.length) { n += node.purchases.length; node.purchases = []; }
  if (node.last_purchase) { n += 1; node.last_purchase = null; }
  if (node.crossNote) { n += 1; delete node.crossNote; } // 구매 시기·금액을 풀어 쓴 메모
  for (const v of Object.values(node)) n += stripTree(v);
  return n;
}

function sortKeys(o) {
  return Object.fromEntries(Object.keys(o).sort().map((k) => [k, o[k]]));
}
export function stripSeries(doc) {
  let n = 0;
  for (const [id, p] of Object.entries(doc.products || {})) {
    n += (p.b || []).length;
    p.b = [];
    const keep = (p.o || []).filter((r) => isPublicObservation(r[0], r[3]));
    n += (p.o || []).length - keep.length;
    p.o = keep;
    if (!p.o.length && !(p.d || []).length) delete doc.products[id];
  }
  if (n) {
    const all = Object.values(doc.products);
    const sum = (k) => all.reduce((s, p) => s + (p[k] || []).length, 0);
    doc.counts = { products: all.length, observations: sum('o'), danawa: sum('d'), purchases: 0 };
    doc.note = '공개 카탈로그 상품의 시세 관측. 개인 구매 이력은 담지 않는다.';
    doc.contentHash = crypto.createHash('sha1').update(JSON.stringify(sortKeys(doc.products))).digest('hex').slice(0, 16);
  }
  return n;
}

/** renewal.history 는 출처가 없어 공개 시세(series)와 대조해 남긴다 */
export function stripRenewal(doc, series) {
  let n = 0;
  for (const e of doc.products || []) {
    const p = (series && series.products && series.products[e.id]) || {};
    const ok = new Set([...(p.o || []).filter((r) => isPublicObservation(r[0], r[3])), ...(p.d || [])].map(rowKey));
    const keep = (e.history || []).filter((r) => ok.has(rowKey(r)));
    n += (e.history || []).length - keep.length;
    e.history = keep;
  }
  return n;
}

/** 트래커 상품 배열 — 구매 행을 빼고 같은 오퍼의 실시간 확인가로 그래프를 채운다 */
export function stripTracker(list, series) {
  const live = new Map();
  for (const p of Object.values((series && series.products) || {})) {
    for (const r of p.o || []) {
      if (r[3] !== 'tracker' || !isPublicObservation(r[0], r[3])) continue;
      const item = String(r[4] || '').split(':').pop();
      if (item.length < 5) continue;
      if (!live.has(item)) live.set(item, new Map());
      live.get(item).set(r[0], r[1]);
    }
  }
  let n = 0;
  for (const t of list) {
    const ids = new Set(((t.url || '') + ' ' + (t.id || '')).match(/\d{5,}/g) || []);
    const rows = new Map();
    for (const id of ids) for (const [d, price] of live.get(id) || []) rows.set(d, price);
    const next = [...rows].sort((a, b) => (a[0] < b[0] ? -1 : 1)).map(([date, price]) => ({ date, price, note: '확인가' }));
    const ok = new Set(next.map(rowKey));
    n += (t.history || []).filter((r) => !ok.has(rowKey(r)) || r.note !== '확인가').length;
    t.history = next;
    if (t.lastDate) { n += 1; t.lastDate = ''; }
    if (t.crossNote) { n += 1; delete t.crossNote; }
  }
  return n;
}

const HTML_RE = /(window\.__INITIAL_PRODUCTS__ = )(\[[\s\S]*?\n\])(;)/;

export function run({ root, check = false, log = console.log }) {
  const at = (f) => path.join(root, f);
  const readJson = (f) => (fs.existsSync(at(f)) ? JSON.parse(fs.readFileSync(at(f), 'utf8')) : null);
  const series = readJson('data/prices/series.json');
  let total = 0;
  for (const file of FILES) {
    if (!fs.existsSync(at(file))) { log(file + ': 없음(건너뜀)'); continue; }
    const text = fs.readFileSync(at(file), 'utf8');
    let n = 0;
    let out = null;
    if (file.endsWith('.html')) {
      const m = HTML_RE.exec(text);
      if (!m) throw new Error(file + ': 내장 상품 목록을 찾지 못했습니다 — 검사 규칙을 고쳐 주세요');
      const list = JSON.parse(m[2]);
      n = stripTracker(list, series);
      out = text.replace(HTML_RE, () => m[1] + JSON.stringify(list, null, 2) + m[3]);
    } else {
      const doc = JSON.parse(text);
      if (file === 'data/prices/series.json') n = stripSeries(doc);
      else if (file === 'data/renewal.json') n = stripRenewal(doc, series);
      else if (file === 'data.json') n = stripTracker(doc, series);
      else n = stripTree(doc);
      // 원래 줄바꿈 모양을 지킨다(불필요한 diff 방지)
      out = /^[\[{]\s*\n/.test(text) ? JSON.stringify(doc, null, 2) + (text.endsWith('\n') ? '\n' : '') : JSON.stringify(doc);
    }
    total += n;
    log(file + ': 개인 구매 이력 ' + n + '건' + (check ? ' 발견' : ' 제거'));
    if (!check && n) fs.writeFileSync(at(file), out);
  }
  return total;
}

if (process.argv[1] && import.meta.url === pathToFileURL(path.resolve(process.argv[1])).href) {
  const check = process.argv.includes('--check');
  const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
  const total = run({ root, check });
  if (check && total > 0) { console.error('공개 파일에 개인 구매 이력이 남아 있습니다.'); process.exit(1); }
  console.log(check ? '공개 파일 개인 구매 이력 없음' : '완료: 총 ' + total + '건 제거');
}
