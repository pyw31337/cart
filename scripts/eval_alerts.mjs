#!/usr/bin/env node
// scripts/eval_alerts.mjs — 렛츠카트 추적 알림 판정 (Phase 2)
//
// 하는 일
//   1) (--sync) 트래커 data.json 의 오늘 수집가를 price_observation 에 append 한다.
//      · data.json 은 **읽기만** 한다(09:00 수집 스케줄이 쓰는 파일).
//      · 39종 watch 의 offer 기준, 같은 날짜·같은 값이 이미 있으면 쓰지 않는다.
//   2) watch · 최근 관측 · rebuy_cycle 로 조건을 판정한다(functions/_lib/watch-core.mjs 와 같은 규칙).
//   3) (--write) alert_event 에 INSERT OR IGNORE — dedupe_key + 쿨다운이 중복을 막는다.
//   4) 피클 다이제스트(JSON·Markdown)를 reports/letscart-alerts/ 에 쓴다. 저장소에는 넣지 않는다(개인 알림).
//
// 사용
//   node scripts/eval_alerts.mjs --sync --write            # 매일 09:10 (스케줄)
//   node scripts/eval_alerts.mjs                           # 드라이런(쓰기 없음)
//   node scripts/eval_alerts.mjs --sync --write --json     # 기계 판독용 요약만
import fs from 'node:fs';
import path from 'node:path';
import crypto from 'node:crypto';
import { query, batch, d1Ready, kstDate, kstNow } from './lib/d1.mjs';

// 쓰기 예산 가드 — D1 무료 한도는 하루 10만 행(09:00 KST 리셋)이다. 이 스크립트는 보통
// 추적 수(≈40) × 2 + 알림 몇 행이라 100행 안팎이지만, 추적이 폭증했을 때 조용히 만 행을
// 쓰지 않도록 상한을 두고 멈춘다(`docs/d1-write-budget.md`).
const MAX_WRITE_STMTS = 5000;
function guardBudget(n) {
  if (n > MAX_WRITE_STMTS) {
    throw new Error(`쓰기 예산 초과: ${n}행 > 이 실행 상한 ${MAX_WRITE_STMTS}행 — 멈췄습니다`);
  }
}
import { evaluateAll, dedupeKey, kstDate as coreDate } from '../functions/_lib/watch-core.mjs';
import { trackerFile } from './lib/tracker-file.mjs';

const ROOT = path.resolve(path.dirname(new URL(import.meta.url).pathname), '..');
const args = Object.fromEntries(process.argv.slice(2).map((a) => {
  const m = a.match(/^--([^=]+)(?:=(.*))?$/);
  return m ? [m[1], m[2] === undefined ? true : m[2]] : [a, true];
}));
const DO_WRITE = !!args.write && !args['dry-run'];
const DO_SYNC = !!args.sync;
const JSON_ONLY = !!args.json;
const TRACKER = String(args.tracker || trackerFile());
const RIVAL_ALERTS = path.join(ROOT, 'data/renewal_alerts.json');

/* 동종 타사 평균가 이하 알림 — `scripts/build_rebuy_intel.py` 가 만든 정적 JSON.
   타사 상품이 자기 수집 시계열 평균가보다 3% 이상 싸졌을 때만 후보로 올린다(같은 타사 상품은 가장 크게 싸진 한 번만). */
function loadRivalCandidates() {
  try {
    const doc = JSON.parse(fs.readFileSync(RIVAL_ALERTS, 'utf8'));
    const seen = new Set();
    const list = (doc.rivalAlerts || [])
      .filter((a) => a && a.rivalId && Number(a.belowPct) >= 3)
      .sort((a, b) => Number(b.belowPct) - Number(a.belowPct));
    const out = [];
    for (const a of list) {
      if (seen.has(a.rivalId)) continue;
      seen.add(a.rivalId);
      out.push({
        watchId: 'rival:' + a.productId + ':' + a.rivalId, kind: 'rival',
        price: Number(a.price), target: Number(a.avg), pct: -Number(a.belowPct),
        reason: '동종 타사 평균가 대비 ' + a.belowPct + '% 저렴 · ' + (a.productName || ''),
        label: a.rivalName + ' (' + (a.productName || '내 반복구매') + ' 동종)',
        productId: a.productId, rivalId: a.rivalId, rivalName: a.rivalName, belowPct: a.belowPct,
        unitPrice: a.unitPrice, unitLabel: a.unitLabel, url: a.url || a.catalogUrl || null,
        channel: 'pickle',
      });
      if (out.length >= 15) break;
    }
    return out;
  } catch (e) { return []; }
}

