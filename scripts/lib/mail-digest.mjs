// scripts/lib/mail-digest.mjs — 렛츠카트 추적 알림 아침 메일(HTML + 플레인텍스트) 렌더러
//
// 왜 따로 두나
//   · send_alerts.mjs(SMTP 발송)와 render_rich_digest.mjs/draft-export(naver-mail 발송)가
//     같은 렌더러를 쓰도록 모델·HTML·텍스트·EML 생성을 한 곳에 모은다.
//   · 데이터는 읽기만 한다: 트래커 data.json · data/renewal_alerts.json ·
//     data/hotdeals/latest.json · D1(alert_event·price_observation).
//   · 메일 클라이언트 호환을 위해 인라인 CSS·table 레이아웃만 쓴다(네이버 메일·지메일).
//   · 비밀값은 다루지 않는다.
import fs from 'node:fs';
import path from 'node:path';
import crypto from 'node:crypto';
import { renderLineChartPng } from './png-line-chart.mjs';
import { query, batch as d1Batch, d1Ready } from './d1.mjs';
import { trackerFile } from './tracker-file.mjs';

export const WATCH_URL = 'https://pyw31337.github.io/cart/me/#watch';
export const HOTDEAL_URL = 'https://letscart.pages.dev/hotdeal';
// 상품 썸네일은 렛츠카트 자체 공개 호스팅을 먼저 쓴다.
//   · D1 product_media/media_assets → R2 공개 경로(/media/products/...) 가 1순위
//   · 동종 타사(enuri)·핫딜 사진은 GitHub Pages 정적 경로(pyw31337.github.io/cart/assets/...)
export const SITE_BASE = 'https://pyw31337.github.io/cart/';
export const MEDIA_BASE = 'https://letscart.pages.dev/media/';
export const CART_ALERT_KINDS = ['price', 'restock', 'rival', 'surge', 'cycle'];
export const SENDABLE_KINDS = ['price', 'restock', 'rival'];

const DAY = 86400000;

export const MARKET_LABEL = {
  coupang: '쿠팡', kurly: '컬리', gmarket: '지마켓', naver: '네이버쇼핑',
  '11st': '11번가', auction: '옥션', gsshop: 'GS SHOP', todayhouse: '오늘의집',
  wemakeprice: '위메프', tmon: '티몬',
};
const PLATFORM_ORDER = ['kurly', 'gmarket', 'naver', 'coupang'];

const KIND_META = {
  price: { label: '목표가 이하', short: '목표가 이하', emoji: '🎯', accent: '#3F6B00', soft: '#ECFFCB', text: '#2F5200' },
  restock: { label: '재입고', short: '재입고', emoji: '📦', accent: '#1D6FA5', soft: '#E3F2FD', text: '#15527A' },
  rival: { label: '동종 타사 평균가 이하', short: '동종 타사', emoji: '🔁', accent: '#8A5A00', soft: '#FFF3D6', text: '#7A4B00' },
  surge: { label: '급등락', short: '급등락', emoji: '⚡', accent: '#B3261E', soft: '#FFE9EC', text: '#8A1C16' },
  cycle: { label: '구매 주기 도래', short: '구매 주기', emoji: '🗓️', accent: '#4A4F4A', soft: '#F1F3EC', text: '#4A4F4A' },
};

// 비생필품으로 볼 만한 동종 비교 품목군 — 갈아타기 추천에서 뺀다(2026-12-16 사용자 지적: 생활비 절약과 무관한 항목).
const NON_ESSENTIAL_RIVAL_GROUPS = new Set(['뷰티·화장품', '디지털·모바일', '가전·디지털', '스포츠·레저', '게임·취미']);

// 핫딜 Top 에 넣을 장보기·생활 품목군. 패션·디지털·기프트카드·게임·분류 불명(etc)은 뺀다.
const HOTDEAL_ESSENTIAL = new Set([
  'meat', 'vegetable', 'fruit', 'dairy', 'bakery', 'snack', 'soda', 'frozen-meal',
  'noodle', 'coffee', 'soy', 'supplement', 'nuts', 'dessert', 'kitchenware', 'wet-wipes',
  'shampoo', 'baby',
]);

