// functions/index.js — Pages 루트 `/` = 개인 허브 (Cloudflare Access 필수)
//
// Access 앱이 `/` 를 덮고, 이 함수도 JWT 를 한 번 더 검증한다(defense in depth).
// 정적 파일은 같은 배포의 /hub/index.html 을 그대로 내보내므로 HTML 사본이 하나뿐이다.
import { requireAccess } from './_lib/access.js';
import { html, fail } from './_lib/http.js';

export async function onRequestGet(context) {
  const { request, env, next } = context;
  if (!env.ASSETS) {
    // ASSETS 바인딩이 없는 로컬 도구 환경에서도 화면이 보이도록 정적 자산으로 폴백한다.
    const res = await next();
    return res;
  }
  try {
    await requireAccess(request, env);
  } catch (e) {
    return fail(e);
  }
  const url = new URL('/hub/index.html', request.url);
  const asset = await env.ASSETS.fetch(url);
  if (!asset.ok) return html('<!doctype html><meta charset="utf-8"><p>허브 파일을 찾지 못했습니다.</p>', 500);
  const out = new Response(asset.body, asset);
  out.headers.set('Content-Type', 'text/html; charset=utf-8');
  out.headers.set('Cache-Control', 'no-store');
  out.headers.set('X-LetsCart-Hub', '1');
  return out;
}
