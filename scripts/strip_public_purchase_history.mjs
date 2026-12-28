// scripts/strip_public_purchase_history.mjs
// 공개 산출물에서 개인 구매 집계·반복구매 목록을 제거하고, 전수 스캔으로 차단한다.
// 개인 필드(구매횟수·주기·다음구매일·개인평균가 등)는 인증 API 전용이다. 공개 파일에는 두지 않는다.
// 사용: node scripts/strip_public_purchase_history.mjs [--check]  (기본: 제자리 제거, --check: 검사만)
// 원칙: allowlist 기본 거부. 공개 JSON/HTML 인라인 JSON의 모든 키는 ALLOWLIST에 있거나
// 동적 데이터 키(상품 slug·카테고리 경로·해시 등)여야 하며, 개인 키 패턴은 무조건 거부한다.
// 새 공개 파일·새 키가 생기면 --check가 실패하므로, 공개 가능 여부를 검토한 뒤에만 허용 목록에 추가한다.
import fs from 'node:fs';
import path from 'node:path';
import { execSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';

export const FILES = [
'data/catalog.json', 'data/limery.json', 'data/groups.json', 'data/price_crosscheck.json',
'data/prices/series.json', 'data/renewal.json', 'data.json', 'tracker/index.html',
];
export const TRACKER_LIVE_SINCE = '2026-11-30';
const MARKET_SOURCES = new Set(['danawa', 'danawa_trend', 'enuri']);
export function isPublicObservation(date, source) {
return MARKET_SOURCES.has(source) || (source === 'tracker' && String(date) >= TRACKER_LIVE_SINCE);
}
const PUBLIC_HISTORY_NOTES = new Set(['최저가', '라이브', '라이브(배송비포함)', '라이브(와우)', '라이브(할인)']);
const rowSource = (r) => (Array.isArray(r) ? r[2] : r && r.source);
const rowDate = (r) => (Array.isArray(r) ? r[0] : r && r.date);
const TREE_SOURCES = new Set(['live']);
const isBought = (r) => !TREE_SOURCES.has(rowSource(r)) && !isPublicObservation(rowDate(r), rowSource(r));

// 개인 필드: 이름 패턴만으로 거부한다(값은 보지 않는다).
export const PERSONAL_PATTERNS = [
/purchase/i, /rebuy/i, /renewal/i, /tracker/i, /cycle/i, /^next/i, /target/i, /avg/i,
/^my[A-Z_]/, /^mine$/, /rivalAlert/i, /save|savings/i, /belowPct/i, /^last(Date|Price|_purchase|Purchase)/i,
/^firstDate$/i, /perBuy|unitsPerBuy|refQty|refLabel/i, /price_history/i,
];
export const PERSONAL_KEYS = new Set([
'count', 'min', 'max', 'note', 'monthly', 'yearly', 'orders', 'order_items', 'max_order_date',
]);
// count/min/max/note/monthly/yearly는 파일에 따라 공개 집계일 수 있어 아래 파일에서만 개인으로 본다.
const CONTEXTUAL = {
'data.json': ['count'],
'tracker/index.html': ['count'],
'data/catalog.json': ['count', 'note'],
'data/limery.json': ['count', 'min', 'max', 'note'],
'data/price_crosscheck.json': ['min', 'max'],
'data/renewal.json': ['count', 'min', 'max', 'note', 'monthly', 'yearly'],
'data/d1_baseline.json': ['counts', 'orders', 'order_items', 'max_order_date'],
};
const EMPTY_KEYS = new Set(['alerts', 'rivalAlerts']);

// 공개 허용 키. 여기에 없는 ASCII 키는 기본 거부한다.
export const ALLOWLIST = new Set((
'_note _robots action actions admin_url age_hours allow alt analyze artifact asOf at author badge baseline ' +
'brand budget byCohort by_cohort category category2 channel checkedAt checked_at claim claims cohort cohorts ' +
'comparable compare competitors confidence count coupon created_at currency current currentPrice d date days ' +
'deals dedupe delivery detail details discount div dropped dt duplicateOf durationMs ean enabled end enuri ' +
'error errors estimated estimated_unit_price event events evidence excluded expires_at exportedAt externalUrl ' +
'facet facets fallback fetchedAt file files firstSeenAt free generated generatedAt generated_at group groups ' +
'gtin history hotdeal id image image_url img inStock index items k key keywords kind label lastSeenAt latest ' +
'latency_ms limit link list liveDate livePrice liveStatus logo mall matched_at media media_blocklist merged ' +
'method min_unit_price model name note ok option options origin pages parse_errors path pct perUnit platform ' +
'platforms price priceDate priceNow price_unit prices product products provider qty quantity range rating ' +
'ratings reason recommended ref reference region related removed rival rivalPrice rivals sale score search ' +
'seller series shipping shop shops size slug source sources state stats status stock stores summary t tag tags ' +
'thumbnail tier timestamp title total totals trend trending type u unit unitLabel unitPrice unit_price updated ' +
'updatedAt updated_at url urls value vendor version videos visibility watch window withPrice year ' +
'crossPlatforms cross_platforms rival_count rival_min rival_max rival_min_unit_price current_unit_price ' +
'market_price market_unit_price lowest lowestPrice lowest_unit_price checked checked_date as_of generated_on ' +
'bin bugs bundledDependencies config cpu dependencies description dev devDependencies engines exports files ' +
'funding hasInstallScript homepage imports integrity jest babel browserslist eslintConfig license libc ' +
'main optional optionalDependencies os overrides packages peer peerDependencies prettier private publishConfig ' +
'repository resolutions resolved scripts sideEffects type version workspaces'
).split(' '));
const isDynamicKey = (k) => !/^[A-Za-z_][A-Za-z0-9_]*$/.test(k) || /^[a-f0-9]{16,}$/i.test(k) || /^[a-z]{1,12}[0-9]{1,6}$/.test(k);
export function isPersonalKey(key, file) {
if (PERSONAL_PATTERNS.some((re) => re.test(key))) return true;
const ctx = CONTEXTUAL[file] || [];
return ctx.includes(key);
}

function cleanHistory(rows) {
if (!Array.isArray(rows)) return rows;
return rows.filter((r) => {
if (Array.isArray(r)) return !isBought(r);
if (!r || typeof r !== 'object') return false;
if (r.source) return !isBought(r);
return PUBLIC_HISTORY_NOTES.has(r.note);
}).map((r) => {
if (r && !Array.isArray(r) && typeof r === 'object' && r.note && !PUBLIC_HISTORY_NOTES.has(r.note)) {
const c = { ...r }; delete c.note; return c;
}
return r;
});
}

export function cleanPublicData(node, file) {
if (Array.isArray(node)) return node.map((x) => cleanPublicData(x, file));
if (!node || typeof node !== 'object') return node;
const out = {};
for (const [k, v] of Object.entries(node)) {
if (EMPTY_KEYS.has(k)) { out[k] = Array.isArray(v) ? [] : {}; continue; }
if (isPersonalKey(k, file)) continue;
if (k === 'history') { out[k] = cleanHistory(v); continue; }
out[k] = cleanPublicData(v, file);
}
return out;
}

function specialFile(file, data) {
if (!data || typeof data !== 'object' || Array.isArray(data)) return data;
if (file === 'data/renewal.json') {
const out = { ...data, products: [], groups: [], details: {}, prices: {}, series: {}, rivalAlerts: [], visibility: 'private-api' };
delete out.stats;
return out;
}
if (file === 'data/renewal_alerts.json') return { ...data, alerts: [], visibility: 'private-api' };
if (file === 'data/d1_baseline.json') { const out = { ...data, visibility: 'private-api' }; delete out.counts; return out; }
return data;
}

export function scanData(node, file, violations, trail) {
if (Array.isArray(node)) { node.forEach((x, i) => scanData(x, file, violations, trail)); return; }
if (!node || typeof node !== 'object') return;
for (const [k, v] of Object.entries(node)) {
if (isPersonalKey(k, file)) violations.push(file + ': personal key ' + k);
else if (!ALLOWLIST.has(k) && !isDynamicKey(k)) violations.push(file + ': key not in allowlist ' + k);
if (k === 'history' && Array.isArray(v)) {
for (const r of v) {
if (Array.isArray(r)) { if (isBought(r)) violations.push(file + ': personal history row'); }
else if (r && typeof r === 'object') {
if (r.source && isBought(r)) violations.push(file + ': personal history row');
else if (!r.source && r.note && !PUBLIC_HISTORY_NOTES.has(r.note)) violations.push(file + ': personal history note');
}
}
}
scanData(v, file, violations, trail + '.' + k);
}
}

function publicFiles(root) {
let listed = [];
try { listed = execSync('git ls-files', { cwd: root, encoding: 'utf8' }).split('\n').filter(Boolean); } catch { listed = FILES.slice(); }
const keep = listed.filter((f) =>
/^data\/.+\.json$/.test(f) || /^[^/]+\.json$/.test(f) || /^[^/]+\.html$/.test(f) ||
/^tracker\/.+\.html$/.test(f) || /^data\/.+\.html$/.test(f));
return [...new Set([...FILES, ...keep])].filter((f) => fs.existsSync(path.join(root, f)));
}

// HTML 인라인 JSON 블롭(배열/객체) 찾기: 문자열을 존중하며 괄호 균형을 맞춘다.
function jsonBlobs(text) {
const blobs = [];
for (let i = 0; i < text.length; i++) {
const ch = text[i];
if (ch !== '{' && ch !== '[') continue;
let depth = 0, inStr = false, esc = false, end = -1;
for (let j = i; j < text.length; j++) {
const c = text[j];
if (inStr) { if (esc) esc = false; else if (c === '\\') esc = true; else if (c === '"') inStr = false; continue; }
if (c === '"') inStr = true;
else if (c === '{' || c === '[') depth++;
else if (c === '}' || c === ']') { depth--; if (depth === 0) { end = j; break; } }
}
if (end < 0) continue;
const raw = text.slice(i, end + 1);
if (raw.length < 80 || !raw.includes('":')) continue;
try { const data = JSON.parse(raw); blobs.push({ start: i, end: end + 1, raw, data }); i = end; } catch { /* JSON 아님 */ }
}
return blobs;
}

function processHtml(file, text, check, violations) {
let out = text;
const blobs = jsonBlobs(text);
for (const b of [...blobs].reverse()) {
if (check) scanData(b.data, file, violations, '');
else {
const cleaned = JSON.stringify(cleanPublicData(b.data, file));
out = out.slice(0, b.start) + cleaned + out.slice(b.end);
}
}
if (check) {
for (const m of text.matchAll(/"([A-Za-z_][A-Za-z0-9_]*)"\s*:/g)) {
if (isPersonalKey(m[1], file)) violations.push(file + ': personal key ' + m[1]);
}
}
return out;
}

export function run(root, check) {
const violations = [];
let changed = 0;
for (const file of publicFiles(root)) {
const abs = path.join(root, file);
const text = fs.readFileSync(abs, 'utf8');
if (file.endsWith('.html')) {
const out = processHtml(file, text, check, violations);
if (!check && out !== text) { fs.writeFileSync(abs, out); changed++; console.log('stripped ' + file); }
continue;
}
let data;
try { data = JSON.parse(text); } catch { violations.push(file + ': invalid JSON'); continue; }
if (check) {
scanData(data, file, violations, '');
if (file === 'data/renewal.json' && data && Array.isArray(data.products) && data.products.length) {
violations.push(file + ': renewal product list must be empty in public artifact');
}
} else {
const cleaned = cleanPublicData(specialFile(file, data), file);
const pretty = /^\{\s*\n/.test(text) || /^\[\s*\n/.test(text);
const out = (pretty ? JSON.stringify(cleaned, null, 2) : JSON.stringify(cleaned)) + '\n';
if (out !== text) { fs.writeFileSync(abs, out); changed++; console.log('stripped ' + file); }
}
}
return { violations, changed };
}

function main() {
const check = process.argv.includes('--check');
const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const { violations, changed } = run(root, check);
if (check) {
const uniq = [...new Set(violations)];
if (uniq.length) { console.error('public artifact privacy check FAILED (' + uniq.length + '):'); uniq.slice(0, 200).forEach((v) => console.error(' - ' + v)); process.exit(1); }
console.log('public artifact privacy check passed');
} else console.log('stripped files: ' + changed);
}
if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) main();
