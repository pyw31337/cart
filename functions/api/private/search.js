// /api/private/search — 추적 추가 2단계(찾기)용 후보 (Cloudflare Access 필수)
//
// GET ?q=이름       → 내가 산 상품·카탈로그에서 후보(가격·구매횟수·사진)
// GET ?url=주소     → 그 주소가 무엇인지 먼저 확인(쓰지 않음). D1 에 있으면 그 상품, 없으면 probe 결과.
import { requireAccess } from '../../_lib/access.js';
import { json, fail, HttpError } from '../../_lib/http.js';
import { chunks, imageMap, marketNameMap } from '../../_lib/watch-db.js';
import { parseMarketUrl, cleanTitle, kstDate } from '../../_lib/watch-core.mjs';
import { probeProduct } from '../../_lib/probe.js';

function likeEscape(s) {
  return String(s || '').replace(/[%_\\]/g, (m) => '\\' + m);
}

export async function onRequestGet(context) {
  const { request, env } = context;
  try {
    await requireAccess(request, env);
    const db = env.DB;
    if (!db) return fail(new Error('D1 binding missing'));
    const u = new URL(request.url);
    const q = String(u.searchParams.get('q') || '').trim();
    const url = String(u.searchParams.get('url') || '').trim();
    const names = await marketNameMap(db);

    if (url) {
      const parsed = parseMarketUrl(url);
      if (!parsed) throw new HttpError(400, '지원하는 마켓 주소가 아닙니다');
      let offer = null;
      if (parsed.marketItemId) {
        offer = await db.prepare(
          `SELECT o.offer_id, o.product_id, o.market_code, o.market_item_id, o.url, o.option_name,
                  p.canonical_name
             FROM offer o LEFT JOIN products p ON p.product_id = o.product_id
            WHERE o.market_code = ? AND o.market_item_id = ? LIMIT 1`).bind(parsed.market, parsed.marketItemId).first();
      }
      if (offer) {
        const cand = await decorate(db, [{
          productId: offer.product_id, offerId: offer.offer_id,
          name: offer.canonical_name || offer.option_name || offer.product_id,
          market: offer.market_code, marketName: names[offer.market_code] || offer.market_code,
          url: offer.url || parsed.url,
        }], names);
        return json({ ok: true, mode: 'url', parsed, found: true, candidates: cand });
      }
      const probe = await probeProduct(parsed.url);
      return json({
        ok: true, mode: 'url', parsed, found: false, probe,
        candidates: probe && probe.ok && probe.name ? [{
          productId: null, offerId: null, name: cleanTitle(probe.name),
          market: parsed.market, marketName: names[parsed.market] || parsed.market,
          url: parsed.url, img: null, remoteImage: probe.image || null,
          price: probe.price || null, observedAt: kstDate(), inStock: null,
          buyCount: 0, lastBought: null, targetSuggestion: probe.price || null, provisional: true,
        }] : [],
      });
    }

    if (!q || q.length < 2) throw new HttpError(400, '두 글자 이상 입력해 주세요');
    const like = '%' + likeEscape(q) + '%';
    const prod = await db.prepare(
      `SELECT product_id, canonical_name, unit_label, unit_json, visibility
         FROM products
        WHERE canonical_name LIKE ? ESCAPE '\\'
        ORDER BY CASE WHEN visibility = 'public' THEN 0 ELSE 1 END, length(canonical_name)
        LIMIT 30`).bind(like).all();
    const rows = prod.results || [];
    const ids = rows.map((r) => r.product_id);

    // 내가 실제로 산 상품을 먼저 보여 준다(구매 횟수·마지막 구매일).
    const buys = {};
    for (const part of chunks(ids)) {
      const ph = part.map(() => '?').join(',');
      const r = await db.prepare(
        `SELECT l.product_id, COUNT(*) AS n, MAX(p.ordered_at) AS last, MIN(l.paid_krw) AS min_paid
           FROM purchase_line l JOIN purchase p ON p.purchase_id = l.purchase_id
          WHERE l.product_id IN (${ph}) AND l.paid_krw > 0 GROUP BY l.product_id`).bind(...part).all();
      (r.results || []).forEach((x) => { buys[x.product_id] = x; });
    }

    const offers = {};
    for (const part of chunks(ids)) {
      const ph = part.map(() => '?').join(',');
      const r = await db.prepare(
        `SELECT offer_id, product_id, market_code, market_item_id, url, status
           FROM offer WHERE product_id IN (${ph}) AND status <> 'closed'
          ORDER BY last_seen DESC LIMIT 200`).bind(...part).all();
      (r.results || []).forEach((o) => { (offers[o.product_id] = offers[o.product_id] || []).push(o); });
    }

    const cands = [];
    rows.forEach((p) => {
      const list = offers[p.product_id] || [];
      if (!list.length) {
        cands.push({ productId: p.product_id, offerId: null, name: p.canonical_name, market: null, marketName: null,
          url: null, unit: p.unit_label || null });
        return;
      }
      list.slice(0, 2).forEach((o) => cands.push({
        productId: p.product_id, offerId: o.offer_id, name: p.canonical_name,
        market: o.market_code, marketName: names[o.market_code] || o.market_code,
        url: o.url, unit: p.unit_label || null,
      }));
    });
    const decorated = await decorate(db, cands, names, buys);
    decorated.sort((a, b) => (b.buyCount - a.buyCount) || String(a.name).localeCompare(String(b.name)));
    return json({ ok: true, mode: 'search', query: q, candidates: decorated.slice(0, 24) });
  } catch (e) {
    return fail(e);
  }
}

