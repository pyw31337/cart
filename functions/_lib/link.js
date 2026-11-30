// functions/_lib/link.js — 렛츠카트 → 라임리 단일 계약(letscart.link.v2) 공통부.
//
// 경계: 이 API 는 **개인 원장**을 내보낸다. 그래서 두 가지를 코드로 강제한다.
//   1) 인증 — Cloudflare Access JWT(서비스 토큰이 Access 를 통과하면 JWT 가 붙는다)
//      또는 `Authorization: Bearer <LINK_V2_TOKEN>`(Access 를 거치지 않는 서버 간 호출용).
//      둘 다 없으면 401. 헤더 존재만으로 통과시키지 않는다.
//   2) 리댁션 — 주소·수령인·전화·카드·계좌·**주문번호 원문**은 절대 내보내지 않는다.
//      주문 식별은 `purchase_uid = sha256(purchase_id + salt)` 앞 12자만.
//
// 없는 값은 null 로 보낸다(0 금지). 시각은 ISO-8601(+09:00), 금액은 KRW 정수.
import { HttpError } from './http.js';

const SCHEMA = 'letscart.link.v2';
const MAX_ROWS = 2000;

async function sha256hex(s) {
  const buf = await crypto.subtle.digest('SHA-256', new TextEncoder().encode(s));
  return [...new Uint8Array(buf)].map((b) => b.toString(16).padStart(2, '0')).join('');
}

export async function purchaseUid(purchaseId, env) {
  const salt = (env && (env.LINK_UID_SALT || env.LINK_V2_TOKEN)) || 'letscart.link.v2';
  return (await sha256hex(`${salt}|${purchaseId}`)).slice(0, 12);
}

function timingSafeEqual(a, b) {
  const x = String(a || '');
  const y = String(b || '');
  if (x.length !== y.length) return false;
  let d = 0;
  for (let i = 0; i < x.length; i++) d |= x.charCodeAt(i) ^ y.charCodeAt(i);
  return d === 0;
}

/**
 * 링크 v2 호출 인증. 통과하면 { via: 'access-jwt' | 'bearer' }.
 * Access JWT 검증은 `_lib/access.js` 를 그대로 쓴다(서명·aud·exp·iss).
 */
export async function requireLinkAuth(request, env, requireAccess) {
  const auth = request.headers.get('Authorization') || '';
  if (auth.toLowerCase().startsWith('bearer ')) {
    const token = auth.slice(7).trim();
    let want = env.LINK_V2_TOKEN || '';
    if (!want && env.DB) {
      // Pages 환경변수를 만질 수 없는 배포에서도 잠금을 세울 수 있게, 비밀값은
      // D1 `app_setting`(key='link_v2_token')에 둘 수 있다. 없으면 통과하지 않는다(fail-closed).
      try {
        const row = await env.DB.prepare("SELECT value FROM app_setting WHERE key = 'link_v2_token'").first();
        want = (row && row.value) || '';
      } catch (e) {
        want = '';
      }
    }
    if (want && timingSafeEqual(token, want)) {
      return { via: 'bearer', subject: 'link-token' };
    }
    throw new HttpError(401, '링크 토큰이 올바르지 않습니다');
  }
  if (request.headers.get('Cf-Access-Jwt-Assertion')) {
    // 서비스 토큰은 Access 가 검증한 뒤 JWT(sub=client-id)로 바꿔 준다.
    const who = await requireAccess(request, env);
    return { via: 'access-jwt', subject: who.email };
  }
  throw new HttpError(401, 'Cloudflare Access 인증 또는 링크 토큰이 필요합니다');
}

export function linkJson(data, { status = 200, etag = null, maxAge = 300 } = {}) {
  const headers = new Headers({
    'Content-Type': 'application/json; charset=utf-8',
    'Cache-Control': `private, max-age=${maxAge}, stale-while-revalidate=86400`,
    'X-Content-Type-Options': 'nosniff',
    'Referrer-Policy': 'no-referrer',
  });
  if (etag) headers.set('ETag', etag);
  return new Response(JSON.stringify(data), { status, headers });
}

export function notModified(etag) {
  return new Response(null, {
    status: 304,
    headers: { ETag: etag, 'Cache-Control': 'private, max-age=300, stale-while-revalidate=86400' },
  });
}