const sha1 = (s) => crypto.createHash('sha1').update(String(s)).digest('hex');
const CHUNK = 90;
const chunks = (a, n = CHUNK) => { const o = []; for (let i = 0; i < a.length; i += n) o.push(a.slice(i, i + n)); return o; };

function log(...a) { if (!JSON_ONLY) console.error(...a); }

/* ------------------------------------------------------------ sync tracker */
async function syncTracker() {
  const out = { file: TRACKER, imported: 0, skipped: 0, missing: [], targetDiff: [] };
  if (!fs.existsSync(TRACKER)) { out.error = 'tracker data.json 없음'; return out; }
  let items = [];
  try { items = JSON.parse(fs.readFileSync(TRACKER, 'utf8')); } catch (e) { out.error = 'parse: ' + e.message; return out; }
  if (!Array.isArray(items)) { out.error = 'data.json 형식이 배열이 아님'; return out; }
  const watches = await query('SELECT watch_id, product_id, offer_id, target_krw FROM watch WHERE status <> \'deleted\'');
  const byId = Object.fromEntries(watches.map((w) => [w.watch_id, w]));
  const stmts = [];
  const cand = [];
  for (const it of items) {
    const w = byId[it.id];
    if (!w || !w.offer_id) { out.missing.push(it.id); continue; }
    const price = Number(it.livePrice);
    const day = String(it.liveDate || '').slice(0, 10) || kstDate();
    if (!isFinite(price) || price <= 0) { out.missing.push(it.id); continue; }
    if (w.target_krw !== null && Number(it.targetPrice) !== Number(w.target_krw)) {
      out.targetDiff.push({ id: it.id, watch: Number(w.target_krw), tracker: Number(it.targetPrice) });
    }
    const status = String(it.liveStatus || '');
    const inStock = /품절|soldout|sold_out/i.test(status) ? 0 : 1;
    const obsId = `trk:${w.offer_id}:${day}`;
    cand.push({ obsId, offerId: w.offer_id, productId: w.product_id,
      price: Math.round(price), inStock, day, status: status || null });
    stmts.push({
      sql: `INSERT OR IGNORE INTO price_observation
              (obs_id, offer_id, product_id, source, price_krw, in_stock, observed_at, collector, note)
            VALUES (?, ?, ?, 'tracker', ?, ?, ?, 'tracker-live', ?)`,
      params: [obsId, w.offer_id, w.product_id, Math.round(price), inStock, day, status || null],
    });
    stmts.push({ sql: 'UPDATE offer SET last_seen = ? WHERE offer_id = ?', params: [day, w.offer_id] });
  }
  // 이미 들어 있는 관측은 INSERT OR IGNORE 로 조용히 건너뛰므로, 몇 건이 실제로 새로
  // 들어가는지는 미리 존재 여부를 읽어야 알 수 있다. (예전에는 `cand` 를 채우지 않고
  // `out.newRows` 라는 없는 값을 읽어 imported·observed 가 늘 0 으로 찍혔다.)
  out.observed = cand.length;
  const existing = new Set();
  const ids = [...new Set(cand.map((c) => c.obsId))];
  for (const part of chunks(ids)) {
    const ph = part.map(() => '?').join(',');
    const rows = await query(`SELECT obs_id FROM price_observation WHERE obs_id IN (${ph})`, part);
    rows.forEach((r) => existing.add(r.obs_id));
  }
  const fresh = cand.filter((c) => !existing.has(c.obsId));
  out.skipped = cand.length - fresh.length;
  out.newRows = fresh.length;
  out.imported = fresh.length;
  if (DO_WRITE && stmts.length) {
    guardBudget(stmts.length);
    for (const part of chunks(stmts, 40)) await batch(part);
  }
  out.items = items.length;
  return out;
}