/** 후보에 최근 가격·사진·목표가 제안(내 최저 구매가)을 붙인다. */
async function decorate(db, cands, names, buys) {
  const ids = [...new Set(cands.map((c) => c.productId).filter(Boolean))];
  const offerIds = [...new Set(cands.map((c) => c.offerId).filter(Boolean))];
  const imgs = await imageMap(db, ids);

  const latest = {};
  for (const part of chunks(offerIds)) {
    const ph = part.map(() => '?').join(',');
    const r = await db.prepare(
      `SELECT o.offer_id, o.market_code, p.price_krw, p.in_stock, p.observed_at, p.source
         FROM offer o JOIN price_observation p ON p.rowid = (
           SELECT rowid FROM price_observation q WHERE q.offer_id = o.offer_id
            ORDER BY q.observed_at DESC, q.rowid DESC LIMIT 1)
        WHERE o.offer_id IN (${ph})`).bind(...part).all();
    (r.results || []).forEach((x) => { latest[x.offer_id] = x; });
  }

  let buyMap = buys;
  if (!buyMap) {
    buyMap = {};
    for (const part of chunks(ids)) {
      const ph = part.map(() => '?').join(',');
      const r = await db.prepare(
        `SELECT l.product_id, COUNT(*) AS n, MAX(p.ordered_at) AS last, MIN(l.paid_krw) AS min_paid
           FROM purchase_line l JOIN purchase p ON p.purchase_id = l.purchase_id
          WHERE l.product_id IN (${ph}) AND l.paid_krw > 0 GROUP BY l.product_id`).bind(...part).all();
      (r.results || []).forEach((x) => { buyMap[x.product_id] = x; });
    }
  }

  return cands.map((c) => {
    const l = c.offerId ? latest[c.offerId] : null;
    const b = c.productId ? buyMap[c.productId] : null;
    return Object.assign({}, c, {
      img: imgs[c.productId] || c.img || null,
      marketName: c.marketName || (c.market ? names[c.market] : null) || null,
      price: l ? Number(l.price_krw) : (c.price || null),
      observedAt: l ? String(l.observed_at).slice(0, 10) : (c.observedAt || null),
      priceSource: l ? l.source : null,
      inStock: l && l.in_stock !== null && l.in_stock !== undefined ? Number(l.in_stock) : (c.inStock === undefined ? null : c.inStock),
      buyCount: b ? Number(b.n) : (c.buyCount || 0),
      lastBought: b ? String(b.last).slice(0, 10) : (c.lastBought || null),
      targetSuggestion: c.targetSuggestion || (b && b.min_paid ? Math.round(Number(b.min_paid)) : null),
    });
  });
}
