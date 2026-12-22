// GET /api/private/summary — 개인 지출·주문·재구매 요약 (Cloudflare Access 필수)
import { requireUser } from '../../_lib/auth.js';
import { json, fail } from '../../_lib/http.js';
import { classifyRow } from '../../_lib/rebuy-filter.js';
import { loadRivalDoc, verifiedBelowAvg } from '../../_lib/below-avg.js';

const MARKETS = {
  coupang: ['쿠팡', '#E52528'], kurly: ['컬리', '#6B21A8'], gmarket: ['지마켓', '#0B8A4B'],
  naver: ['네이버쇼핑', '#03C75A'], '11st': ['11번가', '#FF0038'], aliexpress: ['알리익스프레스', '#FF4747'],
  lotteon: ['롯데온', '#E60013'], ohou: ['오늘의집', '#00A5AD'], temu: ['테무', '#FB7701'],
  gsshop: ['GS SHOP', '#0B5AA5'], ssg: ['SSG닷컴', '#C8102E'], amazon: ['아마존', '#FF9900'],
  auction: ['옥션', '#E5261F'], wemakeprice: ['위메프', '#8E2DE2'], tmon: ['티몬', '#FF5A5F'],
  interpark: ['인터파크', '#1D7FE0'], emart: ['이마트몰', '#FFB81C'], homeplus: ['홈플러스', '#E60012'],
  lotte_hs: ['롯데홈쇼핑', '#D6001C'], malltail: ['몰테일', '#0F4C81'],
  // 2026-11-30 Phase 0 재적재로 원격에 다시 들어온 마켓 코드 — 이름표가 없으면 /my 에 코드가 그대로 보인다
  payco: ['PAYCO', '#FA2828'], naverpay: ['네이버페이', '#03C75A'], naverstore: ['네이버스토어', '#03C75A'],
  megamart: ['메가마트', '#00A651'], baemin: ['배달의민족', '#2AC1BC'], lottecinema: ['롯데시네마', '#E60013'],
  yanolja: ['야놀자', '#FF7A00'], camfit: ['캠핏', '#8B95A1'], catchtable: ['캐치테이블', '#8B95A1'],
  yeogi: ['여기어때', '#8B95A1'], hotels: ['호텔스닷컴', '#8B95A1'], agoda: ['아고다', '#8B95A1'],
  klook: ['클룩', '#FF5722'], ticketsuda: ['티켓수다', '#8E44AD'], cafe24: ['카페24', '#2B6CB0'],
  rethinkmall: ['리씽크몰', '#2F4F4F'], nhnlink: ['NHN링크', '#1B6FE0'], yes24: ['예스24', '#E8452C'],
  netflix: ['넷플릭스', '#E50914'], meta: ['메타(광고)', '#1877F2'], card: ['카드 결제', '#4E5968'],
  other: ['기타', '#8B95A1'],
};

