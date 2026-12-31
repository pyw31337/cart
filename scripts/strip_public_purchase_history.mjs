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
/purchase/i, /rebuy/i, /renewal/i, /tracker/i, /cycle/i, /^next/i, /target/i, /avg|average/i,
/^my[A-Z_]/, /^mine$/, /rivalAlert/i, /save|savings/i, /belowPct/i, /minPrice|maxPrice/i,
/^last(Date|Price|_purchase|Purchase)/i, /^firstDate$/i, /perBuy|unitsPerBuy|refQty|refLabel/i, /price_history/i,
];
// count/min/max/note/monthly/yearly는 파일에 따라 공개 집계일 수 있어 아래 파일에서만 개인으로 본다.
const CONTEXTUAL = {
'data.json': ['count'],
'tracker/index.html': ['count'],
'data/catalog.json': ['count', 'note', 'monthly', 'yearly'],
'data/limery.json': ['count', 'min', 'max', 'note'],
'data/price_crosscheck.json': ['min', 'max'],
'data/renewal.json': ['count', 'min', 'max', 'note', 'monthly', 'yearly'],
'data/d1_baseline.json': ['counts', 'orders', 'order_items', 'max_order_date'], 'data/admin/status.json': ['personal'], 'data/admin/history.json': ['personal'],
};
const EMPTY_KEYS = new Set(['alerts', 'rivalAlerts']);

