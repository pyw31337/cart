// /api/private/watch — 폴센트형 추적 목록·추가·수정·일시중지·소프트 삭제 (Cloudflare Access 필수)
//
// GET    → 추적 카드(현재가·목표가·스파크·주기·최근 알림) 한 번에
// POST   → {url} 또는 {productId|offerId} + {targetKrw, restockOnly, notify}
//          URL 이 D1 에 없으면 probe 로 이름·가격을 읽고, 그것도 막히면 409 needs_product
// PATCH  → {watchId, targetKrw?, restockOnly?, notify?, status?}
// DELETE → ?watchId= (status='deleted' 소프트 삭제 — 행·알림 이력 보존)
//
// 쓰기는 watch 1행 + link_change 1행이고, 삭제는 하지 않는다.
import { requireAccess } from '../../_lib/access.js';
import { json, fail, HttpError } from '../../_lib/http.js';
import { loadWatches, bumpRevision } from '../../_lib/watch-db.js';
import { probeProduct } from '../../_lib/probe.js';
import {
  parseMarketUrl, cleanTitle, slugName, offerIdFor, newWatchId, validateTarget,
  evaluateAll, kstDate, cycleFresh,
} from '../../_lib/watch-core.mjs';

const nowIso = () => new Date(Date.now() + 9 * 3600 * 1000).toISOString().replace('Z', '+09:00');

async function recentAlerts(db, sinceDays = 21) {
  const r = await db.prepare(
    `SELECT a.alert_id, a.watch_id, a.kind, a.payload_json, a.created_at, a.sent_at, a.channel,
            p.canonical_name, w.offer_id, o.market_code
       FROM alert_event a
       LEFT JOIN watch w ON w.watch_id = a.watch_id
       LEFT JOIN products p ON p.product_id = w.product_id
       LEFT JOIN offer o ON o.offer_id = w.offer_id
      WHERE a.created_at >= datetime('now','+9 hours','-${Number(sinceDays) || 21} days')
      ORDER BY a.created_at DESC LIMIT 60`).all();
  return (r.results || []).map((a) => {
    let payload = {};
    try { payload = a.payload_json ? JSON.parse(a.payload_json) : {}; } catch (e) { payload = {}; }
    return {
      alertId: a.alert_id, watchId: a.watch_id, kind: a.kind,
      price: payload.price || null, target: payload.target || null,
      label: a.canonical_name || payload.label || a.watch_id,
      market: a.market_code || null,
      at: a.created_at, sentAt: a.sent_at || null, channel: a.channel || null,
    };
  });
}

function todayFromWatches(watches, today) {
  const obs = [];
  const cycles = [];
  watches.forEach((w) => {
    (w.spark || []).forEach((p) => obs.push({
      offer_id: w.offerId, product_id: w.productId,
      observed_at: p.d, price_krw: p.p, in_stock: p.i === undefined ? null : p.i,
    }));
    if (w.cycle) cycles.push({
      product_id: w.productId, median_cycle_days: w.cycle.median,
      next_expected: w.cycle.next, last_bought: w.cycle.last,
    });
  });
  const rows = watches.map((w) => ({
    watch_id: w.watchId, product_id: w.productId, offer_id: w.offerId,
    target_krw: w.target, restock_only: w.restockOnly ? 1 : 0,
    notify: w.notify, status: w.status,
  }));
  return evaluateAll({ watches: rows, observations: obs, cycles, recent: [], today });
}

