// GET /api/link/v2/changes?since=<revision>
//
// 계약 (2026-11-30 Phase 2 개정)
//   · since == 현재 revision            → 바뀐 것이 없다(`full:false`, 빈 upserts)
//   · since <  base_rev                 → **전체** 섹션(`full:true`) — 개정 이력이 생기기 전 소비자
//   · since >= base_rev                 → **증분**(`full:false`) — link_change 에서 rev > since 인 행만
//
// 증분의 근거는 `link_change(rev, kind, id, op, at)` 다. 쓰기 경로(watch API·판정 스크립트·적재)가
// 행을 바꾸면서 이 표에 (rev, kind, id)를 남긴다. 남기지 않은 쓰기는 소비자에게 조용히 빠지므로
// Phase 2 부터 모든 쓰기 경로가 남긴다. `op='delete'` 는 tombstones 로 보낸다(행 자체는 남아 있다).
import { requireAccess } from '../../../_lib/access.js';
import { fail } from '../../../_lib/http.js';
import {
  requireLinkAuth, stateDoc, linkJson, int, productRow, watchRow, priceRow,
  redactPurchase, redactPurchaseLine, fetchLines, cycleRow, MAX_ROWS,
  fetchProducts, fetchWatches, fetchObservations, fetchCycles, fetchPurchases,
} from '../../../_lib/link.js';

async function purchasesPage(db, limit) {
  const res = await db.prepare(
    `SELECT p.purchase_id, p.market_code, p.ordered_at, p.paid_total_krw, p.line_count, p.status, p.source,
            (SELECT l.payment_method FROM ledger_matches m JOIN ledger_shopping l ON l.entry_id = m.entry_id
              WHERE m.order_id = p.purchase_id LIMIT 1) AS payment_method
       FROM purchase p ORDER BY p.ordered_at DESC, p.purchase_id DESC LIMIT ?`).bind(limit).all();
  return res.results || [];
}

async function fullResponse(env, state, limit, u) {
  const db = env.DB;
  const [prod, watch, obs, cyc] = await db.batch([
    db.prepare(`SELECT product_id, canonical_name, brand, category_path, unit_label, unit_qty, unit_base,
                       unit_json, visibility FROM products ORDER BY product_id LIMIT ?`).bind(limit),
    db.prepare('SELECT watch_id, product_id, offer_id, target_krw, restock_only, status, notify FROM watch LIMIT ?')
      .bind(limit),
    db.prepare(`SELECT offer_id, product_id, source, price_krw, unit_price_krw, in_stock, observed_at
                  FROM price_observation ORDER BY observed_at DESC LIMIT ?`).bind(limit),
    db.prepare(`SELECT product_id, product_name, buy_count, purchase_days, avg_cycle_days,
                       median_cycle_days, first_bought, last_bought, next_expected,
                       avg_price_krw, min_price_krw, max_price_krw
                  FROM rebuy_cycle WHERE median_cycle_days IS NOT NULL LIMIT ?`).bind(limit),
  ]);
  const prow = await purchasesPage(db, Math.min(limit, 500));
  const lines = await fetchLines(db, prow.map((r) => r.purchase_id));
  const byPurchase = {};
  lines.forEach((l) => { (byPurchase[l.purchase_id] = byPurchase[l.purchase_id] || []).push(redactPurchaseLine(l)); });
  const payBy = Object.fromEntries(prow.map((r) => [r.purchase_id, r.payment_method]));
  const purchases = [];
  for (const r of prow) {
    const p = await redactPurchase({ ...r, payment_method: payBy[r.purchase_id] || null }, env);
    p.lines = byPurchase[r.purchase_id] || [];
    purchases.push(p);
  }
  return linkJson({
    schema: state.schema,
    revision: state.revision,
    full: true,
    upserts: {
      products: (prod.results || []).map(productRow),
      purchases,
      watches: (watch.results || []).map(watchRow),
      observations: (obs.results || []).map(priceRow),
      cycles: (cyc.results || []).map(cycleRow),
      alerts: await recentAlerts(env, 30),
    },
    tombstones: [],
  }, { etag: state.etag });
}