export function int(v, def, max) {
  const n = parseInt(v, 10);
  if (Number.isNaN(n) || n < 0) return def;
  return Math.min(n, max);
}

/** 결제수단 표기 → card | point | pay (원문은 내보내지 않는다). */
export function methodKind(paymentMethod) {
  const s = String(paymentMethod || '');
  if (!s) return null;
  if (/카드|card|삼성|현대|국민|신한|롯데|하나|BC/i.test(s)) return 'card';
  if (/포인트|적립|마일|머니|캐시/i.test(s)) return 'point';
  if (/페이|pay|카카오|네이버|토스/i.test(s)) return 'pay';
  if (/계좌|이체|은행/i.test(s)) return 'bank';
  return 'other';
}

/** purchase 행 → 계약 형식. order_no·source_ref·raw_hash 는 내보내지 않는다. */
export async function redactPurchase(row, env) {
  return {
    purchase_uid: await purchaseUid(row.purchase_id, env),
    market: row.market_code,
    ordered_at: row.ordered_at,
    paid_total_krw: row.paid_total_krw === null || row.paid_total_krw === undefined ? null : Number(row.paid_total_krw),
    line_count: row.line_count === null || row.line_count === undefined ? null : Number(row.line_count),
    status: row.status || null,
    source: row.source || null,
    method_kind: methodKind(row.payment_method),
  };
}

export function redactPurchaseLine(row) {
  return {
    purchase_uid_product: row.line_uid || null,
    product_id: row.product_id || null,
    name: row.product_raw || null,
    option: row.option_name || null,
    qty: row.qty === null || row.qty === undefined ? null : Number(row.qty),
    paid_krw: row.paid_krw === null || row.paid_krw === undefined ? null : Number(row.paid_krw),
    unit_price_krw: row.unit_price_krw === null || row.unit_price_krw === undefined ? null : Number(row.unit_price_krw),
    unit_json: row.unit_json ? JSON.parse(row.unit_json) : null,
    status: row.item_status || null,
  };
}

export function productRow(row) {
  return {
    product_id: row.product_id,
    name: row.canonical_name,
    brand: row.brand || null,
    category: row.category_path || null,
    unit_label: row.unit_label || null,
    unit_qty: row.unit_qty === null || row.unit_qty === undefined ? null : Number(row.unit_qty),
    unit_base: row.unit_base || null,
    unit_json: row.unit_json ? JSON.parse(row.unit_json) : null,
    visibility: row.visibility || null,
  };
}

export function watchRow(row) {
  return {
    watch_id: row.watch_id,
    product_id: row.product_id || null,
    offer_id: row.offer_id || null,
    target_krw: row.target_krw === null || row.target_krw === undefined ? null : Number(row.target_krw),
    restock_only: row.restock_only ? true : false,
    status: row.status || null,
    notify: row.notify || null,
  };
}

export function priceRow(row) {
  return {
    product_id: row.product_id || null,
    offer_id: row.offer_id || null,
    source: row.source,
    price_krw: row.price_krw === null || row.price_krw === undefined ? null : Number(row.price_krw),
    unit_price_krw: row.unit_price_krw === null || row.unit_price_krw === undefined ? null : Number(row.unit_price_krw),
    in_stock: row.in_stock === null || row.in_stock === undefined ? null : !!row.in_stock,
    observed_at: row.observed_at,
  };
}

export function cycleRow(row) {
  return {
    product_id: row.product_id,
    name: row.product_name || null,
    buy_count: row.buy_count === null || row.buy_count === undefined ? null : Number(row.buy_count),
    purchase_days: row.purchase_days === null || row.purchase_days === undefined ? null : Number(row.purchase_days),
    avg_cycle_days: row.avg_cycle_days === null || row.avg_cycle_days === undefined ? null : Number(row.avg_cycle_days),
    median_cycle_days: row.median_cycle_days === null || row.median_cycle_days === undefined ? null : Number(row.median_cycle_days),
    first_bought: row.first_bought || null,
    last_bought: row.last_bought || null,
    next_expected: row.next_expected || null,
    avg_price_krw: row.avg_price_krw === null || row.avg_price_krw === undefined ? null : Number(row.avg_price_krw),
    min_price_krw: row.min_price_krw === null || row.min_price_krw === undefined ? null : Number(row.min_price_krw),
    max_price_krw: row.max_price_krw === null || row.max_price_krw === undefined ? null : Number(row.max_price_krw),
  };
}

