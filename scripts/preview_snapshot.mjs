// scripts/preview_snapshot.mjs — 실제 D1 을 읽어 /my 미리보기용 fixtures 를 만든다(개인 데이터, 저장소에 넣지 않음).
//
// functions/api/private/*.js 를 그대로 불러 Access 만 스텁으로 바꾸고, D1 은 HTTP API 로 연결한다.
// 결과: /workspace/preview/fixtures.json  (workspace 안에서만 쓰고 git 에는 올리지 않는다)
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { query, batch, d1Ready } from './lib/d1.mjs';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const TMP = fs.mkdtempSync(path.join(os.tmpdir(), 'cart-preview-'));
const OUT = '/workspace/preview/fixtures.json';

function copyTree(src, dst) {
  fs.mkdirSync(dst, { recursive: true });
  for (const ent of fs.readdirSync(src, { withFileTypes: true })) {
    const s = path.join(src, ent.name);
    const d = path.join(dst, ent.name);
    if (ent.isDirectory()) copyTree(s, d);
    else if (ent.name.endsWith('.js')) {
      const code = fs.readFileSync(s, 'utf8').replace(/(from\s+['"])(\.[^'"]+)\.js(['"])/g, '$1$2.mjs$3');
      fs.writeFileSync(d.replace(/\.js$/, '.mjs'), code);
    } else fs.copyFileSync(s, d);
  }
}
copyTree(path.join(ROOT, 'functions'), path.join(TMP, 'functions'));
fs.writeFileSync(path.join(TMP, 'functions/_lib/access.mjs'),
  'export async function requireAccess() { return { email: "preview@letscart.local", via: "preview" }; }\n');

/** D1 HTTP 를 Workers prepared-statement 처럼 보이게 하는 어댑터 */
function httpD1() {
  const prep = (sql) => {
    let params = [];
    const api = {
      bind(...p) { params = p; return api; },
      all: async () => ({ results: await query(sql, params) }),
      first: async () => (await query(sql, params))[0] || null,
      run: async () => ({ meta: { changes: 0 } }),
    };
    return api;
  };
  return {
    prepare: prep,
    batch: async (list) => {
      const stmts = list.map((s) => ({ sql: s.__sql || '', params: s.__params || [] }));
      // prepared statement 에서 sql/params 를 꺼내기 위해 한 번 더 감싼다
      return Promise.all(list.map((s) => s.all()));
    },
  };
}

/** query() 를 그대로 쓰기 위해 prepare 의 SQL/params 를 노출하는 어댑터 */
function httpD1b() {
  return {
    prepare(sql) {
      let params = [];
      const api = {
        __sql: sql,
        __params: params,
        bind(...p) { params = p; api.__params = p; return api; },
        all: async () => ({ results: await query(api.__sql, api.__params) }),
        first: async () => (await query(api.__sql, api.__params))[0] || null,
        run: async () => ({ meta: { changes: 0 } }),
      };
      return api;
    },
    batch: async (list) => Promise.all(list.map((s) => s.all())),
  };
}

(async () => {
  if (!d1Ready()) throw new Error('D1 토큰 없음');
  const watchMod = await import(path.join(TMP, 'functions/api/private/watch.mjs'));
  const pricesMod = await import(path.join(TMP, 'functions/api/private/prices.mjs'));
  const pushMod = await import(path.join(TMP, 'functions/api/private/push.mjs'));
  const db = httpD1b();
  const env = { DB: db };
  const call = (fn, url) => fn({ request: new Request('https://letscart.pages.dev' + url), env });

  const fixtures = {};
  let r = await call(watchMod.onRequestGet, '/api/private/watch');
  fixtures['/api/private/watch'] = await r.json();
  if (!fixtures['/api/private/watch'].ok) throw new Error('watch fixture failed');
  const ids = fixtures['/api/private/watch'].watches.map((w) => w.watchId);
  const pick = [ids[0], ids.find((x) => x.includes('kurly')) || ids[1], ids[2], ids[3]];
  for (const id of pick) {
    r = await call(pricesMod.onRequestGet, `/api/private/prices?watchId=${encodeURIComponent(id)}&days=90`);
    fixtures[`/api/private/prices?watchId=${id}&days=90`] = await r.json();
    r = await call(pricesMod.onRequestGet, `/api/private/prices?watchId=${encodeURIComponent(id)}&days=365`);
    fixtures[`/api/private/prices?watchId=${id}&days=365`] = await r.json();
  }
  r = await call(pushMod.onRequestGet, '/api/private/push');
  fixtures['/api/private/push'] = await r.json();

  fs.mkdirSync(path.dirname(OUT), { recursive: true });
  fs.writeFileSync(OUT, JSON.stringify(fixtures));
  console.log('fixtures', Object.keys(fixtures).length, 'watches', ids.length, 'prices', pick.length);
  fs.rmSync(TMP, { recursive: true, force: true });
})().catch((e) => { console.error('FAILED', e.message); fs.rmSync(TMP, { recursive: true, force: true }); process.exit(1); });
