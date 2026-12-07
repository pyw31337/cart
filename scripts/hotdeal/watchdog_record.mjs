#!/usr/bin/env node
// scripts/hotdeal/watchdog_record.mjs — 감시가 찾은 문제를 alert_event 에 남긴다.
//   node scripts/hotdeal/watchdog_record.mjs data/hotdeals/_watchdog_events.json
// dedupe_key: hotdeal|source|<source>|<6시간 버킷> — 같은 소스로 6시간에 한 번만.
import fs from 'node:fs';
import { batch, d1Ready } from '../lib/d1.mjs';

const file = process.argv[2];
if (!file || !d1Ready()) process.exit(0);
const problems = JSON.parse(fs.readFileSync(file, 'utf8'));
const now = new Date(Date.now() + 9 * 3600 * 1000);
const nowIso = now.toISOString().replace('Z', '+09:00');
const bucket = Math.floor(Date.now() / (6 * 3600 * 1000));
const stmts = problems.map((p) => [
  `INSERT OR IGNORE INTO alert_event (alert_id, watch_id, kind, payload_json, dedupe_key, created_at, channel)
   VALUES (?, NULL, 'hotdeal-source', ?, ?, ?, 'push')`,
  [
    'hs_' + Math.random().toString(36).slice(2, 10),
    JSON.stringify({
      label: `핫딜 수집 멈춤: ${p.label}`,
      title: `${p.label} 수집이 ${p.fails}회 연속 실패${p.lastSuccess ? ` (마지막 성공 ${p.lastSuccess})` : ''}`,
      source: p.source, fails: p.fails, lastSuccess: p.lastSuccess, error: p.error,
    }),
    `hotdeal|source|${p.source}|${bucket}`,
    nowIso,
  ],
]);
await batch(stmts);
console.log(`[hotdeal] 감시 알림 ${stmts.length}건 기록`);
