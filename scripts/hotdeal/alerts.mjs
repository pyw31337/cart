#!/usr/bin/env node
// scripts/hotdeal/alerts.mjs — 핫딜 알림 판정 (목표가·키워드)
//
//   node scripts/hotdeal/alerts.mjs                  # 드라이런
//   node scripts/hotdeal/alerts.mjs --write          # alert_event 기록 + hotdeal_alarm.last_fired_at
//
// 규칙
//   · 목표가: 이 딜 가격 ≤ 목표가, 딜당 1회(쿨다운 24시간).
//   · 키워드: 알림의 키워드가 새 딜 제목에 걸리면 30분 묶음 1통(digest).
//   · dedupe_key 는 기존 규칙을 따른다: `hotdeal|종류|deal|YYYY-MM-DD`.
//   · 발송은 기존 스크립트가 맡는다: node scripts/send_alerts.mjs --send --push-only --kinds hotdeal
import fs from 'node:fs';
import { query, batch, d1Ready } from '../lib/d1.mjs';

const args = Object.fromEntries(process.argv.slice(2).map((a) => {
  const m = a.match(/^--([^=]+)(?:=(.*))?$/); return m ? [m[1], m[2] === undefined ? true : m[2]] : [a, true];
}));
const WRITE = !!args.write;
const now = new Date(Date.now() + 9 * 3600 * 1000);
const day = now.toISOString().slice(0, 10);
const nowIso = now.toISOString().replace('Z', '+09:00');

const latestPath = new URL('../../data/hotdeals/latest.json', import.meta.url);
const latest = JSON.parse(fs.readFileSync(latestPath, 'utf8'));
const deals = latest.deals || [];
const byId = new Map(deals.map((d) => [d.id, d]));

if (!d1Ready()) {
  console.error('D1 토큰이 없습니다 — 판정만 하고 끝납니다.');
  process.exit(0);
}

const alarms = await query('SELECT alarm_id, kind, deal_id, title, target, url, last_fired_at FROM hotdeal_alarm WHERE active=1');
const events = [];
const bumps = [];

for (const a of alarms) {
  if (a.kind === 'price') {
    const d = byId.get(a.deal_id);
    if (!d || d.price == null || a.target == null) continue;
    if (d.price > a.target) continue;
    if (a.last_fired_at && (Date.now() - new Date(a.last_fired_at).getTime()) < 24 * 3600 * 1000) continue;
    events.push({
      kind: 'hotdeal',
      dealId: d.id,
      payload: { label: d.title, title: d.title, price: d.price, target: a.target, url: d.url || a.url, market: d.marketLabel },
      dedupe: `hotdeal|price|${d.id}|${day}`,
    });
    bumps.push(a.alarm_id);
  }
}

const keywordAlarms = alarms.filter((a) => a.kind === 'keyword' && a.title);
const bucket = Math.floor(Date.now() / (30 * 60 * 1000));
for (const a of keywordAlarms) {
  const kw = String(a.title).toLowerCase();
  const hits = deals.filter((d) => (d.title || '').toLowerCase().includes(kw));
  if (!hits.length) continue;
  const top = hits.slice(0, 5);
  events.push({
    kind: 'hotdeal-keyword',
    dealId: `kw:${a.alarm_id}`,
    payload: {
      label: `키워드 ‘${a.title}’ 새 딜 ${hits.length}건`,
      title: `키워드 ‘${a.title}’ 새 딜 ${hits.length}건`,
      price: top[0].price, target: null,
      url: top[0].url, market: top[0].marketLabel,
      items: top.map((d) => ({ title: d.title, price: d.price, url: d.url })),
    },
    dedupe: `hotdeal|keyword|${a.alarm_id}|${bucket}`,
  });
}

if (!events.length) {
  console.log(JSON.stringify({ ok: true, alarms: alarms.length, events: 0 }));
  process.exit(0);
}

console.log(JSON.stringify({ ok: true, dryRun: !WRITE, alarms: alarms.length, events: events.map((e) => ({ kind: e.kind, label: e.payload.label, price: e.payload.price })) }, null, 1));

if (WRITE) {
  const stmts = events.map((e) => [
    `INSERT OR IGNORE INTO alert_event (alert_id, watch_id, kind, payload_json, dedupe_key, created_at, channel)
     VALUES (?, NULL, ?, ?, ?, ?, 'push')`,
    [`ha_${Math.random().toString(36).slice(2, 10)}`, e.kind, JSON.stringify(e.payload), e.dedupe, nowIso],
  ]);
  for (const id of bumps) stmts.push([`UPDATE hotdeal_alarm SET last_fired_at=? WHERE alarm_id=?`, [nowIso, id]]);
  const stmts2 = events.filter((e) => e.kind === 'hotdeal-keyword').map((e) => [
    `UPDATE hotdeal_alarm SET last_fired_at=? WHERE alarm_id=?`, [nowIso, e.dealId.replace('kw:', '')],
  ]);
  await batch(stmts.concat(stmts2));
  console.log(`[hotdeal] alert_event ${stmts.length}건 기록 (${day})`);
}
