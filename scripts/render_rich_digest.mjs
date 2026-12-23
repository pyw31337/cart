#!/usr/bin/env node
// scripts/render_rich_digest.mjs — 오늘의 렛츠카트 아침 리포트(HTML·텍스트·EML)만 만드는 CLI
//
// send_alerts.mjs 와 같은 렌더러(scripts/lib/mail-digest.mjs)를 쓴다.
// 발송은 하지 않는다. 만든 파일로 naver-mail 초안/발송을 하거나 send_alerts.mjs 를 쓴다.
//
//   node scripts/render_rich_digest.mjs                         # 오늘(KST), reports/letscart-alerts/mail/
//   node scripts/render_rich_digest.mjs --date=2026-12-22 --out-dir=/tmp/digest
//   node scripts/render_rich_digest.mjs --html-out=a.html --text-out=a.txt --eml-out=a.eml
//   node scripts/render_rich_digest.mjs --kinds=price,restock,rival,surge,cycle --to=pyw213@naver.com
//   node scripts/render_rich_digest.mjs --subject-prefix='[썸네일 적용] '   # 제목 앞에 붙여 구분
//
// 출력 JSON: { date, alerts, subject, files, images, model 요약 }
import fs from 'node:fs';
import path from 'node:path';
import {
  CART_ALERT_KINDS, loadAlertsForDate, collectDigestData, buildDigestModel,
  renderDigestBundle, imageStats,
} from './lib/mail-digest.mjs';
import { kstDate } from './lib/d1.mjs';

const args = Object.fromEntries(process.argv.slice(2).map((a) => {
  const m = a.match(/^--([^=]+)(?:=(.*))?$/);
  return m ? [m[1], m[2] === undefined ? true : m[2]] : [a, true];
}));
const argStr = (k, d = '') => (args[k] === undefined || args[k] === true ? d : String(args[k]));

const DATE = argStr('date') || kstDate();
const KINDS = String(args.kinds || CART_ALERT_KINDS.join(',')).split(',').map((s) => s.trim()).filter(Boolean);
const OUT_DIR = argStr('out-dir') || '/workspace/reports/letscart-alerts/mail';
const TO = argStr('to') || process.env.BRIEFING_MAIL_TO || 'pyw213@naver.com';
const FROM = argStr('from') || process.env.NAVER_SMTP_USER || 'pyw213@naver.com';

function writeOut(file, content) {
  const abs = path.resolve(String(file));
  fs.mkdirSync(path.dirname(abs), { recursive: true });
  fs.writeFileSync(abs, content);
  return abs;
}

async function main() {
  const alerts = await loadAlertsForDate(DATE, KINDS);
  const data = await collectDigestData({ today: DATE, alerts });
  const model = buildDigestModel(data);
  const bundle = renderDigestBundle(model, {
    test: !!args.test, from: FROM, to: TO,
    subjectPrefix: argStr('subject-prefix'), subjectSuffix: argStr('subject-suffix'),
  });

  const files = {};
  if (args['html-out']) files.html = writeOut(argStr('html-out'), bundle.previewHtml || bundle.html);
  if (args['text-out']) files.text = writeOut(argStr('text-out'), bundle.text);
  if (args['eml-out']) files.eml = writeOut(argStr('eml-out'), bundle.emlRaw);
  if (!args['html-out']) files.html = writeOut(path.join(OUT_DIR, `digest-${DATE}.html`), bundle.previewHtml || bundle.html);
  if (!args['text-out']) files.text = writeOut(path.join(OUT_DIR, `digest-${DATE}.txt`), bundle.text);
  if (!args['eml-out']) files.eml = writeOut(path.join(OUT_DIR, `digest-${DATE}.eml`), bundle.emlRaw);

  console.log(JSON.stringify({
    at: new Date().toISOString(), date: DATE, alerts: alerts.length,
    subject: bundle.subject,
    counts: model.counts, tracked: model.tracked,
    images: imageStats(model),
    files, emlSha256: bundle.emlSha256,
  }, null, 1));
}

main().catch((e) => { console.error('FAILED', e.message); process.exit(1); });
