// GET /api/link/v2/snapshot?section=products|purchases|prices|watches&offset=0&limit=1000
//
// 섹션 단위 전체 스냅샷(페이지). 라임리의 첫 동기화·재구축용.
// 응답은 리댁션을 거친다(주문번호·주소·카드 없음). `next` 가 null 이면 마지막 페이지.
import { requireAccess } from '../../../_lib/access.js';
import { fail, HttpError } from '../../../_lib/http.js';
import {
  requireLinkAuth, stateDoc, linkJson, int, productRow, watchRow, priceRow, cycleRow,
  redactPurchase, redactPurchaseLine, fetchLines, MAX_ROWS,
} from '../../../_lib/link.js';

const SECTIONS = ['products', 'purchases', 'prices', 'watches', 'cycles'];

export async function onRequestGet(context) {
  const { request, env } = context;
  try {
    await requireLinkAuth(request, env, requireAccess);
    const db = env.DB;
    if (!db) return fail(new Error('D1 binding missing'));
    const u = new URL(request.url);
    const section = (u.searchParams.get('section') || 'products').trim();
    if (!SECTIONS.includes(section)) throw new HttpError(400, `section 은 ${SECTIONS.join('|')} 중 하나입니다`);
    const offset = int(u.searchParams.get('offset'), 0, 1e6);
    const limit = int(u.searchParams.get('limit'), 500, MAX_ROWS);
    const state = await stateDoc(env);
    let rows = [];
    let total = null;

    if (section === 'products') {
      const [cnt, res] = await db.batch([
        db.prepare('SELECT COUNT(*) AS n FROM products'),
        db.prepare(`SELECT product_id, canonical_name, brand, category_path, unit_label, unit_qty, unit_base,
                           unit_json, visibility FROM products ORDER BY product_id LIMIT ? OFFSET ?`)
          .bind(limit, offset),
      ]);
      total = (cnt.results && cnt.results[0]) ? Number(cnt.results[0].n) : null;
      rows = (res.results || []).map(productRow);
    } else if (section === 'watches') {
      const [cnt, res] = await db.batch([
        db.prepare('SELECT COUNT(*) AS n FROM watch'),
        db.prepare(`SELECT watch_id, product_id, offer_id, target_krw, restock_only, status, notify
                      FROM watch ORDER BY watch_id LIMIT ? OFFSET ?`).bind(limit, offset),
      ]);
      total = (cnt.results && cnt.results[0]) ? Number(cnt.results[0].n) : null;
      rows = (res.results || []).map(watchRow);
    } else if (section === 'cycles') {
      const [cnt, res] = await db.batch([
        db.prepare('SELECT COUNT(*) AS n FROM rebuy_cycle WHERE median_cycle_days IS NOT NULL'),
        db.prepare(`SELECT product_id, product_name, buy_count, purchase_days, avg_cycle_days,
                           median_cycle_days, first_bought, last_bought, next_expected,
                           avg_price_krw, min_price_krw, max_price_krw
                      FROM rebuy_cycle WHERE median_cycle_days IS NOT NULL
                     ORDER BY next_expected, product_id LIMIT ? OFFSET ?`).bind(limit, offset),
      ]);
      total = (cnt.results && cnt.results[0]) ? Number(cnt.results[0].n) : null;
      rows = (res.results || []).map(cycleRow);
    } else if (section === 'prices') {
      const [cnt, res] = await db.batch([
        db.prepare('SELECT COUNT(*) AS n FROM price_observation'),
        db.prepare(`SELECT offer_id, product_id, source, price_krw, unit_price_krw, in_stock, observed_at
                    FROM price_observation ORDER BY observed_at DESC, obs_id LIMIT ? OFFSET ?`)
          .bind(limit, offset),
      ]);
      total = (cnt.results && cnt.results[0]) ? Number(cnt.results[0].n) : null;
      rows = (res.results || []).map(priceRow);
    } else {
      const [cnt, res] = await db.batch([
        db.prepare('SELECT COUNT(*) AS n FROM purchase'),
        db.prepare(`SELECT p.purchase_id, p.market_code, p.ordered_at, p.paid_total_krw, p.line_count, p.status,
                           p.source,
                           (SELECT l.payment_method FROM ledger_matches m
                             JOIN ledger_shopping l ON l.entry_id = m.entry_id
                            WHERE m.order_id = p.purchase_id LIMIT 1) AS payment_method
                      FROM purchase p ORDER BY p.ordered_at DESC, p.purchase_id DESC LIMIT ? OFFSET ?`)
          .bind(limit, offset),
      ]);
      total = (cnt.results && cnt.results[0]) ? Number(cnt.results[0].n) : null;
      const prow = res.results || [];
      const ids = prow.map((r) => r.purchase_id);
      const lines = await fetchLines(db, ids);
      const byPurchase = {};
      lines.forEach((l) => { (byPurchase[l.purchase_id] = byPurchase[l.purchase_id] || []).push(redactPurchaseLine(l)); });
      for (const r of prow) {
        const p = await redactPurchase(r, env);
        p.lines = byPurchase[r.purchase_id] || [];
        rows.push(p);
      }
    }

    const next = (total !== null && offset + rows.length < total) ? offset + rows.length : null;
    return linkJson({
      schema: state.schema,
      revision: state.revision,
      section, offset, limit, total, next,
      rows,
    }, { etag: state.etag });
  } catch (e) {
    return fail(e);
  }
}
