// functions/_lib/auth.js — 개인 데이터 요청의 신원 확인 (2026-12-11)
//
// 통합 사이트(pyw31337.github.io/cart)는 정적 GitHub Pages 이고, 개인 데이터는 여기(pages.dev)에서만 나온다.
// 그래서 두 가지 방식의 신원을 모두 받는다.
//   ① lets-account 통합 로그인 — 브라우저가 보낸 Bearer 토큰을 lets-account 의 /auth/me 로 검증한다.
//      (토큰 원문은 여기서 저장하지 않는다. 이메일만 짧게 캐시한다.)
//   ② Cloudflare Access JWT — 기존 /api/private/* 호출(허브·스크립트)을 그대로 살려 둔다.
// 허용 계정은 env.CART_OWNER_EMAILS(쉼표 구분) 또는 아래 기본 목록뿐이다. 이 서비스의 개인 데이터는 한 사람 것이다.
import { requireAccess } from './access.js';
import { HttpError } from './http.js';

const ACCOUNT = 'https://lets-account.pages.dev';
const DEFAULT_OWNERS = 'pyw31337@gmail.com,pyw31336@gmail.com,pyw213@naver.com';
const CACHE_TTL_MS = 60 * 1000;
const _me = new Map(); // token → { email, at }

function owners(env) {
  return String((env && env.CART_OWNER_EMAILS) || DEFAULT_OWNERS)
    .split(',').map((s) => s.trim().toLowerCase()).filter(Boolean);
}

async function whoFromLetsAccount(request) {
  const auth = request.headers.get('Authorization') || '';
  const m = /^Bearer\s+(.+)$/i.exec(auth);
  if (!m) return null;
  const token = m[1].trim();
  if (!token || token.length > 200) throw new HttpError(401, '통합 로그인 토큰이 올바르지 않습니다');

  const hit = _me.get(token);
  if (hit && Date.now() - hit.at < CACHE_TTL_MS) return hit.email;

  let res;
  try {
    res = await fetch(`${ACCOUNT}/auth/me`, {
      headers: { Authorization: `Bearer ${token}`, Accept: 'application/json' },
      cf: { cacheTtl: 0 },
    });
  } catch (e) {
    throw new HttpError(503, '통합 로그인 서버에 연결하지 못했습니다');
  }
  if (res.status === 401 || res.status === 403) throw new HttpError(401, '로그인이 만료되었습니다. 다시 로그인해 주세요');
  if (!res.ok) throw new HttpError(503, `통합 로그인 확인 실패 (${res.status})`);
  const body = await res.json().catch(() => null);
  const user = (body && (body.user || (body.result && body.result.user))) || null;
  const email = String((user && user.email) || '').trim().toLowerCase();
  if (!email) throw new HttpError(401, '통합 로그인 신원을 확인하지 못했습니다');
  _me.set(token, { email, at: Date.now() });
  if (_me.size > 200) _me.clear();
  return email;
}

/** @returns {{email: string, via: 'lets-account'|'access-jwt'}} */
export async function requireUser(request, env) {
  let email = null;
  let via = 'lets-account';
  const bearer = /^Bearer\s+\S+/i.test(request.headers.get('Authorization') || '');
  if (bearer) {
    email = await whoFromLetsAccount(request);
  } else {
    const id = await requireAccess(request, env);
    email = String((id && id.email) || '').toLowerCase();
    via = 'access-jwt';
  }
  if (!email) throw new HttpError(401, '로그인이 필요합니다');
  const allow = owners(env);
  if (allow.length && allow.indexOf(email) < 0) {
    throw new HttpError(403, `이 계정에는 렛츠카트 개인 데이터가 없습니다 (${email})`);
  }
  return { email, via };
}

/** 공개 경로에서 브라우저(정본 사이트)가 부를 수 있게 하는 CORS 헤더 */
export function corsHeaders(request) {
  const origin = request.headers.get('Origin') || '';
  const allowed = [
    'https://pyw31337.github.io',
    'https://letscart.pages.dev',
    'http://localhost:8765',
  ];
  const h = new Headers({
    'Access-Control-Allow-Methods': 'GET, OPTIONS',
    'Access-Control-Allow-Headers': 'Authorization, Content-Type, Accept',
    'Access-Control-Max-Age': '600',
    Vary: 'Origin',
  });
  if (allowed.indexOf(origin) >= 0) h.set('Access-Control-Allow-Origin', origin);
  return h;
}
