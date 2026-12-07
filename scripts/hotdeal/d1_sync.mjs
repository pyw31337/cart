#!/usr/bin/env node
// scripts/hotdeal/d1_sync.mjs — 핫딜 피드·중고 시세의 D1 증분 반영(차이만).
//
//   node scripts/hotdeal/d1_sync.mjs            # 계획만(쓰기 0)
//   node scripts/hotdeal/d1_sync.mjs --write    # 차이만 반영(회 최대 500행)
//
// 원칙: 읽기는 정적 JSON 이 정본이고, D1 은 조회·알림 판정에 쓰는 사본이다.
// 쓰기는 딜당 1행(deal) + 출처 N행(deal_source), 중고는 (날짜·모델·변형·플랫폼) 1행.
import fs from 'node:fs';
import { batch, query, d1Ready } from '../lib/d1.mjs';

const WRITE = process.argv.includes('--write');
const MAX = 500;
const root = new URL('../../', import.meta.url);
const latest = JSON.parse(fs.readFileSync(new URL('data/hotdeals/latest.json', root), 'utf8'));
const usedIndex = JSON.parse(fs.readFileSync(new URL('data/hotdeals/used/index.json', root), 'utf8'));
const deals = latest.deals || [];

if (!d1Ready()) {
  console.error('D1 토큰이 없습니다 — 계획만 출력합니다.');
}

let existing = new Set();
if (d1Ready()) {
  try {
    const rows = await query('SELECT id, last_seen FROM deal');
    existing = new Set(rows.map((r) => `${r.id}|${r.last_seen}`));
  } catch (e) {
    console.error('D1 읽기 실패:', e.message);
  }
}

const now = latest.generatedAt || new Date().toISOString();
const changed = deals.filter((d) => !existing.has(`${d.id}|${now}`));
const plan = { deals: deals.length, changed: changed.length, usedModels: (usedIndex.models || []).length };
console.log(JSON.stringify({ ok: true, write: WRITE, ...plan }, null, 1));
if (!WRITE || !changed.length || !d1Ready()) process.exit(0);

const stmts = [];
for (const d of changed.slice(0, MAX)) {
  stmts.push([
    `INSERT INTO deal (id, signature, market, title, price, list_price, shipping, url, source, posted_at,
       first_seen, last_seen, status, group_slug, group_label, enuri_sku, image, payload)
     VALUES (?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?)
     ON CONFLICT(id) DO UPDATE SET price=excluded.price, list_price=excluded.list_price,
       last_seen=excluded.last_seen, group_slug=excluded.group_slug, group_label=excluded.group_label,
       enuri_sku=excluded.enuri_sku, image=excluded.image, payload=excluded.payload`,
    [d.id, d.signature || d.id, d.market || null, d.title, d.price || null, d.listPrice || null,
      d.shipping === undefined ? null : d.shipping, d.url || null, d.source || null, d.postedAt || null,
      d.firstSeen || now, now, 'open', d.group ? d.group.slug : null, d.group ? d.group.label : null,
      d.enuri && d.enuri.sku ? d.enuri.sku : null, d.image || null, JSON.stringify(d)],
  ]);
  for (const s of d.sources || []) {
    stmts.push([
      `INSERT OR IGNORE INTO deal_source (deal_id, source, url, posted_at) VALUES (?,?,?,?)`,
      [d.id, s.label || s.source || '?', s.url || d.url || '', s.postedAt || d.postedAt || null],
    ]);
  }
}

// 중고 시세 — 오늘 날짜의 모델·플랫폼 요약
const day = latest.date || new Date().toISOString().slice(0, 10);
for (const m of usedIndex.models || []) {
  for (const [platform, st] of Object.entries(m.platforms || {})) {
    if (!st || st.error || st.kept == null) continue;
    stmts.push([
      `INSERT OR REPLACE INTO used_price (stat_date, model_key, variant, platform, n, p25, median, p75)
       VALUES (?,?,?,?,?,?,?,?)`,
      [day, m.model, 'all', platform, st.kept || 0, null, m.median || null, null],
    ]);
  }
}

await batch(stmts);
console.log(`[hotdeal] D1 반영 ${stmts.length}행 (딜 ${Math.min(changed.length, MAX)}건)`);
