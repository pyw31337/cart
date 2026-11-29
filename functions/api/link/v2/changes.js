// GET /api/link/v2/changes?since=<revision>
//
// 계약: revision 은 적재 배치마다 +1 되는 단조 증가 값이다.
//   · since == 현재 revision  → 바뀐 것이 없다(`full:false`, 빈 upserts)
//   · since != 현재 revision  → **전체 섹션을 upserts 로 돌려준다**(`full:true`)
//
// 왜 증분 대신 전체인가: 행별 개정 번호를 두려면 모든 쓰기 경로가 그 값을 올려야 한다.
// 지금 적재는 배치 스크립트가 표를 다시 만드는 방식이라 "몇 번째 개정에서 바뀐 행"의
// 이력이 없다. 이력 없이 증분을 흉내내면 **조용히 빠지는 행**이 생긴다. 그래서 v1 계약은
// 어긋나면 전부 보내고, 소비자는 revision 으로 중복을 걸러 쓴다(멱등 upsert).
// 행별 개정은 Phase 2 에서 `updated_at/revision` 컬럼을 쓰기 경로에 넣은 뒤 좁힌다.
import { requireAccess } from '../../../_lib/access.js';
import { fail } from '../../../_lib/http.js';
import {
  requireLinkAuth, stateDoc, linkJson, int, productRow, watchRow, priceRow,
  redactPurchase, redactPurchaseLine, fetchLines, cycleRow, MAX_ROWS,
} from '../../../_lib/link.js';

async function purchasesPage(db, limit) {
  const res = await db.prepare(
    `SELECT p.purchase_id, p.market_code, p.ordered_at, p.paid_total_krw, p.line_count, p.status, p.source,
            (SELECT l.payment_method FROM ledger_matches m JOIN ledger_shopping l ON l.entry_id = m.entry_id
              WHERE m.order_id = p.purchase_id LIMIT 1) AS payment_method
       FROM purchase p ORDER BY p.ordered_at DESC, p.purchase_id DESC LIMIT ?`).bind(limit).all();
  return res.results || [];
}

const linesFor = (db, ids) => fetchLines(db, ids);

export async function onRequestGet(context) {
  const { request, env } = context;
  try {
    await requireLinkAuth(request, env, requireAccess);
    const db = env.DB;
    if (!db) return fail(new Error('D1 binding missing'));
    const u = new URL(request.url);
    const since = int(u.searchParams.get('since'), 0, 1e9);
    const state = await stateDoc(env);

    if (since === state.revision) {
      return linkJson({ schema: state.schema, revision: state.revision, full: false,
                        upserts: { products: [], purchases: [], watches: [], observations: [], cycles: [] },
                        tombstones: [] }, { etag: state.etag });
    }

    const limit = int(u.searchParams.get('limit'), 1000, MAX_ROWS);
    const [prod, purch, watch, obs, cyc] = await db.batch([
      db.prepare(`SELECT product_id, canonical_name, brand, category_path, unit_label, unit_qty, unit_base,
                         unit_json, visibility FROM products ORDER BY product_id LIMIT ?`).bind(limit),
      db.prepare(`SELECT purchase_id, market_code, ordered_at, paid_total_krw, line_count, status, source
                    FROM purchase ORDER BY ordered_at DESC, purchase_id DESC LIMIT ?`).bind(
        Math.min(limit, 500)),
      db.prepare('SELECT watch_id, product_id, offer_id, target_krw, restock_only, status, notify FROM watch LIMIT ?')
        .bind(limit),
      db.prepare(`SELECT offer_id, product_id, source, price_krw, unit_price_krw, in_stock, observed_at
                    FROM price_observation ORDER BY observed_at DESC LIMIT ?`).bind(limit),
      db.prepare(`SELECT product_id, product_name, buy_count, purchase_days, avg_cycle_days,
                         median_cycle_days, first_bought, last_bought, next_expected,
                         avg_price_krw, min_price_krw, max_price_krw
                    FROM rebuy_cycle WHERE median_cycle_days IS NOT NULL LIMIT ?`).bind(limit),
    ]);

    const prow = purch.results || [];
    const payBy = {};
    (await purchasesPage(db, Math.min(limit, 500))).forEach((r) => { payBy[r.purchase_id] = r.payment_method; });
    const lines = await linesFor(db, prow.map((r) => r.purchase_id));
    const byPurchase = {};
    lines.forEach((l) => { (byPurchase[l.purchase_id] = byPurchase[l.purchase_id] || []).push(redactPurchaseLine(l)); });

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
      },
      tombstones: [],
    }, { etag: state.etag });
  } catch (e) {
    return fail(e);
  }
}