export async function onRequestGet(context) {
  const { request, env } = context;
  try {
    await requireAccess(request, env);
    const db = env.DB;
    if (!db) return fail(new Error('D1 binding missing'));
    const today = kstDate();
    const watches = await loadWatches(db, { days: 400 });
    const candidates = todayFromWatches(watches, today);
    const byWatch = {};
    candidates.forEach((c) => { (byWatch[c.watchId] = byWatch[c.watchId] || []).push(c); });

    // 오늘 할 일: 알림이 실제로 뜰 조건(쿨다운 전)만. 카드에 함께 붙인다.
    const enriched = watches.map((w) => {
      const mine = byWatch[w.watchId] || [];
      const stale = !!(w.cycle && !cycleFresh({
        median_cycle_days: w.cycle.median, next_expected: w.cycle.next, last_bought: w.cycle.last,
      }, today));
      return Object.assign({}, w, {
        cycleStale: stale,
        todayKinds: mine.map((m) => m.kind),
        deltaPct: w.latest && w.target ? Math.round(((w.latest.price - w.target) / w.target) * 1000) / 10 : null,
        belowTarget: !!(w.target && w.latest && w.latest.price <= w.target && w.latest.inStock !== 0 && !w.restockOnly),
      });
    });

    const active = enriched.filter((w) => w.status === 'active');
    const counts = {
      total: enriched.length,
      active: active.length,
      paused: enriched.filter((w) => w.status === 'paused').length,
      below: enriched.filter((w) => w.belowTarget && w.status === 'active').length,
      restock: candidateKinds(candidates, 'restock'),
      surge: candidateKinds(candidates, 'surge'),
      cycle: candidateKinds(candidates, 'cycle'),
      staleCycle: enriched.filter((w) => w.cycleStale).length,
      withPrice: enriched.filter((w) => w.latest && w.latest.price > 0).length,
    };
    return json({
      ok: true,
      today,
      counts,
      alerts: await recentAlerts(db),
      watches: enriched,
    });
  } catch (e) {
    return fail(e);
  }
}

const candidateKinds = (list, kind) => new Set(list.filter((c) => c.kind === kind).map((c) => c.watchId)).size;

async function findOffer(db, market, marketItemId) {
  if (!market) return null;
  if (marketItemId) {
    const r = await db.prepare(
      'SELECT offer_id, product_id, market_code, market_item_id, url, option_name FROM offer WHERE market_code = ? AND market_item_id = ? LIMIT 1')
      .bind(market, String(marketItemId)).first();
    if (r) return r;
  }
  return null;
}

async function findProductByName(db, name) {
  const clean = cleanTitle(name);
  if (!clean) return null;
  const exact = await db.prepare('SELECT product_id, canonical_name FROM products WHERE canonical_name = ? LIMIT 1')
    .bind(clean).first();
  if (exact) return exact;
  const slug = slugName(clean);
  const byId = await db.prepare('SELECT product_id, canonical_name FROM products WHERE product_id = ? LIMIT 1')
    .bind(slug).first();
  return byId || null;
}

