// tests/trending.js — 인기 상품 대량 카탈로그(누적) 정적 데이터·화면 검증.
//   실제 수집 결과(data/trending.json·trending_details.json·trending_series.json·groups.json)와
//   화면 연결이 계약을 지키는지 본다.
//   값이 없으면 비어 있어야 하고(정가·할인율), 지어낸 값이 들어가면 실패한다.
const fs = require('fs');
const path = require('path');

const ROOT = path.join(__dirname, '..');
const D = JSON.parse(fs.readFileSync(path.join(ROOT, 'data/trending.json'), 'utf8'));
const S = JSON.parse(fs.readFileSync(path.join(ROOT, 'data/trending_series.json'), 'utf8'));
const T = JSON.parse(fs.readFileSync(path.join(ROOT, 'data/trending_details.json'), 'utf8'));
const idx = fs.readFileSync(path.join(ROOT, 'index.html'), 'utf8');
const hub = fs.readFileSync(path.join(ROOT, 'hub/index.html'), 'utf8');
const js = fs.readFileSync(path.join(ROOT, 'assets/trending.js'), 'utf8');

let fail = 0;
const ok = (c, m) => { if (!c) { fail++; console.log('FAIL', m); } else console.log('ok  ', m); };
const CODES = new Set(['food', 'digital', 'beauty', 'living', 'interior', 'sports', 'pet', 'baby', 'books', 'auto', 'coupon', 'etc']);
const DATE = /^\d{4}-\d{2}-\d{2}$/;
const items = D.items || [];
const details = (T && T.items) || {};
const collectPy = fs.readFileSync(path.join(ROOT, 'scripts/collect_trending.py'), 'utf8');
const limitM = collectPy.match(/DEFAULT_LIMIT\s*=\s*(\d+)/);
const LIMIT = limitM ? Number(limitM[1]) : 2000;

/* 1. 목록 계약 — 누적 카탈로그 */
ok(D.ok === true && DATE.test(D.date), '오늘 날짜의 수집본');
ok(items.length >= 500, '상품 500개 이상 (' + items.length + ')');
ok(items.length <= LIMIT, '상품 수 상한(수집기 DEFAULT_LIMIT ' + LIMIT + ') 안 (' + items.length + ')');
ok(D.count === items.length, 'count == items 길이');
ok(D.todayCount === items.filter((i) => i.lastSeen === D.date).length, 'todayCount == 오늘 관측 수 (' + D.todayCount + ')');
// 일부 원천(에누리 카테고리·카탈로그)이 막힌 날은 수집기가 상태 파일에 partial 로 남기고
// 성공한 원천(마켓 순위)의 결과만 저장한다 — 그날은 200개 기준 대신 경고만 남긴다.
const STATUS_PATH = path.join(ROOT, 'data/trending_collect_status.json');
const ST = fs.existsSync(STATUS_PATH) ? JSON.parse(fs.readFileSync(STATUS_PATH, 'utf8')) : null;
const partialToday = !!(ST && ((ST.outcome === 'partial' && ST.savedPartial === true && ST.date === D.date)
  // 수집이 전부 실패해 직전 데이터를 유지한 경우 — 유지된 데이터가 앞서 partial 로 저장된 날일 수 있다.
  || (ST.outcome === 'kept_previous' && ST.keptPrevious === true && D.collectOutcome === 'partial')));
if (partialToday && D.todayCount < 200) {
  console.log('warn 오늘 관측 ' + D.todayCount + '개 < 200 — 일부 원천 실패(partial)로 기록됨: ' + (ST.message || ''));
  if (process.env.GITHUB_ACTIONS === 'true') console.log('::warning::trending 오늘 관측 ' + D.todayCount + '개 < 200 (일부 원천 실패, 성공한 원천만 저장)');
} else {
  ok(D.todayCount >= 200, '오늘 관측 200개 이상 (' + D.todayCount + ')');
}
if (ST) {
  ok(['ok', 'partial', 'kept_previous'].includes(ST.outcome), '수집 상태 outcome 값 (' + ST.outcome + ')');
  ok(typeof ST.checkedAt === 'string' && /\+09:00$/.test(ST.checkedAt), '수집 상태 확인 시각 KST 표기 (' + ST.checkedAt + ')');
  ok(ST.sources && typeof ST.sources === 'object', '수집 상태 원천별 기록');
  if (ST.outcome === 'kept_previous') console.log('warn 마지막 수집은 실패해 직전 데이터를 유지함: ' + (ST.message || ''));
}
ok(!!D.snapshot && /기준/.test(D.snapshot), '기준 시각 표기');
ok(!!D.source && /에누리/.test(D.source.name), '출처 표기(에누리)');
ok(Array.isArray(D.categoriesFetched) && D.categoriesFetched.length >= 8, '카테고리 랭킹 ' + (D.categoriesFetched || []).length + '곳');

