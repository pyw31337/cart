#!/usr/bin/env node
// scripts/send_alerts.mjs — 미발송 alert_event 를 웹 푸시·메일로 내보낸다 (Phase 2)
//
// 기본은 **드라이런**이다. 실제로 보내려면 --send 를 준다.
//   node scripts/send_alerts.mjs --send                 # 푸시 + 메일
//   node scripts/send_alerts.mjs --send --mail-only     # 메일만
//   node scripts/send_alerts.mjs --send --push-only     # 푸시만
//   node scripts/send_alerts.mjs --send --test          # [테스트] 제목, 1건
//
// 안전
//   · 기본 발송 대상 종류는 목표가·재입고·동종 타사(rival)다. 주기·급등락은 피클 다이제스트에만.
//     (동종 타사 평균가 이하 알림은 2026-12-20 리뉴얼에서 추가 — eval_alerts 가 10일 쿨다운으로
//      alert_event(kind='rival') 에 쌓고, 여기서 다른 알림과 같은 푸시·메일로 내보낸다.)
//   · 비밀값(VAPID 개인키·SMTP 비밀번호)은 환경변수 또는 D1 app_setting 에서만 읽고 출력하지 않는다.
//   · 만료된 구독(404/410)은 지운다. 실패는 fail_count 로 남긴다.
import { query, run, getSetting, kstNow } from './lib/d1.mjs';
import { sendPush, publicKeyFromPrivate } from './lib/webpush.mjs';
import { sendMail } from './lib/smtp.mjs';

const args = Object.fromEntries(process.argv.slice(2).map((a) => {
  const m = a.match(/^--([^=]+)(?:=(.*))?$/);
  return m ? [m[1], m[2] === undefined ? true : m[2]] : [a, true];
}));
const SEND = !!args.send && !args['dry-run'];
const PUSH_ONLY = !!args['push-only'];
const MAIL_ONLY = !!args['mail-only'];
const TEST = !!args.test;
const LIMIT = Math.max(1, Math.min(20, Number(args.limit) || 10));
const KINDS = String(args.kinds || 'price,restock,rival').split(',').map((s) => s.trim()).filter(Boolean);
const SUBJECT_ENV = process.env.BRIEFING_MAIL_TO || 'pyw213@naver.com';

const KIND_LABEL = { price: '목표가 이하', restock: '재입고', surge: '급등락', cycle: '구매 주기', rival: '동종 타사 평균가 이하' };
const KIND_SHORT = { price: '목표가', restock: '재입고', rival: '동종 타사', surge: '급등락', cycle: '구매 주기' };

function won(n) { return n === null || n === undefined ? '–' : Number(n).toLocaleString('ko-KR') + '원'; }

async function pending() {
  const ph = KINDS.map(() => '?').join(',');
  return query(
    `SELECT a.alert_id, a.watch_id, a.kind, a.payload_json, a.created_at, a.channel,
            p.canonical_name, p.unit_label, o.market_code
       FROM alert_event a
       LEFT JOIN watch w ON w.watch_id = a.watch_id
       LEFT JOIN products p ON p.product_id = w.product_id
       LEFT JOIN offer o ON o.offer_id = w.offer_id
      WHERE a.sent_at IS NULL AND a.kind IN (${ph})
      ORDER BY CASE a.kind WHEN 'restock' THEN 0 WHEN 'price' THEN 1 WHEN 'rival' THEN 2 ELSE 3 END, a.created_at ASC
      LIMIT ${LIMIT}`, KINDS).then((rows) => rows.map((r) => {
    let p = {};
    try { p = r.payload_json ? JSON.parse(r.payload_json) : {}; } catch (e) { p = {}; }
    return {
      id: r.alert_id, watchId: r.watch_id, kind: r.kind,
      label: r.canonical_name || p.label || r.watch_id,
      price: p.price === undefined ? null : p.price, target: p.target || null,
      pct: p.pct === undefined ? null : p.pct, reason: p.reason || null,
      market: r.market_code || p.market || null, url: p.url || null, unit: r.unit_label || null,
      at: r.created_at, channel: r.channel || 'pickle',
    };
  }));
}

