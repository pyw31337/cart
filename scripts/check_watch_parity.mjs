#!/usr/bin/env node
// scripts/check_watch_parity.mjs — 39종 트래커(data.json) ↔ D1 watch 수치 대조.
//
// 보는 것
//   · 개수·ID 일치(39종)
//   · targetPrice ↔ watch.target_krw
//   · livePrice/liveDate/liveStatus ↔ offer 최신 관측(가격·날짜·재고)
// data.json 은 읽기만 한다. exit 0 = 일치, 1 = 불일치, 2 = 관측 실패.
import fs from 'node:fs';
import { query, d1Ready, kstDate } from './lib/d1.mjs';
import { trackerFile } from './lib/tracker-file.mjs';

const FILE = process.argv.includes('--file')
  ? process.argv[process.argv.indexOf('--file') + 1]
  : trackerFile();

async function main() {
  if (!d1Ready()) { console.error('D1 토큰 없음'); process.exit(2); }
  if (!fs.existsSync(FILE)) { console.error('data.json 없음:', FILE); process.exit(2); }
  const items = JSON.parse(fs.readFileSync(FILE, 'utf8'));
  const watches = await query(
    `SELECT w.watch_id, w.product_id, w.offer_id, w.target_krw, w.status,
            (SELECT price_krw FROM price_observation x WHERE x.offer_id = w.offer_id
              ORDER BY x.observed_at DESC, x.rowid DESC LIMIT 1) AS price_krw,
            (SELECT observed_at FROM price_observation x WHERE x.offer_id = w.offer_id
              ORDER BY x.observed_at DESC, x.rowid DESC LIMIT 1) AS observed_at,
            (SELECT in_stock FROM price_observation x WHERE x.offer_id = w.offer_id
              ORDER BY x.observed_at DESC, x.rowid DESC LIMIT 1) AS in_stock
       FROM watch w WHERE w.status <> 'deleted'`);
  const byId = Object.fromEntries(watches.map((w) => [w.watch_id, w]));
  const diffs = [];
  for (const it of items) {
    const w = byId[it.id];
    if (!w) { diffs.push({ id: it.id, field: 'missing', tracker: it.livePrice, db: null }); continue; }
    if (Number(it.targetPrice) !== Number(w.target_krw)) {
      diffs.push({ id: it.id, field: 'target', tracker: it.targetPrice, db: w.target_krw });
    }
    if (Number(it.livePrice) !== Number(w.price_krw)) {
      diffs.push({ id: it.id, field: 'price', tracker: it.livePrice, db: w.price_krw });
    }
    if (String(it.liveDate || '').slice(0, 10) !== String(w.observed_at || '').slice(0, 10)) {
      diffs.push({ id: it.id, field: 'date', tracker: it.liveDate, db: w.observed_at });
    }
    const trackerOut = /품절|sold/i.test(String(it.liveStatus || ''));
    const dbOut = Number(w.in_stock) === 0;
    if (trackerOut !== dbOut) diffs.push({ id: it.id, field: 'stock', tracker: it.liveStatus, db: w.in_stock });
  }
  const extra = watches.filter((w) => !items.some((i) => i.id === w.watch_id)).map((w) => w.watch_id);
  const out = {
    today: kstDate(), tracker: items.length, watch: watches.length,
    compared: items.length - diffs.filter((d) => d.field === 'missing').length,
    diffs: diffs.slice(0, 40), diffCount: diffs.length, extraInDb: extra,
    status: diffs.length === 0 && extra.length === 0 ? 'MATCH' : 'DIFF',
  };
  if (process.argv.includes('--json')) console.log(JSON.stringify(out, null, 1));
  else {
    console.log(`# 트래커↔watch 대조 ${out.today}`);
    console.log(`- 트래커 ${out.tracker}종 · D1 watch ${out.watch}종 · 일치 ${out.compared}종`);
    if (diffs.length) diffs.forEach((d) => console.log(`  ✗ ${d.id} ${d.field}: tracker=${d.tracker} db=${d.db}`));
    if (extra.length) console.log(`  ✗ D1 에만 있는 watch: ${extra.join(', ')}`);
    console.log(diffs.length || extra.length ? 'DIFF' : 'MATCH');
  }
  process.exit(diffs.length || extra.length ? 1 : 0);
}

main().catch((e) => { console.error('FAILED', e.message); process.exit(2); });
