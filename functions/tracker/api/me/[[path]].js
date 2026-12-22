// /tracker/api/me/* — 통합 사이트(pyw31337.github.io/cart)가 개인 데이터를 읽는 공개 경로.
//
// 왜 /tracker/ 아래인가: Cloudflare Access 앱이 letscart.pages.dev 의 거의 모든 경로를 잠그고
// /data · /media · /thumbs · /local · /tracker 만 Bypass 한다. 화면(정본)은 GitHub Pages 에 있고
// 여기는 데이터만 주는 곳이라, Access 로그인 화면 대신 lets-account 토큰으로 서버가 신원을 확인한다.
//
// GET /tracker/api/me/summary · watch · rebuy · orders · ledger  → functions/api/private/* 의 같은 조회를 그대로 쓴다.
// POST·DELETE /tracker/api/me/push — 웹 푸시 구독 등록·해제(이것만 쓰기 허용)
// 응답에는 CORS 헤더(정본 사이트 origin)만 붙이고, 개인 데이터는 캐시하지 않는다(no-store).
import { requireUser, corsHeaders } from '../../../_lib/auth.js';
import { HttpError } from '../../../_lib/http.js';
import { onRequestGet as summary } from '../../../api/private/summary.js';
import { onRequestGet as watch } from '../../../api/private/watch.js';
import { onRequestGet as rebuy } from '../../../api/private/rebuy.js';
import { onRequestGet as orders } from '../../../api/private/orders.js';
import { onRequestGet as ledger } from '../../../api/private/ledger.js';
import { onRequestGet as spend } from '../../../api/private/spend.js';
import { onRequestGet as pushGet, onRequestPost as pushPost, onRequestDelete as pushDelete } from '../../../api/private/push.js';

const ROUTES = { summary, watch, rebuy, orders, ledger, spend, push: pushGet };
// 쓰기는 이 기기의 알림 구독 등록·해제만 연다. 나머지 개인 데이터는 읽기 전용이다.
const WRITES = { POST: { push: pushPost }, DELETE: { push: pushDelete } };

function allow(headers) {
  headers.set('Access-Control-Allow-Methods', 'GET, POST, DELETE, OPTIONS');
  return headers;
}

function preflight(request) {
  const h = allow(corsHeaders(request));
  return new Response(null, { status: 204, headers: h });
}

function withCors(request, res) {
  const out = new Response(res.body, res);
  allow(corsHeaders(request)).forEach((v, k) => out.headers.set(k, v));
  out.headers.set('Cache-Control', 'no-store');
  out.headers.set('X-Content-Type-Options', 'nosniff');
  return out;
}

function deny(request, err) {
  const status = err instanceof HttpError ? err.status : 500;
  const message = err instanceof HttpError ? err.message : '서버 오류가 발생했습니다';
  return withCors(request, new Response(JSON.stringify({ ok: false, error: message, status }), {
    status,
    headers: { 'Content-Type': 'application/json; charset=utf-8' },
  }));
}

export async function onRequest(context) {
  const { request, env, params } = context;
  if (request.method === 'OPTIONS') return preflight(request);

  const key = Array.isArray(params.path) ? params.path.filter(Boolean).join('/') : String(params.path || '');
  const name = key.split('/')[0];
  const own = (o, k) => (Object.prototype.hasOwnProperty.call(o, k) ? o[k] : null);
  if (!own(ROUTES, name)) return deny(request, new HttpError(404, '없는 개인 조회입니다'));
  const handler = own(request.method === 'GET' ? ROUTES : own(WRITES, request.method) || {}, name);
  if (!handler) return deny(request, new HttpError(405, '지원하지 않는 요청 방식입니다'));

  try {
    await requireUser(request, env);
  } catch (e) {
    return deny(request, e);
  }
  try {
    const res = await handler({ request, env, params });
    return withCors(request, res);
  } catch (e) {
    return deny(request, e);
  }
}
