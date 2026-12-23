#!/usr/bin/env node
// scripts/send_alerts.mjs — 오늘의 추적 알림을 웹 푸시·아침 HTML 메일로 내보낸다 (Phase 2)
//
// 기본은 **드라이런**이다. 실제로 보내려면 --send 를 준다.
//   node scripts/send_alerts.mjs --send                 # 푸시 + 메일
//   node scripts/send_alerts.mjs --send --mail-only     # 메일만
//   node scripts/send_alerts.mjs --send --push-only     # 푸시만
//   node scripts/send_alerts.mjs --send --test          # [테스트] 제목
//   node scripts/send_alerts.mjs --send --mail-only --via naver-mail
//        → NAVER_SMTP_USER/PASS 없이도 drafts/letscart-digest-YYYY-MM-DD.eml 을 만들고
//          naver-mail draft show → send 로 발송한 뒤 D1 sent_at·channel 을 기록한다.
//   node scripts/send_alerts.mjs --mail-only --html-out /tmp/a.html --text-out /tmp/a.txt
//        → 보내지 않고 렌더 결과만 파일로 뽑는다(드라이런).
//   node scripts/send_alerts.mjs --mark-sent --date 2026-12-22 --channel mail
//        → naver-mail 로 이미 보낸 오늘 알림을 D1 에 발송 완료로 기록한다.
//
// 안전
//   · 발송 대상 종류 기본값은 목표가·재입고·동종 타사(rival)다.
//     (동종 타사 평균가 이하 알림은 2026-12-20 리뉴얼에서 추가 — eval_alerts 가 10일 쿨다운으로
//      alert_event(kind='rival') 에 쌓고, 여기서 다른 알림과 같은 푸시·메일로 내보낸다.)
//   · 비밀값(VAPID 개인키·SMTP 비밀번호)은 환경변수 또는 D1 app_setting 에서만 읽고 출력하지 않는다.
//   · 만료된 구독(404/410)은 지운다. 실패는 fail_count 로 남긴다.
//   · 알림 조회는 **오늘(KST) 생성분**으로 한정한다(과거의 미발송 행이 끼지 않게).
//   · 채널별 발송 여부는 alert_event.channel 토큰(push / mail)으로 판단해, 푸시 후 메일이
//     같은 알림을 다시 잡지 못하는 일을 막는다(원래 sent_at 만 쓰면 push-only 뒤 mail-only 가 0건이 된다).
import fs from 'node:fs';
import path from 'node:path';
import crypto from 'node:crypto';
import { execFileSync } from 'node:child_process';
import { query, run, getSetting, kstDate, kstNow } from './lib/d1.mjs';
import { sendPush, publicKeyFromPrivate } from './lib/webpush.mjs';
import { sendMail } from './lib/smtp.mjs';
import {
  loadAlertsForDate, collectDigestData, buildDigestModel, renderDigestBundle, imageStats, WATCH_URL,
} from './lib/mail-digest.mjs';

const args = Object.fromEntries(process.argv.slice(2).map((a) => {
  const m = a.match(/^--([^=]+)(?:=(.*))?$/);
  return m ? [m[1], m[2] === undefined ? true : m[2]] : [a, true];
}));
const argStr = (k, d = '') => (args[k] === undefined || args[k] === true ? d : String(args[k]));

const SEND = !!args.send && !args['dry-run'];
const PUSH_ONLY = !!args['push-only'];
const MAIL_ONLY = !!args['mail-only'];
const TEST = !!args.test;
const DATE = argStr('date') || kstDate();
const LIMIT = Math.max(1, Math.min(60, Number(args.limit) || 30));
const KINDS = String(args.kinds || 'price,restock,rival').split(',').map((s) => s.trim()).filter(Boolean);
const SUBJECT_ENV = process.env.BRIEFING_MAIL_TO || 'pyw213@naver.com';
const TO = argStr('to') || SUBJECT_ENV;
const FROM = argStr('from') || process.env.NAVER_SMTP_USER || 'pyw213@naver.com';
const VIA = argStr('via');
const WORKSPACE = '/workspace';

