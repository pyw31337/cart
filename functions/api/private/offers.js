// GET /api/private/offers?productId= — 판매처(offer)별 최근 관측 가격 (Cloudflare Access 필수)
//
// 상품 상세 드로어의 '판매처' 섹션용. 읽기 전용이고, 응답에는 주소·상품명·마켓·최근가만 넣는다.
// 관측이 없는 판매처도 목록에는 남기되 price=null 로 돌려 화면이 '관측 없음'으로 표시한다.
import { requireAccess } from '../../_lib/access.js';
import { json, fail, HttpError } from '../../_lib/http.js';

export async function onRequestGet(context) {
  const { request, env } = context;
  try {
    await requireAccess(request, env);
    const db = env.DB;
    if (!db) return fail(new Error('D1 binding missing'));
    const u = new URL(request.url);
    const productId = String(u.searchParams.get('productId') || '').trim();
    if (!productId) throw new HttpError(400, 'productId 가 필요합니다');

    const [rows, markets] = await db.batch([
      db.prepare(`SELECT o.offer_id, o.market_code, o.market_item_id, o.url, o.option_name, o.status,
                         (SELECT p.price_krw FROM price_observation p
                           WHERE p.offer_id = o.offer_id ORDER BY p.observed_at DESC, p.rowid DESC LIMIT 1) AS price,
                         (SELECT p.observed_at FROM price_observation p
                           WHERE p.offer_id = o.offer_id ORDER BY p.observed_at DESC, p.rowid DESC LIMIT 1) AS observed_at,
                         (SELECT p.in_stock FROM price_observation p
                           WHERE p.offer_id = o.offer_id ORDER BY p.observed_at DESC, p.rowid DESC LIMIT 1) AS in_stock
                    FROM offer o
                   WHERE o.product_id = ? AND o.status <> 'closed'
                   ORDER BY (price IS NULL), price ASC
                   LIMIT 12`).bind(productId),
      db.prepare('SELECT market_code, name FROM markets'),
    ]);
    const names = Object.fromEntries((markets.results || []).map((m) => [m.market_code, m.name]));
    return json({
      ok: true,
      productId,
      offers: (rows.results || []).map((o) => ({
        offerId: o.offer_id,
        market: o.market_code,
        marketName: names[o.market_code] || o.market_code,
        option: o.option_name || null,
        url: o.url || null,
        price: o.price === null || o.price === undefined ? null : Number(o.price),
        observedAt: o.observed_at || null,
        inStock: o.in_stock === null || o.in_stock === undefined ? null : Number(o.in_stock),
      })),
    });
  } catch (e) {
    return fail(e);
  }
}
