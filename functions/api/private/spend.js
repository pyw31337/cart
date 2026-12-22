// GET /api/private/spend — 전체 쇼핑 지출 분석 (렛츠카트 전면 리뉴얼 2026-12-20)
//
// 무엇을 돌려주는가
//   · orders(실제 주문 원장, D1 orders·order_items — 13개 마켓): 월별(최근 18개월)·마켓별·카테고리별 지출
//   · ledger(가계부 온라인 쇼핑 지출, ledger_shopping — 카드·계좌 명세): 총액·마켓별·카테고리별·연도별
//   · repeat: 2회 이상 구매한 생필품(rebuy-filter 를 통과한 것)의 결제 비중 — 금액·건수·상품 수
//   · savings: 누적 절약액(내 구매 평균가보다 싸게 산 금액 합) + 지금 살 수 있는 절약 잔여액(평균가 − 현재 최저가)
//
// 정직성
//   · 개인 데이터는 lets-account 인증을 통과한 응답에만 담긴다(requireUser). 캐시하지 않는다(no-store).
//   · 원장에 없는 지출을 지어내지 않는다. 카테고리를 모르는 상품은 '기타'로 남긴다.
//   · rebuy.avg 합산을 지출이라고 부르지 않는다 — 지출은 실제 결제(orders·order_items·ledger_shopping) 기준이다.
import { requireUser } from '../../_lib/auth.js';
import { json, fail } from '../../_lib/http.js';
import { classifyRow } from '../../_lib/rebuy-filter.js';
import { loadRivalDoc, verifiedBelowAvg } from '../../_lib/below-avg.js';

const MARKETS = {
  coupang: '쿠팡', kurly: '컬리', gmarket: '지마켓', naver: '네이버쇼핑', naverpay: '네이버페이',
  '11st': '11번가', aliexpress: '알리익스프레스', lotteon: '롯데온', ohou: '오늘의집', temu: '테무',
  gsshop: 'GS SHOP', ssg: 'SSG닷컴', amazon: '아마존', auction: '옥션', wemakeprice: '위메프',
  tmon: '티몬', interpark: '인터파크', emart: '이마트몰', homeplus: '홈플러스', megamart: '메가마트',
  payco: 'PAYCO', baemin: '배달의민족', cafe24: '카페24', camfit: '캠핏', yanolja: '야놀자',
  lotte_hs: '롯데홈쇼핑', malltail: '몰테일', naverstore: '네이버스토어', lottecinema: '롯데시네마',
  ticketsuda: '티켓수다', klook: '클룩', catchtable: '캐치테이블', hotels: '호텔스닷컴', agoda: '아고다',
  card: '카드 결제', other: '기타', meta: '메타(광고)', netflix: '넷플릭스', yes24: '예스24',
  rethinkmall: '리씽크몰', nhnlink: 'NHN링크', yeogi: '여기어때',
};

const num = (v) => (typeof v === 'number' && isFinite(v) ? v : (Number(v) || 0));
const pct = (part, whole) => (whole ? Math.round((1000 * part) / whole) / 10 : 0);
const kstMonth = () => new Date(Date.now() + 9 * 3600 * 1000).toISOString().slice(0, 7) + '-01';
function monthsAgo(months) {
  const now = new Date(Date.now() + 9 * 3600 * 1000);
  const y = now.getUTCFullYear();
  const m = now.getUTCMonth() + 1 - months;
  const d = new Date(Date.UTC(y, m - 1, 1));
  return d.toISOString().slice(0, 10);
}