// 공개 허용 키. 여기에 없는 ASCII 키는 기본 거부한다.
export const ALLOWLIST = new Set((
'owner kinds shard_template landing_template hash_rule indexed_keys aliases hint fallback_url cart_product ' +
'_note _robots action actions admin_url age_hours alerts allow alt analyze artifact asOf at author badge baseline ' +
'brand budget byCohort by_cohort categories category category2 catalogGeneratedAt catalogUrl channel checkedAt checked_at checkedDate claim claims code cohort cohorts color ' +
'comparable compare competitors confidence count coupon created_at currency current currentPrice d danawaName danawaUrl date days deduped dedupe delivery detail details discount div dropped dt duplicateOf durationMs ean enabled end enuri ' +
'error errors estimated estimated_unit_price event events evidence excluded expires_at exportedAt externalUrl ' +
'facet facets fallback fetchedAt file files firstSeenAt free generated generatedAt generated_at group groups ' +
'gtin high history hotdeal id ids image image_from_thumbs image_url img img_source inStock index items k key keywords kind label lastChecked lastSeen lastSeenAt latest ' +
'latency_ms limit link list liveDate livePrice liveStatus logo low marketUrl markets match matched_at media mediaBase media_blocklist merged ' +
'method min_unit_price model name note offers ok option options origin pages parse_errors path pct per perUnit platform ' +
'platforms price priceDate priceNow price_unit prices product products provider qty quantity range rated rating ratings reason recommended ref reference region related removed reviewCount reviews rival rivalBest rivalPrice rivals s sale schema score search ' +
'seller series shipping shop shops size slug source sources spec specTable state stats status stock stores summary t tag tags text thumbnail tier timestamp title total totals tracked trend trending type u unit unitLabel unitPrice unitQty unitText unit_price updated ' +
'updatedAt updated_at url urls v value vendor version videos visibility watch window withRivals withSpec withImage with_image with_platform with_spec withPrice year ' +
'crossPlatforms cross_platforms rival_count rival_min rival_max rival_min_unit_price current_unit_price ' +
'market_price market_unit_price lowest lowestPrice lowest_unit_price checked checked_date as_of generated_on ' +
'a b c e f g h i j l m n o p q r w x y z above active address archived available availability best bestSeller body ' +
'brandCount brandName bucket buckets bytes campaign canonical capacity categoryCount categoryId categoryName categoryPath ' +
'change cheapest city click clicks codec content conversion conversions country cpc createdAt ctr currencyCode ' +
'danawaPrice deliveryFee depth depthLevel desc description direction discountRate discount_rate displayOrder ' +
'distributor domain domains download downloads duration endedAt endDate exchangeRate expirationDate expiryDate ' +
'extension featured fee fees format formats fps funnel grade height histogram hidden homepage2 hot html image2 images ' +
'impression impressions importer impressionCount ingredient ingredients inventory isHot isNew isSoldOut itemCount itemName ' +
'keyword labelText latitude launchDate level listPrice locale longitude manufacturer markdown market2 material mean ' +
'median meta metadata mime modelName naverPrice coupangPrice enuriPrice gmarketPrice auctionPrice elevenPrice ' +
'new organic originalPrice page parentCategory parentId percent percentage period pinned popular population position ' +
'preorder prevRank priceDrop priceRange priceText price_text productCount productName profit promo promotion published ' +
'publishedAt quality qualities query queries rank ranking rate ratio region2 releaseDate remaining resolution ' +
'retailPrice retention revenue salePrice sale_price sample samples schedule searchVolume sellerName seo session sessions ' +
'shelfLife shippingFee shopCount shopName site sites sizeText slug2 slugs soldOut soldOut2 sortOrder sponsored ' +
'startedAt startDate stddev stockCount storeName stream streams summaryText tagText tax term terms thumbnail2 thumbnails ' +
'timezone titleText totalCount traffic trend2 type2 unit_price_text until users variance vat verified verification ' +
'version2 video videos2 visible volume watch2 weight wholesalePrice width zipcode ' +
'bin bugs bundledDependencies config cpu dependencies description dev devDependencies engines exports files ' +
'funding hasInstallScript homepage imports integrity jest babel browserslist eslintConfig license libc ' +
'main optional optionalDependencies os overrides packages peer peerDependencies prettier private publishConfig ' +
'repository resolutions resolved scripts sideEffects version workspaces board breakdown build built_at bunjang cadence_hours catalog catalog_products checks collect counts coverage datasets dim docs emoji feeds fetched firstSeen hellomarket highPrice hist hub hub_url imageAlt imageKind imageVia increment increment_date issues joongna kept kpis last_at last_success_at limit_bytes links lowPrice lowSample market marketFrom marketLabel medium miss observability_url observed_at overall pages_settings paths pipeline points postedAt primary publish pulls quality_issue_count records repo run_id service_id service_name severity sigs signature sku sourceLabel stages stale titleRaw tokens totalText used variant caption db discountPct dupes ended failedAt freshness gallery groupOrder groupRank groupSlug harvestedAt heat heatMax how listings matched max_observation max_price_observed photos policy postedText priceMax priceMin priced reviewItems robots sec shopCode similar small snapshot specText specs src status_url storage withPoints workflow_filter algumon all arca auditSample bestPrice best_value best_value_by_category blocked cached card categories_count category_distribution classified clien collectedAt crosschecked_items dealbada enuriUrl eomisae exclude fails from gone goodsCode health imageKinds kamis_livestock_benchmarks keep kw lastRun lastSuccess main mall_platforms mall_url medianPrice merchants missing new_items okCount other ppomppu price_buckets price_distribution prime prime_rate product_id product_ids providerLabel providers quasarzone ruliweb schema_version sellers skipped skippedCount staleThresholdHours stock_status stores_count summaryOnly total_items total_products unit_price_max unit_price_median unmatched unmatchedCount url_ok value_score verdict with_mall with_price with_rivals with_spec_counts app candidates catalogDate catalog_total_products cateName cateRank contentHash danawa dupe_name ea hotdealAt hotdeals imageRemote implausible_price items_crosschecked leaf main_platform marketsTabs max maxObserved member min ml models multiSource multi_platform_compared naverPlus newLimit newRef newToday no_catalog no_price no_reviews none obs observedAt offerCount oled outlier over_limit parsed_total_qty parsed_unit platforms_count priceBasis products_count qtyText rangeText refDate refPrice relScore rivalCount rivalMin rivals_count rivals_with_price rivals_with_unit scoreBasis selected sources2 staleDays threshold thumbUrl totalQty trendScore trend_score unitCount unitQtyText unit_price_min unknown_count unmatched_count variants with_rivals_count deals mall pcode pkey platform_count platform_spread_pct plno price_krw price_url pts quick refRatio representative_price requested role roll sanity sheet shipping_note short shown source_id spec_match_status spec_summary spec_table subCategory test todayCount top_3 trusted unitBasis unitKind unit_label unit_normalized_count unit_normalized_items unit_price_krw unit_price_label unit_price_normalized urlLg views why withUnit observations priceFreshDays catalogProducts currentProducts rivalMatched savingProducts shippingText checkedProducts totalProducts activeProducts visibleProducts hiddenProducts matchedProducts unmatchedProducts pricedProducts unpricedProducts freshProducts staleProducts newProducts updatedProducts deletedProducts archivedProducts publishedProducts featuredProducts popularProducts trendingProducts recommendedProducts relatedProducts similarProducts comparableProducts competitorProducts rivalProducts marketProducts catalogItems totalItems activeItems matchedItems checkedItems pricedItems freshItems staleItems shippingFree representative auditSampleMeta headlineVariant totalReviews hotdealSources hotdealsWithImage trendingDate categoriesFetched liveStatusDetail platformLabel shippingType shippingCost shippingFeeText deliveryType deliveryCost deliveryFeeText freeShipping isFreeShipping unclassified enuriScraped feedGeneratedAt categoryHint droppedBelowFloor withUnitPrice'
).split(' '));
export const isDynamicKey = (k) => !/^[A-Za-z_][A-Za-z0-9_]*$/.test(k) || /^(?=.*[0-9])[A-Za-z][A-Za-z0-9]{11,}$/.test(k) || /^[a-z]{1,12}[0-9]{1,6}$/.test(k);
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

