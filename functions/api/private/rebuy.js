// GET /api/private/rebuy — 재구매 알림 + 절감 분석 (54개 상품군)
//
// 2026-12-16 개편 두 가지
//   ① 비생필품 제외 — 보험(애니카다이렉트)·세금(자동차세)·숙박 예약(너른뜰 캠핑장)·일회성 내구재(무선청소기)가
//      '주기 도래'·'절감' 목록에 올라오던 문제. 판정은 _lib/rebuy-filter.js 가 맡고, 여기서는 걸러진 행을
//      목록·집계에서 빼기만 한다(D1 rebuy_alerts 원본은 건드리지 않는다).
//   ② 절감액 기준 — 예전에는 '내 평균 구매가 − 내 과거 최저 구매가'라서 화면의 '갈아타면 아끼는 곳'이
//      보험 갈아타기처럼 읽혔다. 이제 '내 평균 구매가 − 다나와 현재 최저가(low_price_krw)'로 계산하고,
//      현재 최저가가 없거나 평균 이상이면 절감 0(목록에 띄우지 않음)으로 둔다.
import { requireUser } from '../../_lib/auth.js';
import { json, fail } from '../../_lib/http.js';
import { classifyRow } from '../../_lib/rebuy-filter.js';
import { loadRivalDoc, verifiedBelowAvg } from '../../_lib/below-avg.js';