const KIND_LABEL = { price: '목표가 이하', restock: '재입고', surge: '급등락', cycle: '구매 주기', rival: '동종 타사 평균가 이하' };
const KIND_SHORT = { price: '목표가', restock: '재입고', rival: '동종 타사', surge: '급등락', cycle: '구매 주기' };

function won(n) { return n === null || n === undefined ? '–' : Number(n).toLocaleString('ko-KR') + '원'; }
const mergeChannel = (old, add) => {
  const parts = String(old || '').split(',').map((s) => s.trim()).filter((t) => t && t !== 'pickle');
  if (!parts.includes(add)) parts.push(add);
  return parts.join(',');
};
const hasChannel = (a, token) => String(a.channel || '').split(',').map((s) => s.trim()).includes(token);

/* ------------------------------------------------------------ 오늘 알림 */
async function todayAlertRows() {
  // 당일 생성분만 — 오래된 미발송 행(예: 발송 수단이 없던 기간)이 메일에 섞이지 않게.
  const rows = await loadAlertsForDate(DATE, KINDS);
  return rows.sort((a, b) => String(a.createdAt).localeCompare(String(b.createdAt)) || String(a.id).localeCompare(String(b.id)));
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
      url: rival && /^https?:\/\//.test(String(a.url || '')) ? a.url : WATCH_URL, tag: 'letscart-' + a.id,
    };
  }
  return {
    title: '렛츠카트 추적 알림 ' + alerts.length + '건',
    body: alerts.slice(0, 3).map((a) => `${KIND_SHORT[a.kind] || '목표가'} ${a.label} ${won(a.price)}`).join(' / '),
    url: WATCH_URL, tag: 'letscart-digest',
  };
}

/* ------------------------------------------------------------ 웹 푸시 */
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

/* ------------------------------------------------------------ 아침 HTML 메일 */
function writeFileAt(file, content) {
  const abs = path.resolve(WORKSPACE, file);
  fs.mkdirSync(path.dirname(abs), { recursive: true });
  fs.writeFileSync(abs, content);
  return abs;
}

async function buildDigest(alerts) {
  const data = await collectDigestData({ today: DATE, alerts });
  const model = buildDigestModel(data);
  const bundle = renderDigestBundle(model, {
    test: TEST, from: FROM, to: TO,
    subjectPrefix: argStr('subject-prefix'), subjectSuffix: argStr('subject-suffix'),
  });
  return { model, ...bundle };
}

function parseCliJson(s) {
  const text = String(s || '').trim();
  try { return JSON.parse(text); } catch (e) { /* fallthrough */ }
  const i = text.indexOf('{');
  if (i >= 0) { try { return JSON.parse(text.slice(i)); } catch (e) { /* fallthrough */ } }
  return { ok: false, message: 'unparsable output', raw: text.slice(0, 400) };
}

function runNaverMail(cliArgs, cwd = WORKSPACE) {
  try {
    const out = execFileSync('naver-mail', cliArgs, { cwd, encoding: 'utf8', timeout: 180000, stdio: ['ignore', 'pipe', 'pipe'] });
    return parseCliJson(out);
  } catch (e) {
    const out = e && e.stdout ? (Buffer.isBuffer(e.stdout) ? e.stdout.toString('utf8') : String(e.stdout)) : '';
    const parsed = parseCliJson(out);
    if (!parsed.ok) parsed.message = parsed.message || (e && e.message) || 'naver-mail failed';
    return parsed;
  }
}

async function markAlertRows(rows, token) {
  const now = kstNow();
  let n = 0;
  for (const a of rows) {
    const ch = mergeChannel(a.channel, token);
    await run('UPDATE alert_event SET sent_at = ?, channel = ? WHERE alert_id = ?', [now, ch, a.id]);
    a.channel = ch; a.sentAt = now;
    n++;
  }
  return n;
}

