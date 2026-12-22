// functions/_lib/watch-db.js — 추적·알림 API 가 함께 쓰는 D1 조회/쓰기 조각.
//
// 원칙
//   · 화면은 요약만 읽는다: 관측 전체를 스캔하지 않고 offer·기간으로 좁힌다(무료 읽기 한도).
//   · 쓰기는 watch 1행 + link_change 1행 + link_state 1행 — 증분 계약(link/v2 changes)의 근거다.
//   · 삭제는 없다. status='deleted' 소프트 삭제만 한다(이력·알림 참조 보존).
import { HttpError } from './http.js';

const CHUNK = 90;

export function chunks(arr, n = CHUNK) {
  const out = [];
  for (let i = 0; i < arr.length; i += n) out.push(arr.slice(i, i + n));
  return out;
}

export async function marketNameMap(db) {
  const r = await db.prepare('SELECT market_code, name FROM markets').all();
  const out = {};
  (r.results || []).forEach((m) => { out[m.market_code] = m.name; });
  return out;
}

/** 상품별 대표 이미지(R2 키). product_media.role='primary' → 없으면 market_thumb. */
export async function imageMap(db, productIds) {
  const ids = [...new Set((productIds || []).filter(Boolean))];
  const out = {};
  for (const part of chunks(ids)) {
    const ph = part.map(() => '?').join(',');
    const r = await db.prepare(
      `SELECT pm.product_id, ma.r2_key, pm.role FROM product_media pm
         JOIN media_assets ma ON ma.media_id = pm.media_id
        WHERE pm.product_id IN (${ph}) AND ma.r2_key IS NOT NULL
        ORDER BY CASE pm.role WHEN 'primary' THEN 0 ELSE 1 END, pm.sort_order`).bind(...part).all();
    (r.results || []).forEach((x) => { if (!out[x.product_id]) out[x.product_id] = x.r2_key; });
  }
  return out;
}

/** 데일리 가격 추이: 같은 날 여러 관측은 그날 최저가 1점으로 접고, 역대 최저가 시점·평균가·현재가를 함께 낸다.
 *  수집은 기존 데일리 파이프라인(price_observation)이 담당하고, 여기서는 일 단위로 집계만 한다. */
export function dailyPriceStats(obs) {
  const byDay = {};
  (obs || []).forEach((o) => {
    const d = String(o.observed_at || o.d || "").slice(0, 10);
    const p = Number(o.price_krw != null ? o.price_krw : o.p);
    if (!d || !isFinite(p) || p <= 0) return;
    if (byDay[d] == null || p < byDay[d]) byDay[d] = p;
  });
  const history = Object.keys(byDay).sort().map((d) => ({ d, p: byDay[d] }));
  if (!history.length) return { history, current: null, average: null, low: null, lowDate: null, high: null, savingVsAverage: null };
  let sum = 0, low = history[0], high = history[0];
  history.forEach((x) => { sum += x.p; if (x.p < low.p) low = x; if (x.p > high.p) high = x; });
  const average = Math.round(sum / history.length);
  const current = history[history.length - 1].p;
  return { history, current, average, low: low.p, lowDate: low.d, high: high.p, savingVsAverage: average - current };
}

/** 구매 페이지 URL: offer 원본이 있으면 그곳, 쿠팡 상품번호만 있으면 쿠팡 상품 페이지, 그래도 없으면 쿠팡 검색. */
export function buyUrlFor(w) {
  if (w && w.offer_url) return w.offer_url;
  if (w && w.market_code === "coupang" && w.market_item_id) return "https://www.coupang.com/vp/products/" + encodeURIComponent(w.market_item_id);
  const name = (w && (w.canonical_name || w.option_name)) || "";
  return name ? "https://www.coupang.com/np/search?q=" + encodeURIComponent(name) : null;
}

