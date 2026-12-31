#!/usr/bin/env node
// scripts/ledger/build_ledger.mjs — 렛츠카트 공개 원장(cart_product) 발행기
//
// 규격: pyw31337/all docs/ledger-link-contract.md §3.1 · ledger-registry.json (cart_product)
//       SDK: pyw31337/lets sdk/lets-entity.js (name_index format: ledger_shard_v1)
// 발행 파일
//   ledger/index.json                                   (schema: lets.ledger_index.v1, owner: cart)
//   ledger/name-shards/product/{00..ff}.json            (256-버킷 이름→ID 해석 샤드)
//
// 해시 규칙 (lets-entity.js shardOf() 와 동일):
//   NFKC 정규화 → 소문자 → 앞뒤 공백 제거·연속 공백 1칸 → h = (h * 31 + codePoint) % 256 → 2자리 소문자 16진수
//
// 개인정보 원칙
//   · 원천은 공개 상품 데이터 data/trending.json (에누리 쇼핑베스트·카테고리 인기) 하나뿐이다.
//   · data/catalog.json · data/groups.json 의 src=catalog · data.json · data/limery.json · D1 orders 등
//     구매 이력에서 온 상품은 넣지 않는다(그 상품이 원장에 있다는 사실만으로 구매 사실이 드러날 수 있음).
//   · 레코드는 아래 PUBLIC_FIELDS 허용 목록의 공개 상품 필드만 복사한다(허용 목록 밖 필드는 절대 복사하지 않음).
//
// 사용: node scripts/ledger/build_ledger.mjs [--check] [--out <dir>]
//   --check : 파일을 쓰지 않고, 현재 ledger/ 가 원천 데이터로 다시 만든 결과와 같은지만 검사한다.
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..', '..');
export const SOURCE_FILE = 'data/trending.json';
export const KIND = 'cart_product';
export const ID_PATTERN = /^[a-z0-9][a-z0-9_-]*$/;
export const SITE = 'https://pyw31337.github.io/cart/';
export const HASH_RULE = 'NFKC -> lowercase -> collapse whitespace; h = (h * 31 + codePoint) % 256; 2-digit lowercase hex';
// 샤드 레코드에 넣을 수 있는 공개 상품 필드(이 목록 밖은 출력하지 않는다).
export const PUBLIC_FIELDS = ['id', 'label', 'hint', 'brand', 'category', 'price', 'image', 'url'];

export function searchText(value) {
  let s = value == null ? '' : String(value);
  s = s.normalize('NFKC').toLowerCase();
  const t = s.replace(/^\s+|\s+$/g, '');
  return t === '' ? '' : t.replace(/\s+/g, ' ');
}
export function shardOf(value) {
  const s = searchText(value);
  let h = 0;
  for (let i = 0; i < s.length;) {
    const cp = s.codePointAt(i);
    h = (h * 31 + cp) % 256;
    i += cp > 0xffff ? 2 : 1;
  }
  return h.toString(16).padStart(2, '0');
}

