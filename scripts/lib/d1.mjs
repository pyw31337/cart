// scripts/lib/d1.mjs — 워크스페이스에서 렛츠카트 D1 을 읽고 쓰는 최소 클라이언트.
//
// 비밀값은 환경변수 또는 파일에서만 읽고 로그에 남기지 않는다.
//   CLOUDFLARE_ACCOUNT_ID (기본 219da05ef86405073e2fa53d350a7716)
//   D1_DATABASE_ID        (기본 f84b8de7-3592-48fd-9fe3-56b4b346370b)
//   CF_D1_TOKEN           (없으면 /workspace/.cf_d1_token)
import fs from 'node:fs';

export const LETS_CART = {
  account: process.env.CLOUDFLARE_ACCOUNT_ID || '219da05ef86405073e2fa53d350a7716',
  database: process.env.D1_DATABASE_ID || 'f84b8de7-3592-48fd-9fe3-56b4b346370b',
  tokenFile: '/workspace/.cf_d1_token',
};

export function d1Token() {
  if (process.env.CF_D1_TOKEN) return process.env.CF_D1_TOKEN.trim();
  try { return fs.readFileSync(LETS_CART.tokenFile, 'utf8').trim(); } catch (e) { return ''; }
}

export const d1Ready = () => !!d1Token();

async function call(body) {
  const token = d1Token();
  if (!token) throw new Error('D1 토큰이 없습니다(CF_D1_TOKEN 또는 /workspace/.cf_d1_token)');
  const res = await fetch(
    `https://api.cloudflare.com/client/v4/accounts/${LETS_CART.account}/d1/database/${LETS_CART.database}/query`,
    {
      method: 'POST',
      headers: { Authorization: `Bearer ${token}`, 'Content-Type': 'application/json' },
      body: JSON.stringify(body),
    });
  const j = await res.json().catch(() => null);
  if (!res.ok || !j || !j.success) {
    const msg = j && j.errors && j.errors[0] ? j.errors[0].message : `HTTP ${res.status}`;
    throw new Error('D1: ' + msg);
  }
  return j.result || [];
}

/** 단일 쿼리 → rows */
export async function query(sql, params = []) {
  const r = await call({ sql, params });
  return (r[0] && r[0].results) || [];
}

/** 배치(한 번의 요청에 여러 문장) → 각 결과의 rows 배열 */
export async function batch(statements) {
  if (!statements.length) return [];
  const r = await call({ batch: statements.map((s) => (Array.isArray(s) ? { sql: s[0], params: s[1] || [] } : s)) });
  return r.map((x) => x.results || []);
}

/** 쓰기 결과의 rows affected 합 — 무료 쓰기 한도 확인용 */
export async function run(sql, params = []) {
  const r = await call({ sql, params });
  const first = r[0] || {};
  return { changes: first.meta ? first.meta.changes : first.changes, rows: first.results || [] };
}

export async function getSetting(key) {
  try {
    const rows = await query('SELECT value FROM app_setting WHERE key = ?', [key]);
    return rows.length ? rows[0].value : null;
  } catch (e) { return null; }
}

export async function setSetting(key, value) {
  await run('INSERT INTO app_setting (key, value, updated_at) VALUES (?, ?, ?) ON CONFLICT(key) DO UPDATE SET value = excluded.value, updated_at = excluded.updated_at',
    [key, value, new Date(Date.now() + 9 * 3600 * 1000).toISOString().replace('Z', '+09:00')]);
}

export function kstDate(d = new Date()) {
  return new Date(d.getTime() + 9 * 3600 * 1000).toISOString().slice(0, 10);
}

export function kstNow() {
  return new Date(Date.now() + 9 * 3600 * 1000).toISOString().replace('Z', '+09:00');
}