/* ------------------------------------------------------------ 공통 유틸 */
export function escapeHtml(s) {
  return String(s == null ? '' : s)
    .replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;').replace(/'/g, '&#39;');
}
export function won(n) {
  return n === null || n === undefined || !isFinite(Number(n)) ? '–' : Number(n).toLocaleString('ko-KR') + '원';
}
const num = (n) => Number(n).toLocaleString('ko-KR');
const numOrNull = (n) => (n === null || n === undefined || n === '' || !isFinite(Number(n)) ? null : Number(n));
const pctText = (p) => (p > 0 ? '+' : '') + (Math.round(p * 10) / 10).toFixed(1) + '%';
const safeUrl = (u) => (/^https?:\/\//i.test(String(u || '')) ? String(u) : null);
// 'assets/trending-media/x.webp' 처럼 사이트 루트 기준 상대 경로는 GitHub Pages 주소로 편다.
const siteUrl = (u) => {
  const s = String(u || '').trim();
  if (!s) return null;
  if (/^https?:\/\//i.test(s)) return s;
  return SITE_BASE + s.replace(/^\/+/, '');
};
const safeJson = (s) => { try { return s ? JSON.parse(s) : {}; } catch (e) { return {}; } };

const WEEKDAYS = ['일', '월', '화', '수', '목', '금', '토'];
const parseDate = (d) => Date.parse(String(d).slice(0, 10) + 'T00:00:00Z');
export const weekdayKst = (today) => WEEKDAYS[new Date(parseDate(today)).getUTCDay()];
export const shortDate = (d) => {
  const s = String(d || '').slice(0, 10);
  return /^\d{4}-\d{2}-\d{2}$/.test(s) ? s.slice(5).replace('-', '.') : (s || '–');
};
export const dateLabel = (today) => `${String(today).replace(/-/g, '.')} (${weekdayKst(today)})`;
const shortDateLabel = (today) => `${shortDate(today)} (${weekdayKst(today)})`;
const daysBetween = (from, to) => Math.round((parseDate(to) - parseDate(from)) / DAY);
const prevDateOf = (today) => new Date(parseDate(today) - DAY).toISOString().slice(0, 10);

/* ------------------------------------------------------------ 트래커 note 해석 */
// note 예: "11,041원(정가 15,290·27% 할인, 100g당 1,104원) — 12-21 12,990 → **-1,949(-15.0%)**: 일반 SKU 10085769에 상품할인 재적용. ..."
export function parseNote(note) {
  const s = String(note || '');
  const out = { raw: s, head: s.split(' — ')[0].trim() };
  const list = s.match(/정가\s*([\d,]+)원?(?:\s*[·,]\s*(?:쿠폰\s*)?(\d+)%\s*할인|\s*[·,]\s*할인\s*없음)?/);
  if (list) {
    out.listPrice = Number(String(list[1]).replace(/,/g, ''));
    if (list[2]) out.discountPct = Number(list[2]);
    else if (/할인\s*없음/.test(list[0])) out.discountPct = 0;
  }
  const up = s.match(/(\d+[a-zA-Z가-힣]*당\s*[\d,]+\s*원)/) || s.match(/([\d,]+원\/\d+(?:ml|g|L))/);
  if (up) out.unitPrice = up[1].replace(/\s+/g, ' ');
  const stock = s.match(/재고\s*(\d+)\s*개/) || s.match(/stockQuantity\s*(\d+)/);
  if (stock) out.stock = Number(stock[1]);
  const cause = s.match(/\*\*[^*]+\*\*\s*:?\s*((?:(?!\.\s).)+?)(?:\.\s|$)/);
  if (cause) out.cause = cause[1].trim();
  else {
    const plain = s.match(/→\s*[+-]?[\d,]+\([^)]*\)\.?\s*((?:(?!\.\s).)+?)(?:\.\s|$)/);
    if (plain && !/쿠폰받기|결제할인가/.test(plain[1])) out.cause = plain[1].trim().slice(0, 48);
  }
  const prev = s.match(/12-\d{2}\s*([\d,]+)\s*→/);
  if (prev) out.notePrev = Number(prev[1].replace(/,/g, ''));
  out.reentered = /재진입/.test(s);
  out.newLow = /최저/.test(s);
  return out;
}

function parsePrevFromReason(reason) {
  const m = String(reason || '').match(/직전\s*([\d,]+)\s*원/);
  return m ? Number(m[1].replace(/,/g, '')) : null;
}

function cycleInfo(nextDate, today) {
  if (!nextDate || !/^\d{4}-\d{2}-\d{2}$/.test(String(nextDate))) return null;
  const daysTo = daysBetween(today, nextDate);
  const state = daysTo < 0 ? 'overdue' : daysTo === 0 ? 'today' : daysTo <= 7 ? 'soon' : 'future';
  const text = daysTo < 0 ? `${-daysTo}일 경과` : daysTo === 0 ? '오늘 도래' : daysTo <= 7 ? `D-${daysTo}` : `${daysTo}일 후`;
  return { nextDate: String(nextDate), daysTo, state, text };
}

/* ------------------------------------------------------------ D1 읽기 */
export async function loadAlertsForDate(today, kinds = CART_ALERT_KINDS) {
  const ph = kinds.map(() => '?').join(',');
  const rows = await query(
    `SELECT a.alert_id, a.watch_id, a.kind, a.payload_json, a.created_at, a.sent_at, a.channel,
            p.canonical_name, p.unit_label, o.market_code, o.url AS offer_url
       FROM alert_event a
       LEFT JOIN watch w ON w.watch_id = a.watch_id
       LEFT JOIN products p ON p.product_id = w.product_id
       LEFT JOIN offer o ON o.offer_id = w.offer_id
      WHERE substr(a.created_at, 1, 10) = ? AND a.kind IN (${ph})
      ORDER BY CASE a.kind WHEN 'restock' THEN 0 WHEN 'price' THEN 1 WHEN 'rival' THEN 2 ELSE 3 END, a.created_at ASC`,
    [today, ...kinds]).catch(() => []);
  return rows.map((r) => {
    const pl = safeJson(r.payload_json);
    return {
      id: r.alert_id, watchId: r.watch_id, kind: r.kind,
      label: r.canonical_name || pl.label || pl.rivalName || r.watch_id,
      price: numOrNull(pl.price), target: numOrNull(pl.target), pct: numOrNull(pl.pct),
      reason: pl.reason || null, market: r.market_code || pl.market || null,
      url: pl.url || r.offer_url || null, unit: r.unit_label || pl.unit || null,
      createdAt: r.created_at, sentAt: r.sent_at || null, channel: r.channel || null, payload: pl,
    };
  });
}

export async function loadObservationPairs(today) {
  const since = new Date(parseDate(today) - 30 * DAY).toISOString().slice(0, 10);
  let rows = [];
  try {
    rows = await query(
      `SELECT w.watch_id, o.observed_at, o.price_krw, o.in_stock
         FROM price_observation o JOIN watch w ON w.offer_id = o.offer_id
        WHERE o.observed_at >= ? AND o.observed_at <= ?
        ORDER BY w.watch_id, o.observed_at ASC, o.rowid ASC`, [since, today]);
  } catch (e) { return {}; }
  const map = {};
  for (const r of rows) {
    const m = map[r.watch_id] || (map[r.watch_id] = { series: [] });
    const d = String(r.observed_at || '').slice(0, 10);
    const p = Number(r.price_krw);
    if (p > 0) {
      const last = m.series[m.series.length - 1];
      if (last && last.d === d) last.p = p;
      else m.series.push({ d, p });
    }
    if (d === today) {
      m.todayDate = d; m.todayPrice = p; m.todayInStock = Number(r.in_stock);
    } else if (d < today) {
      m.prevDate = d; m.prevPrice = p; m.prevInStock = Number(r.in_stock);
    }
  }
  return map;
}

const SPEND_MARKET_LABEL = {
  coupang: '쿠팡', kurly: '컬리', gmarket: '지마켓', naver: '네이버쇼핑', naverpay: '네이버페이',
  payco: 'PAYCO', lotteon: '롯데온', auction: '옥션', '11st': '11번가', ssg: 'SSG닷컴',
  megamart: '메가마트', aliexpress: '알리익스프레스', ohou: '오늘의집', cafe24: '카페24',
  camfit: '캠핏', temu: '테무', amazon: '아마존', emart: '이마트몰', homeplus: '홈플러스',
};

export async function loadPlatformSpend(today) {
  if (!d1Ready()) return null;
  const monthKey = String(today || '').slice(0, 7);
  const since30 = new Date(parseDate(today) - 30 * DAY).toISOString().slice(0, 10);
  try {
    const [allRows, mRows, d30Rows] = await d1Batch([
      ['SELECT market_code AS code, COUNT(*) AS n, COALESCE(SUM(paid_total_krw),0) AS s, MIN(order_date) AS first, MAX(order_date) AS last FROM orders GROUP BY market_code ORDER BY s DESC', []],
      ['SELECT market_code AS code, COUNT(*) AS n, COALESCE(SUM(paid_total_krw),0) AS s FROM orders WHERE substr(order_date,1,7) = ? GROUP BY market_code', [monthKey]],
      ['SELECT market_code AS code, COUNT(*) AS n, COALESCE(SUM(paid_total_krw),0) AS s FROM orders WHERE order_date >= ? AND order_date <= ? GROUP BY market_code', [since30, today]],
    ]);
    const total = (allRows || []).reduce((acc, r) => acc + (Number(r.s) || 0), 0);
    const totalCount = (allRows || []).reduce((acc, r) => acc + (Number(r.n) || 0), 0);
    const byMonth = Object.fromEntries((mRows || []).map((r) => [r.code, { n: Number(r.n) || 0, s: Number(r.s) || 0 }]));
    const by30 = Object.fromEntries((d30Rows || []).map((r) => [r.code, { n: Number(r.n) || 0, s: Number(r.s) || 0 }]));
    const byCode = {};
    for (const r of (allRows || [])) {
      const s = Number(r.s) || 0, n = Number(r.n) || 0;
      const m = byMonth[r.code] || { n: 0, s: 0 };
      const d30 = by30[r.code] || { n: 0, s: 0 };
      byCode[r.code] = {
        code: r.code,
        label: MARKET_LABEL[r.code] || SPEND_MARKET_LABEL[r.code] || r.code,
        total: s, count: n, avg: n ? Math.round(s / n) : 0,
        sharePct: total ? Math.round((s / total) * 1000) / 10 : 0,
        month: m.s, monthCount: m.n, d30: d30.s, d30Count: d30.n,
        first: r.first || '', last: r.last || '',
      };
    }
    return {
      monthKey,
      total, totalCount, avg: totalCount ? Math.round(total / totalCount) : 0,
      monthTotal: (mRows || []).reduce((a, r) => a + (Number(r.s) || 0), 0),
      monthCount: (mRows || []).reduce((a, r) => a + (Number(r.n) || 0), 0),
      d30Total: (d30Rows || []).reduce((a, r) => a + (Number(r.s) || 0), 0),
      d30Count: (d30Rows || []).reduce((a, r) => a + (Number(r.n) || 0), 0),
      byCode,
    };
  } catch (e) {
    return null;
  }
}

/* ------------------------------------------------------------ 파일 읽기 */
function readJson(file, fallback) {
  try { return JSON.parse(fs.readFileSync(file, 'utf8')); } catch (e) { return fallback; }
}

/** 추적 상품 썸네일 맵: watch_id → 공개 이미지 URL(또는 null).
 *  웹 /my(추적 화면)와 같은 출처(D1 product_media → media_assets.r2_key)를 쓴다.
 *  · role 'primary' → 없으면 'market_thumb' 순서
 *  · data/media_blocklist.json 의 blocked 상품(다나와 매칭이 틀려 사람이 막은 상품)은
 *    다나와에서 온 primary(danawa/products)를 쓰지 않고, 판매처 실제 사진(market_thumb 또는
 *    order_items·마켓 소스의 primary)만 쓴다. 없으면 null → 플레이스홀더. */
export async function loadWatchImageMap(root) {
  let rows = [];
  try {
    rows = await query(
      `SELECT w.watch_id, w.product_id, pm.role, ma.r2_key, ma.source_market
         FROM watch w
         JOIN product_media pm ON pm.product_id = w.product_id
         JOIN media_assets ma ON ma.media_id = pm.media_id
        WHERE w.status <> 'deleted' AND ma.r2_key IS NOT NULL
        ORDER BY w.watch_id, CASE pm.role WHEN 'primary' THEN 0 ELSE 1 END, pm.sort_order`);
  } catch (e) { return {}; }
  const blocked = new Set();
  const list = readJson(path.join(root || path.resolve(path.dirname(new URL(import.meta.url).pathname), '../..'), 'data/media_blocklist.json'), {});
  (list && list.blocked ? list.blocked : []).forEach((id) => blocked.add(id));
  const DANAWA_LIKE = new Set(['danawa', 'products']);
  const by = {};
  for (const r of rows) {
    const e = by[r.watch_id] || (by[r.watch_id] = { blocked: blocked.has(r.product_id), primary: null, primaryDanawa: false, marketThumb: null, any: null });
    const url = MEDIA_BASE + String(r.r2_key).replace(/^\/+/, '');
    if (r.role === 'primary' && !e.primary) {
      e.primary = url;
      e.primaryDanawa = DANAWA_LIKE.has(String(r.source_market || ''));
    } else if (r.role === 'market_thumb' && !e.marketThumb) e.marketThumb = url;
    if (!e.any) e.any = url;
  }
  const out = {};
  for (const [wid, e] of Object.entries(by)) {
    if (e.blocked && e.primaryDanawa) out[wid] = e.marketThumb || null;
    else out[wid] = e.primary || e.marketThumb || e.any || null;
  }
  return out;
}

export async function collectDigestData({ today, alerts, repoRoot, trackerPath } = {}) {
  const root = repoRoot || path.resolve(path.dirname(new URL(import.meta.url).pathname), '../..');
  const tracker = readJson(trackerPath || (repoRoot ? path.join(root, 'data.json') : trackerFile()), []);
  const renewal = readJson(path.join(root, 'data/renewal_alerts.json'), null);
  const hotdeals = readJson(path.join(root, 'data/hotdeals/latest.json'), null);
  const trendingSeriesDoc = readJson(path.join(root, 'data/trending_series.json'), null);
  const list = alerts || await loadAlertsForDate(today);
  const [obsByWatch, images, platformSpend] = await Promise.all([
    loadObservationPairs(today),
    loadWatchImageMap(root),
    loadPlatformSpend(today),
  ]);
  return {
    today, alerts: list, tracker: Array.isArray(tracker) ? tracker : [],
    renewal, hotdeals, trendingSeries: (trendingSeriesDoc && trendingSeriesDoc.series) || {},
    obsByWatch, images, platformSpend, watchTotal: Array.isArray(tracker) ? tracker.length : null,
  };
}

/* ------------------------------------------------------------ 모델 만들기 */
function platformName(item) {
  return MARKET_LABEL[item.platform] || item.platformLabel || item.platform || '–';
}

function buildPlatforms(tracker, today, platformSpend) {
  const map = {};
  for (const x of tracker) {
    const code = x.platform || 'other';
    const p = map[code] || (map[code] = { code, label: MARKET_LABEL[code] || x.platformLabel || code, total: 0, today: 0, stale: 0, latest: '', dates: {} });
    p.total++;
    const ld = String(x.liveDate || '').slice(0, 10);
    if (ld === today) p.today++; else p.stale++;
    if (ld && (!p.latest || ld > p.latest)) p.latest = ld;
    if (ld) p.dates[ld] = (p.dates[ld] || 0) + 1;
  }
  const spendByCode = (platformSpend && platformSpend.byCode) || {};
  const order = [...PLATFORM_ORDER.filter((c) => map[c]), ...Object.keys(map).filter((c) => !PLATFORM_ORDER.includes(c))];
  return order.map((c) => {
    const p = map[c];
    const staleDates = Object.entries(p.dates).filter(([d]) => d !== today).sort((a, b) => b[0].localeCompare(a[0]));
    const daysAgo = p.latest ? daysBetween(p.latest, today) : null;
    let note;
    if (p.stale === 0) note = `오늘 ${p.today}종 실측`;
    else if (p.today === 0) note = `최근 확인 ${shortDate(p.latest)}${daysAgo != null ? ` (${daysAgo}일 전)` : ''}`;
    else note = `오늘 ${p.today}종 · ${p.stale}종 ${staleDates.map(([d, n]) => `${shortDate(d)}(${n})`).join(' ')}`;
    const spend = spendByCode[c] || null;
    return { ...p, staleDates, daysAgo, latestShort: shortDate(p.latest), staleLatest: staleDates.length ? staleDates[0][0] : null, note, spend };
  });
}

/* ------------------------------------------------------------ 가격추이 시계열 정규화 */
function normalizeSeries(raw, { livePrice = null, today = '', fallbackRef = null, refLabel = '' } = {}) {
  const byDate = new Map();
  for (const pt of (raw || [])) {
    if (!pt) continue;
    const d = Array.isArray(pt) ? String(pt[0] || '').slice(0, 10) : String(pt.date || pt.d || '').slice(0, 10);
    const p = Number(Array.isArray(pt) ? pt[1] : (pt.price ?? pt.p));
    if (d && isFinite(p) && p > 0) byDate.set(d, p);
  }
  if (livePrice != null && isFinite(Number(livePrice)) && Number(livePrice) > 0 && today) {
    byDate.set(String(today).slice(0, 10), Number(livePrice));
  }
  let pts = [...byDate.entries()].sort((a, b) => a[0].localeCompare(b[0])).map(([d, p]) => ({ d, p }));
  if (pts.length < 2 && fallbackRef != null && isFinite(Number(fallbackRef)) && Number(fallbackRef) > 0 && livePrice != null && Number(livePrice) > 0) {
    pts = [
      { d: refLabel || '기준', p: Number(fallbackRef) },
      { d: today ? shortDate(today) : '현재', p: Number(livePrice) },
    ];
  }
  if (pts.length > 10) pts = pts.slice(-10);
  return pts;
}

function seriesForWatch(item, obs, today) {
  const combined = []
    .concat((item && item.history) || [])
    .concat((obs && obs.series) || []);
  return normalizeSeries(combined, {
    livePrice: (obs && obs.todayPrice) ?? (item && item.livePrice),
    today,
    fallbackRef: item && (item.avgPrice || item.targetPrice),
    refLabel: '평균',
  });
}

export function pickRivals(rivalAlerts, limit = 4) {
  const seen = new Set();
  const list = (rivalAlerts || [])
    .filter((a) => a && a.rivalId && Number(a.belowPct) >= 3 && !NON_ESSENTIAL_RIVAL_GROUPS.has(a.productGroup))
    .sort((a, b) => Number(b.belowPct) - Number(a.belowPct));
  const out = [];
  for (const a of list) {
    const key = a.rivalId;
    if (seen.has(key)) continue;
    seen.add(key);
    const price = numOrNull(a.price), avg = numOrNull(a.avg);
    out.push({
      rivalId: a.rivalId, rivalName: a.rivalName || '동종 타사 상품',
      myName: a.productName || '', productGroup: a.productGroup || '',
      price, priceText: won(price), avg, avgText: won(avg),
      belowPct: Number(a.belowPct),
      saveText: avg != null && price != null ? `${won(avg - price)} 절약` : '',
      unitText: [a.unitLabel, a.unitPrice != null ? `${num(a.unitPrice)}원` : null].filter(Boolean).join(' '),
      shop: a.shop || '', url: safeUrl(a.url || a.catalogUrl),
      image: siteUrl(a.image),
    });
    if (out.length >= limit) break;
  }
  return out;
}

export function pickHotdeals(deals, today, limit = 5) {
  const linkable = (deals || [])
    .filter((d) => d && d.price && d.title && safeUrl(d.url))
    .map((d) => {
      const group = d.group || {};
      if (!HOTDEAL_ESSENTIAL.has(group.slug)) return null;
      const price = Number(d.price);
      if (!(price >= 1000 && price <= 200000)) return null;
      if (group.slug === 'etc' && HOTDEAL_ETC_DENY.test(d.title)) return null;
      const en = d.enuri && !d.enuri.miss && d.enuri.lowPrice ? d.enuri : null;
      const beat = en && price < Number(en.lowPrice);
      const beatPct = beat ? ((Number(en.lowPrice) - price) / Number(en.lowPrice)) * 100 : 0;
      const fresh = String(d.firstSeen || '').slice(0, 10) === today;
      const score = (beat ? 100 + beatPct : 0) + (fresh ? 20 : 0) + (d.image ? 2 : 0) + (price <= 20000 ? 3 : 0);
      const market = d.marketLabel && d.marketLabel !== '기타' ? d.marketLabel : (d.sourceLabel || '기타');
      const priceText = won(price);
      let dealTag = '';
      if (beat) dealTag = `에누리 최저 ${won(en.lowPrice)}보다 ${won(Number(en.lowPrice) - price)} 저렴`;
      else if (group.label) dealTag = group.label;
      return {
        id: d.id, title: d.title, price, priceText, market,
        sourceLabel: d.sourceLabel || '', groupLabel: group.label || '',
        url: safeUrl(d.url), image: safeUrl(d.image) || safeUrl(en && en.image) || null, beatPct, dealTag, score,
        enuriSku: en && en.sku ? String(en.sku) : null,
        enuriLow: en && en.lowPrice ? Number(en.lowPrice) : null,
      };
    })
    .filter(Boolean)
    .sort((a, b) => b.score - a.score);
  return linkable.slice(0, limit);
}

function coreAlertModel(a, { today, byId, obsByWatch, images }) {
  const meta = KIND_META[a.kind] || KIND_META.price;
  const watcherImage = (wid, item) => safeUrl((images && images[wid]) || (item && item.image)) || null;
  const timeText = String(a.createdAt || '').slice(11, 16) || '오늘';
  const marketFromCode = (code) => MARKET_LABEL[code] || code || '';

  // 동종 타사(rival) — watch 가 아니라 공개 비교 데이터(payload)로 만든 알림.
  if (a.kind === 'rival' || String(a.watchId || '').startsWith('rival:')) {
    const pl = a.payload || {};
    const price = numOrNull(a.price ?? pl.price);
    const avg = numOrNull(a.target ?? pl.target);
    const belowPct = pl.belowPct != null ? Number(pl.belowPct) : (a.pct != null ? Math.abs(Number(a.pct)) : null);
    const rivalName = pl.rivalName || (a.label || '').split(' (')[0];
    const myName = pl.productName || '';
    const title = rivalName + (myName ? ` · ${myName} 동종` : '');
    return {
      id: a.id, kind: 'rival', kindLabel: meta.label, meta,
      title, url: safeUrl(a.url || pl.url), image: siteUrl(pl.image || a.image || (pl.rivalId ? `assets/trending-media/${pl.rivalId}.webp` : null)),
      metaLine: ['동종 타사', pl.unitText, pl.unitPrice != null ? `${num(pl.unitPrice)}원` : ''].filter(Boolean).join(' · '),
      price, priceText: won(price), priceColor: '#2F6B00',
      changeText: belowPct != null ? `평균 대비 -${belowPct}%` : '평균가 이하',
      changeColor: '#2F6B00',
      changeSub: avg != null ? `동종 타사 평균 ${won(avg)}` : '',
      factLines: [
        avg != null && price != null ? `동종 타사 평균가 ${won(avg)} 대비 ${won(avg - price)} 저렴 (${belowPct}% 낮음)` : '',
        pl.shop ? `판매처 ${pl.shop}` : '',
      ].filter(Boolean),
      reason: a.reason || pl.reason || '',
      tags: ['동종 타사 평균가 이하', belowPct != null ? `${belowPct}% 저렴` : ''].filter(Boolean),
      timeText,
    };
  }

  const item = byId[a.watchId] || {};
  const o = obsByWatch[a.watchId] || {};
  const price = numOrNull(a.price ?? item.livePrice);
  const target = numOrNull(a.target ?? item.targetPrice);
  const prevPrice = numOrNull(o.prevPrice) ?? parsePrevFromReason(a.reason);
  const delta = price != null && prevPrice != null ? price - prevPrice : null;
  const deltaPct = delta != null && prevPrice ? (delta / prevPrice) * 100 : (a.pct != null ? Number(a.pct) : null);
  const vsTarget = price != null && target ? ((price - target) / target) * 100 : null;
  const avg = numOrNull(item.avgPrice);
  const min = numOrNull(item.minPrice);
  const max = numOrNull(item.maxPrice);
  const vsAvg = price != null && avg ? ((price - avg) / avg) * 100 : null;
  const isNewLow = price != null && min != null && price < min;
  const recordLow = isNewLow && Number(item.count || 0) >= 2;
  const info = parseNote(item.note);
  const cycle = cycleInfo(item.nextDate, today);
  const mLabel = platformName(item) || marketFromCode(a.market) || (a.market || '');
  const unitBits = [item.unitLabel || a.unit || '', info.unitPrice || ''].filter(Boolean);
  const metaLine = [mLabel, ...unitBits].filter(Boolean).join(' · ');

  const facts = [];
  if (target != null && price != null && vsTarget != null) {
    if (a.kind === 'restock' && vsTarget <= 0) facts.push(`목표가 ${won(target)} 이하 도달`);
    else facts.push(vsTarget <= 0
      ? `목표가 ${won(target)} 대비 ${pctText(vsTarget)} · ${won(target - price)} 저렴`
      : `목표가 ${won(target)} 대비 ${pctText(vsTarget)} (${won(price - target)} 높음)`);
  }
  if (avg != null && price != null && vsAvg != null) {
    facts.push(`평균가 ${won(avg)} 대비 ${pctText(vsAvg)}${min != null ? ` · 최저 ${won(min)}` : ''}${recordLow ? ' — 역대 최저가 갱신' : ''}`);
  }
  if (cycle && item.cycleDays) facts.push(`구매주기 ${item.cycleDays}일 · 다음 예상 ${cycle.nextDate} · ${cycle.text}`);
  else if (item.cycleDays) facts.push(`구매주기 ${item.cycleDays}일`);
  if (info.listPrice != null) facts.push(`정가 ${won(info.listPrice)}${info.discountPct ? ` · ${info.discountPct}% 할인` : ' · 할인 없음'}`);
  if (info.stock != null) facts.push(`재고 ${info.stock}개`);
  if (max != null) facts.push(`과거 ${item.count || '–'}회 구매 · 최고가 ${won(max)}`);

  let priceColor = '#111315', changeText = '', changeSub = '', changeColor = '#4A4F4A';
  if (a.kind === 'restock') {
    changeColor = '#1D6FA5';
    changeText = '품절 → 판매중';
    changeSub = o.prevDate ? `${shortDate(o.prevDate)} 품절 → 오늘 ${shortDate(today)} 판매중` : '재입고 확인';
  } else if (a.kind === 'surge') {
    changeColor = delta != null && delta < 0 ? '#2F6B00' : '#D7263D';
    changeText = delta != null ? `${delta < 0 ? '▼' : '▲'} ${num(Math.abs(delta))}원 (${pctText(deltaPct)})` : (deltaPct != null ? pctText(deltaPct) : '급등락');
    changeSub = prevPrice != null ? `전일 ${won(prevPrice)} → 오늘 ${won(price)}` : '';
  } else if (a.kind === 'cycle') {
    changeColor = '#8A5A00';
    changeText = cycle ? cycle.text : '구매 주기 도래';
    changeSub = item.nextDate ? `다음 예상 ${item.nextDate}` : '';
  } else { // price
    if (delta != null && delta !== 0) {
      changeColor = delta < 0 ? '#2F6B00' : '#D7263D';
      priceColor = delta < 0 ? '#2F6B00' : '#111315';
      changeText = `${delta < 0 ? '▼' : '▲'} ${num(Math.abs(delta))}원 (${pctText(deltaPct)})`;
      changeSub = `전일 ${won(prevPrice)} → ${won(price)}`;
    } else if (deltaPct != null) {
      changeColor = deltaPct < 0 ? '#2F6B00' : '#D7263D';
      priceColor = deltaPct < 0 ? '#2F6B00' : '#111315';
      changeText = pctText(deltaPct);
      changeSub = prevPrice != null ? `전일 ${won(prevPrice)}` : '';
    } else {
      changeText = '목표가 이하';
      changeSub = target != null ? `목표 ${won(target)}` : '';
    }
  }

  const tags = [];
  if (a.kind === 'price') {
    tags.push('목표가 진입');
    if (info.reentered) tags.push('목표가 재진입');
    if (recordLow) tags.push('역대 최저');
    if (cycle && cycle.state === 'overdue') tags.push('구매 적기');
  } else if (a.kind === 'restock') {
    tags.push('재입고');
    if (info.stock != null) tags.push(`재고 ${info.stock}개`);
    if (price != null && target != null && price <= target) tags.push('목표가 도달');
  } else if (a.kind === 'surge') {
    tags.push('급등락');
    if (deltaPct != null) tags.push(`${pctText(deltaPct)} 변동`);
  } else if (a.kind === 'cycle') {
    tags.push('구매 주기 도래');
    if (cycle) tags.push(cycle.text);
  }
  if (info.discountPct) tags.push(`정가 대비 ${info.discountPct}% 할인`);

  const reason = a.reason || (info.cause ? `변동 사유: ${info.cause}` : null);

  return {
    id: a.id, kind: a.kind, kindLabel: meta.label, meta,
    title: a.label || item.title || a.watchId, url: safeUrl(a.url || item.url),
    image: watcherImage(a.watchId, item),
    metaLine, price, priceText: won(price), priceColor,
    changeText, changeColor, changeSub,
    factLines: facts, reason, tags, timeText,
    cycleState: cycle ? cycle.state : null,
  };
}

export function buildDigestModel(input) {
  const { today } = input;
  const alerts = input.alerts || [];
  const tracker = input.tracker || [];
  const obsByWatch = input.obsByWatch || {};
  const images = input.images || {};
  const imageOf = (id, item) => safeUrl((images && images[id]) || (item && item.image)) || null;
  const byId = Object.fromEntries(tracker.map((x) => [x.id, x]));

  const counts = { price: 0, restock: 0, rival: 0, surge: 0, cycle: 0, total: alerts.length };
  alerts.forEach((a) => { if (counts[a.kind] != null) counts[a.kind]++; });
  const coreIds = new Set(alerts.map((a) => a.watchId));

  const kindRank = { price: 0, restock: 1, rival: 2, surge: 3, cycle: 4 };
  const ordered = alerts.slice().sort((a, b) => (kindRank[a.kind] ?? 9) - (kindRank[b.kind] ?? 9) || String(a.createdAt || '').localeCompare(String(b.createdAt || '')));
  const trendingSeries = input.trendingSeries || {};
  const coreAlerts = ordered.map((a) => {
    const m = coreAlertModel(a, { today, byId, obsByWatch, images });
    const item = byId[a.watchId];
    const obs = obsByWatch[a.watchId];
    if (a.kind === 'rival' && a.payload && a.payload.rivalId) {
      const ts = trendingSeries[a.payload.rivalId];
      m.sparkPoints = normalizeSeries(ts && ts.points, { livePrice: a.price, today, fallbackRef: a.target, refLabel: '평균' });
    } else {
      m.sparkPoints = seriesForWatch(item, obs, today);
    }
    return m;
  });

  // 구매 주기 도래·임박 (경과 30일 이내 ~ 7일 내)
  const cycleSoon = [];
  for (const x of tracker) {
    if (coreIds.has(x.id)) continue;
    const c = cycleInfo(x.nextDate, today);
    if (!c || c.daysTo < -30 || c.daysTo > 7) continue;
    cycleSoon.push({
      id: x.id, title: x.title, url: safeUrl(x.url), image: imageOf(x.id, x), marketLabel: platformName(x),
      priceText: won(x.livePrice), targetText: won(x.targetPrice),
      belowTarget: x.livePrice != null && x.targetPrice != null && x.livePrice <= x.targetPrice,
      dueText: c.text, state: c.state, daysTo: c.daysTo,
      sparkPoints: seriesForWatch(x, obsByWatch[x.id], today),
    });
  }
  cycleSoon.sort((a, b) => {
    const ga = a.state === 'overdue' ? 0 : 1, gb = b.state === 'overdue' ? 0 : 1;
    if (ga !== gb) return ga - gb;
    return ga === 0 ? b.daysTo - a.daysTo : a.daysTo - b.daysTo;
  });

  // 목표가 이하 유지 (오늘 알림에 이미 오른 품목 제외)
  const belowTarget = tracker
    .filter((x) => x.livePrice != null && x.targetPrice != null && Number(x.livePrice) <= Number(x.targetPrice)
      && x.liveStatus !== '품절' && !coreIds.has(x.id))
    .map((x) => {
      const gap = (Number(x.livePrice) - Number(x.targetPrice)) / Number(x.targetPrice) * 100;
      return {
        id: x.id, title: x.title, url: safeUrl(x.url), image: imageOf(x.id, x), marketLabel: platformName(x),
        priceText: won(x.livePrice), targetText: won(x.targetPrice), gapPct: gap,
        gapText: gap < -0.05 ? `목표 대비 ${pctText(gap)} (${won(Number(x.targetPrice) - Number(x.livePrice))} 저렴)` : gap < 0 ? `${won(Number(x.targetPrice) - Number(x.livePrice))} 저렴` : '목표가 도달',
        sparkPoints: seriesForWatch(x, obsByWatch[x.id], today),
      };
    })
    .sort((a, b) => a.gapPct - b.gapPct);

  // 가격 변동 레이더 — 오늘 관측 vs 직전 관측
  const yday = prevDateOf(today);
  const radar = [];
  for (const [wid, o] of Object.entries(obsByWatch)) {
    if (!o || o.todayPrice == null || o.prevPrice == null || o.todayPrice === o.prevPrice) continue;
    const item = byId[wid];
    if (!item) continue;
    const delta = o.todayPrice - o.prevPrice;
    const pct = (delta / o.prevPrice) * 100;
    const info = parseNote(item.note);
    radar.push({
      id: wid, title: item.title, url: safeUrl(item.url), image: imageOf(wid, item), marketLabel: platformName(item),
      prevPrice: o.prevPrice, price: o.todayPrice,
      prevText: won(o.prevPrice), priceText: won(o.todayPrice),
      deltaText: `${delta < 0 ? '▼' : '▲'} ${num(Math.abs(delta))}원`, pctText: pctText(pct),
      dir: delta < 0 ? 'down' : 'up', absPct: Math.abs(pct),
      prevLabel: o.prevDate === yday ? '전일' : `직전(${shortDate(o.prevDate)})`,
      cause: info.cause || '',
      sparkPoints: seriesForWatch(item, o, today),
    });
  }
  radar.sort((a, b) => b.absPct - a.absPct);

  const platformSpend = input.platformSpend || null;
  const platforms = buildPlatforms(tracker, today, platformSpend);
  const updatedToday = platforms.reduce((s, p) => s + p.today, 0);
  const stale = tracker.length - updatedToday;

  const trackedCodes = new Set(platforms.map((p) => p.code));
  const otherSpend = platformSpend && platformSpend.byCode
    ? Object.values(platformSpend.byCode).filter((s) => !trackedCodes.has(s.code) && s.total > 0).sort((a, b) => b.total - a.total).slice(0, 5)
    : [];
  const spendSummary = platformSpend ? {
    total: platformSpend.total, totalCount: platformSpend.totalCount, avg: platformSpend.avg,
    monthKey: platformSpend.monthKey, monthTotal: platformSpend.monthTotal, monthCount: platformSpend.monthCount,
    d30Total: platformSpend.d30Total, d30Count: platformSpend.d30Count,
    others: otherSpend,
  } : null;

  const renewal = input.renewal || null;
  const rivals = pickRivals(renewal && renewal.rivalAlerts, 4).map((r) => {
    const ts = trendingSeries[r.rivalId];
    return {
      ...r,
      sparkPoints: normalizeSeries(ts && ts.points, { livePrice: r.price, today, fallbackRef: r.avg, refLabel: '평균' }),
    };
  });
  const hotdeals = pickHotdeals(input.hotdeals && input.hotdeals.deals, today, 5).map((d) => {
    const ts = d.enuriSku ? trendingSeries['enuri-' + d.enuriSku] : null;
    return {
      ...d,
      sparkPoints: normalizeSeries(ts && ts.points, { livePrice: d.price, today, fallbackRef: d.enuriLow, refLabel: '에누리' }),
    };
  });

  const model = {
    today, dateLabel: dateLabel(today), shortDateLabel: shortDateLabel(today),
    shortDate: shortDate(today), weekday: weekdayKst(today),
    generatedAt: input.generatedAt || '',
    counts,
    tracked: { total: tracker.length, updatedToday, stale, watchTotal: input.watchTotal || tracker.length },
    platforms, spendSummary, sync: input.sync || null,
    coreAlerts, cycleSoon, belowTarget, radar, rivals, hotdeals,
    renewalDate: renewal && renewal.date ? renewal.date : null,
    hotdealDate: input.hotdeals && input.hotdeals.date ? input.hotdeals.date : null,
  };
  model.preheader = buildPreheader(model);
  return model;
}

function buildPreheader(m) {
  const c = m.counts;
  const bits = [];
  if (c.total) bits.push(`오늘 알림 ${c.total}건`);
  if (c.price) bits.push(`목표가 이하 ${c.price}`);
  if (c.restock) bits.push(`재입고 ${c.restock}`);
  if (c.rival) bits.push(`동종 타사 ${c.rival}`);
  bits.push(`추적 ${m.tracked.total}종 중 ${m.tracked.updatedToday}종 갱신`);
  const first = m.coreAlerts[0];
  if (first) bits.push(`${first.title} ${first.priceText}`);
  return bits.join(' · ');
}

export function digestSubject(model, { test = false, prefix = '', suffix = '' } = {}) {
  const c = model.counts;
  let tail;
  if (c.total) {
    const parts = [];
    if (c.price) parts.push(`목표가 ${c.price}`);
    if (c.restock) parts.push(`재입고 ${c.restock}`);
    if (c.rival) parts.push(`동종 타사 ${c.rival}`);
    if (c.surge) parts.push(`급등락 ${c.surge}`);
    if (c.cycle) parts.push(`주기 ${c.cycle}`);
    tail = `알림 ${c.total}건 (${parts.join(' · ')})`;
  } else {
    tail = `새 알림 없음 · 갱신 ${model.tracked.updatedToday}/${model.tracked.total}`;
  }
  return `${prefix}${test ? '[테스트] ' : ''}렛츠카트 아침 리포트 ${model.shortDateLabel} — ${tail}${suffix}`;
}

/* ------------------------------------------------------------ HTML */
function badgeChip(label, n, meta) {
  const on = n > 0;
  const bg = on ? meta.soft : '#F1F3EC';
  const fg = on ? meta.text : '#7C827A';
  return `<span style="display:inline-block;margin:0 5px 5px 0;padding:5px 9px;border-radius:999px;background:${bg};color:${fg};font-size:12px;font-weight:800;line-height:1.2;">${escapeHtml(label)} <span style="font-size:13px;">${n}</span></span>`;
}

function sectionHeader(title, sub) {
  return `<table role="presentation" width="100%" cellpadding="0" cellspacing="0" border="0" style="width:100%;border-collapse:collapse;margin:24px 0 0;">
    <tr>
      <td style="font-size:16px;font-weight:800;color:#111315;letter-spacing:-0.3px;padding:0 0 7px;line-height:1.3;">${title}</td>
      ${sub ? `<td align="right" style="font-size:11px;color:#7C827A;padding:0 0 7px;line-height:1.3;white-space:nowrap;">${escapeHtml(sub)}</td>` : ''}
    </tr>
    <tr><td colspan="2" style="border-top:2px solid #111315;height:1px;font-size:0;line-height:0;">&nbsp;</td></tr>
  </table>`;
}

/* ---- 상품 썸네일(메일 호환: <img width/height 속성 + 인라인 CSS, 없으면 중립 플레이스홀더) */
// 플레이스홀더에 넣을 짧은 이니셜 — [브랜드]·(용량) 괄호를 빼고 첫 두 글자.
/* ---- 이메일 호환 플랫폼 브랜드 심볼(순수 HTML span, SVG 미사용 → 네이버 메일 100% 호환) */
const EMAIL_BRAND_STYLE = [
  [/쿠팡|coupang/i, "C", "#E31837", "#FFFFFF"],
  [/네이버|스마트스토어|naver/i, "N", "#03C75A", "#FFFFFF"],
  [/컬리|마켓컬리|kurly/i, "K", "#5F0080", "#FFFFFF"],
  [/지마켓|g마켓|gmarket/i, "G", "#00B050", "#FFFFFF"],
  [/옥션|auction/i, "A", "#E60012", "#FFFFFF"],
  [/11번가|11st/i, "11", "#FF0038", "#FFFFFF"],
  [/ssg|쓱닷컴/i, "S", "#FFB800", "#111315"],
  [/이마트|emart/i, "e", "#FFC700", "#111315"],
  [/롯데온|lotteon/i, "L", "#DA291C", "#FFFFFF"],
  [/홈플러스|homeplus/i, "H", "#D91A2A", "#FFFFFF"],
  [/카카오|톡딜|kakao/i, "K", "#FEE500", "#191919"],
  [/토스|toss/i, "T", "#0064FF", "#FFFFFF"],
  [/알리|ali/i, "Al", "#FF4747", "#FFFFFF"],
  [/아마존|amazon/i, "a", "#232F3E", "#FF9900"],
  [/오늘의집|ohouse/i, "집", "#35C5F0", "#FFFFFF"],
  [/무신사|musinsa/i, "M", "#111315", "#FFFFFF"],
  [/올리브영|oliveyoung/i, "OY", "#9BCE26", "#111315"],
  [/다나와|danawa/i, "다", "#0066CC", "#FFFFFF"],
  [/에누리|enuri/i, "에", "#00A859", "#FFFFFF"],
  [/뽐뿌|ppomppu/i, "뽐", "#2B6CB0", "#FFFFFF"],
  [/루리웹|ruliweb/i, "루", "#1E3A8A", "#FFFFFF"],
  [/알구몬|algumon/i, "알", "#FF5A36", "#FFFFFF"],
  [/딜바다|dealbada/i, "딜", "#0284C7", "#FFFFFF"],
  [/클리앙|clien/i, "클", "#243B53", "#FFFFFF"],
  [/어미새|eomisae/i, "어", "#18181B", "#FFFFFF"],
  [/퀘이사존|quasarzone/i, "퀘", "#F97316", "#FFFFFF"],
  [/아카라이브|arca/i, "아", "#3B82F6", "#FFFFFF"],
  [/에펨|펨코|fmkorea/i, "펨", "#1D4ED8", "#FFFFFF"],
];

export function platformSymbolHtml(label, size = 18) {
  const s = String(label || "").trim();
  let short = s ? s.slice(0, 1).toUpperCase() : "•";
  let bg = "#5A6058";
  let fg = "#FFFFFF";
  for (const [re, sh, b, f] of EMAIL_BRAND_STYLE) {
    if (re.test(s)) { short = sh; bg = b; fg = f; break; }
  }
  const fs = short.length > 1 ? Math.max(8, Math.round(size * 0.46)) : Math.max(9, Math.round(size * 0.56));
  return `<span style="display:inline-block;width:${size}px;height:${size}px;line-height:${size}px;text-align:center;border-radius:4px;background:${bg};color:${fg};font-size:${fs}px;font-weight:900;vertical-align:middle;margin-right:5px;">${escapeHtml(short)}</span>`;
}
export function initials(label) {
  const s = String(label || '').replace(/\[[^\]]*\]|\([^)]*\)|【[^】]*】|<[^>]*>/g, ' ').trim();
  const m = s.match(/[0-9A-Za-z가-힣]{1,2}/);
  return m ? m[0] : '상품';
}