async function recentAlerts(env, days) {
  try {
    const r = await env.DB.prepare(
      `SELECT alert_id, watch_id, kind, payload_json, created_at, sent_at, channel
         FROM alert_event WHERE created_at >= datetime('now','+9 hours','-${Number(days) || 30} days')
        ORDER BY created_at DESC LIMIT 200`).all();
    return (r.results || []).map((a) => {
      let p = {};
      try { p = a.payload_json ? JSON.parse(a.payload_json) : {}; } catch (e) { p = {}; }
      // 리댁션: 알림 본문에는 주소·전화·주문번호가 없다(판정 스크립트가 넣는 값만).
      return {
        alert_id: a.alert_id, watch_id: a.watch_id, kind: a.kind,
        product_name: p.label || null, price_krw: p.price === undefined ? null : p.price,
        target_krw: p.target === undefined ? null : p.target, pct: p.pct === undefined ? null : p.pct,
        market: p.market || null, created_at: a.created_at, sent_at: a.sent_at || null, channel: a.channel || null,
      };
    });
  } catch (e) { return []; }
}

async function incrementalResponse(env, state, since, limit) {
  const db = env.DB;
  const rows = await db.prepare(
    'SELECT rev, kind, id, op FROM link_change WHERE rev > ? ORDER BY rev DESC, kind, id LIMIT ?')
    .bind(since, Math.max(limit * 4, 400)).all();
  const changes = rows.results || [];
  const byKind = { product: new Map(), watch: new Map(), observation: new Map(), cycle: new Map(), purchase: new Map(), alert: new Map(), offer: new Map() };
  changes.forEach((c) => {
    const m = byKind[c.kind];
    if (!m) return;
    if (!m.has(c.id) || m.get(c.id).op !== 'delete') m.set(c.id, { rev: c.rev, op: c.op });
  });
  const ids = (k) => [...byKind[k].keys()];

  const [products, watches, observations, cycles, purchases] = await Promise.all([
    ids('product').length ? fetchProducts(db, ids('product')) : [],
    ids('watch').length ? fetchWatches(db, ids('watch')) : [],
    ids('observation').length ? fetchObservations(db, ids('observation')) : [],
    ids('cycle').length ? fetchCycles(db, ids('cycle')) : [],
    ids('purchase').length ? fetchPurchases(db, ids('purchase'), env) : [],
  ]);

  const tombstones = [];
  byKind.watch.forEach((v, id) => { if (v.op === 'delete') tombstones.push({ kind: 'watch', id, rev: v.rev }); });
  byKind.product.forEach((v, id) => { if (v.op === 'delete') tombstones.push({ kind: 'product', id, rev: v.rev }); });
  // 알림은 id 로 다시 읽는다(페이로드가 바뀌지 않는다).
  let alerts = [];
  if (ids('alert').length) {
    alerts = await (async () => {
      const out = [];
      const list = ids('alert');
      for (let i = 0; i < list.length; i += 90) {
        const part = list.slice(i, i + 90);
        const ph = part.map(() => '?').join(',');
        const r = await db.prepare(
          `SELECT alert_id, watch_id, kind, payload_json, created_at, sent_at, channel
             FROM alert_event WHERE alert_id IN (${ph})`).bind(...part).all();
        (r.results || []).forEach((a) => {
          let p = {};
          try { p = a.payload_json ? JSON.parse(a.payload_json) : {}; } catch (e) { p = {}; }
          out.push({
            alert_id: a.alert_id, watch_id: a.watch_id, kind: a.kind,
            product_name: p.label || null, price_krw: p.price === undefined ? null : p.price,
            target_krw: p.target === undefined ? null : p.target, pct: p.pct === undefined ? null : p.pct,
            market: p.market || null, created_at: a.created_at, sent_at: a.sent_at || null, channel: a.channel || null,
          });
        });
      }
      return out;
    })();
  }

  return linkJson({
    schema: state.schema,
    revision: state.revision,
    since,
    full: false,
    upserts: {
      products: products.map(productRow),
      purchases: purchases,
      watches: watches.map(watchRow),
      observations: observations.map(priceRow),
      cycles: cycles.map(cycleRow),
      alerts,
    },
    tombstones,
    truncated: changes.length >= Math.max(limit * 4, 400),
  }, { etag: state.etag });
}

export async function onRequestGet(context) {
  const { request, env } = context;
  try {
    await requireLinkAuth(request, env, requireAccess);
    const db = env.DB;
    if (!db) return fail(new Error('D1 binding missing'));
    const u = new URL(request.url);
    const since = int(u.searchParams.get('since'), -1, 1e9);
    const state = await stateDoc(env);

    if (since === state.revision) {
      return linkJson({ schema: state.schema, revision: state.revision, full: false,
                        upserts: { products: [], purchases: [], watches: [], observations: [], cycles: [], alerts: [] },
                        tombstones: [] }, { etag: state.etag });
    }
    const limit = int(u.searchParams.get('limit'), 1000, MAX_ROWS);
    if (since < 0 || since < state.base_rev) return fullResponse(env, state, limit, u);
    return incrementalResponse(env, state, since, limit);
  } catch (e) {
    return fail(e);
  }
}