/** 추적 39건 화면에 필요한 최소 열 — offer 기준 최근 90일 관측 + 주기 + 대표 이미지. */
export async function loadWatches(db, { days = 120, includeDeleted = false } = {}) {
  const statusWhere = includeDeleted ? '' : "WHERE w.status <> 'deleted'";
  const [watches, cycles, markets] = await db.batch([
    db.prepare(`SELECT w.watch_id, w.product_id, w.offer_id, w.target_krw, w.target_discount_pct,
                       w.restock_only, w.notify, w.status, w.created_at, w.updated_at,
                       p.canonical_name, p.unit_label, p.unit_json, p.category_path,
                       o.market_code, o.market_item_id, o.url AS offer_url, o.option_name
                  FROM watch w
                  LEFT JOIN products p ON p.product_id = w.product_id
                  LEFT JOIN offer o ON o.offer_id = w.offer_id
                  ${statusWhere}
                 ORDER BY CASE w.status WHEN 'active' THEN 0 WHEN 'paused' THEN 1 ELSE 2 END,
                          p.canonical_name, w.watch_id`),
    db.prepare(`SELECT product_id, product_name, buy_count, purchase_days, avg_cycle_days,
                       median_cycle_days, first_bought, last_bought, next_expected,
                       avg_price_krw, min_price_krw, max_price_krw, computed_at
                  FROM rebuy_cycle`),
    db.prepare('SELECT market_code, name FROM markets'),
  ]);

  const rows = watches.results || [];
  const cycleBy = {};
  (cycles.results || []).forEach((c) => { cycleBy[c.product_id] = c; });
  const marketBy = {};
  (markets.results || []).forEach((m) => { marketBy[m.market_code] = m.name; });

  // 최근 관측(offer 기준). 전체 스캔을 피하려고 추적 offer 로만 좁힌다.
  const offerIds = rows.map((r) => r.offer_id).filter(Boolean);
  const obsBy = {};
  for (const part of chunks([...new Set(offerIds)])) {
    const ph = part.map(() => '?').join(',');
    const r = await db.prepare(
      `SELECT offer_id, source, price_krw, in_stock, observed_at, collector
         FROM price_observation
        WHERE offer_id IN (${ph}) AND observed_at >= date('now','+9 hours','-${Number(days) || 120} days')
        ORDER BY observed_at ASC, rowid ASC`).bind(...part).all();
    (r.results || []).forEach((o) => { (obsBy[o.offer_id] = obsBy[o.offer_id] || []).push(o); });
  }

  // 마지막 구매가(마커·통계용) — 상품 단위 최근 2년
  const productIds = rows.map((r) => r.product_id).filter(Boolean);
  const buysBy = {};
  for (const part of chunks([...new Set(productIds)])) {
    const ph = part.map(() => '?').join(',');
    const r = await db.prepare(
      `SELECT l.product_id, p.ordered_at, l.paid_krw, l.qty
         FROM purchase_line l JOIN purchase p ON p.purchase_id = l.purchase_id
        WHERE l.product_id IN (${ph}) AND l.paid_krw > 0
          AND p.ordered_at >= date('now','+9 hours','-730 days')
        ORDER BY p.ordered_at ASC`).bind(...part).all();
    (r.results || []).forEach((b) => { (buysBy[b.product_id] = buysBy[b.product_id] || []).push(b); });
  }

  const images = await imageMap(db, productIds);

  return rows.map((w) => {
    const obs = obsBy[w.offer_id] || [];
    const buys = buysBy[w.product_id] || [];
    const latest = obs.length ? obs[obs.length - 1] : null;
    const prev = obs.length > 1 ? obs[obs.length - 2] : null;
    return {
      watchId: w.watch_id,
      productId: w.product_id || null,
      offerId: w.offer_id || null,
      name: w.canonical_name || w.option_name || w.product_id || w.watch_id,
      option: w.option_name || null,
      unit: w.unit_label || null,
      category: w.category_path || null,
      market: w.market_code || null,
      marketName: marketBy[w.market_code] || w.market_code || null,
      marketItemId: w.market_item_id || null,
      url: buyUrlFor(w),
      img: images[w.product_id] || null,
      target: w.target_krw === null || w.target_krw === undefined ? null : Number(w.target_krw),
      targetDiscountPct: w.target_discount_pct === null || w.target_discount_pct === undefined ? null : Number(w.target_discount_pct),
      restockOnly: !!w.restock_only,
      notify: w.notify || 'pickle',
      status: w.status || 'active',
      createdAt: w.created_at || null,
      updatedAt: w.updated_at || null,
      latest: latest ? {
        price: Number(latest.price_krw),
        inStock: latest.in_stock === null || latest.in_stock === undefined ? null : Number(latest.in_stock),
        observedAt: String(latest.observed_at).slice(0, 10),
        source: latest.source || null,
        collector: latest.collector || null,
      } : null,
      prev: prev ? {
        price: Number(prev.price_krw),
        inStock: prev.in_stock === null || prev.in_stock === undefined ? null : Number(prev.in_stock),
        observedAt: String(prev.observed_at).slice(0, 10),
      } : null,
      spark: obs.slice(-30).map((o) => ({ d: String(o.observed_at).slice(0, 10), p: Number(o.price_krw), s: o.source })),
      history: dailyPriceStats(obs).history,
      priceStats: dailyPriceStats(obs),
      purchases: buys.slice(-12).map((b) => ({ d: String(b.ordered_at).slice(0, 10), p: Number(b.paid_krw), q: Number(b.qty) || 1 })),
      cycle: cycleBy[w.product_id] ? {
        median: cycleBy[w.product_id].median_cycle_days,
        avg: cycleBy[w.product_id].avg_cycle_days,
        next: cycleBy[w.product_id].next_expected,
        last: cycleBy[w.product_id].last_bought,
        count: cycleBy[w.product_id].buy_count,
        min: cycleBy[w.product_id].min_price_krw,
        avgPrice: cycleBy[w.product_id].avg_price_krw,
        max: cycleBy[w.product_id].max_price_krw,
        computedAt: cycleBy[w.product_id].computed_at,
      } : null,
    };
  });
}