async function deliverMail(alerts, digest) {
  const files = {};
  const writeAll = (dumpDir) => {
    if (!dumpDir) return;
    files.html = writeFileAt(path.join(dumpDir, `digest-${DATE}.html`), digest.html);
    files.text = writeFileAt(path.join(dumpDir, `digest-${DATE}.txt`), digest.text);
    files.eml = writeFileAt(path.join(dumpDir, `digest-${DATE}.eml`), digest.emlRaw);
  };
  if (args['html-out']) files.html = writeFileAt(argStr('html-out'), digest.html);
  if (args['text-out']) files.text = writeFileAt(argStr('text-out'), digest.text);
  if (args['eml-out']) files.eml = writeFileAt(argStr('eml-out'), digest.emlRaw);
  if (args['dump-mail']) writeAll(argStr('dump-mail'));

  const base = { to: TO, from: FROM, subject: digest.subject, alerts: alerts.length, images: digest.model ? imageStats(digest.model) : undefined, files: Object.keys(files).length ? files : undefined };

  /* ---- (1) naver-mail 경로: NAVER_SMTP_USER/PASS 없이도 CLI 로 발송 ---- */
  if (VIA === 'naver-mail') {
    const draftDir = argStr('dump-mail') && !files.eml ? argStr('dump-mail') : 'drafts';
    const emlRel = path.join(draftDir.startsWith('/') ? path.relative(WORKSPACE, draftDir) : draftDir, `letscart-digest-${DATE}.eml`);
    const abs = writeFileAt(emlRel, digest.emlRaw);
    const sha = crypto.createHash('sha256').update(digest.emlRaw).digest('hex');
    const rel = path.relative(WORKSPACE, abs);
    if (!SEND) return { skipped: true, reason: 'dry-run', via: 'naver-mail', ...base, eml: rel, sha256: sha };
    const shown = runNaverMail(['draft', 'show', '--file', rel]);
    const shownSha = shown && shown.data && shown.data.sha256;
    if (!shown.ok) return { ok: false, via: 'naver-mail', reason: 'naver-mail draft show 실패', detail: shown, eml: rel, sha256: sha, ...base };
    if (shownSha && shownSha !== sha) return { ok: false, via: 'naver-mail', reason: 'draft sha256 불일치', shownSha, sha, eml: rel, ...base };
    const sent = runNaverMail(['send', '--file', rel, '--expect-sha256', sha]);
    if (!sent.ok) return { ok: false, via: 'naver-mail', reason: 'naver-mail send 실패', detail: sent, eml: rel, sha256: sha, ...base };
    const d = sent.data || {};
    const messageId = d.message_id || d.messageId || d['message-id'] || sent.message_id || sent.messageId || null;
    return {
      ok: true, via: 'naver-mail', to: TO, from: FROM, subject: digest.subject,
      messageId, eml: rel, sha256: sha, shown: { to: shown.data && shown.data.to, subject: shown.data && shown.data.subject, bodyBytes: String((shown.data && shown.data.body) || '').length }, sent: d,
    };
  }

  /* ---- (2) SMTP 경로: NAVER_SMTP_USER/PASS 가 있을 때 ---- */
  const user = process.env.NAVER_SMTP_USER || '';
  const pass = process.env.NAVER_SMTP_PASS || '';
  if (user && pass) {
    if (!SEND) return { skipped: true, reason: 'dry-run', via: 'smtp', ...base };
    const r = await sendMail({
      host: process.env.SMTP_HOST || 'smtp.naver.com',
      port: Number(process.env.SMTP_PORT || 587),
      user, pass, to: TO, from: user, fromName: '렛츠카트',
      subject: digest.subject, text: digest.text, html: digest.html, attachments: digest.attachments || [], dryRun: false,
    });
    return { ok: r.ok, via: 'smtp', to: TO, subject: digest.subject, messageId: r.messageId, bytes: r.bytes, files: base.files };
  }

  /* ---- (3) 자격증명도 --via 도 없음: EML 초안을 남기고 다음 명령을 안내 ---- */
  if (!SEND) return { skipped: true, reason: 'NAVER_SMTP_USER/NAVER_SMTP_PASS 없음 (드라이런)', ...base };
  const draftDir = argStr('dump-mail') ? path.relative(WORKSPACE, path.resolve(WORKSPACE, argStr('dump-mail'))) : 'drafts';
  const emlRel = path.join(draftDir, `letscart-digest-${DATE}.eml`);
  const abs = writeFileAt(emlRel, digest.emlRaw);
  const sha = crypto.createHash('sha256').update(digest.emlRaw).digest('hex');
  const rel = path.relative(WORKSPACE, abs);
  return {
    skipped: true, reason: 'NAVER_SMTP_USER/NAVER_SMTP_PASS 없음 — naver-mail 초안으로 발송하세요', ...base,
    eml: rel, sha256: sha,
    naverMail: {
      show: `naver-mail draft show --file ${rel}`,
      send: `naver-mail send --file ${rel} --expect-sha256 ${sha}`,
      mark: `PATH=/workspace/.tools/node/bin:$PATH node scripts/send_alerts.mjs --mark-sent --date ${DATE} --channel mail`,
    },
  };
}