export async function onRequestGet(context) {
  const { request, env } = context;
  try {
    await requireUser(request, env);
    const db = env.DB;
    if (!db) return fail(new Error('D1 binding missing'));

    const since = monthsAgo(18);
    const monthStart = kstMonth();
    const [orderTotals, orderMonths, orderMarkets, cats, itemsByPid, alerts, signals, lines, potential, ledgerTotals, ledgerMarkets, ledgerCats, ledgerMonths, ledgerYears] = await db.batch([
      db.prepare(`SELECT COUNT(*) AS n, COALESCE(SUM(paid_total_krw),0) AS s, MIN(order_date) AS first, MAX(order_date) AS last FROM orders`),
      db.prepare(`SELECT substr(order_date,1,7) AS m, COUNT(*) AS n, COALESCE(SUM(paid_total_krw),0) AS s
                    FROM orders WHERE order_date >= ? GROUP BY substr(order_date,1,7) ORDER BY m`).bind(since),
      db.prepare(`SELECT market_code AS code, COUNT(*) AS n, COALESCE(SUM(paid_total_krw),0) AS s
                    FROM orders GROUP BY market_code ORDER BY s DESC LIMIT 15`),
      db.prepare(`SELECT COALESCE(NULLIF(TRIM(CASE WHEN instr(p.category_path,'>') > 0
                         THEN substr(p.category_path,1,instr(p.category_path,'>')-1) ELSE p.category_path END),''),'기타') AS category,
                         COUNT(*) AS n, COALESCE(SUM(i.paid_krw),0) AS s
                    FROM order_items i LEFT JOIN products p ON p.product_id = i.product_id
                   WHERE i.valid = 1 GROUP BY category ORDER BY s DESC LIMIT 12`),
      db.prepare(`SELECT product_id, COUNT(*) AS n, COALESCE(SUM(paid_krw),0) AS s
                    FROM order_items WHERE valid = 1 AND product_id IS NOT NULL GROUP BY product_id`),
      db.prepare(`SELECT a.product_id, a.buy_count, a.avg_price_krw, a.avg_cycle_days, a.last_bought, a.next_expected,
                         p.canonical_name, p.category_path,
                         s.low_price_krw
                    FROM rebuy_alerts a
                    LEFT JOIN products p ON p.product_id = a.product_id
                    LEFT JOIN danawa_specs s ON s.product_id = a.product_id AND s.status = 'ok'`),
      db.prepare(`SELECT product_id, avg_price_krw, buy_count FROM rebuy_signals`),
      db.prepare(`SELECT l.product_id, l.paid_krw
                    FROM purchase_line l WHERE l.paid_krw > 0 AND l.product_id IS NOT NULL`),
      db.prepare(`SELECT a.product_id, a.avg_price_krw, s.low_price_krw
                    FROM rebuy_alerts a
                    JOIN danawa_specs s ON s.product_id = a.product_id AND s.status = 'ok'
                    JOIN products p ON p.product_id = a.product_id
                   WHERE s.low_price_krw > 0 AND a.avg_price_krw > 0`),
      db.prepare(`SELECT COUNT(*) AS n, COALESCE(SUM(amount_krw),0) AS s, MIN(tx_date) AS first, MAX(tx_date) AS last FROM ledger_shopping`),
      db.prepare(`SELECT market_code AS code, COUNT(*) AS n, COALESCE(SUM(amount_krw),0) AS s
                    FROM ledger_shopping GROUP BY market_code ORDER BY s DESC LIMIT 12`),
      db.prepare(`SELECT COALESCE(NULLIF(TRIM(category),''),'기타') AS category, COUNT(*) AS n, COALESCE(SUM(amount_krw),0) AS s
                    FROM ledger_shopping GROUP BY category ORDER BY s DESC LIMIT 10`),
      db.prepare(`SELECT year_month AS m, COUNT(*) AS n, COALESCE(SUM(amount_krw),0) AS s
                    FROM ledger_shopping WHERE tx_date >= ? GROUP BY year_month ORDER BY m`).bind(since),
      db.prepare(`SELECT substr(tx_date,1,4) AS y, COUNT(*) AS n, COALESCE(SUM(amount_krw),0) AS s
                    FROM ledger_shopping WHERE tx_date IS NOT NULL GROUP BY substr(tx_date,1,4) ORDER BY y DESC LIMIT 8`),
    ]);

    const one = (r) => ((r && r.results && r.results[0]) || {});
    const rows = (r) => (r && r.results) || [];
    const ot = one(orderTotals);
    const lt = one(ledgerTotals);

    // 반복구매 생필품(rebuy-filter 통과) — API·화면이 같은 판정기를 쓴다
    const alertRows = rows(alerts);
    const kept = new Map();
    const excluded = { count: 0 };
    for (const a of alertRows) {
      const v = classifyRow(a);
      if (!v.keep) { excluded.count++; continue; }
      kept.set(a.product_id, a);
    }
    const sigMap = new Map(rows(signals).map((s) => [s.product_id, s]));

    // ① 반복구매 결제 비중 (주문 라인 paid_krw 기준)
    let repeatAmount = 0, repeatLines = 0, matchedLinesAmount = 0;
    const byPid = new Map();
    for (const r of rows(itemsByPid)) {
      const amt = num(r.s);
      matchedLinesAmount += amt;
      if (kept.has(r.product_id)) {
        repeatAmount += amt;
        repeatLines += num(r.n);
        byPid.set(r.product_id, amt);
      }
    }
    const itemTotal = rows(cats).reduce((s, c) => s + num(c.s), 0);
    const totalOrderAmount = num(ot.s);
    const repeatTop = [...byPid.entries()]
      .map(([pid, amount]) => ({
        id: pid,
        name: (kept.get(pid) || {}).canonical_name || pid,
        amount,
        buys: num((kept.get(pid) || {}).buy_count),
      }))
      .sort((a, b) => b.amount - a.amount)
      .slice(0, 8);

    // ② 누적 절약액 — 내 평균가보다 싸게 산 금액의 합 (실제 purchase_line 결제가)
    let cumulative = 0, lineN = 0;
    for (const l of rows(lines)) {
      if (!kept.has(l.product_id)) continue;
      const avg = num((sigMap.get(l.product_id) || {}).avg_price_krw);
      const paid = num(l.paid_krw);
      if (avg > 0 && paid > 0) {
        lineN++;
        cumulative += avg - paid; // 비싸게 산 금액도 빼는 순액
      }
    }
    // ③ 지금 살 수 있는 절약 잔여액 — 평균가 − 현재 최저가 (평균가가 최저가의 3배를 넘는 이상치는 뺀다)
    //    가격 기준일·용량을 맞춰 확인한 목록이 있으면 그 값만 더한다.
    let potentialSum = 0, potentialCount = 0;
    const verified = verifiedBelowAvg(await loadRivalDoc(request, env));
    if (verified) for (const a of verified.values()) { potentialSum += num(a.saving); potentialCount++; }
    for (const p of verified ? [] : rows(potential)) {
      if (!kept.has(p.product_id)) continue;
      const avg = num(p.avg_price_krw), low = num(p.low_price_krw);
      if (avg > 0 && low > 0 && avg <= 3 * low && avg > low) {
        potentialSum += avg - low;
        potentialCount++;
      }
    }

    const rename = (code) => MARKETS[code] || code || '기타';
    const monthMap = new Map(rows(orderMonths).map((m) => [m.m, { month: m.m, orders: num(m.n), amount: num(m.s) }]));
    const ledgerMonthMap = new Map(rows(ledgerMonths).map((m) => [m.m, { month: m.m, rows: num(m.n), amount: num(m.s) }]));
    const monthKeys = [...new Set([...monthMap.keys(), ...ledgerMonthMap.keys()])].sort();
    const months = monthKeys.map((k) => ({
      month: k,
      orders: (monthMap.get(k) || {}).orders || 0,
      amount: (monthMap.get(k) || {}).amount || 0,
      ledgerRows: (ledgerMonthMap.get(k) || {}).rows || 0,
      ledgerAmount: (ledgerMonthMap.get(k) || {}).amount || 0,
    }));

    const markets = rows(orderMarkets).map((m) => ({
      code: m.code, name: rename(m.code), orders: num(m.n), amount: num(m.s), sharePct: pct(num(m.s), totalOrderAmount),
    }));

    const categories = rows(cats).map((c) => ({
      category: c.category, lines: num(c.n), amount: num(c.s), sharePct: pct(num(c.s), itemTotal),
    }));

    return json({
      ok: true,
      generatedAt: new Date().toISOString(),
      range: { since, monthStart },
      orders: {
        count: num(ot.n), amount: totalOrderAmount, first: ot.first || null, last: ot.last || null,
        linesAmount: matchedLinesAmount, itemAmount: itemTotal,
        months, markets, categories,
        thisMonth: months.filter((m) => m.month === monthStart.slice(0, 7))[0] || { month: monthStart.slice(0, 7), orders: 0, amount: 0 },
      },
      repeat: {
        products: kept.size, excluded: excluded.count,
        amount: repeatAmount, lines: repeatLines,
        sharePct: pct(repeatAmount, matchedLinesAmount || itemTotal),
        top: repeatTop,
      },
      savings: {
        cumulative: Math.round(cumulative), lines: lineN,
        potential: potentialSum, potentialCount,
      },
      ledger: {
        rows: num(lt.n), amount: num(lt.s), first: lt.first || null, last: lt.last || null,
        markets: rows(ledgerMarkets).map((m) => ({ code: m.code, name: rename(m.code), rows: num(m.n), amount: num(m.s), sharePct: pct(num(m.s), num(lt.s)) })),
        categories: rows(ledgerCats).map((c) => ({ category: c.category, rows: num(c.n), amount: num(c.s), sharePct: pct(num(c.s), num(lt.s)) })),
        years: rows(ledgerYears).map((y) => ({ year: y.y, rows: num(y.n), amount: num(y.s) })).reverse(),
      },
    });
  } catch (e) {
    return fail(e);
  }
}