/** 썸네일 한 칸(<td>). image 가 없으면 깨진 <img> 대신 이니셜 플레이스홀더 상자. */
function thumbTd(image, { size, alt, url = null, pad = '0 12px 0 0', border = '', valign = 'top' }) {
  const r = size >= 80 ? 10 : 8;
  const deco = `padding:${pad};vertical-align:${valign};${border ? `border-bottom:${border};` : ''}`;
  if (image) {
    const img = `<img src="${escapeHtml(image)}" width="${size}" height="${size}" alt="${escapeHtml(alt || '')}" style="display:block;width:${size}px;height:${size}px;border-radius:${r}px;object-fit:cover;border:1px solid #E3E6DB;background:#FFFFFF;">`;
    const inner = url ? `<a href="${escapeHtml(url)}" style="text-decoration:none;display:block;">${img}</a>` : img;
    return `<td width="${size}" style="${deco}width:${size}px;font-size:0;line-height:0;">${inner}</td>`;
  }
  const fs = size >= 80 ? 15 : 11;
  return `<td width="${size}" style="${deco}width:${size}px;"><table role="presentation" width="${size}" cellpadding="0" cellspacing="0" border="0" style="width:${size}px;border-collapse:separate;border-spacing:0;"><tr><td width="${size}" height="${size}" align="center" valign="middle" style="width:${size}px;height:${size}px;border:1px solid #E3E6DB;border-radius:${r}px;background:#F1F3EC;color:#7C827A;font-size:${fs}px;font-weight:800;line-height:1.2;text-align:center;vertical-align:middle;">${escapeHtml(initials(alt))}</td></tr></table></td>`;
}

