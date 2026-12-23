// (2026-11-30) limery scripts/briefing 에서 복사 — 렛츠카트 알림 발송용. 원본과 같은 RFC 8291·8292 구현.
// ═══ scripts/briefing/smtp.mjs — 네이버 메일 발송용 최소 SMTP 클라이언트 ═══
// 왜 직접 쓰나
//   · 하루 한 통 보내는 데 라이브러리를 들이지 않는다. node:net/tls 만 쓴다.
//   · 네이버는 smtp.naver.com:587 STARTTLS + AUTH LOGIN(앱 비밀번호) 를 쓴다.
//   · 비밀번호는 환경변수에서만 받고 로그에 남기지 않는다.
//
// 쓰는 법
//   NAVER_SMTP_USER=... NAVER_SMTP_PASS=... node scripts/briefing/smtp.mjs --to me@x.com --subject test --text "본문"
//   --dry-run 이면 연결하지 않고 완성된 메시지만 출력한다(비밀번호 없이도 검증 가능).
import net from 'node:net';
import tls from 'node:tls';
import crypto from 'node:crypto';

const B64 = (s) => Buffer.from(String(s), 'utf8').toString('base64');
const encWord = (s) => `=?UTF-8?B?${B64(s)}?=`;

/** RFC 5322 헤더용 날짜 — KST(+09:00) */
function mailDate(d = new Date()) {
  const kst = new Date(d.getTime() + 9 * 3600_000);
  const days = ['Sun', 'Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat'];
  const months = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];
  const p = (n) => String(n).padStart(2, '0');
  return `${days[kst.getUTCDay()]}, ${p(kst.getUTCDate())} ${months[kst.getUTCMonth()]} ${kst.getUTCFullYear()} ${p(kst.getUTCHours())}:${p(kst.getUTCMinutes())}:${p(kst.getUTCSeconds())} +0900`;
}

const wrapB64Buf = (b) => Buffer.from(b).toString('base64').replace(/(.{76})/g, '$1\r\n');

export function buildMessage({ from, fromName = '라임리', to, subject, text, html, attachments = [], messageId }) {
  const boundary = 'limery_' + crypto.randomBytes(8).toString('hex');
  const domain = String(from).split('@')[1] || 'limery.pages.dev';
  const mid = messageId || '<' + Date.now() + '.' + crypto.randomBytes(4).toString('hex') + '@' + domain + '>';
  const head = [
    'Date: ' + mailDate(),
    'From: ' + encWord(fromName) + ' <' + from + '>',
    'To: <' + to + '>',
    'Subject: ' + encWord(subject),
    'Message-ID: ' + mid,
    'MIME-Version: 1.0',
    'Content-Type: multipart/alternative; boundary="' + boundary + '"',
    'Auto-Submitted: auto-generated',
    'X-Limery-Briefing: 1',
  ];
  const parts = [];
  if (text) {
    parts.push('--' + boundary + '\r\nContent-Type: text/plain; charset=UTF-8\r\nContent-Transfer-Encoding: base64\r\n\r\n' + B64(text).replace(/(.{76})/g, '$1\r\n'));
  }
  if (html && attachments && attachments.length) {
    const relBoundary = 'rel_' + crypto.randomBytes(8).toString('hex');
    const relParts = [];
    relParts.push('--' + relBoundary + '\r\nContent-Type: text/html; charset=UTF-8\r\nContent-Transfer-Encoding: base64\r\n\r\n' + B64(html).replace(/(.{76})/g, '$1\r\n'));
    for (const att of attachments) {
      if (!att || !att.cid || !att.content) continue;
      const fn = att.filename || (att.cid + '.png');
      const ct = att.contentType || 'image/png';
      relParts.push(
        '--' + relBoundary + '\r\n' +
        'Content-Type: ' + ct + '; name="' + fn + '"\r\n' +
        'Content-Transfer-Encoding: base64\r\n' +
        'Content-ID: <' + att.cid + '>\r\n' +
        'Content-Disposition: inline; filename="' + fn + '"\r\n\r\n' +
        wrapB64Buf(att.content)
      );
    }
    relParts.push('--' + relBoundary + '--');
    parts.push('--' + boundary + '\r\nContent-Type: multipart/related; type="text/html"; boundary="' + relBoundary + '"\r\n\r\n' + relParts.join('\r\n'));
  } else if (html) {
    parts.push('--' + boundary + '\r\nContent-Type: text/html; charset=UTF-8\r\nContent-Transfer-Encoding: base64\r\n\r\n' + B64(html).replace(/(.{76})/g, '$1\r\n'));
  }
  parts.push('--' + boundary + '--');
  return head.join('\r\n') + '\r\n\r\n' + parts.join('\r\n') + '\r\n';
}
/** 한 줄씩 응답 코드를 읽는 최소 SMTP 세션 */
function session(socket) {
  let buffer = '';
  let closed;
  const lines = [];
  const waiters = [];
  const fail = (error) => {
    closed ||= error;
    for (const { reject } of waiters.splice(0)) reject(closed);
  };
  socket.on('error', fail);
  socket.once('close', () => fail(new Error('SMTP 연결이 종료되었습니다')));
  socket.setTimeout(30_000, () => socket.destroy(new Error('SMTP 응답 시간 초과')));
  socket.on('data', (chunk) => {
    buffer += chunk.toString('utf8');
    let newline;
    while ((newline = buffer.indexOf('\r\n')) >= 0) {
      const line = buffer.slice(0, newline);
      buffer = buffer.slice(newline + 2);
      const waiting = waiters.shift();
      if (waiting) waiting.resolve(line);
      else lines.push(line);
    }
  });
  const readLine = () => {
    if (lines.length) return Promise.resolve(lines.shift());
    if (closed) return Promise.reject(closed);
    return new Promise((resolve, reject) => waiters.push({ resolve, reject }));
  };
  async function cmd(line, expect = [2, 3]) {
    if (line !== null) socket.write(`${line}\r\n`);
    const out = [];
    let response;
    do {
      response = await readLine();
      out.push(response);
    } while (/^\d{3}-/.test(response));
    const code = Number(response.slice(0, 3));
    if (!expect.includes(Math.floor(code / 100))) {
      throw new Error(`SMTP ${code}: ${out.join(' ').slice(0, 200)}`);
    }
    return out;
  }
  return { cmd };
}