function pushPayload(alerts) {
  if (alerts.length === 1) {
    const a = alerts[0];
    const rival = a.kind === 'rival';
    const head = a.kind === 'restock' ? '재입고' : rival ? '동종 타사 평균가 이하' : '목표가 도달';
    return {
      title: head + ' — ' + a.label,
      body: [won(a.price),
        a.target ? (rival ? '평균 ' : '목표 ') + won(a.target) : null,
        rival ? (a.reason ? String(a.reason).split(' · ')[0] : a.market) : a.market].filter(Boolean).join(' · '),
      // 동종 타사 알림은 그 상품의 실제 판매 링크로 보낸다(없으면 추적 화면).
      url: rival && /^https?:\/\//.test(String(a.url || '')) ? a.url : '/my#watch', tag: 'letscart-' + a.id,
    };
  }
  return {
    title: '렛츠카트 추적 알림 ' + alerts.length + '건',
    body: alerts.slice(0, 3).map((a) => `${KIND_SHORT[a.kind] || '목표가'} ${a.label} ${won(a.price)}`).join(' / '),
    url: '/my#watch', tag: 'letscart-digest',
  };
}

function mailParts(alerts) {
  const today = kstNow().slice(0, 10).replace(/-/g, '.');
  const subject = `${TEST ? '[테스트] ' : ''}렛츠카트 추적 알림 ${today} · ${alerts.length}건`;
  const tgtName = (a) => (a.kind === 'rival' ? '평균' : '목표');
  const text = alerts.map((a) => `[${KIND_LABEL[a.kind] || a.kind}] ${a.label} ${won(a.price)}${a.target ? ' (' + tgtName(a) + ' ' + won(a.target) + ')' : ''}${a.market ? ' · ' + a.market : ''}${a.url ? '\n  ' + a.url : ''}`).join('\n');
  const rows = alerts.map((a) => `<tr><td style="padding:8px 6px;border-bottom:1px solid #eee;font-weight:700">${escapeHtml(KIND_LABEL[a.kind] || a.kind)}</td>` +
    `<td style="padding:8px 6px;border-bottom:1px solid #eee">${a.url ? `<a href="${escapeHtml(a.url)}" style="color:#111;text-decoration:none">${escapeHtml(a.label)}</a>` : escapeHtml(a.label)}` +
    `<div style="color:#777;font-size:12px">${escapeHtml(a.reason || '')}</div></td>` +
    `<td style="padding:8px 6px;border-bottom:1px solid #eee;text-align:right;white-space:nowrap">${won(a.price)}${a.target ? `<div style="color:#777;font-size:12px">${tgtName(a)} ${won(a.target)}</div>` : ''}</td></tr>`).join('');
  const html = `<div style="font-family:-apple-system,Malgun Gothic,sans-serif;max-width:560px;margin:0 auto;color:#111">` +
    `<h2 style="font-size:18px;margin:0 0 4px">렛츠카트 추적 알림</h2>` +
    `<p style="color:#666;font-size:13px;margin:0 0 14px">${today} · ${alerts.length}건 · 매일 09시 수집 기준</p>` +
    `<table style="width:100%;border-collapse:collapse;font-size:13px">${rows}</table>` +
    `<p style="color:#888;font-size:12px;margin-top:16px">끄거나 목표가를 바꾸려면 <a href="https://letscart.pages.dev/my#watch" style="color:#3d6b00">렛츠카트 추적</a>에서.</p></div>`;
  return { subject, text, html };
}

const escapeHtml = (s) => String(s || '').replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;');