/* 2. 상품 한 건의 필수 필드 (집계해서 한 번에 보고) */
const ids = new Set();
const bad = {
  id: 0, dup: 0, title: 0, price: 0, nulls: 0, rating: 0, reviews: 0, code: 0, catName: 0,
  shop: 0, rank: 0, cate: 0, catalog: 0, url: 0, lastSeen: 0, source: 0, group: 0, heat: 0,
};
items.forEach((it) => {
  if (!/^enuri-\d+$/.test(String(it.id))) bad.id++;
  if (ids.has(it.id)) bad.dup++;
  ids.add(it.id);
  if (!(typeof it.title === 'string' && it.title.length > 3)) bad.title++;
  if (!(Number.isInteger(it.price) && it.price > 0 && it.price >= 500)) bad.price++;
  if (it.originalPrice !== null || it.discountRate !== null) bad.nulls++;
  if (!(it.rating === null || (it.rating > 0 && it.rating <= 5))) bad.rating++;
  if (!(it.reviewCount === null || (Number.isInteger(it.reviewCount) && it.reviewCount >= 0))) bad.reviews++;
  if (!CODES.has(it.category)) bad.code++;
  if (!(typeof it.categoryName === 'string' && it.categoryName.length > 0)) bad.catName++;
  if (!(typeof it.shopName === 'string' && it.shopName.length > 0)) bad.shop++;
  if (!(it.rank === null || (Number.isInteger(it.rank) && it.rank >= 1))) bad.rank++;
  if (!(it.cateRank === null || (Number.isInteger(it.cateRank) && it.cateRank >= 1))) bad.cate++;
  if (!/^https:\/\/mobile\.enuri\.com\/catalog\/\d+$/.test(it.catalogUrl)) bad.catalog++;
  if (!/^https?:\/\//.test(it.url)) bad.url++;
  if (!DATE.test(it.lastSeen || '') || !DATE.test(it.firstSeen || '')) bad.lastSeen++;
  if (it.source !== 'best' && it.source !== 'cate') bad.source++;
  if (!it.group || !it.groupSlug || !Number.isInteger(it.groupRank) || it.groupRank < 1) bad.group++;
  if (!(typeof it.heat === 'number' && it.heat >= 0 && it.heat <= 1)) bad.heat++;
});
Object.entries(bad).forEach(([k, n]) => ok(n === 0, '상품 필수 필드 ' + k + ' (' + n + '개 이상)'));

/* 3. 후기·스펙(상세 파일) */
let withReview = 0, withSpec = 0, withRating = 0, withImage = 0;
let badReview = 0;
items.forEach((it) => {
  if (it.rating) withRating++;
  if (it.image) withImage++;
  const d = details[it.id] || {};
  const rs = d.reviews || [];
  if (rs.length) withReview++;
  if ((d.specs || []).length) withSpec++;
  rs.forEach((r) => {
    if (!(typeof r.text === 'string' && r.text.trim().length >= 2)) badReview++;
    if (!(r.rating === null || r.rating === undefined || (r.rating > 0 && r.rating <= 5))) badReview++;
    if (!DATE.test(r.date || '')) badReview++;
  });
});
ok(withReview === items.length, '모든 상품에 실제 후기 (' + withReview + '/' + items.length + ')');
ok(badReview === 0, '후기 본문·별점·날짜 형식 (' + badReview + '개 이상)');
ok(withSpec / items.length > 0.9, '스펙 보유 90% 이상 (' + withSpec + ')');
ok(withRating / items.length > 0.95, '평점 보유 95% 이상 (' + withRating + ')');
ok(withImage / items.length > 0.95, '사진 보유 95% 이상 (' + withImage + ')');
ok(Object.keys(details).length >= items.length, '상세 파일에 모든 상품 기록');

/* 4. 사진 파일 */
const mediaDir = path.join(ROOT, 'assets/trending-media');
let missing = 0, notWebp = 0, big = 0, small = 0;
items.forEach((it) => {
  if (!it.image) return;
  const p = path.join(ROOT, it.image);
  if (!fs.existsSync(p)) { missing++; return; }
  const sz = fs.statSync(p).size;
  if (sz < 400 || sz > 120 * 1024) big++;
  if (sz <= 400) small++;
  const head = fs.readFileSync(p).subarray(0, 12).toString('latin1');
  if (!(head.startsWith('RIFF') && head.slice(8, 12) === 'WEBP')) notWebp++;
});
ok(missing === 0, '사진 파일 존재 (' + missing + '개 누락)');
ok(notWebp === 0, '사진 WebP 시그니처 (' + notWebp + '개 이상)');
ok(big === 0 && small === 0, '사진 용량 0.4~120KB');
const files = fs.existsSync(mediaDir) ? fs.readdirSync(mediaDir).filter((f) => f.endsWith('.webp')) : [];
const total = files.reduce((a, f) => a + fs.statSync(path.join(mediaDir, f)).size, 0);
ok(files.length >= items.length, '사진 파일 수 ≥ 상품 수 (' + files.length + ')');
ok(total < 40 * 1024 * 1024, '사진 총량 40MB 미만 (' + (total / 1024 / 1024).toFixed(2) + 'MB)');
ok(total / Math.max(1, files.length) < 30 * 1024, '사진 평균 30KB 미만 (' + Math.round(total / files.length / 1024) + 'KB)');

/* 5. 여론 합계·분류 */
ok((D.categories || []).reduce((a, c) => a + c.count, 0) === items.length, '분류 합계 = 상품 수');
ok((D.shops || []).reduce((a, c) => a + c.count, 0) === items.length, '판매처 합계 = 상품 수');
ok((D.shops || []).length >= 5, '판매처 5곳 이상 (' + (D.shops || []).length + ')');
ok((D.categories || []).length >= 5, '분류 5종 이상');
ok(new Set((D.categories || []).map((c) => c.name)).size === (D.categories || []).length, '분류 이름 중복 없음');
ok(new Set(items.map((i) => i.cateName).filter(Boolean)).size >= 8, '카테고리 랭킹 종류 8가지 이상');

/* 6. 시계열 계약 — 누적 보존 */
ok(Object.keys(S.series || {}).length >= items.length, '시계열에 모든 상품 (' + Object.keys(S.series || {}).length + ')');
ok(S.days === 180, '보관 180일');
let badPoints = 0, todayPoints = 0, staleToday = 0, noPoints = 0;
Object.entries(S.series || {}).forEach(([id, rec]) => {
  const pts = rec.points || [];
  if (!pts.length) noPoints++;
  pts.forEach((p) => {
    if (!Array.isArray(p) || p.length !== 2 || !DATE.test(p[0]) || !(p[1] > 0)) badPoints++;
    if (p[0] === D.date) todayPoints++;
  });
  const item = items.find((x) => x.id === id);
  if (!item) return;
  const last = pts[pts.length - 1];
  if (item.lastSeen === D.date) {
    if (!pts.some((p) => p[0] === D.date)) badPoints++;
    else if (pts.filter((p) => p[0] === D.date)[0][1] !== item.price) badPoints++;
  } else if (pts.some((p) => p[0] === D.date)) {
    // 순위 밖 상품은 가격 직접 갱신(#48)으로 오늘 점이 찍힌다 — 그 점은 현재 가격과 같아야 한다.
    if (pts.filter((p) => p[0] === D.date)[0][1] !== item.price) staleToday++;
  }
});
ok(badPoints === 0, '시계열 점 형식·오늘 가격 일치 (' + badPoints + '개 불일치)');
ok(staleToday === 0, '오늘 관측 안 한 상품에 오늘 점 없음 (' + staleToday + ')');
ok(todayPoints >= D.todayCount, '오늘 점 수 ≥ 오늘 관측 수 (' + todayPoints + ')');

/* 7. 지어낸 값 금지 */
const raw = JSON.stringify(D).toLowerCase();
['샘플 상품', '더미', 'lorem ipsum', 'example.com', 'placeholder'].forEach((w) => {
  ok(raw.indexOf(w) < 0, '가짜 데이터 표현 없음: ' + w);
});
ok(!/00000원|가격 미정/.test(JSON.stringify(D)), '미정 가격 없음');

/* 8. 화면 연결 */
const homejs = fs.readFileSync(path.join(ROOT, 'assets/home.js'), 'utf8');
const catjs = fs.readFileSync(path.join(ROOT, 'assets/catalog-page.js'), 'utf8');
const catalogJs = fs.readFileSync(path.join(ROOT, 'assets/catalog.js'), 'utf8');
ok(idx.includes('id="topGrid"') && homejs.includes('data/groups.json'), '홈이 잘 팔리는 품목(품목군)을 그린다');
ok(/picked\s*=\s*picked\.slice\(0,\s*8\)/.test(homejs), '홈 잘 팔리는 품목 타일은 8개 고정 (7b5aa84)');
ok(catjs.includes('data/groups.json') && catjs.includes('groupRank'), '카탈로그가 품목군·순위를 그린다');
const imageError = String.raw`onerror="this.style.display=\'none\';this.parentNode.classList.add(\'noimg\')"`;
ok(catalogJs.split(imageError).length - 1 === 2, '깨진 카탈로그 사진은 숨기고 일반 썸네일로 바꾸지 않음');
const missingMediaThumbs = '(p.media || !THUMBS ? "" : THUMBS.attr([p.danawaName, p.name]))';
ok(catalogJs.split(missingMediaThumbs).length - 1 === 2, '일반 썸네일은 카드·상세 모두 media가 없을 때만 사용');
ok(!/<select[\s>]/i.test(idx) && !/<select[\s>]/i.test(fs.readFileSync(path.join(ROOT, 'catalog/index.html'), 'utf8')), 'OS 기본 select 없음');
ok(!/onclick=/i.test(idx), '인라인 onclick 없음');
ok(!/\balert\(|\bconfirm\(|\bprompt\(/.test(js), 'alert/confirm/prompt 없음');
ok(!/title="/.test(js), 'OS title 속성 없음');
ok(/data\/trending\.json/.test(js) && /data\/trending_series\.json/.test(js), '정적 JSON 두 개를 읽음');
ok(/data\/trending_details\.json/.test(js), '상세 파일을 필요할 때 읽음');
ok(/ensureDetails/.test(js) && /tr-sec-reviews/.test(js), '상세 후기·스펙 지연 로드');
ok(/마지막 관측/.test(js) && /tr-stale/.test(js), '누적 상품의 마지막 관측일 표시');
ok(!/\/api\/private\//.test(js), '개인 API 를 부르지 않음(공개 화면에서도 동작)');

/* 9. 품목군별 랭킹 계약 — 모든 상품이 품목군과 순위를 갖는다 */
const G = JSON.parse(fs.readFileSync(path.join(ROOT, 'data/groups.json'), 'utf8'));
ok(G.ok === true && G.date === D.date, '품목군 데이터가 오늘 수집본');
ok(Array.isArray(G.groups) && G.groups.length >= 20, '품목군 20개 이상 (' + (G.groups || []).length + ')');
const flat = (G.groups || []).reduce((a, g) => a.concat(g.items || []), []);
ok(G.totals && G.totals.items === flat.length, '품목군 합계 = 실제 상품 수 (' + flat.length + ')');
ok(G.totals.trending === items.length, '인기 상품 전부 품목군에 포함 (' + G.totals.trending + '/' + items.length + ')');
ok(G.totals.catalog >= 250, '내 구매 카탈로그 포함 (' + G.totals.catalog + ')');
ok(G.totals.unclassified <= Math.ceil(flat.length * 0.02), '이름만으로 분류 불가 2% 이하 (' + G.totals.unclassified + ')');

let badGroup = 0, badRank = 0, badItem = 0;
const seenId = new Set();
const labels = new Set();
(G.groups || []).forEach((g) => {
  ok(!!g.slug && !!g.label && !!g.emoji, '품목군 이름·이모지 ' + g.label);
  ok(!labels.has(g.label), '품목군 이름 중복 없음 ' + g.label);
  labels.add(g.label);
  ok(g.count === (g.items || []).length, g.label + ' count = 항목 수');
  ok(g.trending + g.catalog === g.count, g.label + ' 인기+내 구매 = 전체');
  ok(g.priced <= g.count, g.label + ' 가격 있는 항목 ≤ 전체');
  const ranks = (g.items || []).map((x) => x.groupRank).sort((a, b) => a - b);
  if (ranks.join(',') !== Array.from({ length: ranks.length }, (_, i) => i + 1).join(',')) badRank++;
  (g.items || []).forEach((it) => {
    if (it.group !== g.label || it.groupSlug !== g.slug) badGroup++;
    if (!it.id || (it.src !== 'trending' && it.src !== 'catalog') || typeof it.name !== 'string' || !it.name) badItem++;
    if (it.price !== null && !(Number.isInteger(it.price) && it.price > 0)) badItem++;
    if (!Array.isArray(it.points)) badItem++;
    seenId.add(it.src + ':' + it.id);
  });
  const prices = (g.items || []).filter((x) => x.price).map((x) => x.price);
  if (prices.length) {
    ok(g.priceMin === Math.min(...prices) && g.priceMax === Math.max(...prices), g.label + ' 가격대(최저~최고)');
  }
  ok(['food', 'digital', 'beauty', 'living', 'interior', 'sports', 'pet', 'baby', 'books', 'auto', 'coupon', 'etc'].includes(g.category), g.label + ' 대분류 코드');
});
ok(badRank === 0, '모든 품목군 순위 1..N 연속 (' + badRank + '개 이상)');
ok(badGroup === 0, '모든 상품이 자기 품목군에 속함 (' + badGroup + '개 불일치)');
ok(badItem === 0, '모든 상품 필수 필드(src·id·name·price·points) (' + badItem + '개 이상)');
ok(seenId.size === flat.length, '품목군 안 상품 키 중복 없음');

const trendInGroups = flat.filter((x) => x.src === 'trending');
ok(trendInGroups.length === items.length, '품목군 파일에 인기 상품 전부 있음');
ok(trendInGroups.every((x) => items.find((i) => i.id === x.id && i.groupRank === x.groupRank)), '인기 상품 순위가 두 파일에서 같음');
ok(!flat.some((x) => x.groupSlug === 'etc' && x.group !== '확인 필요'), "'기타' 뭉뚱그림 없음");
ok(flat.some((x) => x.src === 'catalog') && flat.some((x) => x.src === 'trending'), '인기 상품과 내 구매가 함께 묶임');
ok(flat.filter((x) => x.src === 'trending').every((x) => (x.points || []).length >= 1), '인기 상품 가격추이 점 있음');

/* 10. 화면 — 품목군별 랭킹 기본 보기 */
ok(js.includes('품목군별 랭킹') && js.includes('전체 상품'), '보기 전환(품목군별 랭킹/전체 상품)');
ok(/data\/groups\.json/.test(js), '품목군 정적 JSON 을 읽음');
ok(/tr-group/.test(js) && /tr-jump/.test(js), '품목군 섹션·바로가기 렌더');
ok(/groupRank/.test(js) && /tr-origin/.test(js), '품목군 순위·출처 배지 렌더');
ok(/관측 1일차/.test(js) && /구매 .*회/.test(js), '가격추이·구매 기록 표시');
ok(fs.readFileSync(path.join(ROOT, 'assets/catalog-page.js'), 'utf8').includes('품목군으로 묶었습니다'), '카탈로그 ⓘ 에 품목군 설명');

console.log(fail ? fail + ' FAILED' : 'TRENDING ALL PASS');
process.exit(fail ? 1 : 0);