function coreAlertHtml(a, collector = null) {
  const meta = a.meta || KIND_META.price;
  const url = a.url || WATCH_URL;
  const title = a.url
    ? `<a href="${escapeHtml(url)}" style="color:#111315;text-decoration:none;">${escapeHtml(a.title)}</a>`
    : escapeHtml(a.title);
  return `<table role="presentation" width="100%" cellpadding="0" cellspacing="0" border="0" style="width:100%;margin:12px 0 0;border-collapse:separate;border-spacing:0;border:1px solid #E3E6DB;border-radius:14px;background:#FFFFFF;">
    <tr>
      <td width="5" style="width:5px;background:${meta.accent};border-radius:14px 0 0 14px;font-size:0;line-height:0;">&nbsp;</td>
      <td style="padding:14px 14px 14px 12px;vertical-align:top;">
        <table role="presentation" width="100%" cellpadding="0" cellspacing="0" border="0" style="width:100%;border-collapse:collapse;">
          <tr>
            ${thumbTd(a.image, { size: 88, alt: a.title, url: url, pad: '0 12px 0 0', valign: 'top' })}
            <td style="vertical-align:top;">
              <div style="font-size:0;line-height:0;">
                <span style="display:inline-block;background:${meta.soft};color:${meta.text};font-size:11px;font-weight:800;padding:4px 8px;border-radius:999px;line-height:1.2;">${meta.emoji} ${escapeHtml(meta.label)}</span>
                <span style="display:inline-block;font-size:11px;color:#7C827A;padding-left:6px;line-height:1.2;">오늘 ${escapeHtml(a.timeText)} 기준</span>
              </div>
              <div style="font-size:17px;line-height:1.35;font-weight:800;letter-spacing:-0.3px;margin:7px 0 3px;word-break:break-word;">${title}</div>
              <div style="font-size:12px;color:#4A4F4A;line-height:1.5;">${escapeHtml(a.metaLine)}</div>
            </td>
          </tr>
        </table>
        <table role="presentation" width="100%" cellpadding="0" cellspacing="0" border="0" style="width:100%;margin:11px 0 0;border-collapse:collapse;">
          <tr>
            <td style="font-size:26px;font-weight:900;color:${a.priceColor};letter-spacing:-0.8px;line-height:1.1;white-space:nowrap;padding:0 8px 0 0;vertical-align:middle;">${escapeHtml(a.priceText)}</td>
            <td align="right" style="font-size:12px;font-weight:700;color:${a.changeColor};line-height:1.5;vertical-align:middle;">${escapeHtml(a.changeText)}${a.changeSub ? `<br><span style="font-weight:500;color:#7C827A;">${escapeHtml(a.changeSub)}</span>` : ''}</td>
            ${a.sparkPoints && a.sparkPoints.length ? `<td width="112" align="right" valign="middle" style="width:112px;padding-left:10px;vertical-align:middle;">${sparklineHtml(a.sparkPoints, { width: 104 })}</td>` : ''}
          </tr>
        </table>
        ${a.factLines && a.factLines.length ? `<div style="margin-top:11px;background:#F1F3EC;border-radius:9px;padding:9px 11px;">${a.factLines.map((l) => `<div style="font-size:12px;line-height:1.65;color:#33383A;">${escapeHtml(l)}</div>`).join('')}</div>` : ''}
        ${a.reason ? `<div style="margin-top:9px;font-size:12px;line-height:1.6;color:#4A4F4A;border-left:3px solid ${meta.accent};padding:1px 0 1px 9px;">${escapeHtml(a.reason)}</div>` : ''}
        ${a.tags && a.tags.length ? `<div style="margin-top:10px;font-size:0;line-height:0;">${a.tags.map((t) => `<span style="display:inline-block;font-size:11px;font-weight:700;color:#2F5200;background:#ECFFCB;border-radius:999px;padding:3px 8px;margin:0 4px 5px 0;line-height:1.3;">${escapeHtml(t)}</span>`).join('')}</div>` : ''}
        <div style="margin-top:8px;font-size:0;line-height:0;">
          <a href="${escapeHtml(url)}" style="display:inline-block;background:#111315;color:#ECFFCB;font-size:12px;font-weight:800;text-decoration:none;padding:9px 13px;border-radius:9px;line-height:1.2;">${a.kind === 'rival' ? '타사 상품 보기' : '상품 보기'} →</a>
          <a href="${escapeHtml(WATCH_URL)}" style="display:inline-block;color:#4A4F4A;font-size:12px;font-weight:600;text-decoration:none;padding:9px 4px 9px 11px;line-height:1.2;">추적 화면</a>
        </div>
      </td>
    </tr>
  </table>`;
}