/* ------------------------------------------------------------ load */
async function loadContext() {
  const watches = await query(
    `SELECT w.watch_id, w.product_id, w.offer_id, w.target_krw, w.target_discount_pct,
            w.restock_only, w.notify, w.status, p.canonical_name, p.unit_label,
            o.market_code, o.market_item_id, o.url
       FROM watch w LEFT JOIN products p ON p.product_id = w.product_id
       LEFT JOIN offer o ON o.offer_id = w.offer_id
      WHERE w.status = 'active'`);

  const offers = [...new Set(watches.map((w) => w.offer_id).filter(Boolean))];
  const obs = [];
  for (const part of chunks(offers)) {
    const ph = part.map(() => '?').join(',');
    const rows = await query(
      `SELECT offer_id, product_id, source, price_krw, in_stock, observed_at, collector
         FROM price_observation
        WHERE offer_id IN (${ph}) AND observed_at >= date('now','+9 hours','-120 days')
        ORDER BY observed_at ASC, rowid ASC`, part);
    obs.push(...rows);
  }

  const products = [...new Set(watches.map((w) => w.product_id).filter(Boolean))];
  const cycles = [];
  for (const part of chunks(products)) {
    const ph = part.map(() => '?').join(',');
    cycles.push(...await query(
      `SELECT product_id, median_cycle_days, next_expected, last_bought, buy_count
         FROM rebuy_cycle WHERE product_id IN (${ph})`, part));
  }

  const recent = await query(
    `SELECT watch_id, kind, payload_json, created_at FROM alert_event
      WHERE created_at >= datetime('now','+9 hours','-10 days')`).catch(() => []);
  const recentRows = recent.map((r) => {
    let p = {};
    try { p = r.payload_json ? JSON.parse(r.payload_json) : {}; } catch (e) { p = {}; }
    return { watch_id: r.watch_id, kind: r.kind, price: p.price || null, at: r.created_at };
  });
  return { watches, obs, cycles, recent: recentRows };
}

/* ------------------------------------------------------------ write */
async function writeAlerts(cands, watches) {
  const byWatch = Object.fromEntries(watches.map((w) => [w.watch_id, w]));
  const now = kstNow();
  const stmts = [];
  const rows = [];
  for (const c of cands) {
    const w = byWatch[c.watchId] || {};
    const dedupe = dedupeKey({ watchId: c.watchId, kind: c.kind, price: c.price, date: coreDate() });
    const payload = {
      label: w.canonical_name || c.label || c.watchId,
      price: c.price, target: c.target || w.target_krw || null, pct: c.pct === undefined ? null : c.pct,
      reason: c.reason || null, market: w.market_code || (c.kind === 'rival' ? '동종 타사' : null), url: c.url || w.url || null,
      observed_at: c.observedAt || null, unit: w.unit_label || null,
      ...(c.kind === 'rival' ? { rival: true, productId: c.productId, rivalId: c.rivalId, belowPct: c.belowPct } : {}),
    };
    const alertId = 'al_' + sha1(dedupe).slice(0, 20);
    rows.push({ alertId, dedupe, kind: c.kind, watchId: c.watchId, payload });
    stmts.push({
      sql: `INSERT OR IGNORE INTO alert_event
              (alert_id, watch_id, kind, payload_json, dedupe_key, created_at, sent_at, channel)
            VALUES (?, ?, ?, ?, ?, ?, NULL, ?)`,
      params: [alertId, c.watchId, c.kind, JSON.stringify(payload), dedupe, now, c.channel || 'pickle'],
    });
  }
  if (DO_WRITE && stmts.length) {
    // revision 을 먼저 올리고, 같은 배치에서 알림·개정 기록을 남긴다(증분 계약 changes 의 근거).
    const revStmt = {
      sql: 'UPDATE link_state SET revision = revision + 1, generated_at = ? WHERE id = 1',
      params: [now],
    };
    const changeStmts = rows.map((r) => ({
      sql: `INSERT OR REPLACE INTO link_change (rev, kind, id, op, at)
            VALUES ((SELECT revision FROM link_state WHERE id = 1), 'alert', ?, 'upsert', ?)`,
      params: [r.alertId, now],
    }));
    guardBudget(1 + changeStmts.length + stmts.length);
    for (const part of chunks([revStmt, ...changeStmts, ...stmts], 40)) await batch(part);
    try {
      const counts = {};
      for (const t of ['products', 'purchase', 'purchase_line', 'price_observation', 'watch', 'offer', 'rebuy_cycle', 'alert_event']) {
        const r = await query(`SELECT COUNT(*) AS n FROM ${t}`);
        counts[t] = r[0] ? r[0].n : 0;
      }
      await batch([{
        sql: 'UPDATE link_state SET checksum = ?, counts_json = ? WHERE id = 1',
        params: ['sha256:r' + sha1(now).slice(0, 12), JSON.stringify(counts)],
      }]).catch(() => {});
    } catch (e) { /* counts 실패는 계약 본문을 막지 않는다 */ }
  }
  return rows;
}