export async function onRequestPost(context) {
  const { request, env } = context;
  try {
    await requireAccess(request, env);
    const db = env.DB;
    if (!db) return fail(new Error('D1 binding missing'));
    let body = {};
    try { body = await request.json(); } catch (e) { throw new HttpError(400, 'JSON 본문이 필요합니다'); }

    const target = validateTarget(body.targetKrw);
    if (target === undefined) throw new HttpError(400, '목표가는 100원~1,000만원 사이여야 합니다');
    const restockOnly = body.restockOnly ? 1 : 0;
    const notify = String(body.notify || 'pickle,push').split(',').map((x) => x.trim())
      .filter((x) => ['pickle', 'push', 'mail'].includes(x)).join(',') || 'pickle';

    let market = body.market || null;
    let marketItemId = body.marketItemId || null;
    let url = body.url ? String(body.url).trim() : null;
    let parsed = null;
    if (url) {
      parsed = parseMarketUrl(url);
      if (!parsed) throw new HttpError(400, '지원하는 마켓 주소가 아닙니다(쿠팡·컬리·지마켓·네이버·11번가·롯데온·SSG·오늘의집 등)');
      market = parsed.market;
      marketItemId = parsed.marketItemId;
      url = parsed.url;
    }

    let offer = null;
    if (body.offerId) {
      offer = await db.prepare('SELECT offer_id, product_id, market_code, market_item_id, url FROM offer WHERE offer_id = ? LIMIT 1')
        .bind(String(body.offerId)).first();
      if (!offer) throw new HttpError(404, '그 판매처 상품을 찾지 못했습니다');
      market = offer.market_code; marketItemId = offer.market_item_id; url = offer.url || url;
    } else if (market) {
      offer = await findOffer(db, market, marketItemId);
    }

    let productId = (offer && offer.product_id) || body.productId || null;
    let productRow = productId
      ? await db.prepare('SELECT product_id, canonical_name FROM products WHERE product_id = ? LIMIT 1').bind(productId).first()
      : null;

    let probe = null;
    if (!offer || !productRow) {
      if (url) probe = await probeProduct(url);
      const name = cleanTitle(body.name || (probe && probe.ok && probe.name) || '');
      if (!name && !productRow) {
        // 이름을 모르면 만들지 않는다 — 추측 상품을 원장에 넣지 않는다. 화면이 2단계로 묻는다.
        return json({
          ok: false, code: 'needs_product',
          message: '이 주소에서 상품 정보를 읽지 못했습니다. 상품명과 현재가를 확인해 주세요.',
          parsed, probe,
        }, { status: 409 });
      }
      if (!productRow && name) {
        productRow = await findProductByName(db, name);
        if (!productRow) {
          const id = slugName(name);
          const exists = await db.prepare('SELECT product_id FROM products WHERE product_id = ? LIMIT 1').bind(id).first();
          if (exists) {
            productRow = await db.prepare('SELECT product_id, canonical_name FROM products WHERE product_id = ? LIMIT 1').bind(id).first();
          } else {
            await db.prepare(
              `INSERT INTO products (product_id, canonical_name, visibility, source, first_seen, updated_at)
               VALUES (?, ?, 'private', 'watch', ?, ?)`)
              .bind(id, name, kstDate(), nowIso()).run();
            productRow = { product_id: id, canonical_name: name };
          }
        }
        productId = productRow.product_id;
      }
      if (productRow) productId = productRow.product_id;
    }
    if (!productRow) throw new HttpError(500, '상품을 확정하지 못했습니다');

    const oid = offer ? offer.offer_id : offerIdFor(market, marketItemId, productId);
    if (!oid) throw new HttpError(400, '판매처를 알 수 없습니다');

    const dup = await db.prepare(
      "SELECT watch_id, status FROM watch WHERE (offer_id = ? OR (product_id = ? AND product_id IS NOT NULL)) AND status <> 'deleted' LIMIT 1")
      .bind(oid, productId).first();
    if (dup) {
      return json({ ok: false, code: 'already_watching', message: '이미 추적 중입니다', watchId: dup.watch_id, status: dup.status }, { status: 409 });
    }

    const existing = (await db.prepare('SELECT watch_id FROM watch').all()).results.map((r) => r.watch_id);
    const watchId = newWatchId(productId, oid, existing);
    const now = nowIso();
    const priceGuess = body.price ? Math.round(Number(body.price)) : (probe && probe.ok && probe.price ? probe.price : null);

    const stmts = [];
    if (!offer) {
      stmts.push(db.prepare(
        `INSERT OR IGNORE INTO offer (offer_id, product_id, market_code, market_item_id, option_name, url, first_seen, last_seen, status)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?, 'active')`)
        .bind(oid, productId, market, marketItemId, null, url, kstDate(), kstDate()));
    }
    stmts.push(db.prepare(
      `INSERT INTO watch (watch_id, product_id, offer_id, target_krw, target_discount_pct, restock_only, notify, status, created_at, updated_at, source)
       VALUES (?, ?, ?, ?, NULL, ?, ?, 'active', ?, ?, 'manual')`)
      .bind(watchId, productId, oid, target, restockOnly, notify, now, now));
    if (priceGuess && isFinite(priceGuess) && priceGuess > 0) {
      stmts.push(db.prepare(
        `INSERT OR REPLACE INTO price_observation (obs_id, offer_id, product_id, source, price_krw, in_stock, observed_at, collector, note)
         VALUES (?, ?, ?, ?, ?, 1, ?, 'probe', ?)`)
        .bind(`probe:${oid}:${kstDate()}`, oid, productId, market || 'probe', priceGuess, kstDate(), '추적 추가 시 URL 확인'));
    }
    await db.batch(stmts);
    const rev = await bumpRevision(db, [
      { kind: 'watch', id: watchId },
      { kind: 'offer', id: oid },
      { kind: 'product', id: productId },
    ]);

    return json({
      ok: true, watchId, productId, offerId: oid, target, restockOnly: !!restockOnly, notify, revision: rev,
      probe: probe || null,
      watch: await freshWatch(db, watchId),
    }, { status: 201 });
  } catch (e) {
    return fail(e);
  }
}

