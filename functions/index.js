// functions/index.js — / 는 정본(GitHub Pages)으로 보낸다. (2026-12-11 통합)
// 이 Pages 프로젝트는 데이터·API 서버이고, 화면은 https://pyw31337.github.io/cart/ 한 곳에만 있다.
export async function onRequest() {
  return new Response(null, {
    status: 302,
    headers: {
      Location: 'https://pyw31337.github.io/cart/',
      'Cache-Control': 'no-store',
      'X-Content-Type-Options': 'nosniff',
    },
  });
}