/* ------------------------------------------------------------ digest */
function buildDigest({ cands, watches, sync, written, today, todayAlerts }) {
  const byWatch = Object.fromEntries(watches.map((w) => [w.watch_id, w]));
  const order = ['restock', 'price', 'surge', 'cycle', 'rival'];
  const label = { restock: '재입고', price: '목표가 이하', surge: '급등락', cycle: '구매 주기 도래', rival: '동종 타사 평균가 이하' };
  const groups = {};
  order.forEach((k) => { groups[k] = []; });
  cands.forEach((c) => { (groups[c.kind] = groups[c.kind] || []).push(c); });
  const line = (c) => {
    const w = byWatch[c.watchId] || {};
    const name = w.canonical_name || c.label || c.watchId;
    const price = c.price ? Number(c.price).toLocaleString('ko-KR') + '원' : '';
    const tgt = (c.target || w.target_krw) ? (c.kind === 'rival' ? '평균 ' : '목표 ') + Number(c.target || w.target_krw).toLocaleString('ko-KR') + '원' : '';
    const market = w.market_code || (c.kind === 'rival' ? '동종 타사' : '');
    const url = c.url || w.url;
    return `- **${name}** ${price}${tgt ? ' (' + tgt + ')' : ''} — ${c.reason || ''}${market ? ' · ' + market : ''}${url ? ' · ' + url : ''}`;
  };
  const lines = [`# 렛츠카트 추적 알림 — ${today}`, ''];
  if (sync) {
    lines.push(`- 트래커 동기화: ${sync.items || 0}종 중 ${sync.imported || 0}건 신규 관측${sync.skipped ? ` (이미 반영 ${sync.skipped}건)` : ''}${sync.missing && sync.missing.length ? ` (watch 미연결 ${sync.missing.length}종)` : ''}`);
    if (sync.targetDiff && sync.targetDiff.length) {
      lines.push(`- 목표가 불일치 ${sync.targetDiff.length}건: ` + sync.targetDiff.map((d) => `${d.id}(watch ${d.watch}≠tracker ${d.tracker})`).join(', '));
    }
  }
  const total = cands.length;
  lines.push(`- 오늘 새 알림 후보 **${total}건**` + (written ? ` · 새로 기록 ${written.length}건(중복·쿨다운 제외)` : ' · 드라이런(기록 안 함)'));
  if (todayAlerts && todayAlerts.length) lines.push(`- 오늘 기록된 알림 **${todayAlerts.length}건** (중복·쿨다운 포함)`);
  lines.push('');
  if (!total) {
    lines.push('목표가·재입고·급등락·주기 어느 조건도 새로 충족하지 않았습니다.');
    if (todayAlerts && todayAlerts.length) {
      lines.push('', '## 오늘 이미 기록된 알림 ', '');
      order.forEach((k) => {
        const list = todayAlerts.filter((a) => a.kind === k);
        if (!list.length) return;
        lines.push(`### ${label[k]} ${list.length}건`, ...list.map((a) => `- **${a.label}** ${a.price ? Number(a.price).toLocaleString('ko-KR') + '원' : ''}${a.target ? ' (목표 ' + Number(a.target).toLocaleString('ko-KR') + '원)' : ''} — ${a.reason || ''}`), '');
      });
    }
  } else {
    order.forEach((k) => {
      if (!(groups[k] || []).length) return;
      lines.push(`## ${label[k]} ${groups[k].length}건`, ...groups[k].map(line), '');
    });
  }
  const paused = watches.filter((w) => w.status === 'paused').length;
  lines.push('---', `추적 ${watches.length}종 · 일시정지 ${paused}종 · 판정 ${today} 09시 관측 기준.`);
  const md = lines.join('\n');
  const json = {
    schema: 'letscart.alerts.v1', date: today, generatedAt: kstNow(),
    counts: order.reduce((m, k) => { m[k] = (groups[k] || []).length; return m; }, {}),
    total, written: written ? written.length : 0,
    alerts: cands.map((c) => Object.assign({}, c, { name: (byWatch[c.watchId] || {}).canonical_name || c.label || c.watchId })),
    recordedToday: (todayAlerts || []).length,
    sync: sync || null,
  };
  return { md, json };
}