export async function sendMail({ host = 'smtp.naver.com', port = 587, user, pass, from, fromName, to, subject, text, html, attachments = [], dryRun = false, authOnly = false }) {
  const message = buildMessage({ from: from || user, fromName, to, subject, text, html, attachments });
  if (dryRun) return { ok: true, dryRun: true, bytes: Buffer.byteLength(message), messageId: (message.match(/^Message-ID: (.+)$/m) || [])[1], preview: message.slice(0, 600) };
  if (!user || !pass) throw new Error('SMTP 계정(NAVER_SMTP_USER)과 앱 비밀번호(NAVER_SMTP_PASS)가 필요합니다');

  const directTls = Number(port) === 465;
  let socket = directTls ? tls.connect({ port, host, servername: host }) : net.connect(port, host);
  try {
    let smtp = session(socket);
    await smtp.cmd(null, [2]);
    await smtp.cmd('EHLO limery.pages.dev', [2]);
    if (!directTls) {
      await smtp.cmd('STARTTLS', [2]);
      socket.removeAllListeners('data');
      socket = tls.connect({ socket, servername: host });
      smtp = session(socket);
      await smtp.cmd('EHLO limery.pages.dev', [2]);
    }
    await smtp.cmd('AUTH LOGIN', [3]);
    await smtp.cmd(B64(user), [3]);
    await smtp.cmd(B64(pass), [2]);
    if (authOnly) return { ok: true, authenticated: true };
    await smtp.cmd(`MAIL FROM:<${from || user}>`, [2]);
    await smtp.cmd(`RCPT TO:<${to}>`, [2]);
    await smtp.cmd('DATA', [3]);
    socket.write(`${message}\r\n.\r\n`);
    await smtp.cmd(null, [2]);
    try { await smtp.cmd('QUIT', [2]); } catch { /* message already accepted */ }
    const messageId = (message.match(/^Message-ID: (.+)$/m) || [])[1];
    return { ok: true, bytes: Buffer.byteLength(message), messageId };
  } finally {
    socket.end();
  }
}

/* CLI — 드라이런/실발송 */
if (process.argv[1] && process.argv[1].endsWith('smtp.mjs')) {
  const a = Object.fromEntries(process.argv.slice(2).map((x) => {
    const m = x.match(/^--([^=]+)(?:=(.*))?$/);
    return m ? [m[1], m[2] === undefined ? true : m[2]] : [x, true];
  }));
  const run = async () => {
    const user = process.env.NAVER_SMTP_USER || process.env.SMTP_USER;
    const pass = process.env.NAVER_SMTP_PASS || process.env.SMTP_PASS;
    const r = await sendMail({
      host: process.env.SMTP_HOST || 'smtp.naver.com',
      port: Number(process.env.SMTP_PORT || 587),
      user, pass,
      from: user,
      fromName: a['from-name'] || '라임리',
      to: a.to || user,
      subject: a.subject || '라임리 메일 테스트',
      text: a.text || '라임리 SMTP 테스트입니다.',
      html: a.html === true ? undefined : a.html,
      authOnly: a['auth-only'] === true,
      dryRun: a['dry-run'] === true || (!a['auth-only'] && !pass),
    });
    console.log(JSON.stringify(r, null, 2));
  };
  run().catch((e) => { console.error('[smtp] 실패:', e.message); process.exit(1); });
}
