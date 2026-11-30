// functions/_lib/watch-core.mjs — 폴센트형 추적·알림의 순수 규칙 (Phase 2)
//
// 여기에는 DB·DOM·fetch 가 없다. 그래서 같은 코드를 세 곳이 그대로 쓴다.
//   · functions/api/private/*.js   (Workers, Access 뒤)
//   · scripts/eval_alerts.mjs      (Node, 매일 판정·발송)
//   · tests/watch.js               (규칙 회귀)
//
// 정한 것
//   · 목표가 알림: 현재가 ≤ 목표가, 판매중일 때만. 재입고 전용(restock_only)이면 가격은 보지 않는다.
//   · 재입고 알림: 직전 관측이 품절(0)이고 이번 관측이 판매중(1)인 **전이**만.
//   · 급등락: 직전 관측 3개 이상일 때 직전값 대비 ±20% 이상.
//   · 주기 알림: 다음 예상일이 지났고, 근거가 신선할 때만(staleCycle=false).
//   · 중복 방지: dedupe_key = watch|kind|price_bucket(500원)|YYYY-MM-DD (같은 날 같은 구간은 한 번).
//   · 쿨다운: 가격·급등락 24시간, 재입고·주기 7일.

export const PRICE_BUCKET_KRW = 500;
export const COOLDOWN_MS = {
  price: 24 * 3600 * 1000,
  surge: 24 * 3600 * 1000,
  restock: 7 * 24 * 3600 * 1000,
  cycle: 7 * 24 * 3600 * 1000,
};
export const SURGE_PCT = 20;

/* ------------------------------------------------------------------ URL → 마켓·상품 ID */

const URL_RULES = [
  { market: 'coupang', host: /(^|\.)coupang\.com$/i,
    item: (u) => u.searchParams.get('vendorItemId') || u.searchParams.get('itemId') ||
      (u.pathname.match(/\/vp\/products\/(\d+)/) || [])[1] },
  { market: 'kurly', host: /(^|\.)kurly\.com$/i,
    item: (u) => (u.pathname.match(/\/goods\/(\d+)/) || [])[1] },
  { market: 'gmarket', host: /(^|\.)gmarket\.co\.kr$/i,
    item: (u) => u.searchParams.get('goodscode') || (u.pathname.match(/\/Item\/(\d+)/i) || [])[1] },
  { market: 'auction', host: /(^|\.)auction\.co\.kr$/i,
    item: (u) => u.searchParams.get('itemno') || u.searchParams.get('itemNo') },
  { market: '11st', host: /(^|\.)11st\.co\.kr$/i,
    item: (u) => u.searchParams.get('prdNo') || (u.pathname.match(/\/products\/(\d+)/) || [])[1] },
  { market: 'naver', host: /(^|\.)naver\.com$/i,
    item: (u) => (u.pathname.match(/\/products\/(\d+)/) || [])[1] },
  { market: 'lotteon', host: /(^|\.)lotteon\.com$/i,
    item: (u) => u.searchParams.get('spm') || (u.pathname.match(/\/products\/(\d+)/) || [])[1] ||
      (u.pathname.match(/\/(\d{6,})/) || [])[1] },
  { market: 'ssg', host: /(^|\.)ssg\.com$/i,
    item: (u) => u.searchParams.get('itemId') || (u.pathname.match(/\/(?:item|goods)\/(\d+)/) || [])[1] },
  { market: 'ohou', host: /(^|\.)ohou\.se$/i,
    item: (u) => (u.pathname.match(/\/goods\/(\d+)/) || [])[1] || u.searchParams.get('goodsNo') },
  { market: 'aliexpress', host: /(^|\.)aliexpress\.com$/i,
    item: (u) => (u.pathname.match(/\/item\/(\d+)/) || [])[1] },
  { market: 'temu', host: /(^|\.)temu\.com$/i,
    item: (u) => u.searchParams.get('goods_id') },
  { market: 'emart', host: /(^|\.)emart\.com$/i,
    item: (u) => u.searchParams.get('itemId') },
];

