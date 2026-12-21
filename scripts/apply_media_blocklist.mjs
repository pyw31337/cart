#!/usr/bin/env node
// data/media_blocklist.json 을 이미 만들어진 정적 데이터에 즉시 적용한다(멱등).
//   blocked   → 사진 제거(이름 기반 썸네일/아이콘으로 대체)
//   overrides → 확인된 올바른 사진으로 교체
// 사용: node scripts/apply_media_blocklist.mjs [--dry]
import { readFileSync, writeFileSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const DRY = process.argv.includes('--dry');
const list = JSON.parse(readFileSync(path.join(ROOT, 'data/media_blocklist.json'), 'utf8'));
const blocked = new Set(list.blocked || []);
const over = list.overrides || {};
const catalog = JSON.parse(readFileSync(path.join(ROOT, 'data/catalog.json'), 'utf8'));
const base = String(catalog.mediaBase || 'https://letscart.pages.dev/media/').replace(/\/?$/, '/');

let total = 0;
function fix(obj) {
  if (Array.isArray(obj)) { obj.forEach(fix); return; }
  if (!obj || typeof obj !== 'object') return;
  const pid = obj.id; // productId 는 경쟁 알림(rivalAlerts)의 키 — 그 image 는 경쟁 상품 사진이라 건드리지 않는다
  if (typeof pid === 'string' && (blocked.has(pid) || over[pid])) {
    const val = over[pid];
    for (const k of ['media', 'image', 'img']) {
      if (!(k in obj)) continue;
      const next = val ? (k === 'media' ? val : base + val) : (k === 'media' ? null : k === 'img' ? null : '');
      if (obj[k] !== next && !(blocked.has(pid) && !obj[k])) { obj[k] = next; total++; }
    }
  }
  for (const v of Object.values(obj)) fix(v);
}
for (const f of ['catalog', 'groups', 'limery', 'renewal', 'renewal_alerts']) {
  const file = path.join(ROOT, `data/${f}.json`);
  const raw = readFileSync(file, 'utf8');
  const data = JSON.parse(raw);
  const before = total;
  fix(data);
  console.log(`${f}.json: ${total - before}곳`);
  if (!DRY && total !== before) writeFileSync(file, JSON.stringify(data) + (raw.endsWith('\n') ? '\n' : ''));
}
console.log(DRY ? '(dry) 총 ' + total : '적용 총 ' + total);
