// /api/private/prices — 한 추적(또는 상품)의 가격 시계열 (Cloudflare Access 필수)
//
// GET ?watchId=... 또는 ?productId=&offerId= &days=30|90|365
// 반환: 관측(일) + 다나와(주) + 구매 마커 + 목표가 + 통계 — 화면이 그대로 SVG 로 그린다.
//
// 2026-12-01 구조 개선 (D1 쓰기·읽기 부담 분리)
//   · 무거운 시계열은 **정적 JSON**(`/data/prices/series.json`, 공개 카탈로그 상품만)이 맡는다.
//     이 파일은 `letscart/src/export_prices_static.py` 가 파이프라인에서 하루 한 번 만든다.
//   · 실시간 값(목표가·재고 메타·이미지)과 개인 상품 시계열은 D1 이 계속 맡는다(작은 질의만).
//   · 2026-12-22: 정적 파일은 누구나 읽으므로 다나와 시세만 거기서 쓴다. 내 구매 이력과
//     마켓별 관측(구매일 결제가가 섞여 있다)은 로그인 뒤 D1 에서만 읽는다.
//   · 정적 JSON 이 없거나(개인 상품) 낡았으면(3일 초과) 예전 그대로 D1 로 물러난다 → 무중단.
//   · 응답 모양은 예전과 같고 `sources.origin` 만 늘었다('static-json' | 'd1').
import { requireAccess } from '../../_lib/access.js';
import { json, fail, HttpError } from '../../_lib/http.js';
import { loadSeries, imageMap, marketNameMap } from '../../_lib/watch-db.js';
import { buildSeries, kstDate } from '../../_lib/watch-core.mjs';

const STATIC_PATH = '/data/prices/series.json';
const STATIC_MAX_AGE_DAYS = 3;              // 이보다 낡으면 D1 로 물러난다

/** 정적 시계열 문서를 읽는다(ASSETS 바인딩 → 같은 도메인 fetch 순). 실패하면 null.
 *  Worker 인스턴스 메모리에 담아 두지 않는다 — 파일은 Pages 엣지 캐시가 이미 빠르고,
 *  오퍼·관측이 늘어난 직후 낡은 사본을 붙들지 않으려면 매번 읽는 편이 정확하다. */
async function loadStaticDoc(env, request) {
  let res = null;
  try {
    // 다른 개인 API(compare.js 의 data/rivals.json)와 같은 방식: 같은 배포의 정적 자산을 읽는다.
    const url = new URL(STATIC_PATH, request.url);
    if (env && env.ASSETS && typeof env.ASSETS.fetch === 'function') {
      res = await env.ASSETS.fetch(url);
    } else {
      res = await fetch(url.toString(), { headers: { Accept: 'application/json' } });
    }
  } catch (e) {
    return null;
  }
  if (!res || !res.ok) return null;
  let doc = null;
  try { doc = await res.json(); } catch (e) { return null; }
  if (!doc || doc.schema !== 'letscart.prices.v1' || !doc.products) return null;
  const at = Date.parse(doc.generatedAt || '');
  if (!Number.isFinite(at) || Date.now() - at > STATIC_MAX_AGE_DAYS * 86400000) return null;
  return doc;
}

function dayMinus(days) {
  const t = Date.parse(kstDate() + 'T00:00:00Z') - Number(days) * 86400000;
  return new Date(t).toISOString().slice(0, 10);
}

/** 정적 문서의 한 상품 → `loadSeries` 의 danawa 와 같은 모양. */
function danawaFromStatic(entry, days) {
  const since = dayMinus(days);
  return (entry.d || [])
    .filter((r) => r[0] >= since)
    .slice(0, 400)
    .map((r) => ({ source: 'danawa', price_krw: r[1], observed_at: r[0] }));
}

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

    // 다나와 추이는 정적 JSON 우선(없거나 낡으면 D1), 관측·구매 마커는 항상 D1.
    const doc = await loadStaticDoc(env, request);
    const entry = doc && productId ? doc.products[productId] : null;
    const raw = await loadSeries(db, { offerId, productId, days, skipDanawa: !!entry });
    if (entry) raw.danawa = danawaFromStatic(entry, days);
    const origin = entry ? 'static-json' : 'd1';
    const generatedAt = entry ? doc.generatedAt || null : null;

    const series = buildSeries({
      obs: raw.obs, danawa: raw.danawa, purchases: raw.purchases,
      target, rangeDays: days, to: kstDate(),
    });
    return json({
      ok: true, today: kstDate(), days, meta, target,
      series,
      sources: {
        origin,
        generatedAt,
        observations: raw.obs.length,
        danawa: raw.danawa.length,
        purchases: raw.purchases.length,
      },
    });
  } catch (e) {
    return fail(e);
  }
}