function compactWon(n) {
  n = Number(n) || 0;
  if (n >= 100000) return (n / 10000).toFixed(1).replace(/\.0$/, '') + '만';
  if (n >= 10000) return (n / 10000).toFixed(1).replace(/\.0$/, '') + '만';
  return num(Math.round(n));
}

/** 네이버 메일 100% 호환 순수 HTML <table> 가격추이 미니 그래프 (SVG·data URI 미사용) */
export function sparklineHtml(points, { width = 220, height = 54, label = '', collector = null } = {}) {
  const pts = (points || []).filter((x) => x && Number.isFinite(Number(x.p)) && Number(x.p) > 0);
  if (!pts.length) return '';
  const vals = pts.map((x) => Number(x.p));
  const lo = Math.min(...vals);
  const hi = Math.max(...vals);
  const first = vals[0];
  const last = vals[vals.length - 1];
  const flat = hi === lo;
  const pct = first > 0 ? Math.round(((last - first) / first) * 1000) / 10 : 0;
  const dirColor = last < first ? '#2F6B00' : last > first ? '#B3261E' : '#6B7280';
  const dirText = flat
    ? (label || '변동없음')
    : (last < first ? '▼' : '▲') + (pct > 0 ? '+' : '') + pct + '%';
  const rangeText = flat ? compactWon(last) : (compactWon(lo) + '~' + compactWon(hi));
  let imgSrc = '';
  const pngBuf = renderLineChartPng(pts, { width, height, scale: 2, bg: '#FAFBF7' });
  if (collector) {
    const idx = collector.length + 1;
    const cid = 'chart_' + String(idx).padStart(2, '0');
    collector.push({ cid, filename: cid + '.png', contentType: 'image/png', content: pngBuf });
    imgSrc = 'cid:' + cid;
  } else {
    imgSrc = 'data:image/png;base64,' + pngBuf.toString('base64');
  }
  return '<table role="presentation" width="100%" cellpadding="0" cellspacing="0" border="0" style="width:100%;max-width:' + width + 'px;border-collapse:collapse;">' +
    '<tr><td style="padding:0;"><img src="' + imgSrc + '" width="' + width + '" height="' + height + '" alt="가격 추이 꺾은선 그래프" style="display:block;width:100%;max-width:' + width + 'px;height:auto;border:1px solid #E8EBE2;border-radius:8px;background:#FAFBF7;"></td></tr>' +
    '<tr><td style="padding-top:4px;font-size:10px;line-height:1.25;white-space:nowrap;">' +
    '<table role="presentation" width="100%" cellpadding="0" cellspacing="0" border="0" style="width:100%;border-collapse:collapse;"><tr>' +
    '<td style="font-size:10px;font-weight:800;color:' + dirColor + ';">' + escapeHtml(dirText) + '</td>' +
    '<td align="right" style="font-size:10px;color:#7C827A;">' + escapeHtml(rangeText) + '</td>' +
    '</tr></table></td></tr></table>';
}

function sparkTd(points, { pad = '7px 0 7px 10px', border = '1px solid #EEF0E8', valign = 'middle', label = '', collector = null } = {}) {
  const html = sparklineHtml(points, { width: 136, height: 42, label, collector });
  return '<td align="right" width="146" style="width:146px;padding:' + pad + ';border-bottom:' + border + ';vertical-align:' + valign + ';">' + html + '</td>';
}

function productCardHtml({ image, title, url, badgeHtml = '', metaHtml = '', priceText = '', subHtml = '', sparkPoints = [], sparkLabel = '', collector = null }) {
  const titleEl = url
    ? '<a href="' + escapeHtml(url) + '" style="color:#111315;text-decoration:none;">' + escapeHtml(title) + '</a>'
    : escapeHtml(title);
  const thumbInner = image
    ? '<img src="' + escapeHtml(image) + '" alt="' + escapeHtml(title) + '" width="112" height="112" style="display:block;max-width:112px;max-height:112px;width:auto;height:auto;margin:0 auto;border:0;object-fit:contain;">'
    : '<div style="width:112px;height:112px;line-height:112px;text-align:center;font-size:18px;font-weight:800;color:#8D948B;">' + escapeHtml(initials(title)) + '</div>';
  const thumbWrapped = url
    ? '<a href="' + escapeHtml(url) + '" style="display:block;text-decoration:none;">' + thumbInner + '</a>'
    : thumbInner;
  const chartBlock = sparkPoints && sparkPoints.length
    ? '<div style="margin-top:8px;">' + sparklineHtml(sparkPoints, { width: 244, height: 52, label: sparkLabel, collector }) + '</div>'
    : '';
  return '<table role="presentation" width="100%" cellpadding="0" cellspacing="0" border="0" style="width:100%;border-collapse:separate;border-spacing:0;background:#FFFFFF;border:1px solid #E3E6DB;border-radius:12px;">' +
    '<tr><td style="padding:11px 11px 10px;vertical-align:top;">' +
    (badgeHtml ? '<div style="margin-bottom:7px;line-height:1.2;">' + badgeHtml + '</div>' : '') +
    '<table role="presentation" width="100%" cellpadding="0" cellspacing="0" border="0" style="width:100%;border-collapse:collapse;background:#FAFBF7;border:1px solid #EEF0E8;border-radius:10px;">' +
    '<tr><td align="center" valign="middle" height="122" style="height:122px;padding:6px;text-align:center;vertical-align:middle;">' + thumbWrapped + '</td></tr></table>' +
    (metaHtml ? '<div style="margin-top:8px;font-size:10.5px;color:#7C827A;line-height:1.35;word-break:break-word;">' + metaHtml + '</div>' : '') +
    '<div style="margin-top:4px;font-size:13px;font-weight:800;color:#111315;line-height:1.35;height:36px;overflow:hidden;word-break:break-word;">' + titleEl + '</div>' +
    '<div style="margin-top:5px;font-size:15px;font-weight:900;color:#111315;letter-spacing:-0.3px;line-height:1.25;">' + escapeHtml(priceText) + '</div>' +
    (subHtml ? '<div style="margin-top:3px;font-size:11px;color:#4A4F4A;line-height:1.4;word-break:break-word;">' + subHtml + '</div>' : '') +
    chartBlock + '</td></tr></table>';
}

