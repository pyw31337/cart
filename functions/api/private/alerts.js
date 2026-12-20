// /api/private/alerts — 알림 이력·오늘 다이제스트 (Cloudflare Access 필수)
//
// GET ?days=14&kind=price|restock|surge|cycle|rival&pending=1
//   alert_event 는 판정 스크립트(scripts/eval_alerts.mjs)가 쓰고, 화면·피클 다이제스트가 읽는다.
//   sent_at 이 비어 있는 행 = 아직 채널로 나가지 않은 알림.
import { requireAccess } from '../../_lib/access.js';
import { json, fail } from '../../_lib/http.js';
import { kstDate } from '../../_lib/watch-core.mjs';

export async function onRequestGet(context) {
  const { request, env } = context;
  try {
    await requireAccess(request, env);
    const db = env.DB;
    if (!db) return fail(new Error('D1 binding missing'));
    const u = new URL(request.url);
    const days = Math.max(1, Math.min(90, Number(u.searchParams.get('days')) || 14));
    const kind = u.searchParams.get('kind');
    const pending = u.searchParams.get('pending') === '1';
    const where = [`a.created_at >= datetime('now','+9 hours','-${days} days')`];
    const binds = [];
    if (kind && ['price', 'restock', 'surge', 'cycle', 'rival'].includes(kind)) { where.push('a.kind = ?'); binds.push(kind); }
    if (pending) where.push('a.sent_at IS NULL');

    const stmt = db.prepare(
      `SELECT a.alert_id, a.watch_id, a.kind, a.payload_json, a.dedupe_key, a.created_at, a.sent_at, a.channel,
              p.canonical_name, p.unit_label, w.offer_id, w.target_krw, w.status, o.market_code, o.url
         FROM alert_event a
         LEFT JOIN watch w ON w.watch_id = a.watch_id
         LEFT JOIN products p ON p.product_id = w.product_id
         LEFT JOIN offer o ON o.offer_id = w.offer_id
        WHERE ${where.join(' AND ')}
        ORDER BY a.created_at DESC LIMIT 200`);
    const r = binds.length ? await stmt.bind(...binds).all() : await stmt.all();
    const rows = (r.results || []).map((a) => {
      let payload = {};
      try { payload = a.payload_json ? JSON.parse(a.payload_json) : {}; } catch (e) { payload = {}; }
      return {
        alertId: a.alert_id, watchId: a.watch_id, kind: a.kind,
        label: a.canonical_name || payload.label || a.watch_id,
        unit: a.unit_label || null,
        market: a.market_code || null, url: a.url || null,
        price: payload.price === undefined ? null : payload.price,
        target: payload.target === undefined ? (a.target_krw === null ? null : Number(a.target_krw)) : payload.target,
        pct: payload.pct === undefined ? null : payload.pct,
        reason: payload.reason || null,
        createdAt: a.created_at, sentAt: a.sent_at || null, channel: a.channel || null,
        dedupeKey: a.dedupe_key || null,
        watchStatus: a.status || null,
      };
    });

    const today = kstDate();
    const todays = rows.filter((x) => String(x.createdAt).slice(0, 10) === today);
    return json({
      ok: true, today, days, count: rows.length,
      pending: rows.filter((x) => !x.sentAt).length,
      byKind: rows.reduce((m, x) => { m[x.kind] = (m[x.kind] || 0) + 1; return m; }, {}),
      todayCount: todays.length,
      alerts: rows,
    });
  } catch (e) {
    return fail(e);
  }
}
