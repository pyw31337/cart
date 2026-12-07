// /api/private/hotdeal — 핫딜 찜·알림 (Cloudflare Access 필수)
//
// GET  → 내 찜(deal_id 목록) · 활성 알림
// POST → {kind:'like'|'unlike', dealId}
//        {kind:'alarm', alarm:{kind:'price'|'keyword', dealId, title, target, url}}
//        {kind:'alarm-remove', dealId, alarmKind}
//
// 저장 위치는 렛츠카트 D1(letscart) 이다. lets-account 는 로그인과 사용자 신원만 맡고,
// 이 표들은 Access 뒤 단일 사용자(user_id='owner' 또는 Access 이메일) 기준으로 쓴다.
// (lets-account reactions 는 app 허용목록이 music·art 뿐이라 cart 를 얹지 않았다 — ROADMAP §4)
import { requireAccess } from '../../_lib/access.js';
import { json, fail, HttpError } from '../../_lib/http.js';

const nowIso = () => new Date(Date.now() + 9 * 3600 * 1000).toISOString().replace('Z', '+09:00');

async function whoami(request, env) {
  try {
    const id = await requireAccess(request, env);
    return (id && (id.email || id.sub)) || 'owner';
  } catch (e) {
    return 'owner';
  }
}

export async function onRequestGet({ request, env }) {
  try {
    const uid = await whoami(request, env);
    const likes = await env.DB.prepare('SELECT deal_id, created_at FROM hotdeal_like WHERE user_id=? ORDER BY created_at DESC LIMIT 500')
      .bind(uid).all();
    const alarms = await env.DB.prepare('SELECT alarm_id, kind, deal_id, title, target, url, active, created_at, last_fired_at FROM hotdeal_alarm WHERE user_id=? AND active=1 ORDER BY created_at DESC LIMIT 200')
      .bind(uid).all();
    return json({
      ok: true,
      likes: (likes.results || []).map((r) => r.deal_id),
      alarms: (alarms.results || []).map((r) => ({
        id: r.alarm_id, kind: r.kind, dealId: r.deal_id, title: r.title,
        target: r.target, url: r.url, createdAt: r.created_at, lastFiredAt: r.last_fired_at,
      })),
    });
  } catch (e) {
    return fail(e);
  }
}

export async function onRequestPost({ request, env }) {
  try {
    const uid = await whoami(request, env);
    let b = {};
    try { b = await request.json(); } catch (e) { b = {}; }
    const kind = String(b.kind || '').slice(0, 20);
    const dealId = String(b.dealId || '').slice(0, 80);
    if (!dealId) throw new HttpError(400, 'bad_deal', '딜을 찾을 수 없습니다.');

    if (kind === 'like' || kind === 'unlike') {
      if (kind === 'like') {
        await env.DB.prepare('INSERT OR IGNORE INTO hotdeal_like (user_id, deal_id, created_at) VALUES (?,?,?)')
          .bind(uid, dealId, nowIso()).run();
      } else {
        await env.DB.prepare('DELETE FROM hotdeal_like WHERE user_id=? AND deal_id=?').bind(uid, dealId).run();
      }
      return json({ ok: true, dealId, liked: kind === 'like' });
    }

    if (kind === 'alarm') {
      const a = b.alarm || {};
      const akind = a.kind === 'keyword' ? 'keyword' : 'price';
      const target = a.target == null ? null : Math.max(0, Math.min(100000000, Number(a.target) || 0));
      const alarmId = 'ha_' + (Date.now().toString(36)) + Math.random().toString(36).slice(2, 6);
      await env.DB.prepare(
        'INSERT INTO hotdeal_alarm (alarm_id, user_id, kind, deal_id, title, target, url, active, created_at) VALUES (?,?,?,?,?,?,?,1,?)'
      ).bind(alarmId, uid, akind, dealId, String(a.title || '').slice(0, 200), target, String(a.url || '').slice(0, 500), nowIso()).run();
      return json({ ok: true, alarmId, kind: akind, target });
    }

    if (kind === 'alarm-remove') {
      const akind = b.alarmKind === 'keyword' ? 'keyword' : 'price';
      await env.DB.prepare('UPDATE hotdeal_alarm SET active=0 WHERE user_id=? AND deal_id=? AND kind=?')
        .bind(uid, dealId, akind).run();
      return json({ ok: true, removed: { dealId, kind: akind } });
    }

    throw new HttpError(400, 'bad_kind', '알 수 없는 요청입니다.');
  } catch (e) {
    return fail(e);
  }
}