function productGridHtml(cardHtmlList) {
  if (!cardHtmlList || !cardHtmlList.length) return '';
  const rows = [];
  for (let i = 0; i < cardHtmlList.length; i += 2) {
    const left = cardHtmlList[i];
    const right = cardHtmlList[i + 1] || '';
    rows.push('<tr><td width="50%" valign="top" style="width:50%;padding:0 5px 10px 0;vertical-align:top;">' + left + '</td>' +
      '<td width="50%" valign="top" style="width:50%;padding:0 0 10px 5px;vertical-align:top;">' + right + '</td></tr>');
  }
  return '<table role="presentation" width="100%" cellpadding="0" cellspacing="0" border="0" style="width:100%;border-collapse:collapse;margin-top:8px;">' + rows.join('') + '</table>';
}
function platformTableHtml(platforms, spendSummary) {
  const topBanner = spendSummary && spendSummary.total > 0 ? `
    <table role="presentation" width="100%" cellpadding="0" cellspacing="0" border="0" style="width:100%;margin-top:10px;border-collapse:separate;border-spacing:0;background:#FAFBF7;border:1px solid #E3E6DB;border-radius:10px;">
      <tr><td style="padding:10px 12px;">
        <table role="presentation" width="100%" cellpadding="0" cellspacing="0" border="0" style="width:100%;border-collapse:collapse;"><tr>
          <td style="vertical-align:top;">
            <div style="font-size:10px;font-weight:700;color:#7C827A;">전체 누적 주문 지출</div>
            <div style="font-size:16px;font-weight:900;color:#111315;margin-top:2px;">${escapeHtml(won(spendSummary.total))}</div>
            <div style="font-size:11px;color:#4A4F4A;margin-top:1px;">총 ${num(spendSummary.totalCount)}건 · 건당 ${escapeHtml(won(spendSummary.avg))}</div>
          </td>
          <td align="right" style="vertical-align:top;">
            <div style="font-size:10px;font-weight:700;color:#7C827A;">최근 30일 / ${escapeHtml(String(spendSummary.monthKey || '').slice(5).replace(/^0/, ''))}월 지출</div>
            <div style="font-size:14px;font-weight:800;color:#2F6B00;margin-top:2px;">${escapeHtml(won(spendSummary.d30Total))} <span style="font-size:11px;color:#4A4F4A;font-weight:700;">(${num(spendSummary.d30Count)}건)</span></div>
            <div style="font-size:11px;color:#4A4F4A;margin-top:1px;">이번 달 ${escapeHtml(won(spendSummary.monthTotal))} · ${num(spendSummary.monthCount)}건</div>
          </td>
        </tr></table>
      </td></tr>
    </table>` : '';

  const rows = platforms.map((p) => {
    const meas = p.today > 0 ? `<b style="color:#2F6B00;">${p.today}</b>` : '<span style="color:#B3261E;font-weight:700;">0</span>';
    const sp = p.spend;
    const shareW = sp ? Math.max(2, Math.min(100, Math.round(sp.sharePct || 0))) : 0;
    const spendBlock = sp && sp.total > 0 ? `
      <div style="margin-top:5px;padding:6px 8px;background:#F7F8F3;border-radius:7px;">
        <table role="presentation" width="100%" cellpadding="0" cellspacing="0" border="0" style="width:100%;border-collapse:collapse;"><tr>
          <td style="font-size:11px;color:#111315;font-weight:700;line-height:1.45;">
            누적 지출 <b style="color:#111315;">${escapeHtml(won(sp.total))}</b> · ${num(sp.count)}건 <span style="color:#7C827A;font-weight:600;">(건당 ${escapeHtml(won(sp.avg))} · 비중 ${sp.sharePct}%)</span>
          </td>
          <td align="right" style="font-size:11px;color:#2F6B00;font-weight:700;white-space:nowrap;padding-left:6px;">
            30일 ${sp.d30 > 0 ? `${escapeHtml(won(sp.d30))} (${num(sp.d30Count)}건)` : '0원'}
          </td>
        </tr></table>
        <table role="presentation" width="100%" cellpadding="0" cellspacing="0" border="0" style="width:100%;margin-top:4px;border-collapse:collapse;background:#E6E9DF;border-radius:999px;">
          <tr>
            <td width="${shareW}%" style="width:${shareW}%;height:4px;background:#3F6B00;border-radius:999px;font-size:0;line-height:0;">&nbsp;</td>
            <td style="height:4px;font-size:0;line-height:0;">&nbsp;</td>
          </tr>
        </table>
      </div>` : '';
    return `<div style="padding:10px 0 9px;border-bottom:1px solid #EEF0E8;">
      <table role="presentation" width="100%" cellpadding="0" cellspacing="0" border="0" style="width:100%;border-collapse:collapse;"><tr>
        <td style="font-size:13px;font-weight:800;color:#111315;white-space:nowrap;padding:0 8px 0 0;">${platformSymbolHtml(p.label, 18)}<span style="vertical-align:middle;">${escapeHtml(p.label)}</span></td>
        <td align="right" style="font-size:12px;color:#4A4F4A;line-height:1.45;">추적 <b style="color:#111315;">${p.total}</b> · 오늘 실측 ${meas} · 미확인 <span style="color:${p.stale ? '#B3261E' : '#7C827A'};">${p.stale}</span></td>
      </tr></table>
      <div style="font-size:11px;color:#7C827A;line-height:1.5;margin-top:1px;">${escapeHtml(p.note)}</div>
      ${spendBlock}
    </div>`;
  }).join('');

  const othersBlock = spendSummary && spendSummary.others && spendSummary.others.length ? `
    <div style="margin-top:8px;padding:8px 10px;background:#FAFBF7;border:1px solid #EEF0E8;border-radius:8px;font-size:11px;color:#4A4F4A;line-height:1.6;">
      <b style="color:#111315;">기타 주요 결제 플랫폼</b> · ${spendSummary.others.map((o) => `${platformSymbolHtml(o.label, 15)}<span style="vertical-align:middle;">${escapeHtml(o.label)} ${escapeHtml(won(o.total))} (${num(o.count)}건 · ${o.sharePct}%)</span>`).join(' &nbsp; ')}
    </div>` : '';

  return `${topBanner}<div style="margin-top:6px;">${rows}</div>${othersBlock}`;
}

