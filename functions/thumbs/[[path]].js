// functions/thumbs/[[path]].js — 렛츠카트 썸네일 캐시 서빙 (R2 letscart-media / thumbs/ 경로)
//   GET  /thumbs/t/<32hex>.webp  → 사진 (공개)
//   GET  /thumbs/has?h=aaa,bbb   → 존재 여부 일괄 확인(최대 300개, 공개)
//   PUT  /thumbs/t/<32hex>.webp  → 사진 업로드 (공유 썸네일 캐시) — 잠금
//
// 업로드 잠금 (2026-11-30, Phase 0):
//   자격 증명이 없으면 403. 두 가지 중 하나면 통과한다.
//     1) Cloudflare Access JWT (Cf-Access-Jwt-Assertion) — /my 와 같은 신원 검증
//     2) 공유 키 헤더 `X-Thumb-Key` — 서버 비밀값(env.THUMBS_PUT_KEY 또는 D1 app_setting)과 일치
//   비밀값이 하나도 설정되지 않았으면 업로드는 닫힌 상태(403 lock_unconfigured)로 둔다.
//   하루 업로드 상한(D1 app_setting `thumbs_put_daily_cap`, 기본 200) 을 넘으면 429.
import { requireAccess } from '../_lib/access.js';

const KEY = /^[0-9a-f]{32}\.webp$/;
const MAX_SIZE = 60 * 1024;
const DEFAULT_DAILY_CAP = 200;
const CORS = {
  'Access-Control-Allow-Origin': '*',
  'Access-Control-Allow-Methods': 'GET,HEAD,PUT,OPTIONS',
  'Access-Control-Allow-Headers': 'Content-Type, X-Thumb-Key',
};

function json(obj, status, extraHeaders, noStore) {
  return new Response(JSON.stringify(obj), {
    status: status || 200,
    headers: {
      'Content-Type': 'application/json',
      // PUT 응답은 절대 캐시하지 않는다 — 같은 URL 의 GET(이미지) 응답을 오염시키지 않도록
      'Cache-Control': noStore || (status && status >= 400) ? 'no-store' : 'public, max-age=300',
      ...CORS,
      ...(extraHeaders || {}),
    },
  });
}

/** PUT 경로 전용 — 항상 no-store */
function putJson(obj, status, extraHeaders) {
  return json(obj, status, extraHeaders, true);
}

/** 길이가 같은 두 문자열을 시간 차이 없이 비교한다. */
function sameSecret(a, b) {
  if (typeof a !== 'string' || typeof b !== 'string' || !a || !b) return false;
  if (a.length !== b.length) return false;
  let diff = 0;
  for (let i = 0; i < a.length; i++) diff |= a.charCodeAt(i) ^ b.charCodeAt(i);
  return diff === 0;
}

async function setting(db, name) {
  if (!db) return null;
  try {
    const row = await db.prepare('SELECT value FROM app_setting WHERE key = ?').bind(name).first();
    return row && row.value != null ? String(row.value) : null;
  } catch (e) {
    return null; // app_setting 이 아직 없으면 설정 없음으로 본다
  }
}

/** 업로드 자격 확인. 통과하면 { ok:true, via } 아니면 { ok:false, status, why }. */
async function authorisePut(context) {
  const { request, env } = context;
  const db = env.DB;

  // 1) Access JWT — /my·/api/private 와 동일한 검증(서명·aud·exp·iss)
  if (request.headers.get('Cf-Access-Jwt-Assertion')) {
    try {
      const id = await requireAccess(request, env);
      return { ok: true, via: 'access-jwt', email: id.email };
    } catch (e) {
      // 서명이 틀린 JWT 로 통과시키지 않는다 — 아래 공유 키로만 다시 본다
    }
  }

  // 2) 공유 키 — 서버에 설정된 값과 일치해야 한다
  const expected = (env.THUMBS_PUT_KEY || '').trim() || (await setting(db, 'thumbs_put_key')) || '';
  if (!expected) return { ok: false, status: 403, why: 'lock_unconfigured' };
  const given = (request.headers.get('X-Thumb-Key') || '').trim();
  if (given && given.length <= 200 && sameSecret(given, expected.trim())) return { ok: true, via: 'thumb-key' };
  return { ok: false, status: 403, why: 'need_credential' };
}

/** 하루 업로드 상한 확인 + 카운트. DB 가 없으면 상한 없이 통과(자격은 이미 확인됨). */
async function takeDailySlot(env) {
  const db = env.DB;
  if (!db) return { ok: true, counted: false };
  const day = new Date(Date.now() + 9 * 3600 * 1000).toISOString().slice(0, 10); // KST 기준 하루
  const cap = Number(await setting(db, 'thumbs_put_daily_cap')) || DEFAULT_DAILY_CAP;
  try {
    const row = await db.prepare('SELECT n FROM thumb_upload_day WHERE day = ?').bind(day).first();
    const used = row ? Number(row.n) || 0 : 0;
    if (used >= cap) return { ok: false, used, cap };
    await db.prepare('INSERT INTO thumb_upload_day (day, n) VALUES (?, 1) ON CONFLICT(day) DO UPDATE SET n = n + 1')
      .bind(day).run();
    return { ok: true, used: used + 1, cap, counted: true };
  } catch (e) {
    return { ok: true, counted: false, error: 'counter_unavailable' };
  }
}