/**
 * 붙여넣은 URL 을 마켓 코드와 마켓 상품 ID 로 푼다.
 * 모르는 사이트·ID 없는 URL 이면 null. (예외를 던지지 않는다 — 붙여넣기는 늘 틀릴 수 있다.)
 */
export function parseMarketUrl(raw) {
  const s = String(raw || '').trim();
  if (!s) return null;
  let u;
  try { u = new URL(/^https?:\/\//i.test(s) ? s : 'https://' + s); } catch (e) { return null; }
  if (!/^https?:$/.test(u.protocol)) return null;
  for (const r of URL_RULES) {
    if (!r.host.test(u.hostname)) continue;
    const id = r.item(u);
    if (!id) return { market: r.market, marketItemId: null, url: u.toString(), parsed: false };
    return { market: r.market, marketItemId: String(id), url: u.toString(), parsed: true };
  }
  return null;
}

/* ------------------------------------------------------------------ 이름·키 */

/** 마켓 제목에서 추적용 상품명 만들기: 대괄호 브랜드·과한 공백 정리. */
export function cleanTitle(t) {
  return String(t || '')
    .replace(/\s+/g, ' ')
    .replace(/^\s*\[[^\]]{1,20}\]\s*/, '')
    .trim()
    .slice(0, 120);
}

/** 기존 카탈로그·D1 상품 ID 와 같은 규칙(공백→-, 특수문자 제거). */
export function slugName(t) {
  return cleanTitle(t)
    .toLowerCase()
    .replace(/[()[\]{}'"·,./\\|:+*?!@#$%^&~`<>]/g, ' ')
    .replace(/\s+/g, '-')
    .replace(/-+/g, '-')
    .replace(/^-|-$/g, '')
    .slice(0, 80) || 'item';
}

export function offerIdFor(market, marketItemId, productId) {
  const m = String(market || '').trim();
  if (!m) return null;
  if (marketItemId) return `${m}:i:${marketItemId}`;
  return productId ? `${m}:p:${productId}` : null;
}

export function newWatchId(productId, offerId, existing) {
  const base = slugName(productId || 'watch').slice(0, 40);
  const tail = String(offerId || productId || '').replace(/[^a-z0-9]/gi, '').slice(-4) || '0000';
  let id = `${base}-${tail}`;
  const used = new Set(existing || []);
  let n = 2;
  while (used.has(id)) { id = `${base}-${tail}-${n++}`; }
  return id;
}

/** 목표가 검증 — 100원~10,000,000원. null 이면 목표가 없음(주기·재입고 알림만). */
export function validateTarget(v) {
  if (v === null || v === undefined || v === '') return null;
  const n = Math.round(Number(v));
  if (!isFinite(n) || n < 100 || n > 10000000) return undefined;
  return n;
}

/* ------------------------------------------------------------------ 중복·쿨다운 */

export function priceBucket(price) {
  if (price === null || price === undefined || !isFinite(Number(price))) return 'x';
  return String(Math.round(Number(price) / PRICE_BUCKET_KRW) * PRICE_BUCKET_KRW);
}

export function kstDate(now) {
  const d = now instanceof Date ? now : new Date(now || Date.now());
  const k = new Date(d.getTime() + 9 * 3600 * 1000);
  return k.toISOString().slice(0, 10);
}

/** dedupe_key = watch|kind|price_bucket|YYYY-MM-DD */
export function dedupeKey({ watchId, kind, price, date }) {
  return `${watchId}|${kind}|${priceBucket(price)}|${date || kstDate()}`;
}

function timeOf(v) {
  if (!v) return NaN;
  if (v instanceof Date) return v.getTime();
  if (typeof v === 'number') return v;
  const s = String(v);
  const ms = Date.parse(s);
  return isNaN(ms) ? NaN : ms;
}

/**
 * 같은 kind 의 최근 알림이 쿨다운 안에 있으면 true.
 * recent: [{kind, price, at}] — at 은 ISO 문자열 또는 epoch ms.
 */
export function isCoolingDown(recent, { kind, price, now }) {
  const t = timeOf(now || Date.now());
  const win = COOLDOWN_MS[kind] || COOLDOWN_MS.price;
  for (const r of recent || []) {
    if (!r || r.kind !== kind) continue;
    const at = timeOf(r.at || r.created_at);
    if (isNaN(at)) continue;
    if (t - at < 0) continue; // 미래 값은 무시(시계 오차)
    if (t - at >= win) continue;
    return true;
  }
  return false;
}

/* ------------------------------------------------------------------ 판정 */

const daysBetween = (a, b) => Math.round((Date.parse(b + 'T00:00:00Z') - Date.parse(a + 'T00:00:00Z')) / 86400000);

/** 주기 근거가 신선한가 — v_today 와 같은 기준(Phase 1 후속). */
export function cycleFresh(cycle, today, { maxAgeDays = 400, maxOverdueDays = 45 } = {}) {
  if (!cycle) return false;
  const med = Number(cycle.median_cycle_days);
  if (!isFinite(med) || med < 2 || med > 400) return false;
  if (!cycle.last_bought || !cycle.next_expected) return false;
  if (daysBetween(cycle.last_bought, today) > maxAgeDays) return false;
  if (daysBetween(cycle.next_expected, today) > maxOverdueDays) return false;
  return true;
}

function median(nums) {
  const a = nums.filter((n) => isFinite(n)).sort((x, y) => x - y);
  if (!a.length) return null;
  const m = Math.floor(a.length / 2);
  return a.length % 2 ? a[m] : (a[m - 1] + a[m]) / 2;
}

/**
 * 추적 1건 판정. 반환: [{kind, price, target, pct, dedupeKey, channel, reason}]
 * watch: {watch_id, product_id, offer_id, target_krw, restock_only, notify, status}
 * latest/prev: {price_krw, in_stock, observed_at}
 * history: 이전 관측 배열(오래된→최신, 최신 1건은 latest)
 */
export function evaluateWatch({ watch, latest, prev, history, cycle, today, recent, now }) {
  const out = [];
  if (!watch || watch.status !== 'active' || !latest) return out;
  const price = Number(latest.price_krw);
  const inStock = latest.in_stock === null || latest.in_stock === undefined ? null : Number(latest.in_stock);
  const target = watch.target_krw === null || watch.target_krw === undefined ? null : Number(watch.target_krw);
  const notify = watch.notify || 'pickle';
  const at = now || Date.now();
  const date = today || kstDate(at);

  const push = (kind, extra) => {
    // 주기는 '예상일' 을 키에 넣어 같은 예상일에 한 번만 알린다(주 1회 재알림 방지).
    const keyDate = kind === 'cycle' && extra && extra.nextExpected ? extra.nextExpected : date;
    const cand = Object.assign({
      kind,
      watchId: watch.watch_id,
      watch_id: watch.watch_id,
      price: isFinite(price) ? price : null,
      dedupeKey: dedupeKey({ watchId: watch.watch_id, kind, price, date: keyDate }),
      channel: notify,
    }, extra || {});
    if (isCoolingDown(recent, { kind, price: cand.price, now: at })) return;
    out.push(cand);
  };

  // ① 재입고 — 전이만. 품절 중 가격은 기록하되 알림하지 않는다.
  if (prev && Number(prev.in_stock) === 0 && inStock === 1) {
    push('restock', { prevPrice: Number(prev.price_krw) || null, reason: '품절 → 판매중' });
  }

  // ② 목표가 — **진입(전이)** 만 알린다. 목표가 아래에 머무는 동안 매일 알리지 않는다.
  //    · 직전 관측이 목표가 위였거나(첫 진입)
  //    · 직전보다 2% 이상 더 내렸을 때(추가 하락)
  const prevPrice = prev && isFinite(Number(prev.price_krw)) ? Number(prev.price_krw) : null;
  if (!watch.restock_only && target && isFinite(price) && price > 0 && price <= target && inStock !== 0 && prevPrice !== null) {
    const entered = prevPrice > target;
    const dropped = prevPrice >= price * 1.02;
    if (entered || dropped) {
      push('price', {
        target,
        prevPrice,
        pct: target ? Math.round(((price - target) / target) * 1000) / 10 : null,
        reason: (entered ? `목표가 진입 — 직전 ${prevPrice}원 → ` : `추가 하락 — ${prevPrice}원 → `) + `${price}원 (목표 ${target}원)`,
      });
    }
  }

  // ③ 급등락 — 같은 판매처의 연속 관측(트래커 daily)만 쓴다.
  //    구매 기록은 묶음·용량이 섞여 있어(40개입 27,760원 vs 5개입 4,150원) 급등락 오탐을 만든다.
  const past = (history || []).filter((h) => h && String(h.collector || '') === 'tracker-live' && isFinite(Number(h.price_krw)) && h !== latest)
    .slice(-7).map((h) => Number(h.price_krw));
  if (past.length >= 3 && isFinite(price) && price > 0 && inStock !== 0) {
    const base = median(past);
    if (base) {
      const diff = Math.round(((price - base) / base) * 1000) / 10;
      if (Math.abs(diff) >= SURGE_PCT) {
        push('surge', { base, pct: diff, reason: `직전 ${past.length}회 중앙값 ${Math.round(base)}원 대비 ${diff > 0 ? '+' : ''}${diff}%` });
      }
    }
  }

  // ④ 구매 주기 — 근거가 신선할 때만
  if (cycle && cycleFresh(cycle, date) && String(cycle.next_expected).slice(0, 10) <= date) {
    push('cycle', { nextExpected: String(cycle.next_expected).slice(0, 10), reason: `다음 예상 ${String(cycle.next_expected).slice(0, 10)}` });
  }

  return out;
}

/** 여러 추적을 판정 — latest/prev/history/cycle/recent 는 키로 찾는다. */
export function evaluateAll({ watches, observations, cycles, recent, today, now }) {
  const byOffer = {};
  (observations || []).forEach((o) => {
    const k = o.offer_id || o.product_id;
    if (!k) return;
    (byOffer[k] = byOffer[k] || []).push(o);
  });
  Object.values(byOffer).forEach((arr) => arr.sort((a, b) => String(a.observed_at).localeCompare(String(b.observed_at))));
  const cycleBy = {};
  (cycles || []).forEach((c) => { cycleBy[c.product_id] = c; });
  const recentBy = {};
  (recent || []).forEach((r) => { (recentBy[r.watch_id] = recentBy[r.watch_id] || []).push(r); });

  const out = [];
  for (const w of watches || []) {
    const arr = byOffer[w.offer_id] || byOffer[w.product_id] || [];
    if (!arr.length) continue;
    const latest = arr[arr.length - 1];
    const prev = arr.length > 1 ? arr[arr.length - 2] : null;
    const hist = arr.slice(0, -1);
    const got = evaluateWatch({ watch: w, latest, prev, history: hist, cycle: cycleBy[w.product_id], today, recent: recentBy[w.watch_id], now });
    got.forEach((g) => out.push(g));
  }
  return out;
}

/* ------------------------------------------------------------------ 가격 시계열 */

const asDate = (s) => String(s || '').slice(0, 10);

/**
 * 그래프용 시계열. 관측(일)·다나와(주)·구매(마커)를 한 좌표계로 만든다.
 * obs/danawa: [{observed_at, price_krw, in_stock, source}]
 * purchases: [{ordered_at, paid_krw, qty}]
 */
export function buildSeries({ obs, danawa, purchases, from, to, target, rangeDays }) {
  const today = to || kstDate();
  const days = rangeDays || 365;
  const start = from || (() => {
    const d = new Date(Date.parse(today + 'T00:00:00Z') - days * 86400000);
    return d.toISOString().slice(0, 10);
  })();

  const inRange = (d) => d >= start && d <= today;
  const byDay = {};
  (obs || []).forEach((o) => {
    const d = asDate(o.observed_at);
    const p = Number(o.price_krw);
    if (!inRange(d) || !isFinite(p) || p <= 0) return;
    const prev = byDay[d];
    // 같은 날 여러 출처: 마켓 실시간(tracker) > 구매 기록(purchase) 순으로 뒤에 온 값을 남긴다.
    if (!prev || String(o.source) === 'tracker') byDay[d] = o;
  });
  const points = Object.keys(byDay).sort().map((d) => ({
    d,
    p: Number(byDay[d].price_krw),
    inStock: byDay[d].in_stock === null || byDay[d].in_stock === undefined ? null : Number(byDay[d].in_stock),
    source: byDay[d].source || null,
  }));

  const danawaPoints = (danawa || [])
    .map((o) => ({ d: asDate(o.observed_at), p: Number(o.price_krw) }))
    .filter((o) => inRange(o.d) && isFinite(o.p) && o.p > 0)
    .sort((a, b) => a.d.localeCompare(b.d));

  const buyPoints = (purchases || [])
    .map((x) => ({ d: asDate(x.ordered_at), p: Number(x.paid_krw), qty: Number(x.qty) || 1 }))
    .filter((x) => inRange(x.d) && isFinite(x.p) && x.p > 0)
    .sort((a, b) => a.d.localeCompare(b.d));

  const prices = points.map((p) => p.p);
  const stats = prices.length ? {
    count: prices.length,
    min: Math.min.apply(null, prices),
    max: Math.max.apply(null, prices),
    avg: Math.round(prices.reduce((s, n) => s + n, 0) / prices.length),
    last: prices[prices.length - 1],
    lastDate: points[points.length - 1].d,
    firstDate: points[0].d,
    changePct: prices.length > 1 ? Math.round(((prices[prices.length - 1] - prices[0]) / prices[0]) * 1000) / 10 : null,
  } : null;

  return {
    from: start,
    to: today,
    target: target || null,
    points,
    danawa: danawaPoints,
    purchases: buyPoints,
    stats,
    sparse: points.length < 2, // 관측 1회면 선을 긋지 않고 "관측 시작"으로 표기
  };
}

/** 스파크라인 좌표(0~1 정규화) — 화면은 이 값을 SVG 로 그린다. */
export function sparkline(values, { w = 120, h = 28, pad = 2 } = {}) {
  const nums = (values || []).filter((n) => isFinite(n));
  if (!nums.length) return { d: '', points: [] };
  const min = Math.min.apply(null, nums);
  const max = Math.max.apply(null, nums);
  const span = max - min || 1;
  const step = nums.length > 1 ? (w - pad * 2) / (nums.length - 1) : 0;
  const pts = nums.map((n, i) => [pad + i * step, pad + (h - pad * 2) * (1 - (n - min) / span)]);
  return {
    d: pts.map((p, i) => `${i ? 'L' : 'M'}${p[0].toFixed(1)} ${p[1].toFixed(1)}`).join(' '),
    points: pts,
    min, max,
  };
}

export default {
  parseMarketUrl, cleanTitle, slugName, offerIdFor, newWatchId, validateTarget,
  priceBucket, kstDate, dedupeKey, isCoolingDown, cycleFresh, evaluateWatch, evaluateAll,
  buildSeries, sparkline, COOLDOWN_MS, PRICE_BUCKET_KRW, SURGE_PCT,
};