export function renderHtml(model, opts = {}) {
  const collector = opts.collector || null;
  const m = model;
  const c = m.counts;

  const badges = [
    badgeChip('목표가 이하', c.price, KIND_META.price),
    badgeChip('재입고', c.restock, KIND_META.restock),
    badgeChip('동종 타사', c.rival, KIND_META.rival),
    badgeChip('급등락', c.surge, KIND_META.surge),
    badgeChip('구매 주기', c.cycle, KIND_META.cycle),
  ].join('');

  const first = m.coreAlerts[0];
  const headline = first
    ? `${first.title} ${first.priceText} — ${first.changeText}` + (m.coreAlerts.length > 1 ? ` 외 ${m.coreAlerts.length - 1}건` : '')
    : '오늘 새 추적 알림이 없습니다. 가격 변동·핫딜은 아래에서 확인하세요.';

  const summary = `
  <tr><td style="padding:16px 22px 2px;background:#FFFFFF;">
    <table role="presentation" width="100%" cellpadding="0" cellspacing="0" border="0" style="width:100%;border-collapse:separate;border-spacing:0;background:#111315;border-radius:14px;">
      <tr><td style="padding:16px 16px 15px;">
        <div style="font-size:11px;font-weight:800;color:#9EFF00;letter-spacing:0.6px;">TODAY'S DIGEST</div>
        <div style="font-size:21px;font-weight:900;color:#FFFFFF;letter-spacing:-0.5px;line-height:1.25;margin-top:5px;">오늘 새 알림 ${c.total}건</div>
        <div style="font-size:12px;color:#CFD4C4;line-height:1.55;margin-top:5px;word-break:break-word;">${escapeHtml(headline)}</div>
      </td></tr>
    </table>
    <div style="margin:12px 0 0;font-size:0;line-height:0;">${badges}</div>
    <div style="margin-top:5px;font-size:12px;color:#4A4F4A;line-height:1.6;">
      추적 <b style="color:#111315;">${m.tracked.total}종</b> 중 오늘 갱신 <b style="color:#2F6B00;">${m.tracked.updatedToday}종</b> · 미확인 <b style="color:${m.tracked.stale ? '#B3261E' : '#4A4F4A'};">${m.tracked.stale}종</b>
      ${m.sync ? ` · 오늘 새 관측 ${m.sync.imported ?? m.sync.newRows ?? 0}건` : ''}
    </div>
  </td></tr>`;

  // ── 핵심 알림
  const coreSection = `
  <tr><td style="padding:0 22px 4px;background:#FFFFFF;">
    ${sectionHeader('오늘의 핵심 알림', `${c.total}건 · 목표가 · 재입고 · 동종 타사`)}
    ${m.coreAlerts.length ? m.coreAlerts.map((a) => coreAlertHtml(a, collector)).join('') : `<div style="margin-top:10px;padding:14px;border:1px solid #E3E6DB;border-radius:12px;background:#FAFBF7;font-size:13px;color:#4A4F4A;line-height:1.6;">오늘은 새로 목표가에 진입하거나 재입고된 품목이 없습니다. 아래 ‘목표가 이하 유지’와 ‘가격 변동 레이더’를 참고해 주세요.</div>`}
  </td></tr>`;

  // ── 구매 주기 임박 · 목표가 이하 유지 (오픈마켓형 2열 카드 그리드)
  const cycleCards = m.cycleSoon.map((x) => {
    const dueBg = x.state === 'overdue' ? '#FDECEC' : (x.state === 'soon' || x.state === 'today' ? '#FFF3D6' : '#F2F4EE');
    const dueColor = x.state === 'overdue' ? '#B3261E' : (x.state === 'soon' || x.state === 'today' ? '#9A5B00' : '#4A4F4A');
    const badgeHtml = '<span style="display:inline-block;padding:2px 7px;border-radius:999px;background:' + dueBg + ';color:' + dueColor + ';font-size:10.5px;font-weight:800;">' + escapeHtml(x.dueText) + '</span>' +
      (x.belowTarget ? ' <span style="display:inline-block;padding:2px 7px;border-radius:999px;background:#ECFFCB;color:#2F6B00;font-size:10.5px;font-weight:800;">목표 이하</span>' : '');
    const metaHtml = x.platform ? (platformSymbolHtml(x.platform, 13) + ' <span style="vertical-align:middle;">' + escapeHtml(x.platform) + '</span>') : '';
    return productCardHtml({
      image: x.image, title: x.title, url: x.url,
      badgeHtml, metaHtml, priceText: x.priceText,
      subHtml: x.unitLabel ? escapeHtml(x.unitLabel) : '',
      sparkPoints: x.sparkPoints, collector,
    });
  });
  const belowCards = m.belowTarget.map((x) => {
    const badgeHtml = '<span style="display:inline-block;padding:2px 7px;border-radius:999px;background:#ECFFCB;color:#2F6B00;font-size:10.5px;font-weight:800;">' + escapeHtml(x.gapText) + '</span>';
    const metaHtml = x.platform ? (platformSymbolHtml(x.platform, 13) + ' <span style="vertical-align:middle;">' + escapeHtml(x.platform) + '</span>') : '';
    return productCardHtml({
      image: x.image, title: x.title, url: x.url,
      badgeHtml, metaHtml, priceText: x.priceText,
      subHtml: '<span style="color:#7C827A;">목표 ' + escapeHtml(x.targetText) + '</span>',
      sparkPoints: x.sparkPoints, collector,
    });
  });
  const summarySection = '<tr><td style="padding:0 22px 4px;background:#FFFFFF;">' +
    sectionHeader('구매 주기 임박 · 목표가 이하 유지', '알림은 아니지만 챙겨볼 품목') +
    '<div style="margin-top:10px;font-size:12px;font-weight:800;color:#111315;">🗓️ 구매 주기 도래·임박 <span style="color:#7C827A;font-weight:600;">' + m.cycleSoon.length + '종</span></div>' +
    (cycleCards.length ? productGridHtml(cycleCards) : '<div style="margin-top:6px;font-size:12px;color:#7C827A;">해당 품목이 없습니다.</div>') +
    '<div style="margin-top:14px;font-size:12px;font-weight:800;color:#111315;">🎯 목표가 이하 유지 <span style="color:#7C827A;font-weight:600;">' + m.belowTarget.length + '종</span></div>' +
    (belowCards.length ? productGridHtml(belowCards) : '<div style="margin-top:6px;font-size:12px;color:#7C827A;">해당 품목이 없습니다.</div>') +
    '</td></tr>';
  // ── 가격 변동 레이더
  const radarRows = m.radar.map((r) => {
    const color = r.dir === 'down' ? '#2F6B00' : '#D7263D';
    const cause = r.cause ? `<div style="font-size:11px;color:#7C827A;line-height:1.45;">${escapeHtml(r.cause)}</div>` : '';
    return `<tr>
      ${thumbTd(r.image, { size: 48, alt: r.title, url: r.url, pad: '8px 10px 8px 0', border: '1px solid #EEF0E8', valign: 'top' })}
      <td style="padding:8px 8px 8px 0;border-bottom:1px solid #EEF0E8;vertical-align:top;">
        ${r.url ? `<a href="${escapeHtml(r.url)}" style="font-size:13px;font-weight:700;color:#111315;text-decoration:none;line-height:1.4;">${escapeHtml(r.title)}</a>` : `<span style="font-size:13px;font-weight:700;color:#111315;">${escapeHtml(r.title)}</span>`}
        <div style="font-size:11px;color:#7C827A;margin-top:1px;">${escapeHtml(r.marketLabel)} · ${escapeHtml(r.prevLabel)} ${escapeHtml(r.prevText)} → 오늘 ${escapeHtml(r.priceText)}</div>
        ${cause}
      </td>
      <td align="right" style="padding:8px 8px 8px 0;border-bottom:1px solid #EEF0E8;vertical-align:middle;white-space:nowrap;font-size:12px;font-weight:800;color:${color};line-height:1.4;">${escapeHtml(r.deltaText)}<br><span style="font-size:11px;">${escapeHtml(r.pctText)}</span></td>
      ${sparkTd(r.sparkPoints, { pad: '8px 0', border: '1px solid #EEF0E8', valign: 'middle', collector })}
    </tr>`;
  }).join('');
  const radarSection = `
  <tr><td style="padding:0 22px 4px;background:#FFFFFF;">
    ${sectionHeader('📊 가격 변동 레이더', '오늘 관측 vs 직전 관측')}
    ${m.radar.length ? `<table role="presentation" width="100%" cellpadding="0" cellspacing="0" border="0" style="width:100%;border-collapse:collapse;margin-top:8px;">${radarRows}</table>` : `<div style="margin-top:8px;font-size:12px;color:#7C827A;">직전 관측과 가격이 달라진 품목이 없습니다.</div>`}
  </td></tr>`;

  // ── 동종 타사 갈아타기 + 핫딜 (오픈마켓형 2열 카드 그리드)
  const rivalCards = m.rivals.map((r) => {
    const badgeHtml = '<span style="display:inline-block;padding:2px 7px;border-radius:999px;background:#ECFFCB;color:#2F6B00;font-size:10.5px;font-weight:800;">평균 대비 ' + r.belowPct + '% 저렴</span>';
    const metaHtml = (r.shop ? (platformSymbolHtml(r.shop, 13) + ' <span style="vertical-align:middle;">' + escapeHtml(r.shop) + '</span> · ') : '') + '내 반복구매 ' + escapeHtml(r.myName);
    const subHtml = '평균 ' + escapeHtml(r.avgText) + (r.unitText ? ' · <b style="color:#2F6B00;">' + escapeHtml(r.unitText) + '</b>' : '');
    return productCardHtml({
      image: r.image, title: r.rivalName, url: r.url,
      badgeHtml, metaHtml, priceText: r.priceText, subHtml,
      sparkPoints: r.sparkPoints, collector,
    });
  });
  const hotCards = m.hotdeals.map((d, i) => {
    const badgeHtml = '<span style="display:inline-block;padding:2px 7px;border-radius:999px;background:#111315;color:#B6F53D;font-size:10.5px;font-weight:800;">TOP ' + (i + 1) + '</span>' +
      (d.dealTag ? ' <span style="display:inline-block;padding:2px 7px;border-radius:999px;background:#ECFFCB;color:#2F6B00;font-size:10.5px;font-weight:800;">' + escapeHtml(d.dealTag) + '</span>' : '');
    const metaHtml = platformSymbolHtml(d.market, 13) + ' <span style="vertical-align:middle;">' + escapeHtml(d.market) + '</span> · ' + escapeHtml(d.groupLabel || d.sourceLabel) + ' · 출처 ' + escapeHtml(d.sourceLabel);
    return productCardHtml({
      image: d.image, title: d.title, url: d.url,
      badgeHtml, metaHtml, priceText: d.priceText,
      subHtml: '', sparkPoints: d.sparkPoints, sparkLabel: '핫딜가', collector,
    });
  });
  const dealsSection = '<tr><td style="padding:0 22px 4px;background:#FFFFFF;">' +
    sectionHeader('🔁 오늘의 동종 타사 갈아타기', m.renewalDate ? ('비교 ' + shortDate(m.renewalDate) + ' 기준') : '평균가 대비 3% 이상 저렴') +
    (rivalCards.length ? productGridHtml(rivalCards) : '<div style="margin-top:8px;font-size:12px;color:#7C827A;">조건에 맞는 동종 타사 상품이 없습니다.</div>') +
    sectionHeader('🔥 인기 핫딜 Top 5', m.hotdealDate ? ('수집 ' + shortDate(m.hotdealDate) + ' 기준') : '장보기·생활 품목만') +
    (hotCards.length ? productGridHtml(hotCards) : '<div style="margin-top:8px;font-size:12px;color:#7C827A;">오늘 조건에 맞는 핫딜이 없습니다.</div>') +
    '</td></tr>';
  // ── 플랫폼 수집 현황
  const platformSection = `
  <tr><td style="padding:0 22px 4px;background:#FFFFFF;">
    ${sectionHeader('📡 플랫폼별 수집 현황', '실측 현황 + 누적·최근 30일 사용지출액·건수')}
    ${platformTableHtml(m.platforms, m.spendSummary)}
    ${m.tracked.stale ? `<div style="margin-top:8px;padding:9px 11px;border-radius:9px;background:#FFF3D6;font-size:12px;color:#7A4B00;line-height:1.55;">${escapeHtml(stalePlatformNote(m.platforms))}</div>` : ''}
    <div style="margin-top:6px;font-size:11px;color:#7C827A;line-height:1.55;">수집 기준 ${escapeHtml(m.dateLabel)} 09:00 KST${m.generatedAt ? ` · 생성 ${escapeHtml(String(m.generatedAt).slice(11, 16))}` : ''}</div>
  </td></tr>`;

  // ── 푸터
  const footer = `
  <tr><td style="padding:20px 22px 22px;background:#FFFFFF;border-top:1px solid #E3E6DB;">
    <table role="presentation" width="100%" cellpadding="0" cellspacing="0" border="0" style="width:100%;border-collapse:collapse;">
      <tr>
        <td style="padding:0 0 8px 0;"><a href="${escapeHtml(WATCH_URL)}" style="display:block;text-align:center;background:#3F6B00;color:#FFFFFF;font-size:13px;font-weight:800;text-decoration:none;padding:12px 10px;border-radius:10px;line-height:1.2;">가격 추적 화면 열기 →</a></td>
      </tr>
      <tr>
        <td style="padding:0 0 12px 0;"><a href="${escapeHtml(HOTDEAL_URL)}" style="display:block;text-align:center;background:#ECFFCB;color:#2F5200;font-size:13px;font-weight:800;text-decoration:none;padding:12px 10px;border-radius:10px;line-height:1.2;">오늘의 핫딜 보기 →</a></td>
      </tr>
    </table>
    <div style="font-size:11px;color:#7C827A;line-height:1.65;">
      추적 목록·목표가·알림 설정은 <a href="${escapeHtml(WATCH_URL)}" style="color:#3F6B00;text-decoration:underline;">렛츠카트 추적 화면</a>에서 바꿀 수 있습니다.<br>
      이 메일은 렛츠카트 추적 알림 설정에 따라 매일 아침 09:20 자동 발송됩니다. · 발신 렛츠카트(pyw213@naver.com)
    </div>
  </td></tr>`;

  return `<!DOCTYPE html>
<html lang="ko">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1.0">
<meta name="color-scheme" content="light only">
<meta name="theme-color" content="#F5F6F1">
<title>${escapeHtml(digestSubject(m))}</title>
</head>
<body style="margin:0;padding:0;background:#F5F6F1;color:#111315;font-family:'Apple SD Gothic Neo','Malgun Gothic','Noto Sans KR',Arial,sans-serif;-webkit-text-size-adjust:100%;">
<div style="display:none;font-size:1px;color:#FFFFFF;line-height:1px;max-height:0;max-width:0;opacity:0;overflow:hidden;mso-hide:all;">${escapeHtml(m.preheader)}</div>
<table role="presentation" width="100%" cellpadding="0" cellspacing="0" border="0" style="width:100%;background:#F5F6F1;border-collapse:collapse;">
  <tr><td align="center" style="padding:18px 10px 30px;">
    <table role="presentation" width="100%" cellpadding="0" cellspacing="0" border="0" style="width:100%;max-width:640px;background:#FFFFFF;border:1px solid #E3E6DB;border-radius:16px;border-collapse:separate;border-spacing:0;overflow:hidden;">
      <tr><td style="padding:22px 22px 16px;background:#FFFFFF;border-bottom:1px solid #E3E6DB;">
        <table role="presentation" width="100%" cellpadding="0" cellspacing="0" border="0" style="width:100%;border-collapse:collapse;"><tr>
          <td style="vertical-align:middle;">
            <span style="display:inline-block;background:#111315;color:#ECFFCB;font-size:12px;font-weight:900;letter-spacing:0.3px;padding:4px 8px;border-radius:6px;line-height:1.2;">렛츠카트</span>
            <span style="font-size:11px;color:#7C827A;font-weight:700;letter-spacing:0.5px;padding-left:7px;">DAILY REPORT</span>
          </td>
          <td align="right" style="font-size:12px;color:#7C827A;vertical-align:middle;white-space:nowrap;">${escapeHtml(m.dateLabel)}</td>
        </tr></table>
        <h1 style="margin:14px 0 5px;font-size:25px;line-height:1.22;font-weight:900;color:#111315;letter-spacing:-0.8px;">오늘의 장보기 가격 리포트</h1>
        <p style="margin:0;font-size:12px;color:#4A4F4A;line-height:1.55;">아침 9시 수집 기준 · 추적 ${m.tracked.total}종 · 오늘 갱신 ${m.tracked.updatedToday}종 · 미확인 ${m.tracked.stale}종</p>
      </td></tr>
      ${summary}
      ${coreSection}
      ${summarySection}
      ${radarSection}
      ${dealsSection}
      ${platformSection}
      ${footer}
    </table>
    <div style="max-width:640px;margin:10px auto 0;font-size:10px;color:#9AA097;line-height:1.5;text-align:center;">렛츠카트 · pyw31337/cart · 자동 발송 메일</div>
  </td></tr>
</table>
</body>
</html>`;
}