export async function onRequestGet(context) {
  const { request, env } = context;
  try {
    await requireUser(request, env);
    const db = env.DB;
    if (!db) return fail(new Error('D1 binding missing'));

    const [res, media] = await db.batch([
      db.prepare(`SELECT a.product_id, a.match_product_id, a.market_code, a.buy_count, a.avg_cycle_days,
                         a.last_bought, a.next_expected, a.avg_price_krw, a.min_price_krw, a.max_price_krw,
                         a.target_price_krw, a.alert_state,
                         p.canonical_name, p.category_path,
                         s.danawa_name, s.spec_summary, s.rating, s.review_count, s.low_price_krw, s.product_url, s.collected_at
                  FROM rebuy_alerts a
                  LEFT JOIN products p ON p.product_id = a.match_product_id
                  LEFT JOIN danawa_specs s ON s.product_id = a.match_product_id`),
      db.prepare(`SELECT pm.product_id, ma.r2_key FROM product_media pm
                  JOIN media_assets ma ON ma.media_id = pm.media_id WHERE pm.role = 'primary'`),
    ]);
    const mMap = Object.fromEntries((media.results || []).map((m) => [m.product_id, m.r2_key]));
    const today = new Date(Date.now() + 9 * 3600 * 1000).toISOString().slice(0, 10);
    const dayOf = (iso) => Math.round((new Date(iso + 'T00:00:00Z') - new Date(today + 'T00:00:00Z')) / 86400000);

    const rivalDoc = await loadRivalDoc(request, env);
    const verified = verifiedBelowAvg(rivalDoc);
    const excluded = [];
    const rows = [];
    (res.results || []).forEach((a) => {
      /* 비생필품(보험·세금·구독·예약·내구재·의류)은 목록·집계에서 뺀다. 원본 레코드는 남긴다. */
      const verdict = classifyRow(a);
      if (!verdict.keep) {
        excluded.push({ id: a.product_id, label: a.canonical_name || a.product_id, reason: verdict.reason });
        return;
      }

      const d = a.next_expected ? dayOf(a.next_expected.slice(0, 10)) : null;
      /* 시세 대조 가드: 평균 구매가가 다나와 최저가(low_price_krw) 3배 초과 시 절감액은 0으로 하고 플래그를 단다. 기록 자체는 지우지 않는다. */
      const priceFlagged = !!(a.low_price_krw && a.avg_price_krw && a.avg_price_krw > 3 * a.low_price_krw);
      /* 절감액 = 내 평균 구매가 − 다나와 현재 최저가(low_price_krw).
         과거 내 최저 구매가(min_price_krw)는 '내가 가장 싸게 산 값'이라 비교 기준이 아니다(2026-12-16 사용자 지적).
         현재 최저가가 없거나 평균 이상이면 0 — 절감 목록에 올리지 않는다. */
      /* 확인된 목록이 있으면 그것만 절감으로 친다(가격 기준일·용량을 맞춘 값). */
      const hit = verified ? verified.get(a.match_product_id || a.product_id) : null;
      const nowLow = hit ? hit.price : a.low_price_krw;
      const saving = verified ? (hit ? hit.saving : 0) : (!priceFlagged && nowLow && a.avg_price_krw && a.avg_price_krw > nowLow)
        ? a.avg_price_krw - nowLow : 0;
      rows.push({
        id: a.product_id,
        label: a.canonical_name || a.product_id,
        danawaName: a.danawa_name,
        category: (a.category_path || '').split('>')[0].trim() || null,
        market: a.market_code,
        buys: a.buy_count,
        cycle: a.avg_cycle_days,
        last: a.last_bought,
        next: a.next_expected,
        daysLeft: d,
        avg: hit ? hit.avg : a.avg_price_krw, min: a.min_price_krw, max: a.max_price_krw, target: a.target_price_krw,
        now: nowLow,
        nowDate: hit ? hit.priceDate : (nowLow ? String(a.collected_at || '').slice(0, 10) || null : null),
        rating: a.rating, reviews: a.review_count,
        spec: a.spec_summary,
        url: a.product_url,
        media: a.match_product_id ? (mMap[a.match_product_id] || null) : null,
        saving, priceFlagged,
        savingPct: hit ? hit.pct : a.avg_price_krw ? Math.round((1000 * saving) / a.avg_price_krw) / 10 : 0,
        state: d === null ? 'unknown'
          : d < -30 ? 'stale'
          : d <= 0 ? 'due'
          : d <= 14 ? 'soon' : 'watching',
      });
    });

    const byDue = rows.filter((r) => r.daysLeft !== null && r.daysLeft >= -30 && r.daysLeft <= 21)
      .sort((a, b) => a.daysLeft - b.daysLeft);
    const bySaving = rows.slice().sort((a, b) => b.saving - a.saving);
    const byReason = {};
    excluded.forEach((e) => { byReason[e.reason] = (byReason[e.reason] || 0) + 1; });
    const rivalAlerts = ((rivalDoc && rivalDoc.rivalAlerts) || []).slice(0, 12);
    const myBelow = ((rivalDoc && rivalDoc.myAlerts) || []).slice(0, 12);

    return json({
      ok: true,
      count: rows.length,
      excluded: { count: excluded.length, byReason, rows: excluded.slice(0, 50) },
      due: rows.filter((r) => r.daysLeft !== null && r.daysLeft <= 0 && r.daysLeft >= -30).length,
      soon: rows.filter((r) => r.daysLeft !== null && r.daysLeft > 0 && r.daysLeft <= 14).length,
      stale: rows.filter((r) => r.state === 'stale').length,
      potential: rows.reduce((s, r) => s + r.saving, 0),
      rows,
      byDue: byDue.slice(0, 12),
      bySaving: bySaving.filter((r) => r.saving > 0).slice(0, 12),
      rivalAlerts,
      myBelowAvgAlerts: myBelow,
      rivalCounts: {
        rivalAlerts: (rivalDoc && rivalDoc.stats && rivalDoc.stats.rivalAlerts) || 0,
        myBelowAvg: (rivalDoc && rivalDoc.stats && rivalDoc.stats.myBelowAvg) || 0,
        withRivals: (rivalDoc && rivalDoc.stats && rivalDoc.stats.withRivals) || 0,
        monthlySavePotential: (rivalDoc && rivalDoc.stats && rivalDoc.stats.monthlySavePotential) || 0,
        yearlySavePotential: (rivalDoc && rivalDoc.stats && rivalDoc.stats.yearlySavePotential) || 0,
      },
    });
  } catch (e) {
    return fail(e);
  }
}
