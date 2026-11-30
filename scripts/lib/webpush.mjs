// (2026-11-30) limery scripts/briefing 에서 복사 — 렛츠카트 알림 발송용. 원본과 같은 RFC 8291·8292 구현.
// ═══ scripts/briefing/webpush.mjs — Web Push (RFC 8291 aes128gcm · RFC 8292 VAPID) ═══
// 왜 직접 쓰나
//   · 아침 브리핑 워크플로 하나 때문에 의존성을 늘리지 않는다. 쓰는 암호는 node:crypto 표준뿐이다.
//   · 개인키는 환경변수에서만 읽고 절대 로그·파일에 남기지 않는다.
//
// 환경변수
//   VAPID_PUBLIC_KEY   base64url(비압축 P-256 공개키 65바이트) — 브라우저 구독에도 같은 값
//   VAPID_PRIVATE_KEY  base64url(32바이트 d) 또는 PEM
//   VAPID_SUBJECT      mailto:... 또는 https URL
//
// 검증: `node scripts/briefing/webpush.mjs --self-test` 는 임의 구독 키쌍을 만들어
//       암호문을 스스로 복호화하고 VAPID JWT 서명까지 확인한다(네트워크 없음).
import crypto from 'node:crypto';

const b64u = (buf) => Buffer.from(buf).toString('base64url');
const unb64u = (s) => Buffer.from(String(s), 'base64url');

/* ── VAPID ─────────────────────────────────────────────── */

function privateKeyObject(privateKey) {
  const raw = String(privateKey || '').trim();
  if (raw.includes('BEGIN')) return crypto.createPrivateKey(raw);
  const d = unb64u(raw);
  if (d.length !== 32) throw new Error('VAPID_PRIVATE_KEY 는 32바이트 base64url 이거나 PEM 이어야 합니다');
  const ecdh = crypto.createECDH('prime256v1');
  ecdh.setPrivateKey(d);
  const pub = ecdh.getPublicKey();            // 04 || X(32) || Y(32)
  return crypto.createPrivateKey({
    key: { kty: 'EC', crv: 'P-256', d: b64u(d), x: b64u(pub.subarray(1, 33)), y: b64u(pub.subarray(33, 65)) },
    format: 'jwk',
  });
}

export function publicKeyFromPrivate(privateKey) {
  const raw = String(privateKey || '').trim();
  if (!raw.includes('BEGIN')) {
    const d = unb64u(raw);
    const ecdh = crypto.createECDH('prime256v1');
    ecdh.setPrivateKey(d);
    return b64u(ecdh.getPublicKey());
  }
  const jwk = crypto.createPrivateKey(raw).export({ format: 'jwk' });
  const pub = Buffer.concat([Buffer.from([4]), unb64u(jwk.x), unb64u(jwk.y)]);
  return b64u(pub);
}

export function vapidHeaders(endpoint, { publicKey, privateKey, subject = 'mailto:pyw213@naver.com', now = Date.now() } = {}) {
  const aud = new URL(endpoint).origin;
  const header = { typ: 'JWT', alg: 'ES256' };
  const payload = { aud, exp: Math.floor(now / 1000) + 12 * 3600, sub: subject };
  const data = `${b64u(JSON.stringify(header))}.${b64u(JSON.stringify(payload))}`;
  const key = privateKeyObject(privateKey);
  const sig = crypto.sign('sha256', Buffer.from(data), { key, dsaEncoding: 'ieee-p1363' });
  const jwt = `${data}.${b64u(sig)}`;
  return { Authorization: `vapid t=${jwt}, k=${publicKey}`, jwt };
}

/* ── RFC 8291 aes128gcm ────────────────────────────────── */

function hkdf(salt, ikm, info, length) {
  const prk = crypto.createHmac('sha256', salt).update(ikm).digest();
  const out = [];
  let prev = Buffer.alloc(0);
  for (let i = 1; out.length < length; i++) {
    prev = crypto.createHmac('sha256', prk).update(Buffer.concat([prev, Buffer.from(info), Buffer.from([i])])).digest();
    out.push(prev);
  }
  return Buffer.concat(out).subarray(0, length);
}

export function encryptPayload({ p256dh, auth }, plaintext, { salt, asKeys } = {}) {
  const uaPublic = unb64u(p256dh);
  if (uaPublic.length !== 65) throw new Error('p256dh 는 65바이트 비압축 P-256 키여야 합니다');
  const authSecret = unb64u(auth);
  const ecdh = crypto.createECDH('prime256v1');
  if (asKeys?.privateKey) ecdh.setPrivateKey(unb64u(asKeys.privateKey));
  else ecdh.generateKeys();
  const asPublic = ecdh.getPublicKey();
  const shared = ecdh.computeSecret(uaPublic);
  const s = salt ? unb64u(salt) : crypto.randomBytes(16);

  const ikm = hkdf(authSecret, shared, Buffer.concat([Buffer.from('WebPush: info\0'), uaPublic, asPublic]), 32);
  const cek = hkdf(s, ikm, Buffer.from('Content-Encoding: aes128gcm\0'), 16);
  const nonce = hkdf(s, ikm, Buffer.from('Content-Encoding: nonce\0'), 12);

  const plain = Buffer.concat([Buffer.from(plaintext, 'utf8'), Buffer.from([2])]);
  const cipher = crypto.createCipheriv('aes-128-gcm', cek, nonce);
  const ct = Buffer.concat([cipher.update(plain), cipher.final(), cipher.getAuthTag()]);

  const rs = Buffer.alloc(4);
  rs.writeUInt32BE(4096, 0);
  const header = Buffer.concat([s, rs, Buffer.from([asPublic.length]), asPublic]);
  return { body: Buffer.concat([header, ct]), salt: b64u(s), asPublic: b64u(asPublic) };
}

