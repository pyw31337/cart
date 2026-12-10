// functions/_middleware.js — 2026-12-11 통합 이후
//
// 렛츠카트의 화면은 한 곳(GitHub Pages 정본)에만 있다.
//   정본  https://pyw31337.github.io/cart/   — 홈 · 카탈로그 · 핫딜 · 중고시세 · 내 것
//   이 곳 letscart.pages.dev 는 데이터·수집·API 서버다. 화면 요청은 정본으로 302 한다.
//
// 남겨 두는 경로
//   /data/*  /media/*  /thumbs/*  /local/*  /tracker/*   — 공개 자산·도구 (Access Bypass 목록)
//   /api/link/*   — 라임리 연동(서비스 토큰 + 자체 Bearer 검증)
//   /api/private/* — 기존 허브·스크립트 호출 (Cloudflare Access JWT 검증)
//   /tracker/api/me/* — 통합 사이트가 쓰는 개인 조회 (lets-account 토큰을 서버가 검증)
import { requireAccess } from './_lib/access.js';
import { json, fail, html } from './_lib/http.js';

const SITE = 'https://pyw31337.github.io/cart/';

const SEC_HEADERS = {
  'X-Content-Type-Options': 'nosniff',
  'Referrer-Policy': 'no-referrer',
};

/** 화면 경로 → 정본 주소. 데이터·도구 경로는 null(그대로 응답). */
function canonicalFor(p) {
  if (p === '/' || p === '/index.html') return SITE;
  if (/^\/(hub|my|me)(\/|$)/.test(p)) return SITE + 'me/';
  if (/^\/catalog(\/|$)/.test(p)) return SITE + 'catalog/';
  if (/^\/used(\/|$)/.test(p)) return SITE + 'used/';
  if (/^\/hotdeal(\/|$)/.test(p)) return SITE + 'hotdeal/' + p.replace(/^\/hotdeal\/?/, '');
  if (p === '/taste.html') return SITE + 'taste.html';
  if (p === '/manifest.webmanifest' || p === '/favicon.ico') return null;
  // 남은 .html·확장자 없는 화면 주소는 홈으로
  if (/\.html$/.test(p)) return SITE;
  return null;
}

export async function onRequest(context) {
  const { request, env, next } = context;
  const url = new URL(request.url);
  const p = url.pathname;
  const method = request.method;

  if (method === 'GET' || method === 'HEAD') {
    const target = canonicalFor(p);
    if (target) {
      const q = url.search || '';
      return new Response(null, {
        status: 302,
        headers: { Location: target + q, 'Cache-Control': 'no-store', ...SEC_HEADERS },
      });
    }
  }

  const isPrivateApi = p.startsWith('/api/private');
  const isApi = p.startsWith('/api/');
  const isLink = p.startsWith('/api/link/');

  if (isPrivateApi) {
    try {
      const identity = await requireAccess(request, env);
      const res = await next();
      const out = new Response(res.body, res);
      Object.entries(SEC_HEADERS).forEach(([k, v]) => out.headers.set(k, v));
      out.headers.set('Cache-Control', 'no-store');
      out.headers.set('X-LetsCart-Identity-Via', identity.via);
      return out;
    } catch (e) {
      const r = fail(e);
      r.headers.set('WWW-Authenticate', 'Cloudflare-Access');
      return r;
    }
  }

  const res = await next();
  const out = new Response(res.body, res);
  Object.entries(SEC_HEADERS).forEach(([k, v]) => out.headers.set(k, v));
  if (p.endsWith('.html')) out.headers.set('X-Frame-Options', 'DENY');
  if (isApi && !isLink) out.headers.set('Cache-Control', 'no-store');
  return out;
}

export { json, html };