async function pushKeys() {
  let priv = process.env.VAPID_PRIVATE_KEY || '';
  if (!priv) priv = (await getSetting('vapid_private_key')) || '';
  if (!priv) return null;
  const pub = process.env.VAPID_PUBLIC_KEY || publicKeyFromPrivate(priv);
  return { privateKey: priv, publicKey: pub, subject: process.env.VAPID_SUBJECT || 'mailto:' + SUBJECT_ENV };
}

async function sendPushAll(alerts) {
  const keys = await pushKeys();
  if (!keys) { console.error('[push] 건너뜀 — VAPID 키 없음(D1 app_setting.vapid_private_key 또는 환경변수)'); return { skipped: true, reason: 'no_vapid' }; }
  const subs = await query('SELECT endpoint, p256dh, auth, device, fail_count FROM push_subscription').catch(() => []);
  if (!SEND) return { skipped: true, reason: 'dry-run', subs: subs.length };
  const payload = pushPayload(alerts);
  let ok = 0, gone = 0, failed = 0;
  for (const s of subs) {
    try {
      const r = await sendPush({ endpoint: s.endpoint, keys: { p256dh: s.p256dh, auth: s.auth } }, JSON.stringify(payload), keys);
      if (r && (r.status === 404 || r.status === 410)) {
        await run('DELETE FROM push_subscription WHERE endpoint = ?', [s.endpoint]);
        gone++;
      } else {
        await run('UPDATE push_subscription SET last_sent_at = ?, fail_count = 0 WHERE endpoint = ?', [kstNow(), s.endpoint]);
        ok++;
      }
    } catch (e) {
      const status = e && e.status;
      if (status === 404 || status === 410) {
        await run('DELETE FROM push_subscription WHERE endpoint = ?', [s.endpoint]);
        gone++;
      } else {
        await run('UPDATE push_subscription SET fail_count = fail_count + 1 WHERE endpoint = ?', [s.endpoint]);
        failed++;
      }
    }
  }
  return { subs: subs.length, ok, gone, failed, payload };
}

async function sendMailAll(alerts) {
  const user = process.env.NAVER_SMTP_USER || '';
  const pass = process.env.NAVER_SMTP_PASS || '';
  const to = SUBJECT_ENV;
  const { subject, text, html } = mailParts(alerts);
  if (!user || !pass) return { skipped: true, reason: 'NAVER_SMTP_USER/NAVER_SMTP_PASS 없음', subject, to };
  if (!SEND) return { skipped: true, reason: 'dry-run', subject, to };
  const r = await sendMail({
    host: process.env.SMTP_HOST || 'smtp.naver.com',
    port: Number(process.env.SMTP_PORT || 587),
    user, pass, to, from: user, fromName: '렛츠카트',
    subject, text, html, dryRun: false,
  });
  return { ok: r.ok, to, subject, messageId: r.messageId, bytes: r.bytes };
}

async function main() {
  const alerts = await pending();
  const out = { at: kstNow(), send: SEND, kinds: KINDS, pending: alerts.length, push: null, mail: null, marked: 0 };
  if (!alerts.length) { console.log(JSON.stringify(out, null, 1)); return; }
  if (!MAIL_ONLY) out.push = await sendPushAll(alerts);
  if (!PUSH_ONLY) out.mail = await sendMailAll(alerts);

  const delivered = SEND && ((out.push && out.push.ok) || (out.mail && out.mail.ok));
  if (delivered) {
    const channel = [out.push && out.push.ok ? 'push' : null, out.mail && out.mail.ok ? 'mail' : null].filter(Boolean).join(',');
    const now = kstNow();
    for (const a of alerts) await run('UPDATE alert_event SET sent_at = ?, channel = ? WHERE alert_id = ?', [now, channel, a.id]);
    out.marked = alerts.length;
  }
  console.log(JSON.stringify(out, null, 1));
}

main().catch((e) => { console.error('FAILED', e.message); process.exit(1); });
