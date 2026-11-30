// functions/_middleware.js — 개인 허브(`/`)·개인 API 만 Cloudflare Access 로 잠근다.
//   2026-11-30 Phase 4: 루트가 공개 카탈로그에서 개인 허브로 바뀌었다.
//     /            → 개인 허브 (Access 필수)
//     /my, /my/*   → 301 `/` (기존 링크·해시 보존, fragment 는 브라우저가 이어 붙인다)
//     /catalog     → 302 공개 카탈로그(GitHub Pages)
//     /api/private/* → Access 필수
//     /api/link/v2/* → 자체 인증(서비스 토큰) — 미들웨어가 덮지 않는다
//   공개로 남는 것: /assets · /data · /media · /thumbs · /local · /tracker · /sw.js · /manifest.webmanifest
import { requireAccess } from './_lib/access.js';
import { json, fail, html } from './_lib/http.js';

const SEC_HEADERS = {
  'X-Content-Type-Options': 'nosniff',
  'Referrer-Policy': 'no-referrer',
};

const CATALOG = 'https://pyw31337.github.io/cart/';

export async function onRequest(context) {
  const { request, env, next } = context;
  const url = new URL(request.url);
  const p = url.pathname;

  // 구 링크: /my → / (해시·쿼리는 그대로 붙는다)
  if (p === '/my' || p.startsWith('/my/')) {
    const q = url.search || '';
    return new Response(null, { status: 301, headers: { Location: '/' + q, 'Cache-Control': 'no-store' } });
  }
  // 공개 카탈로그는 GitHub Pages 가 정본이다.
  if (p === '/catalog' || p === '/catalog/' || p === '/catalog/index.html') {
    return new Response(null, { status: 302, headers: { Location: CATALOG, 'Cache-Control': 'no-store' } });
  }

  const isPrivateApi = p.startsWith('/api/private');
  const isPrivate = p === '/' || isPrivateApi;
  const isApi = p.startsWith('/api/');
  const isLink = p.startsWith('/api/link/');

  if (isPrivate) {
    try {
      const identity = await requireAccess(request, env);
      const res = await next();
      const out = new Response(res.body, res);
      Object.entries(SEC_HEADERS).forEach(([k, v]) => out.headers.set(k, v));
      out.headers.set('Cache-Control', 'no-store');
      out.headers.set('X-LetsCart-Identity-Via', identity.via);
      return out;
    } catch (e) {
      if (isApi) {
        const r = fail(e);
        r.headers.set('WWW-Authenticate', 'Cloudflare-Access');
        return r;
      }
      return html(`<!DOCTYPE html><html lang="ko"><head><meta charset="utf-8">
<meta name="viewport" content="width=device-width,initial-scale=1">
<title>렛츠카트 · 인증 필요</title>
<link rel="stylesheet" href="/assets/lc.css"></head>
<body style="background:#f5f6f1"><div class="shell" style="max-width:560px;padding:48px 16px">
<div class="hero-card"><div class="hero-kicker">Cloudflare Access</div>
<h1 style="font-size:20px;margin:0 0 8px">내 허브는 인증이 필요합니다</h1>
<p style="color:#4e5968;font-size:13.5px;margin:0 0 16px">${(e && e.message) ? String(e.message).replace(/[<>&]/g, '') : '인증이 필요합니다'}.
가계부·주문·추적 정보는 Cloudflare Access 로 보호됩니다. 허용된 계정으로 로그인해 주세요.</p>
<a class="btn btn-primary" href="/">다시 시도</a>
<a class="btn btn-ghost" href="/catalog" style="margin-left:8px">공개 카탈로그</a></div></div></body></html>`, e && e.status ? e.status : 401);
    }
  }

  const res = await next();
  const out = new Response(res.body, res);
  Object.entries(SEC_HEADERS).forEach(([k, v]) => out.headers.set(k, v));
  if (p.endsWith('.html')) out.headers.set('X-Frame-Options', 'DENY');
  if (isApi && !isLink) out.headers.set('Cache-Control', 'no-store');
  return out;
}

export { json };