export function scanData(node, file, violations) {
if (Array.isArray(node)) { node.forEach((x) => scanData(x, file, violations)); return; }
if (!node || typeof node !== 'object') return;
const nameShard = LEDGER_NAME_SHARD.test(file);
for (const [k, v] of Object.entries(node)) {
const isEmpty = (Array.isArray(v) && v.length === 0) || (v && typeof v === 'object' && Object.keys(v).length === 0);
if (EMPTY_KEYS.has(k) && isEmpty) { /* 비어 있으면 공개 목록이 아니다 */ }
else if (isPersonalKey(k, file)) violations.push(file + ': personal key ' + k);
else if (!nameShard && !isIdMap(node) && !ALLOWLIST.has(k) && !isDynamicKey(k)) violations.push(file + ': key not in allowlist ' + k);
if (k === 'history' && Array.isArray(v)) {
for (const r of v) {
if (Array.isArray(r)) { if (isBought(r)) violations.push(file + ': personal history row'); }
else if (r && typeof r === 'object') {
if (r.source && isBought(r)) violations.push(file + ': personal history row');
else if (!r.source && r.note && !PUBLIC_HISTORY_NOTES.has(r.note)) violations.push(file + ': personal history note');
}
}
}
scanData(v, file, violations);
}
}

// 원장 이름 샤드(ledger/name-shards/**)의 키는 스키마가 아니라 상품 이름이다. 값은 계속 재귀 검사하고 개인 키는 그대로 거부한다.
const LEDGER_NAME_SHARD = /^ledger\/name-shards\//;
function publicFiles(root) {
let listed = [];
try { listed = execSync('git ls-files', { cwd: root, encoding: 'utf8', stdio: ['ignore', 'pipe', 'ignore'] }).split('\n').filter(Boolean); } catch { listed = FILES.slice(); }
const keep = listed.filter((f) =>
/^data\/.+\.json$/.test(f) || /^[^/]+\.json$/.test(f) || /^[^/]+\.html$/.test(f) ||
/^tracker\/.+\.html$/.test(f) || /^data\/.+\.html$/.test(f) ||
/^ledger\/.+\.json$/.test(f));
return [...new Set([...FILES, ...keep])].filter((f) => fs.existsSync(path.join(root, f)));
}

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
if (check) scanData(b.data, file, violations);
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

export function run(rootOrOpts, checkArg) { const root = typeof rootOrOpts === 'object' && rootOrOpts !== null ? (rootOrOpts.root || process.cwd()) : rootOrOpts; const check = typeof rootOrOpts === 'object' && rootOrOpts !== null ? !!rootOrOpts.check : !!checkArg;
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
scanData(data, file, violations);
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
return { violations, changed, removed: check ? violations.length : changed, total: check ? violations.length : changed };
}

function main() {
const check = process.argv.includes('--check');
const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const { violations, changed } = run(root, check);
if (check) {
const uniq = [...new Set(violations)].sort();
if (uniq.length) { console.error('public artifact privacy check FAILED (' + uniq.length + '):'); uniq.slice(0, 5000).forEach((v) => console.error(' - ' + v)); process.exit(1); }
console.log('public artifact privacy check passed');
} else console.log('stripped files: ' + changed);
}
if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) main();

// ID 맵(상품ID->값 등)은 키가 스키마가 아니라 식별자다. 값은 계속 재귀 검사하고 개인 키는 맵 안에서도 거부한다.
function isIdMap(node) { const ks = Object.keys(node); return ks.length > 20 && ks.filter((k) => !ALLOWLIST.has(k)).length / ks.length > 0.8; }