/* ------------------------------------------------------------ main */
async function main() {
  if (!d1Ready()) throw new Error('D1 토큰이 없습니다');
  const today = kstDate();
  let sync = null;
  if (DO_SYNC) { sync = await syncTracker(); log('sync', JSON.stringify(sync)); }
  const { watches, obs, cycles, recent } = await loadContext();
  const cands = evaluateAll({ watches, observations: obs, cycles, recent, today, now: Date.now() });
  // 동종 타사 평균가 이하 알림도 같은 다이제스트·alert_event 로 보낸다(watch 가 없는 공개 데이터 알림).
  // 같은 타사 상품이 10일 안에 이미 알림됐으면 다시 올리지 않는다(매일 같은 알림 방지).
  const recentRival = new Set(recent.filter((r) => r.kind === 'rival').map((r) => r.watch_id));
  const rivalCands = loadRivalCandidates().filter((c) => !recentRival.has(c.watchId));
  cands.push(...rivalCands);
  // 같은 추적에서 재입고+목표가가 같이 뜨면 재입고를 먼저 보여 준다(정렬만).
  const order = { restock: 0, price: 1, surge: 2, cycle: 3, rival: 4 };
  cands.sort((a, b) => (order[a.kind] - order[b.kind]) || String(a.watchId).localeCompare(String(b.watchId)));
  const written = await writeAlerts(cands, watches);
  let todayAlerts = [];
  try {
    const rows = await query(
      `SELECT a.kind, a.payload_json, a.sent_at, p.canonical_name
         FROM alert_event a LEFT JOIN watch w ON w.watch_id = a.watch_id
         LEFT JOIN products p ON p.product_id = w.product_id
        WHERE substr(a.created_at,1,10) = ? ORDER BY a.created_at ASC`, [today]);
    todayAlerts = rows.map((r) => {
      let pl = {};
      try { pl = r.payload_json ? JSON.parse(r.payload_json) : {}; } catch (e) { pl = {}; }
      return { kind: r.kind, label: r.canonical_name || pl.label || '', price: pl.price || null, target: pl.target || null, reason: pl.reason || '', sent: !!r.sent_at };
    });
  } catch (e) { todayAlerts = []; }
  const { md, json } = buildDigest({ cands, watches, sync, written: DO_WRITE ? written : null, today, todayAlerts });

  const outDir = String(args['digest-dir'] || process.env.ALERT_DIGEST_DIR || '/workspace/reports/letscart-alerts');
  try {
    fs.mkdirSync(outDir, { recursive: true });
    fs.writeFileSync(path.join(outDir, `${today}.md`), md + '\n');
    fs.writeFileSync(path.join(outDir, `${today}.json`), JSON.stringify(json, null, 1) + '\n');
    json.digestPath = path.join(outDir, `${today}.md`);
  } catch (e) { log('digest write failed', e.message); }

  if (JSON_ONLY) {
    process.stdout.write(JSON.stringify(json) + '\n');
  } else {
    console.log(md);
    console.log(`\n[${DO_WRITE ? 'WROTE' : 'DRY-RUN'}] 후보 ${cands.length} · 기록 ${DO_WRITE ? written.length : 0} · digest ${today}.md`);
  }
}

main().catch((e) => { console.error('FAILED', e.message); process.exit(1); });
