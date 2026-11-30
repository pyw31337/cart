/* 렛츠카트 service worker — 웹 푸시 수신 + 알림 클릭 (2026-11-30 Phase 2)
 *
 * 개인 데이터는 캐시하지 않는다. 이 파일은 공개이고, /my(Access 뒤)에서만 등록된다.
 * 알림 본문은 발송 스크립트가 넣은 JSON(payload)이고 화면에는 제목·본문·링크만 쓴다.
 */
self.addEventListener('install', (e) => { self.skipWaiting(); });
self.addEventListener('activate', (e) => { e.waitUntil(self.clients.claim()); });

self.addEventListener('push', (event) => {
  let data = {};
  try { data = event.data ? event.data.json() : {}; } catch (e) { data = { body: event.data ? event.data.text() : '' }; }
  const title = data.title || '렛츠카트 추적 알림';
  const options = {
    body: data.body || '',
    icon: '/assets/logos/icon-192.png',
    badge: '/assets/logos/icon-192.png',
    tag: data.tag || 'letscart-alert',
    renotify: false,
    data: { url: data.url || '/my#watch', ...(data.data || {}) },
  };
  event.waitUntil(self.registration.showNotification(title, options));
});

self.addEventListener('notificationclick', (event) => {
  event.notification.close();
  const target = (event.notification.data && event.notification.data.url) || '/my#watch';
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