const clean = (v) => String(v == null ? '' : v).normalize('NFKC').replace(/\s+/g, ' ').trim();
function absUrl(p) {
  const s = clean(p);
  if (!s) return '';
  if (/^https:\/\//.test(s)) return s;
  if (/^[a-z]+:/i.test(s) || s.startsWith('//')) return '';
  return SITE + s.replace(/^\.?\//, '');
}

/** 공개 트렌딩 상품 → 원장 레코드. 공개 원천(enuri)이 아니거나 ID 패턴 위반이면 null. */
export function toRecord(item) {
  if (!item || typeof item !== 'object') return null;
  if (item.platform && item.platform !== 'enuri') return null;
  const id = clean(item.id);
  const label = clean(item.title || item.name);
  if (!ID_PATTERN.test(id) || !label) return null;
  const rec = { id, label };
  const brand = clean(item.brand);
  const category = [item.categoryName, item.subCategory, item.leaf].map(clean).filter(Boolean)
    .filter((v, i, a) => a.indexOf(v) === i).join(' > ');
  const hint = [brand, clean(item.leaf || item.subCategory || item.categoryName)].filter(Boolean).join(' · ');
  if (hint) rec.hint = hint;
  if (brand) rec.brand = brand;
  if (category) rec.category = category;
  const price = Number(item.price);
  if (Number.isFinite(price) && price > 0) rec.price = Math.round(price);
  const image = absUrl(item.image);
  if (image) rec.image = image;
  rec.url = SITE + 'detail.html?id=' + encodeURIComponent(id);
  const out = {};
  for (const k of PUBLIC_FIELDS) if (rec[k] !== undefined) out[k] = rec[k];
  return out;
}

export function buildShards(items) {
  const buckets = {};
  for (let i = 0; i < 256; i++) buckets[i.toString(16).padStart(2, '0')] = {};
  const seen = new Set();
  let count = 0;
  for (const item of items) {
    const rec = toRecord(item);
    if (!rec || seen.has(rec.id)) continue;
    seen.add(rec.id);
    count++;
    const key = searchText(rec.label);
    const table = buckets[shardOf(key)];
    (table[key] = table[key] || []).push(rec);
  }
  let keys = 0;
  for (const sh of Object.keys(buckets)) {
    const sorted = {};
    for (const k of Object.keys(buckets[sh]).sort()) {
      sorted[k] = buckets[sh][k].sort((a, b) => (a.id < b.id ? -1 : a.id > b.id ? 1 : 0));
      keys++;
    }
    buckets[sh] = sorted;
  }
  return { buckets, count, keys };
}

function kstIso(d = new Date()) {
  const t = new Date(d.getTime() + 9 * 3600 * 1000);
  return t.toISOString().replace(/\.\d{3}Z$/, '+09:00');
}

export function buildIndex({ count, keys, updatedAt }) {
  return {
    schema: 'lets.ledger_index.v1',
    owner: 'cart',
    updated_at: updatedAt,
    hash_rule: HASH_RULE,
    kinds: {
      [KIND]: {
        count,
        indexed_keys: keys,
        buckets: 256,
        shard_template: 'ledger/name-shards/product/{shard}.json',
        landing_template: 'cart/detail.html?id={id}',
        fallback_url: 'cart/catalog/?q={name}',
        source: SOURCE_FILE,
      },
    },
  };
}

const shardText = (table) => JSON.stringify(table) + '\n';
const indexText = (doc) => JSON.stringify(doc, null, 2) + '\n';

export function generate({ root = ROOT, outDir = path.join(root, 'ledger'), now = new Date() } = {}) {
  const src = JSON.parse(fs.readFileSync(path.join(root, SOURCE_FILE), 'utf8'));
  const items = Array.isArray(src.items) ? src.items : [];
  const { buckets, count, keys } = buildShards(items);
  const files = new Map();
  for (const sh of Object.keys(buckets).sort()) files.set(`name-shards/product/${sh}.json`, shardText(buckets[sh]));
  // 내용이 그대로면 updated_at 을 유지해 불필요한 커밋을 만들지 않는다.
  let updatedAt = kstIso(now);
  const indexPath = path.join(outDir, 'index.json');
  if (fs.existsSync(indexPath)) {
    try {
      const prev = JSON.parse(fs.readFileSync(indexPath, 'utf8'));
      let same = true;
      for (const [rel, text] of files) {
        const p = path.join(outDir, rel);
        if (!fs.existsSync(p) || fs.readFileSync(p, 'utf8') !== text) { same = false; break; }
      }
      if (same && prev.updated_at) updatedAt = prev.updated_at;
    } catch { /* 이전 인덱스가 깨졌으면 새로 쓴다 */ }
  }
  const index = buildIndex({ count, keys, updatedAt });
  return { index, files, count, keys, sourceCount: items.length };
}

export function writeLedger(opts = {}) {
  const root = opts.root || ROOT;
  const outDir = opts.outDir || path.join(root, 'ledger');
  const g = generate({ ...opts, root, outDir });
  const shardDir = path.join(outDir, 'name-shards', 'product');
  fs.mkdirSync(shardDir, { recursive: true });
  let changed = 0;
  for (const [rel, text] of g.files) {
    const p = path.join(outDir, rel);
    if (!fs.existsSync(p) || fs.readFileSync(p, 'utf8') !== text) { fs.writeFileSync(p, text); changed++; }
  }
  // 더 이상 만들지 않는 샤드 파일 정리
  for (const f of fs.readdirSync(shardDir)) {
    if (!g.files.has('name-shards/product/' + f)) { fs.rmSync(path.join(shardDir, f)); changed++; }
  }
  const indexPath = path.join(outDir, 'index.json');
  const it = indexText(g.index);
  if (!fs.existsSync(indexPath) || fs.readFileSync(indexPath, 'utf8') !== it) { fs.writeFileSync(indexPath, it); changed++; }
  return { ...g, changed };
}

export function checkLedger(opts = {}) {
  const root = opts.root || ROOT;
  const outDir = opts.outDir || path.join(root, 'ledger');
  const problems = [];
  const indexPath = path.join(outDir, 'index.json');
  if (!fs.existsSync(indexPath)) return ['ledger/index.json 없음'];
  const prev = JSON.parse(fs.readFileSync(indexPath, 'utf8'));
  const g = generate({ root, outDir });
  for (const [rel, text] of g.files) {
    const p = path.join(outDir, rel);
    if (!fs.existsSync(p)) problems.push('없음: ledger/' + rel);
    else if (fs.readFileSync(p, 'utf8') !== text) problems.push('원천과 다름: ledger/' + rel);
  }
  const shardDir = path.join(outDir, 'name-shards', 'product');
  if (fs.existsSync(shardDir)) for (const f of fs.readdirSync(shardDir)) {
    if (!g.files.has('name-shards/product/' + f)) problems.push('예상 밖 파일: ledger/name-shards/product/' + f);
  }
  const expect = buildIndex({ count: g.count, keys: g.keys, updatedAt: prev.updated_at });
  if (indexText(expect) !== indexText(prev)) problems.push('ledger/index.json 내용이 원천과 다름');
  return problems;
}

function main() {
  const args = process.argv.slice(2);
  const outIdx = args.indexOf('--out');
  const outDir = outIdx >= 0 ? path.resolve(args[outIdx + 1]) : undefined;
  if (args.includes('--check')) {
    const problems = checkLedger({ outDir });
    if (problems.length) { console.error('ledger check FAILED'); problems.slice(0, 50).forEach((p) => console.error(' - ' + p)); process.exit(1); }
    console.log('ledger check passed');
    return;
  }
  const r = writeLedger({ outDir });
  console.log(JSON.stringify({ source: SOURCE_FILE, source_items: r.sourceCount, cart_product: r.count, indexed_keys: r.keys, files_changed: r.changed }));
}
if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) main();
