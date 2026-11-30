// /api/private/prices — 한 추적(또는 상품)의 가격 시계열 (Cloudflare Access 필수)
//
// GET ?watchId=... 또는 ?productId=&offerId= &days=30|90|365
// 반환: 관측(일) + 다나와(주) + 구매 마커 + 목표가 + 통계 — 화면이 그대로 SVG 로 그린다.
import { requireAccess } from '../../_lib/access.js';
import { json, fail, HttpError } from '../../_lib/http.js';
import { loadSeries, imageMap, marketNameMap } from '../../_lib/watch-db.js';
import { buildSeries, kstDate } from '../../_lib/watch-core.mjs';

export async function onRequestGet(context) {
  const { request, env } = context;
  try {
    await requireAccess(request, env);
    const db = env.DB;
    if (!db) return fail(new Error('D1 binding missing'));
    const u = new URL(request.url);
    const days = Math.max(7, Math.min(1095, Number(u.searchParams.get('days')) || 365));
    let watchId = u.searchParams.get('watchId');
    let offerId = u.searchParams.get('offerId');
    let productId = u.searchParams.get('productId');
    let target = null;
    let meta = null;

    if (watchId) {
      const w = await db.prepare(
        `SELECT w.watch_id, w.product_id, w.offer_id, w.target_krw, w.restock_only, w.status,
                p.canonical_name, p.unit_label, o.market_code
           FROM watch w LEFT JOIN products p ON p.product_id = w.product_id
           LEFT JOIN offer o ON o.offer_id = w.offer_id WHERE w.watch_id = ? LIMIT 1`).bind(watchId).first();
      if (!w) throw new HttpError(404, '추적을 찾지 못했습니다');
      offerId = offerId || w.offer_id;
      productId = productId || w.product_id;
      target = w.target_krw === null || w.target_krw === undefined ? null : Number(w.target_krw);
      const names = await marketNameMap(db);
      const imgs = await imageMap(db, [productId]);
      meta = {
        watchId: w.watch_id, productId: w.product_id, offerId: w.offer_id,
        name: w.canonical_name || w.watch_id, unit: w.unit_label || null,
        market: w.market_code || null, marketName: names[w.market_code] || w.market_code || null,
        img: imgs[productId] || null, restockOnly: !!w.restock_only, status: w.status,
      };
    }
    if (!offerId && !productId) throw new HttpError(400, 'watchId 또는 productId 가 필요합니다');

    const raw = await loadSeries(db, { offerId, productId, days });
    const series = buildSeries({
      obs: raw.obs, danawa: raw.danawa, purchases: raw.purchases,
      target, rangeDays: days, to: kstDate(),
    });
    return json({
      ok: true, today: kstDate(), days, meta, target,
      series,
      sources: {
        observations: raw.obs.length,
        danawa: raw.danawa.length,
        purchases: raw.purchases.length,
      },
    });
  } catch (e) {
    return fail(e);
  }
}