export async function stateDoc(env) {
  const row = await env.DB.prepare(
    'SELECT revision, base_rev, generated_at, checksum, counts_json FROM link_state WHERE id = 1').first();
  if (!row) throw new HttpError(503, '링크 상태가 아직 만들어지지 않았습니다(link_state 없음)');
  return {
    schema: SCHEMA,
    revision: Number(row.revision),
    base_rev: Number(row.base_rev || 0),
    generated_at: row.generated_at,
    counts: row.counts_json ? JSON.parse(row.counts_json) : {},
    etag: row.checksum,
  };
}

/* ------------------------------------------------------------------ 증분 조회(Phase 2)
 * link_change(rev, kind, id) 가 "몇 번째 개정에서 어떤 행이 바뀌었나"의 유일한 근거다.
 * chat 이 기준선(base_rev)보다 앞선 소비자는 이력이 없으므로 전체(full)로 응답한다.
 */
async function byIds(db, sqlHead, ids, chunkSize = 90) {
  const out = [];
  for (let i = 0; i < ids.length; i += chunkSize) {
    const part = ids.slice(i, i + chunkSize);
    const ph = part.map(() => '?').join(',');
    const res = await db.prepare(`${sqlHead} IN (${ph})`).bind(...part).all();
    out.push(...(res.results || []));
  }
  return out;
}

export async function fetchProducts(db, ids) {
  return byIds(db, `SELECT product_id, canonical_name, brand, category_path, unit_label, unit_qty,
                           unit_base, unit_json, visibility FROM products WHERE product_id`, ids);
}

export async function fetchWatches(db, ids) {
  return byIds(db, `SELECT watch_id, product_id, offer_id, target_krw, restock_only, status, notify
                      FROM watch WHERE watch_id`, ids);
}

export async function fetchObservations(db, ids) {
  return byIds(db, `SELECT offer_id, product_id, source, price_krw, unit_price_krw, in_stock, observed_at
                      FROM price_observation WHERE obs_id`, ids);
}

export async function fetchCycles(db, ids) {
  return byIds(db, `SELECT product_id, product_name, buy_count, purchase_days, avg_cycle_days,
                           median_cycle_days, first_bought, last_bought, next_expected,
                           avg_price_krw, min_price_krw, max_price_krw
                      FROM rebuy_cycle WHERE product_id`, ids);
}

export async function fetchPurchases(db, ids, env) {
  const rows = await byIds(db, `SELECT p.purchase_id, p.market_code, p.ordered_at, p.paid_total_krw, p.line_count,
                                       p.status, p.source
                                  FROM purchase p WHERE p.purchase_id`, ids);
  const lines = await fetchLines(db, rows.map((r) => r.purchase_id));
  const by = {};
  lines.forEach((l) => { (by[l.purchase_id] = by[l.purchase_id] || []).push(redactPurchaseLine(l)); });
  const out = [];
  for (const r of rows) {
    const p = await redactPurchase(r, env || {});
    p.lines = by[r.purchase_id] || [];
    out.push(p);
  }
  return out;
}

export { SCHEMA, MAX_ROWS };

/**
 * purchase_id 목록의 라인을 청크로 나눠 읽는다.
 * D1 은 한 쿼리에 묶을 수 있는 파라미터 수가 작아서(500개 IN 목록 → 500 오류),
 * 90개씩 끊어 batch 로 보낸다.
 */
export async function fetchLines(db, ids, chunkSize = 90) {
  const out = [];
  for (let i = 0; i < ids.length; i += chunkSize) {
    const part = ids.slice(i, i + chunkSize);
    const ph = part.map(() => '?').join(',');
    const res = await db.prepare(
      `SELECT line_id, purchase_id, product_id, product_raw, option_name, qty, paid_krw,
              unit_price_krw, unit_json, item_status
         FROM purchase_line WHERE purchase_id IN (${ph}) ORDER BY purchase_id, line_id`)
      .bind(...part).all();
    out.push(...(res.results || []));
  }
  return out;
}