/** 한 추적의 상세 시계열 — 관측(offer)·다나와(상품)·구매(상품). */
export async function loadSeries(db, { offerId, productId, days = 365, skipDanawa = false }) {
  const d = Math.max(7, Math.min(1095, Number(days) || 365));
  const since = `date('now','+9 hours','-${d} days')`;
  const out = { obs: [], danawa: [], purchases: [] };
  if (offerId) {
    const r = await db.prepare(
      `SELECT offer_id, source, price_krw, in_stock, observed_at FROM price_observation
        WHERE offer_id = ? AND observed_at >= ${since} ORDER BY observed_at ASC, rowid ASC`).bind(offerId).all();
    out.obs = r.results || [];
  }
  if (productId) {
    const buyStmt = db.prepare(
      `SELECT p.ordered_at, l.paid_krw, l.qty FROM purchase_line l
         JOIN purchase p ON p.purchase_id = l.purchase_id
        WHERE l.product_id = ? AND l.paid_krw > 0 AND p.ordered_at >= ${since}
        ORDER BY p.ordered_at ASC LIMIT 200`).bind(productId);
    if (skipDanawa) {
      out.purchases = (await buyStmt.all()).results || [];
      return out;
    }
    const [dw, buy] = await db.batch([
      db.prepare(
        `SELECT source, price_krw, observed_at FROM price_observation
          WHERE product_id = ? AND source IN ('danawa','danawa_trend')
            AND observed_at >= ${since} ORDER BY observed_at ASC LIMIT 400`).bind(productId),
      buyStmt,
    ]);
    out.danawa = dw.results || [];
    out.purchases = buy.results || [];
  }
  return out;
}

/**
 * 링크 v2 증분 계약 — revision 을 +1 하고 바뀐 행을 change feed 에 남긴다.
 * 기존 행은 base_rev 이하라 `since < base_rev` 호출은 전체를, 그 뒤 호출은 이 feed 만 받는다.
 */
export async function bumpRevision(db, changes) {
  const now = new Date(Date.now() + 9 * 3600 * 1000).toISOString().replace('Z', '+09:00');
  const upd = await db.prepare(
    'UPDATE link_state SET revision = revision + 1, generated_at = ? WHERE id = 1 RETURNING revision').bind(now).first();
  const rev = Number((upd && upd.revision) || 0);
  if (!rev) throw new HttpError(503, '링크 상태가 없습니다(link_state)');
  const list = (changes || []).filter((c) => c && c.kind && c.id);
  if (list.length) {
    const stmts = list.map((c) => db.prepare(
      'INSERT OR REPLACE INTO link_change (rev, kind, id, op, at) VALUES (?, ?, ?, ?, ?)')
      .bind(rev, c.kind, c.id, c.op || 'upsert', now));
    await db.batch(stmts);
  }
  const counts = {};
  try {
    const r = await db.batch([
      db.prepare('SELECT COUNT(*) AS n FROM products'),
      db.prepare('SELECT COUNT(*) AS n FROM purchase'),
      db.prepare('SELECT COUNT(*) AS n FROM purchase_line'),
      db.prepare('SELECT COUNT(*) AS n FROM price_observation'),
      db.prepare('SELECT COUNT(*) AS n FROM watch'),
      db.prepare('SELECT COUNT(*) AS n FROM offer'),
      db.prepare('SELECT COUNT(*) AS n FROM rebuy_cycle'),
      db.prepare('SELECT COUNT(*) AS n FROM alert_event'),
    ]);
    ['products', 'purchase', 'purchase_line', 'price_observation', 'watch', 'offer', 'rebuy_cycle', 'alert_event']
      .forEach((k, i) => { counts[k] = (r[i].results && r[i].results[0] && r[i].results[0].n) || 0; });
    await db.prepare('UPDATE link_state SET counts_json = ?, checksum = ? WHERE id = 1')
      .bind(JSON.stringify(counts), `sha256:r${rev}`).run();
  } catch (e) { /* counts 는 실패해도 계약 본문은 유효하다 */ }
  return rev;
}
