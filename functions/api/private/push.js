// /api/private/push — 렛츠카트 PWA 웹 푸시 구독 등록·해제 (본인만: 통합 로그인 또는 Cloudflare Access)
// 정본 화면(/cart/me/)은 /tracker/api/me/push 로 부른다.
//
// GET    → { enabled, publicKey, count, devices:[{device, host, created_at, last_sent_at}] }
// POST   → { subscription:{endpoint, keys:{p256dh, auth}}, device }
// DELETE → { endpoint } 또는 { all:true }
//
// 원칙
//   · 구독은 본인 확인(requireUser) 뒤에서만 등록된다.
//   · VAPID **공개키**만 브라우저에 준다. 개인키는 D1 app_setting.vapid_private_key 또는
//     Pages 환경변수에 있고 이 함수는 읽지 않는다(발송은 scripts/send_push.mjs).
//   · endpoint 전체 URL 은 저장만 하고 화면에는 host 만 보여 준다.
import { requireUser } from '../../_lib/auth.js';
import { json, fail } from '../../_lib/http.js';

async function ensureTable(db) {
  await db.prepare(`CREATE TABLE IF NOT EXISTS push_subscription (
    endpoint     TEXT PRIMARY KEY,
    p256dh       TEXT NOT NULL,
    auth         TEXT NOT NULL,
    device       TEXT,
    user_agent   TEXT,
    created_at   TEXT NOT NULL,
    last_sent_at TEXT,
    fail_count   INTEGER NOT NULL DEFAULT 0
  )`).run();
}

async function publicKey(env) {
  if (env.VAPID_PUBLIC_KEY) return env.VAPID_PUBLIC_KEY;
  try {
    const row = await env.DB.prepare("SELECT value FROM app_setting WHERE key = 'vapid_public_key'").first();
    return (row && row.value) || null;
  } catch (e) { return null; }
}

const hostOf = (endpoint) => { try { return new URL(endpoint).host; } catch (e) { return ''; } };

function validSubscription(s) {
  const endpoint = String((s && s.endpoint) || '');
  const p256dh = String((s && s.keys && s.keys.p256dh) || '');
  const auth = String((s && s.keys && s.keys.auth) || '');
  if (!/^https:\/\//.test(endpoint) || endpoint.length > 900) return null;
  if (!p256dh || p256dh.length > 200) return null;
  if (!auth || auth.length > 120) return null;
  return { endpoint, p256dh, auth };
}

export async function onRequestGet(context) {
  const { request, env } = context;
  try {
    await requireUser(request, env);
    const db = env.DB;
    if (!db) return fail(new Error('D1 binding missing'));
    await ensureTable(db);
    const key = await publicKey(env);
    const r = await db.prepare(
      'SELECT endpoint, device, created_at, last_sent_at, fail_count FROM push_subscription ORDER BY created_at DESC LIMIT 20').all();
    return json({
      ok: true,
      enabled: !!key,
      publicKey: key,
      count: (r.results || []).length,
      devices: (r.results || []).map((x) => ({
        device: x.device || '기기', host: hostOf(x.endpoint),
        createdAt: x.created_at, lastSentAt: x.last_sent_at || null, failCount: x.fail_count || 0,
      })),
    });
  } catch (e) {
    return fail(e);
  }
}

export async function onRequestPost(context) {
  const { request, env } = context;
  try {
    await requireUser(request, env);
    const db = env.DB;
    await ensureTable(db);
    const key = await publicKey(env);
    if (!key) return json({ ok: false, code: 'push_unconfigured', message: 'VAPID 공개키가 설정되지 않았습니다' }, { status: 503 });
    let body = {};
    try { body = await request.json(); } catch (e) { body = {}; }
    const sub = validSubscription(body.subscription);
    if (!sub) return json({ ok: false, code: 'bad_subscription', message: '구독 정보가 올바르지 않습니다' }, { status: 400 });
    const now = new Date(Date.now() + 9 * 3600 * 1000).toISOString().replace('Z', '+09:00');
    await db.prepare(
      `INSERT INTO push_subscription (endpoint, p256dh, auth, device, user_agent, created_at)
       VALUES (?, ?, ?, ?, ?, ?)
       ON CONFLICT(endpoint) DO UPDATE SET p256dh = excluded.p256dh, auth = excluded.auth,
         device = excluded.device, user_agent = excluded.user_agent`)
      .bind(sub.endpoint, sub.p256dh, sub.auth,
        String(body.device || '').slice(0, 40) || '기기',
        String(request.headers.get('User-Agent') || '').slice(0, 200), now).run();
    const cnt = await db.prepare('SELECT COUNT(*) AS n FROM push_subscription').first();
    return json({ ok: true, count: Number((cnt && cnt.n) || 0), host: hostOf(sub.endpoint) });
  } catch (e) {
    return fail(e);
  }
}

export async function onRequestDelete(context) {
  const { request, env } = context;
  try {
    await requireUser(request, env);
    const db = env.DB;
    await ensureTable(db);
    let body = {};
    try { body = await request.json(); } catch (e) { body = {}; }
    if (body.all) {
      await db.prepare('DELETE FROM push_subscription').run();
      return json({ ok: true, count: 0 });
    }
    const endpoint = String(body.endpoint || '');
    if (!endpoint) return json({ ok: false, code: 'bad_request', message: 'endpoint 또는 all 이 필요합니다' }, { status: 400 });
    await db.prepare('DELETE FROM push_subscription WHERE endpoint = ?').bind(endpoint).run();
    const cnt = await db.prepare('SELECT COUNT(*) AS n FROM push_subscription').first();
    return json({ ok: true, count: Number((cnt && cnt.n) || 0) });
  } catch (e) {
    return fail(e);
  }
}