async function freshWatch(db, watchId) {
  const rows = await loadWatches(db, { days: 400 });
  return rows.find((w) => w.watchId === watchId) || null;
}

export async function onRequestPatch(context) {
  const { request, env } = context;
  try {
    await requireAccess(request, env);
    const db = env.DB;
    let body = {};
    try { body = await request.json(); } catch (e) { throw new HttpError(400, 'JSON 본문이 필요합니다'); }
    const watchId = String(body.watchId || '');
    if (!watchId) throw new HttpError(400, 'watchId 가 필요합니다');
    const cur = await db.prepare('SELECT watch_id, status FROM watch WHERE watch_id = ? LIMIT 1').bind(watchId).first();
    if (!cur) throw new HttpError(404, '추적을 찾지 못했습니다');

    const sets = [];
    const vals = [];
    if (body.targetKrw !== undefined) {
      const t = validateTarget(body.targetKrw);
      if (t === undefined) throw new HttpError(400, '목표가는 100원~1,000만원 사이여야 합니다');
      sets.push('target_krw = ?'); vals.push(t);
    }
    if (body.restockOnly !== undefined) { sets.push('restock_only = ?'); vals.push(body.restockOnly ? 1 : 0); }
    if (body.notify !== undefined) {
      const n = String(body.notify).split(',').map((x) => x.trim()).filter((x) => ['pickle', 'push', 'mail'].includes(x)).join(',') || 'pickle';
      sets.push('notify = ?'); vals.push(n);
    }
    if (body.status !== undefined) {
      const s = String(body.status);
      if (!['active', 'paused', 'deleted'].includes(s)) throw new HttpError(400, 'status 는 active·paused·deleted 만 됩니다');
      sets.push('status = ?'); vals.push(s);
    }
    if (!sets.length) throw new HttpError(400, '바꿀 값이 없습니다');
    sets.push('updated_at = ?'); vals.push(nowIso());
    await db.prepare(`UPDATE watch SET ${sets.join(', ')} WHERE watch_id = ?`).bind(...vals, watchId).run();
    const rev = await bumpRevision(db, [{ kind: 'watch', id: watchId, op: body.status === 'deleted' ? 'delete' : 'upsert' }]);
    return json({ ok: true, watchId, revision: rev, watch: await freshWatch(db, watchId) });
  } catch (e) {
    return fail(e);
  }
}

export async function onRequestDelete(context) {
  const { request, env } = context;
  try {
    await requireAccess(request, env);
    const db = env.DB;
    const u = new URL(request.url);
    const watchId = String(u.searchParams.get('watchId') || '');
    if (!watchId) throw new HttpError(400, 'watchId 가 필요합니다');
    const cur = await db.prepare('SELECT watch_id FROM watch WHERE watch_id = ? LIMIT 1').bind(watchId).first();
    if (!cur) throw new HttpError(404, '추적을 찾지 못했습니다');
    // 소프트 삭제 — alert_event·link_change 가 이 행을 가리킨다.
    await db.prepare("UPDATE watch SET status = 'deleted', updated_at = ? WHERE watch_id = ?").bind(nowIso(), watchId).run();
    const rev = await bumpRevision(db, [{ kind: 'watch', id: watchId, op: 'delete' }]);
    return json({ ok: true, watchId, status: 'deleted', revision: rev });
  } catch (e) {
    return fail(e);
  }
}