export async function onRequest(context) {
  const { request, env, params } = context;
  if (request.method === 'OPTIONS') return new Response(null, { headers: { ...CORS, 'Access-Control-Max-Age': '86400' } });

  const seg = params.path;
  const path = Array.isArray(seg) ? seg.join('/') : (seg || '');
  if (!path || path.includes('..')) return new Response('Not found', { status: 404, headers: CORS });

  const bucket = env.MEDIA_BUCKET || env.THUMBS_BUCKET;
  const url = new URL(request.url);

  // 존재 여부 일괄 확인 — 프론트가 사진 없는 품목만 골라 묻는다
  if (path === 'has') {
    const hs = [...new Set((url.searchParams.get('h') || '').split(',').filter((h) => KEY.test(h + '.webp')))].slice(0, 300);
    if (!bucket) {
      return json({ have: [] });
    }
    // 해시마다 head(최대 300개, 없으면 레거시 키까지 600개)를 날리면 이 경로 하나가
    // CPU p99와 R2 Class B를 지배한다. 버킷 목록(1,000개/페이지)으로 한 번에 대조한다.
    const want = new Set(hs);
    const have = new Set();
    let cursor;
    do {
      const listed = await bucket.list({ limit: 1000, cursor });
      for (const o of listed.objects) {
        const h = o.key.startsWith('thumbs/') ? o.key.slice(7, -5) : o.key.slice(0, -5);
        if (want.has(h)) have.add(h);
      }
      cursor = listed.truncated ? listed.cursor : undefined;
    } while (cursor && have.size < want.size);
    return json({ have: hs.filter((h) => have.has(h)) });
  }

  // 사진 한 장
  const m = path.match(/^t\/([0-9a-f]{32})\.webp$/);
  if (!m) return new Response('Not found', { status: 404, headers: CORS });

  // PUT: 썸네일 업로드 (공유 캐시) — 자격 증명 필수
  if (request.method === 'PUT') {
    const auth = await authorisePut(context);
    if (!auth.ok) {
      return putJson({ ok: false, why: auth.why }, auth.status, { 'WWW-Authenticate': 'Cloudflare-Access' });
    }
    if (!bucket) return putJson({ ok: false, why: 'no_bucket' }, 503);
    const cType = request.headers.get('Content-Type') || '';
    if (cType !== 'image/webp') return putJson({ ok: false, why: 'type' }, 415);
    const len = +(request.headers.get('Content-Length') || 0);
    if (len > MAX_SIZE) return putJson({ ok: false, why: 'size' }, 413);
    const b = new Uint8Array(await request.arrayBuffer());
    if (b.length > MAX_SIZE || b.length < 30) return putJson({ ok: false, why: 'size' }, 413);
    const tag = (s) => String.fromCharCode(...b.slice(s, s + 4));
    if (tag(0) !== 'RIFF' || tag(8) !== 'WEBP') return putJson({ ok: false, why: 'notwebp' }, 415);
    const key = 'thumbs/' + m[1] + '.webp';
    if ((await bucket.head(key)) || (await bucket.head(m[1] + '.webp'))) {
      return putJson({ ok: true, exists: true, via: auth.via });
    }
    const slot = await takeDailySlot(env);
    if (!slot.ok) return putJson({ ok: false, why: 'daily_cap', used: slot.used, cap: slot.cap }, 429);
    await bucket.put(key, b, { httpMetadata: { contentType: 'image/webp' } });
    return putJson({ ok: true, via: auth.via }, 201);
  }

  if (request.method !== 'GET' && request.method !== 'HEAD') {
    return new Response('Method not allowed', { status: 405, headers: CORS });
  }

  if (!bucket) {
    return new Response('Not found', { status: 404, headers: CORS });
  }

  const cache = caches.default;
  const hit = await cache.match(request);
  if (hit) return hit;

  let obj = await bucket.get('thumbs/' + m[1] + '.webp');
  if (!obj) obj = await bucket.get(m[1] + '.webp');
  if (!obj) return new Response('Not found', { status: 404, headers: { ...CORS, 'Cache-Control': 'public, max-age=600' } });

  const headers = new Headers(CORS);
  obj.writeHttpMetadata(headers);
  headers.set('Content-Type', 'image/webp');
  headers.set('Cache-Control', 'public, max-age=31536000, immutable');
  headers.set('X-Content-Type-Options', 'nosniff');
  if (obj.httpEtag) headers.set('ETag', obj.httpEtag);

  const res = new Response(obj.body, { headers });
  context.waitUntil(cache.put(request, res.clone()));
  return res;
}