function stalePlatformNote(platforms) {
  const stale = platforms.filter((p) => p.stale > 0);
  return stale.map((p) => `${p.label} ${p.total}종 중 ${p.stale}종은 ${shortDate(p.staleLatest || p.latest)} 이후 실측 갱신이 없어 직전값을 유지 중입니다.`).join(' ');
}

/* ------------------------------------------------------------ 플레인텍스트 */
export function renderText(model) {
  const m = model;
  const c = m.counts;
  const L = [];
  L.push(`렛츠카트 아침 장보기 리포트 — ${m.dateLabel}`);
  L.push('='.repeat(44));
  L.push(`아침 9시 수집 기준 · 추적 ${m.tracked.total}종 중 ${m.tracked.updatedToday}종 갱신 · ${m.tracked.stale}종 미확인`);
  L.push(`오늘 새 알림 ${c.total}건 | 목표가 이하 ${c.price} · 재입고 ${c.restock} · 동종 타사 ${c.rival} · 급등락 ${c.surge} · 구매 주기 ${c.cycle}`);
  L.push('');
  L.push('■ 오늘의 핵심 알림');
  if (!m.coreAlerts.length) L.push('  오늘 새 추적 알림이 없습니다.');
  for (const a of m.coreAlerts) {
    L.push(`[${a.kindLabel}] ${a.title}`);
    if (a.metaLine) L.push(`  ${a.metaLine}`);
    L.push(`  ${a.priceText}  ${a.changeText}${a.changeSub ? ' · ' + a.changeSub : ''}`);
    for (const f of a.factLines || []) L.push(`  · ${f}`);
    if (a.reason) L.push(`  사유: ${a.reason}`);
    if (a.tags && a.tags.length) L.push(`  태그: ${a.tags.join(' / ')}`);
    if (a.url) L.push(`  ${a.url}`);
    if (a.image) L.push(`  썸네일: ${a.image}`);
    L.push('');
  }
  L.push('■ 구매 주기 도래·임박');
  if (!m.cycleSoon.length) L.push('  해당 품목이 없습니다.');
  for (const x of m.cycleSoon) L.push(`  - ${x.title} · ${x.dueText} · ${x.priceText}${x.belowTarget ? ' (목표 이하)' : ''}${x.url ? ' · ' + x.url : ''}`);
  L.push('');
  L.push(`■ 목표가 이하 유지 (${m.belowTarget.length}종)`);
  if (!m.belowTarget.length) L.push('  해당 품목이 없습니다.');
  for (const x of m.belowTarget) L.push(`  - ${x.title} · ${x.priceText} / 목표 ${x.targetText} (${x.gapText})${x.url ? ' · ' + x.url : ''}`);
  L.push('');
  L.push('■ 가격 변동 레이더 (오늘 관측 vs 직전 관측)');
  if (!m.radar.length) L.push('  직전 관측과 가격이 달라진 품목이 없습니다.');
  for (const r of m.radar) L.push(`  - ${r.title} · ${r.prevLabel} ${r.prevText} → 오늘 ${r.priceText} · ${r.deltaText} (${r.pctText})${r.cause ? ' · ' + r.cause : ''}`);
  L.push('');
  L.push(`■ 오늘의 동종 타사 갈아타기${m.renewalDate ? ' (비교 데이터 ' + shortDate(m.renewalDate) + ' 기준)' : ''}`);
  if (!m.rivals.length) L.push('  조건에 맞는 동종 타사 상품이 없습니다.');
  for (const r of m.rivals) L.push(`  - [내 상품] ${r.myName} → ${r.rivalName} · ${r.priceText} (평균 ${r.avgText} 대비 ${r.belowPct}% 저렴${r.shop ? ' · ' + r.shop : ''})${r.url ? ' · ' + r.url : ''}`);
  L.push('');
  L.push(`■ 인기 핫딜 Top ${m.hotdeals.length || 5}`);
  if (!m.hotdeals.length) L.push('  오늘 조건에 맞는 핫딜이 없습니다.');
  m.hotdeals.forEach((d, i) => L.push(`  ${i + 1}. ${d.title} · ${d.priceText} · ${d.market}${d.dealTag ? ' · ' + d.dealTag : ''} · 출처 ${d.sourceLabel} · ${d.url}`));
  L.push('');
  L.push('■ 플랫폼별 수집 현황');
  for (const p of m.platforms) L.push(`  - ${p.label}: 추적 ${p.total} · 오늘 실측 ${p.today} · 미확인 ${p.stale} (${p.note})`);
  if (m.tracked.stale) L.push(`  ※ ${stalePlatformNote(m.platforms)}`);
  L.push('');
  L.push('■ 바로가기');
  L.push(`  추적 화면: ${WATCH_URL}`);
  L.push(`  핫딜: ${HOTDEAL_URL}`);
  L.push('');
  L.push('추적 목록·목표가·알림 설정은 렛츠카트 추적 화면에서 바꿀 수 있습니다.');
  L.push('이 메일은 렛츠카트 추적 알림 설정에 따라 매일 아침 09:20 자동 발송됩니다.');
  return L.join('\n');
}

/* ------------------------------------------------------------ EML (naver-mail 첨부/발송용) */
const B64 = (s) => Buffer.from(String(s), 'utf8').toString('base64');
const encWord = (s) => `=?UTF-8?B?${B64(s)}?=`;
function rfc2822(d = new Date()) {
  const kst = new Date(d.getTime() + 9 * 3600_000);
  const days = ['Sun', 'Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat'];
  const months = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];
  const p = (n) => String(n).padStart(2, '0');
  return `${days[kst.getUTCDay()]}, ${p(kst.getUTCDate())} ${months[kst.getUTCMonth()]} ${kst.getUTCFullYear()} ${p(kst.getUTCHours())}:${p(kst.getUTCMinutes())}:${p(kst.getUTCSeconds())} +0900`;
}
const wrapB64 = (s) => B64(s).replace(/(.{76})/g, '$1\r\n');

export function buildDigestEml({ from = 'pyw213@naver.com', fromName = '렛츠카트', to = 'pyw213@naver.com', subject, text, html, attachments = [], messageId, date } = {}) {
  const boundary = 'letscart_' + crypto.randomBytes(8).toString('hex');
  const domain = String(from).split('@')[1] || 'naver.com';
  const mid = messageId || '<' + Date.now() + '.' + crypto.randomBytes(4).toString('hex') + '@' + domain + '>';
  const wrapB64 = (s) => Buffer.from(String(s), 'utf8').toString('base64').replace(/(.{76})/g, '$1\r\n');
  const wrapB64Buf = (b) => Buffer.from(b).toString('base64').replace(/(.{76})/g, '$1\r\n');
  const encWord = (s) => '=?UTF-8?B?' + Buffer.from(String(s), 'utf8').toString('base64') + '?=';
  const head = [
    'Date: ' + rfc2822(date || new Date()),
    'From: ' + from,
    'To: <' + to + '>',
    'Subject: ' + encWord(subject),
    'Message-ID: ' + mid,
    'MIME-Version: 1.0',
    'Content-Type: multipart/alternative; boundary="' + boundary + '"',
    'Auto-Submitted: auto-generated',
    'X-LetsCart-Digest: 1',
  ];
  const parts = [];
  parts.push('--' + boundary + '\r\nContent-Type: text/plain; charset=UTF-8\r\nContent-Transfer-Encoding: base64\r\n\r\n' + wrapB64(text));
  if (attachments && attachments.length) {
    const relBoundary = 'rel_' + crypto.randomBytes(8).toString('hex');
    const relParts = [];
    relParts.push('--' + relBoundary + '\r\nContent-Type: text/html; charset=UTF-8\r\nContent-Transfer-Encoding: base64\r\n\r\n' + wrapB64(html));
    for (const att of attachments) {
      if (!att || !att.cid || !att.content) continue;
      const fn = att.filename || (att.cid + '.png');
      const ct = att.contentType || 'image/png';
      relParts.push(
        '--' + relBoundary + '\r\n' +
        'Content-Type: ' + ct + '; name="' + fn + '"\r\n' +
        'Content-Transfer-Encoding: base64\r\n' +
        'Content-ID: <' + att.cid + '>\r\n' +
        'Content-Disposition: inline; filename="' + fn + '"\r\n\r\n' +
        wrapB64Buf(att.content)
      );
    }
    relParts.push('--' + relBoundary + '--');
    parts.push('--' + boundary + '\r\nContent-Type: multipart/related; type="text/html"; boundary="' + relBoundary + '"\r\n\r\n' + relParts.join('\r\n'));
  } else {
    parts.push('--' + boundary + '\r\nContent-Type: text/html; charset=UTF-8\r\nContent-Transfer-Encoding: base64\r\n\r\n' + wrapB64(html));
  }
  parts.push('--' + boundary + '--');
  return { raw: head.join('\r\n') + '\r\n\r\n' + parts.join('\r\n') + '\r\n', messageId: mid };
}

export function sha256Hex(s) {
  return crypto.createHash('sha256').update(s).digest('hex');
}

export function imageStats(model) {
  const sec = (list) => ({ withImage: list.filter((x) => x && x.image).length, total: list.length });
  const parts = {
    coreAlerts: sec(model.coreAlerts || []),
    cycleSoon: sec(model.cycleSoon || []),
    belowTarget: sec(model.belowTarget || []),
    radar: sec(model.radar || []),
    rivals: sec(model.rivals || []),
    hotdeals: sec(model.hotdeals || []),
  };
  const total = Object.values(parts).reduce((s, p) => s + p.total, 0);
  const withImage = Object.values(parts).reduce((s, p) => s + p.withImage, 0);
  parts.total = { withImage, total, placeholders: total - withImage };
  return parts;
}

export function inlineChartsToDataUri(html, attachments) {
  let out = html;
  for (const att of attachments || []) {
    if (!att || !att.cid || !att.content) continue;
    const uri = 'data:' + (att.contentType || 'image/png') + ';base64,' + Buffer.from(att.content).toString('base64');
    out = out.split('cid:' + att.cid).join(uri);
  }
  return out;
}

export function renderDigestBundle(model, opts = {}) {
  const subject = digestSubject(model, { test: !!opts.test, prefix: opts.subjectPrefix || '', suffix: opts.subjectSuffix || '' });
  const text = renderText(model);
  const attachments = [];
  const html = renderHtml(model, { collector: attachments });
  const previewHtml = inlineChartsToDataUri(html, attachments);
  const from = opts.from || 'pyw213@naver.com';
  const to = opts.to || 'pyw213@naver.com';
  const eml = buildDigestEml({ from, fromName: '렛츠카트', to, subject, text, html, attachments });
  return { subject, text, html, previewHtml, attachments, emlRaw: eml.raw, emlMessageId: eml.messageId, emlSha256: sha256Hex(eml.raw) };
}