async function main() {
  /* ---- 수동 마무리: naver-mail 로 보낸 뒤 D1 발송 기록 ---- */
  if (args['mark-sent']) {
    const token = argStr('channel', 'mail') || 'mail';
    const rows = await query(
      `SELECT alert_id, channel FROM alert_event
        WHERE substr(created_at,1,10) = ? AND kind IN (${KINDS.map(() => '?').join(',')})
          AND (sent_at IS NULL OR channel NOT LIKE '%mail%')`, [DATE, ...KINDS]);
    const now = kstNow();
    for (const r of rows) await run('UPDATE alert_event SET sent_at = ?, channel = ? WHERE alert_id = ?', [now, mergeChannel(r.channel, token), r.alert_id]);
    console.log(JSON.stringify({ at: now, marked: rows.length, date: DATE, channel: token, kinds: KINDS, ids: rows.map((r) => r.alert_id) }, null, 1));
    return;
  }

  const all = await todayAlertRows();
  const pushList = all.filter((a) => !hasChannel(a, 'push')).slice(0, LIMIT);
  const mailList = all.filter((a) => !hasChannel(a, 'mail')).slice(0, LIMIT);
  const out = {
    at: kstNow(), date: DATE, send: SEND, kinds: KINDS,
    pending: all.length, todayAlerts: all.length, pushPending: pushList.length, mailPending: mailList.length,
    push: null, mail: null, marked: 0,
  };

  const wantFiles = !!(args['html-out'] || args['text-out'] || args['dump-mail'] || args['eml-out']);

  if (!MAIL_ONLY) {
    if (pushList.length) out.push = await sendPushAll(pushList);
    else out.push = { skipped: true, reason: 'no_unsent_alerts' };
    if (SEND && out.push && out.push.ok) {
      out.marked += await markAlertRows(pushList, 'push');
    }
  }

  if (!PUSH_ONLY) {
    if (!mailList.length && !args.force && !wantFiles) {
      out.mail = { skipped: true, reason: 'no_unsent_alerts' };
    } else {
      const digest = await buildDigest(mailList);
      out.mail = await deliverMail(mailList, digest);
      if (SEND && out.mail && out.mail.ok) {
        out.marked += await markAlertRows(mailList, 'mail');
      }
    }
  }

  console.log(JSON.stringify(out, null, 1));
}

main().catch((e) => { console.error('FAILED', e.message); process.exit(1); });
