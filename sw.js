/* 렛츠카트 service worker — Phase 4 (2026-11-30)
 *   ① 앱 셸 오프라인 캐시(허브 화면이 네트워크 없이 뜬다)
 *   ② 개인 API 최근 응답 7일 캐시(읽기 GET 만 · 기기 안에서만)
 *   ③ 웹 푸시 수신·알림 클릭(Phase 2 그대로)
 *
 * 경계: 이 파일은 공개지만 캐시는 이 기기의 브라우저에만 남는다. 쓰기(POST/PATCH/DELETE)는
 * 절대 캐시하지 않고, 7일이 지난 개인 응답은 버린 뒤 네트워크 오류를 그대로 돌려준다.
 */
const VERSION = 'lc-v4-1';
const SHELL = `${VERSION}-shell`;
const RUNTIME = `${VERSION}-rt`;
const API = `${VERSION}-api`;
const SHELL_FILES = [
  '/', '/hub/hub.css', '/hub/hub.js', '/hub/watch.js', '/hub/receipt.js',
  '/assets/lc.css', '/assets/lc.js', '/assets/rivals.js', '/assets/thumbs.js',
  '/assets/engine/core.js', '/assets/engine/insights.js', '/assets/engine/action.js',
  '/manifest.webmanifest', '/assets/pwa/icon-192.png', '/assets/pwa/icon-512.png',
];
const API_MAX_AGE = 7 * 24 * 3600 * 1000;
const CACHE_CONTROL = { 'X-LC-Offline': '1' };

self.addEventListener('install', (e) => {
  e.waitUntil((async () => {
    const c = await caches.open(SHELL);
    // 개별 실패가 설치를 막지 않는다(Access 로그인 전 일부 경로 302).
    await Promise.all(SHELL_FILES.map((u) => c.add(new Request(u, { credentials: 'include' })).catch(() => {})));
    await self.skipWaiting();
  })());
});

self.addEventListener('activate', (e) => {
  e.waitUntil((async () => {
    const keys = await caches.keys();
    await Promise.all(keys.filter((k) => !k.startsWith(VERSION)).map((k) => caches.delete(k)));
    await self.clients.claim();
  })());
});

function isApi(url) { return url.pathname.startsWith('/api/private/'); }
function isStatic(url) {
  return /\.(css|js|mjs|webp|png|jpg|svg|woff2?)$/.test(url.pathname) ||
    url.pathname.startsWith('/assets/') || url.pathname.startsWith('/hub/');
}

self.addEventListener('fetch', (event) => {
  const req = event.request;
  if (req.method !== 'GET') return;
  const url = new URL(req.url);
  if (url.origin !== location.origin) return;

  // 개인 API — 네트워크 우선, 실패하면 7일 안의 마지막 응답
  if (isApi(url)) {
    event.respondWith((async () => {
      try {
        const res = await fetch(req);
        if (res.ok) {
          const copy = res.clone();
          const body = await copy.arrayBuffer();
          const headers = new Headers(copy.headers);
          headers.set('x-lc-cached-at', String(Date.now()));
          const c = await caches.open(API);
          await c.put(new Request(url.toString()), new Response(body, { status: copy.status, headers }));
        }
        return res;
      } catch (err) {
        const c = await caches.open(API);
        const hit = await c.match(new Request(url.toString()));
        if (!hit) throw err;
        const at = Number(hit.headers.get('x-lc-cached-at') || 0);
        if (!at || Date.now() - at > API_MAX_AGE) { await c.delete(new Request(url.toString())); throw err; }
        const headers = new Headers(hit.headers);
        headers.set('X-LC-Offline', '1');
        headers.set('X-LC-Cached-At', new Date(at).toISOString());
        return new Response(await hit.arrayBuffer(), { status: 200, headers });
      }
    })());
    return;
  }

  // 화면 이동 — 네트워크 우선, 끊기면 셸(마지막으로 본 허브 HTML)
  if (req.mode === 'navigate') {
    event.respondWith((async () => {
      try {
        const res = await fetch(req);
        if (res.ok && (new URL(req.url).pathname === '/')) {
          const c = await caches.open(SHELL);
          c.put('/', res.clone());
        }
        return res;
      } catch (err) {
        const c = await caches.open(SHELL);
        const hit = (await c.match('/')) || (await c.match(req));
        if (hit) return hit;
        throw err;
      }
    })());
    return;
  }

  // 정적 자산 — 캐시 우선 + 뒤에서 갱신. 네트워크가 없으면 설치 때 프리캐시한 셸에서 찾는다
  // (?v= 쿼리가 붙은 요청도 /hub/hub.js 같은 셸 파일과 같은 내용이라 쿼리를 떼고 한 번 더 찾는다).
  if (isStatic(url)) {
    event.respondWith((async () => {
      const c = await caches.open(RUNTIME);
      const hit = await c.match(req);
      if (hit) {
        fetch(req).then((res) => { if (res.ok) c.put(req, res.clone()); }).catch(() => {});
        return hit;
      }
      try {
        const res = await fetch(req);
        if (res.ok) c.put(req, res.clone());
        return res;
      } catch (err) {
        const shell = await caches.open(SHELL);
        const bare = await shell.match(url.origin + url.pathname);
        const exact = await shell.match(req);
        const fallback = bare || exact;
        if (fallback) return fallback;
        throw err;
      }
    })());
  }
});

/* ------------------------------------------------------------------ 푸시 */
self.addEventListener('push', (event) => {
  let data = {};
  try { data = event.data ? event.data.json() : {}; } catch (e) { data = { body: event.data ? event.data.text() : '' }; }
  const title = data.title || '렛츠카트 추적 알림';
  const options = {
    body: data.body || '',
    icon: '/assets/pwa/icon-192.png',
    badge: '/assets/pwa/icon-192.png',
    tag: data.tag || 'letscart-alert',
    renotify: false,
    data: { url: data.url || '/#watch', ...(data.data || {}) },
  };
  event.waitUntil(self.registration.showNotification(title, options));
});

self.addEventListener('notificationclick', (event) => {
  event.notification.close();
  const target = (event.notification.data && event.notification.data.url) || '/#watch';
  const abs = new URL(target, self.location.origin).toString();
  event.waitUntil((async () => {
    const all = await self.clients.matchAll({ type: 'window', includeUncontrolled: true });
    for (const c of all) {
      if (c.url.startsWith(self.location.origin)) {
        await c.focus();
        if ('navigate' in c) { try { await c.navigate(abs); } catch (e) { /* ignore */ } }
        return;
      }
    }
    await self.clients.openWindow(abs);
  })());
});