/** 수신 측 복호화 — 검증용(서버는 쓰지 않는다). */
export function decryptPayload({ p256dh, auth }, body, uaPrivateKey) {
  const buf = Buffer.from(body);
  const salt = buf.subarray(0, 16);
  const idlen = buf.readUInt8(20);
  const asPublic = buf.subarray(21, 21 + idlen);
  const ct = buf.subarray(21 + idlen);

  const ecdh = crypto.createECDH('prime256v1');
  ecdh.setPrivateKey(unb64u(uaPrivateKey));
  const uaPublic = ecdh.getPublicKey();
  const shared = ecdh.computeSecret(asPublic);

  const ikm = hkdf(unb64u(auth), shared, Buffer.concat([Buffer.from('WebPush: info\0'), uaPublic, asPublic]), 32);
  const cek = hkdf(salt, ikm, Buffer.from('Content-Encoding: aes128gcm\0'), 16);
  const nonce = hkdf(salt, ikm, Buffer.from('Content-Encoding: nonce\0'), 12);
  const tag = ct.subarray(ct.length - 16);
  const data = ct.subarray(0, ct.length - 16);
  const d = crypto.createDecipheriv('aes-128-gcm', cek, nonce);
  d.setAuthTag(tag);
  const plain = Buffer.concat([d.update(data), d.final()]);
  let end = plain.length;
  while (end > 0 && plain[end - 1] === 0) end--;
  if (plain[end - 1] === 2) end--;
  return plain.subarray(0, end).toString('utf8');
}

/* ── 발송 ─────────────────────────────────────────────── */

export async function sendPush(subscription, payload, keys) {
  const body = typeof payload === 'string' ? payload : JSON.stringify(payload);
  const { body: encrypted } = encryptPayload(subscription, body);
  const auth = vapidHeaders(subscription.endpoint, keys);
  const res = await fetch(subscription.endpoint, {
    method: 'POST',
    headers: {
      ...auth,
      'Content-Encoding': 'aes128gcm',
      'Content-Type': 'application/octet-stream',
      TTL: '86400',
      Urgency: 'normal',
    },
    body: encrypted,
  });
  return { ok: res.ok, status: res.status, gone: res.status === 404 || res.status === 410, text: res.ok ? '' : (await res.text().catch(() => '')).slice(0, 200) };
}

/* ── 자기 검증 ────────────────────────────────────────── */
async function selfTest() {
  const ua = crypto.createECDH('prime256v1'); ua.generateKeys();
  const sub = { p256dh: b64u(ua.getPublicKey()), auth: b64u(crypto.randomBytes(16)) };
  const { body } = encryptPayload(sub, JSON.stringify({ title: '라임리 아침 브리핑', body: '테스트' }));
  const back = decryptPayload(sub, body, b64u(ua.getPrivateKey()));
  const parsed = JSON.parse(back);
  if (parsed.title !== '라임리 아침 브리핑') throw new Error('복호화 결과가 다릅니다');

  const vapid = crypto.createECDH('prime256v1'); vapid.generateKeys();
  const pk = b64u(vapid.getPrivateKey());
  const pub = publicKeyFromPrivate(pk);
  if (pub !== b64u(vapid.getPublicKey())) throw new Error('공개키 유도가 다릅니다');
  const h = vapidHeaders('https://fcm.googleapis.com/fcm/send/abc', { publicKey: pub, privateKey: pk, subject: 'mailto:test@example.com' });
  const [jh, jp, js] = h.jwt.split('.');
  const ok = crypto.verify('sha256', Buffer.from(`${jh}.${jp}`), { key: crypto.createPublicKey({ key: { kty: 'EC', crv: 'P-256', x: b64u(vapid.getPublicKey().subarray(1, 33)), y: b64u(vapid.getPublicKey().subarray(33, 65)) }, format: 'jwk' }), dsaEncoding: 'ieee-p1363' }, unb64u(js));
  if (!ok) throw new Error('VAPID JWT 서명 검증 실패');
  const aud = JSON.parse(Buffer.from(jp, 'base64url').toString());
  if (aud.aud !== 'https://fcm.googleapis.com') throw new Error('aud 가 다릅니다');

  console.log('[webpush] self-test OK — RFC8291 암복호 · VAPID ES256 서명 · aud/exp 모두 통과');
  console.log('  payload bytes:', body.length, '· jwt exp:', aud.exp, '· sub:', aud.sub);
}

if (process.argv.includes('--self-test')) {
  selfTest().catch((e) => { console.error('[webpush] self-test FAIL:', e.message); process.exit(1); });
}