export async function onRequestGet(context) {
  const { request, env } = context;
  try {
    const identity = await requireUser(request, env);
    const db = env.DB;
    if (!db) return fail(new Error('D1 binding missing'));

    const monthStart = new Date(Date.now() + 9 * 3600 * 1000).toISOString().slice(0, 8) + '01';
    const [ledger, orders, items, match, alerts, collection, monthOrders, monthLedger, media] = await db.batch([
      db.prepare(`SELECT market_code, COUNT(*) AS rows, SUM(amount_krw) AS total,
                         MIN(tx_date) AS first, MAX(tx_date) AS last
                  FROM ledger_shopping GROUP BY market_code`),
      db.prepare(`SELECT market_code, COUNT(*) AS orders, SUM(paid_total_krw) AS total,
                         MIN(order_date) AS first, MAX(order_date) AS last
                  FROM orders GROUP BY market_code`),
      db.prepare(`SELECT COUNT(*) AS items FROM order_items WHERE valid = 1`),
      db.prepare(`SELECT market_code, COUNT(*) AS rows,
                         SUM(CASE WHEN order_id IS NOT NULL THEN 1 ELSE 0 END) AS matched
                  FROM ledger_matches GROUP BY market_code`),
      db.prepare(`SELECT a.product_id, a.match_product_id, a.market_code, a.buy_count, a.avg_cycle_days,
                         a.last_bought, a.next_expected, a.avg_price_krw, a.min_price_krw, a.max_price_krw,
                         a.target_price_krw, a.alert_state,
                         p.canonical_name,
                         s.low_price_krw, s.rating, s.review_count, s.collected_at
                  FROM rebuy_alerts a
                  LEFT JOIN products p ON p.product_id = a.match_product_id
                  LEFT JOIN danawa_specs s ON s.product_id = a.match_product_id
                  ORDER BY CASE WHEN a.next_expected IS NULL THEN 1 ELSE 0 END, a.next_expected ASC`),
      db.prepare(`SELECT * FROM market_collection_status ORDER BY market_code`),
      // 이번 달 지출은 D1 orders(실주문) 기준으로 센다 — 가계부 원장(ledger_shopping)은 수집이 멈추면 0원이 된다
      db.prepare(`SELECT COUNT(*) AS n, SUM(paid_total_krw) AS total, MIN(order_date) AS first, MAX(order_date) AS last
                  FROM orders WHERE order_date >= ?`).bind(monthStart),
      db.prepare(`SELECT COUNT(*) AS n, SUM(amount_krw) AS total, MAX(tx_date) AS last
                  FROM ledger_shopping WHERE tx_date >= ?`).bind(monthStart),
      // 요약의 주기 도래·절감 목록에도 상품 사진을 붙인다(재구매 탭과 같은 product_media 대표 사진)
      db.prepare(`SELECT pm.product_id, ma.r2_key FROM product_media pm
                  JOIN media_assets ma ON ma.media_id = pm.media_id WHERE pm.role = 'primary'`),
    ]);
    const mMap = Object.fromEntries((media.results || []).map((m) => [m.product_id, m.r2_key]));

    const lo = orders.results || [];
    const it = (items.results && items.results[0]) ? items.results[0].items : 0;
    const ma = Object.fromEntries((match.results || []).map((r) => [r.market_code, r]));
    const markets = [];
    let ledgerTotal = 0, ledgerRows = 0, matched = 0;
    (ledger.results || []).forEach((r) => {
      const o = lo.find((x) => x.market_code === r.market_code) || {};
      const m = ma[r.market_code] || { matched: 0, rows: r.rows };
      ledgerTotal += r.total || 0;
      ledgerRows += r.rows || 0;
      matched += m.matched || 0;
      markets.push({
        code: r.market_code,
        name: (MARKETS[r.market_code] || [r.market_code, '#8B95A1'])[0],
        color: (MARKETS[r.market_code] || ['', '#8B95A1'])[1],
        ledgerRows: r.rows || 0, ledgerTotal: r.total || 0, first: r.first, last: r.last,
        orders: o.orders || 0, orderTotal: o.total || 0,
        matched: m.matched || 0,
        matchPct: r.rows ? Math.round((1000 * (m.matched || 0)) / r.rows) / 10 : 0,
      });
    });
    lo.filter((r) => !markets.some((m) => m.code === r.market_code)).forEach((r) => {
      markets.push({
        code: r.market_code,
        name: (MARKETS[r.market_code] || [r.market_code, '#8B95A1'])[0],
        color: (MARKETS[r.market_code] || ['', '#8B95A1'])[1],
        ledgerRows: 0, ledgerTotal: 0, orders: r.orders || 0, orderTotal: r.total || 0,
        matched: 0, matchPct: 0,
      });
    });
    markets.sort((a, b) => b.ledgerTotal - a.ledgerTotal || b.orderTotal - a.orderTotal);

    const today = new Date(Date.now() + 9 * 3600 * 1000).toISOString().slice(0, 10);
    const dayOf = (iso) => Math.round((new Date(iso + 'T00:00:00Z') - new Date(today + 'T00:00:00Z')) / 86400000);
    const rivalDoc = await loadRivalDoc(request, env);
    const verified = verifiedBelowAvg(rivalDoc);
    const due = [];
    const savings = []; const flagged = [];
    let overdue = 0;
    /* 비생필품(보험·세금·구독·예약·내구재·의류)은 요약의 재구매 KPI·절감 목록에서도 뺐다 — rebuy.js 와 같은 판정기를 쓴다. */
    let rebuyKept = 0;
    (alerts.results || []).forEach((a) => {
      if (!classifyRow(a).keep) return;
      rebuyKept++;
      const d = a.next_expected ? dayOf(a.next_expected.slice(0, 10)) : null;
      const row = Object.assign({}, a, {
        days_left: d,
        label: a.canonical_name || a.product_id,
        media: a.match_product_id ? (mMap[a.match_product_id] || null) : null,
        low_price_krw: a.low_price_krw,
        price_date: a.low_price_krw ? String(a.collected_at || '').slice(0, 10) || null : null,
      });
      /* 확인된 목록(가격 기준일·용량을 맞춘 값)에 있으면 그 값으로 보여 준다. */
      const hit = verified ? verified.get(a.match_product_id || a.product_id) : null;
      if (hit) Object.assign(row, { low_price_krw: hit.price, price_date: hit.priceDate, avg_price_krw: hit.avg });
      if (d !== null && d >= -30 && d <= 21) due.push(row);
      else if (d !== null) overdue++;
      /* 시세 대조 가드: 평균 구매가가 최저가(low_price_krw) 3배 초과 시 절감액에서 제외하고 flagged로 낸다. 기록 자체는 지우지 않는다. */
      const danawaLow = a.low_price_krw; row.priceFlagged = !!(danawaLow && a.avg_price_krw && a.avg_price_krw > 3 * danawaLow);
      /* 절감액 = 내 평균 구매가 − 다나와 현재 최저가(과거 내 최저 구매가 min_price_krw 가 아니다 — rebuy.js 와 같은 기준). */
      if (hit) {
        row.saving = hit.saving;
        row.saving_pct = hit.pct;
        savings.push(row);
      } else if (row.priceFlagged) { flagged.push(row); } else if (!verified && danawaLow && a.avg_price_krw && a.avg_price_krw > danawaLow) {
        row.saving = a.avg_price_krw - danawaLow;
        row.saving_pct = Math.round((1000 * row.saving) / a.avg_price_krw) / 10;
        savings.push(row);
      }
    });
    due.sort((a, b) => (a.days_left === null ? 9999 : a.days_left) - (b.days_left === null ? 9999 : b.days_left));
    savings.sort((a, b) => b.saving - a.saving);

    const orderTotal = lo.reduce((s, r) => s + (r.total || 0), 0);
    return json({
      ok: true,
      identity: identity.email,
      generatedAt: new Date().toISOString(),
      rivalAlerts: {
        count: (rivalDoc && rivalDoc.stats && rivalDoc.stats.rivalAlerts) || 0,
        myBelowAvg: (rivalDoc && rivalDoc.stats && rivalDoc.stats.myBelowAvg) || 0,
        monthlySavePotential: (rivalDoc && rivalDoc.stats && rivalDoc.stats.monthlySavePotential) || 0,
        yearlySavePotential: (rivalDoc && rivalDoc.stats && rivalDoc.stats.yearlySavePotential) || 0,
        top: ((rivalDoc && rivalDoc.rivalAlerts) || []).slice(0, 6),
        myTop: ((rivalDoc && rivalDoc.myAlerts) || []).slice(0, 6),
      },
      totals: {
        ledgerRows, ledgerTotal,
        orders: lo.reduce((s, r) => s + (r.orders || 0), 0),
        items: it, orderTotal,
        matched, matchPct: ledgerRows ? Math.round((1000 * matched) / ledgerRows) / 10 : 0,
        rebuy: rebuyKept,
        dueSoon: due.filter((x) => x.days_left !== null && x.days_left <= 14).length,
        dueAll: due.length,
        unknownCycle: rebuyKept - due.length - overdue,
        overdue,
        savingPotential: savings.reduce((s, x) => s + x.saving, 0),
        firstLedger: (ledger.results || []).map((r) => r.first).filter(Boolean).sort()[0] || null,
        lastLedger: (ledger.results || []).map((r) => r.last).filter(Boolean).sort().pop() || null,
      },
      month: (() => {
        const mo = (monthOrders.results && monthOrders.results[0]) || {};
        const ml = (monthLedger.results && monthLedger.results[0]) || {};
        return {
          from: monthStart,
          orders: mo.n || 0,
          orderSum: mo.total || 0,
          firstOrder: mo.first || null,
          lastOrder: mo.last || null,
          ledgerRows: ml.n || 0,
          ledgerSum: ml.total || 0,
          ledgerLast: ml.last || null,
        };
      })(),
      markets,
      due: due.slice(0, 8),
      savings: savings.slice(0, 8), flagged: flagged.slice(0, 8),
      collection: (collection.results || []).map((c) => Object.assign({}, c, {
        name: (MARKETS[c.market_code] || [c.market_code])[0],
      })),
    });
  } catch (e) {
    return fail(e);
  }
}
