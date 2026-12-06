// tests/trending.js — 인기 상품 100+ 정적 데이터·화면 검증.
//   실제 수집 결과(data/trending.json·trending_series.json)와 화면 연결이 계약을 지키는지 본다.
//   값이 없으면 비어 있어야 하고(정가·할인율·평점), 지어낸 값이 들어가면 실패한다.
const fs = require('fs');
const path = require('path');

const ROOT = path.join(__dirname, '..');
const D = JSON.parse(fs.readFileSync(path.join(ROOT, 'data/trending.json'), 'utf8'));
const S = JSON.parse(fs.readFileSync(path.join(ROOT, 'data/trending_series.json'), 'utf8'));
const idx = fs.readFileSync(path.join(ROOT, 'index.html'), 'utf8');
const hub = fs.readFileSync(path.join(ROOT, 'hub/index.html'), 'utf8');
const js = fs.readFileSync(path.join(ROOT, 'assets/trending.js'), 'utf8');

let fail = 0;
const ok = (c, m) => { if (!c) { fail++; console.log('FAIL', m); } else console.log('ok  ', m); };
const CODES = new Set(['food', 'digital', 'beauty', 'living', 'interior', 'sports', 'pet', 'baby', 'books', 'auto', 'coupon', 'etc']);

/* 1. 목록 계약 */
ok(D.ok === true && /^\d{4}-\d{2}-\d{2}$/.test(D.date), '오늘 날짜의 수집본');
ok(Array.isArray(D.items) && D.items.length >= 100, '상품 100개 이상 (' + (D.items || []).length + ')');
ok(D.count === D.items.length, 'count == items 길이');
ok(!!D.snapshot && /기준/.test(D.snapshot), '기준 시각 표기');
ok(!!D.source && /에누리/.test(D.source.name), '출처 표기(에누리)');

/* 2. 상품 한 건의 필수 필드 */
const ids = new Set();
let withReview = 0, withImage = 0, withSpec = 0, withRating = 0, withSeries = 0;
D.items.forEach((it, i) => {
  const tag = it.id || ('#' + i);
  ok(!ids.has(it.id), tag + ' id 중복 없음');
  ids.add(it.id);
  ok(/^enuri-\d+$/.test(it.id), tag + ' id 규칙(enuri-카탈로그번호)');
  ok(typeof it.title === 'string' && it.title.length > 3, tag + ' 상품명');
  ok(Number.isInteger(it.price) && it.price > 0, tag + ' 판매가 양수');
  ok(it.price >= 500, tag + ' 판매가 이상치 제외(≥500원)');
  ok(it.originalPrice === null && it.discountRate === null, tag + ' 없는 값은 null(정가·할인율)');
  ok(it.rating === null || (it.rating > 0 && it.rating <= 5), tag + ' 평점 0~5 또는 null');
  ok(it.reviewCount === null || (Number.isInteger(it.reviewCount) && it.reviewCount >= 0), tag + ' 리뷰수');
  ok(CODES.has(it.category), tag + ' 분류 코드');
  ok(typeof it.categoryName === 'string' && it.categoryName.length > 0, tag + ' 분류 이름');
  ok(typeof it.shopName === 'string' && it.shopName.length > 0, tag + ' 판매처');
  ok(it.rank === null || (Number.isInteger(it.rank) && it.rank >= 1), tag + ' 순위');
  ok(/^https:\/\/mobile\.enuri\.com\/catalog\/\d+$/.test(it.catalogUrl), tag + ' 에누리 카탈로그 링크');
  ok(/^https?:\/\//.test(it.url), tag + ' 판매처 링크');
  if (it.rating) withRating++;
  if (it.reviews && it.reviews.length) {
    withReview++;
    it.reviews.forEach((r) => {
      ok(typeof r.text === 'string' && r.text.trim().length >= 2, tag + ' 후기 본문');
      ok(!r.rating || (r.rating > 0 && r.rating <= 5), tag + ' 후기 별점');
      ok(/^\d{4}-\d{2}-\d{2}$/.test(r.date || ''), tag + ' 후기 날짜');
    });
  }
  if (it.image) {
    withImage++;
    const p = path.join(ROOT, it.image);
    ok(fs.existsSync(p), tag + ' 사진 파일 존재 ' + it.image);
    ok(/\.webp$/.test(it.image), tag + ' 사진 WebP');
    const sz = fs.existsSync(p) ? fs.statSync(p).size : 0;
    ok(sz > 800 && sz < 120 * 1024, tag + ' 사진 용량 0.8~120KB (' + Math.round(sz / 1024) + 'KB)');
    const head = fs.readFileSync(p).subarray(0, 12).toString('latin1');
    ok(head.startsWith('RIFF') && head.slice(8, 12) === 'WEBP', tag + ' WebP 시그니처');
  }
  if (it.specs && it.specs.length) withSpec++;
  const ser = (S.series || {})[it.id];
  if (ser && ser.points && ser.points.length) withSeries++;
});
ok(withReview === D.items.length, '모든 상품에 실제 후기 (' + withReview + '/' + D.items.length + ')');
ok(withImage / D.items.length > 0.95, '사진 보유 95% 이상 (' + withImage + ')');
ok(withSpec / D.items.length > 0.9, '스펙 보유 90% 이상 (' + withSpec + ')');
ok(withRating / D.items.length > 0.95, '평점 보유 95% 이상 (' + withRating + ')');
ok(withSeries === D.items.length, '모든 상품이 가격 시계열에 있음');

/* 3. 여론 합계·분류 */
ok((D.categories || []).reduce((a, c) => a + c.count, 0) === D.items.length, '분류 합계 = 상품 수');
ok((D.shops || []).reduce((a, c) => a + c.count, 0) === D.items.length, '판매처 합계 = 상품 수');
ok((D.shops || []).length >= 5, '판매처 5곳 이상 (' + (D.shops || []).length + ')');
ok((D.categories || []).length >= 5, '분류 5종 이상');
ok(new Set((D.categories || []).map((c) => c.name)).size === (D.categories || []).length, '분류 이름 중복 없음');

/* 4. 시계열 계약 */
ok(Array.isArray(S.series ? Object.keys(S.series) : null) && Object.keys(S.series).length >= 100, '시계열 100개 이상');
ok(S.days === 180, '보관 180일');
let badPoints = 0, todayPoints = 0;
Object.entries(S.series).forEach(([id, rec]) => {
  (rec.points || []).forEach((p) => {
    if (!Array.isArray(p) || p.length !== 2 || !/^\d{4}-\d{2}-\d{2}$/.test(p[0]) || !(p[1] > 0)) badPoints++;
    if (p[0] === D.date) todayPoints++;
  });
  const last = (rec.points || [])[(rec.points || []).length - 1];
  if (last && last[0] === D.date) {
    const item = D.items.find((x) => x.id === id);
    if (item && last[1] !== item.price) badPoints++;
  }
});
ok(badPoints === 0, '시계열 점 형식·오늘 가격 일치 (' + badPoints + '개 불일치)');
ok(D.items.every((it) => ((S.series[it.id] || {}).points || []).some((p) => p[0] === D.date)), '모든 상품에 오늘 점이 있음');
ok(Object.keys(S.series).length >= D.items.length, '목록에서 빠진 상품의 과거 시계열도 보존 (' + Object.keys(S.series).length + ')');

/* 5. 지어낸 값 금지 */
const raw = JSON.stringify(D).toLowerCase();
['샘플 상품', '더미', 'lorem ipsum', 'example.com', 'placeholder'].forEach((w) => {
  ok(raw.indexOf(w) < 0, '가짜 데이터 표현 없음: ' + w);
});
ok(!/00000원|가격 미정/.test(JSON.stringify(D)), '미정 가격 없음');

/* 6. 사진 총량 (Git 저장소 비대화 방지) */
const mediaDir = path.join(ROOT, 'assets/trending-media');
const files = fs.existsSync(mediaDir) ? fs.readdirSync(mediaDir).filter((f) => f.endsWith('.webp')) : [];
const total = files.reduce((a, f) => a + fs.statSync(path.join(mediaDir, f)).size, 0);
ok(files.length >= 100, '사진 파일 100개 이상 (' + files.length + ')');
ok(total < 8 * 1024 * 1024, '사진 총량 8MB 미만 (' + (total / 1024 / 1024).toFixed(2) + 'MB)');
ok(total / Math.max(1, files.length) < 40 * 1024, '사진 평균 40KB 미만');

/* 7. 화면 연결 */
ok(idx.includes('id="trending"') && idx.includes('data-trending'), '공개 카탈로그에 인기 섹션');
ok(idx.includes('assets/trending.js'), '공개 카탈로그가 모듈을 불러옴');
ok(hub.includes('data-tab="trending"') && hub.includes('id="view-trending"'), '허브에 인기 탭·화면');
ok(hub.includes('/assets/trending.css'), '허브가 인기 스타일을 불러옴');
ok(!/<select[\s>]/i.test(idx) && !/<select[\s>]/i.test(hub), 'OS 기본 select 없음');
ok(!/onclick=/i.test(idx), '인라인 onclick 없음');
ok(!/\balert\(|\bconfirm\(|\bprompt\(/.test(js), 'alert/confirm/prompt 없음');
ok(!/title="/.test(js), 'OS title 속성 없음');
ok(/data\/trending\.json/.test(js) && /data\/trending_series\.json/.test(js), '정적 JSON 두 개를 읽음');
ok(!/\/api\/private\//.test(js), '개인 API 를 부르지 않음(공개 화면에서도 동작)');

/* 8. 품목군별 랭킹 계약 — 모든 상품이 품목군과 순위를 갖는다 */
const G = JSON.parse(fs.readFileSync(path.join(ROOT, 'data/groups.json'), 'utf8'));
ok(G.ok === true && G.date === D.date, '품목군 데이터가 오늘 수집본');
ok(Array.isArray(G.groups) && G.groups.length >= 20, '품목군 20개 이상 (' + (G.groups || []).length + ')');
const flat = (G.groups || []).reduce((a, g) => a.concat(g.items || []), []);
ok(G.totals && G.totals.items === flat.length, '품목군 합계 = 실제 상품 수 (' + flat.length + ')');
ok(G.totals.trending === D.items.length, '인기 상품 전부 품목군에 포함 (' + G.totals.trending + '/' + D.items.length + ')');
ok(G.totals.catalog >= 250, '내 구매 카탈로그 포함 (' + G.totals.catalog + ')');
ok(G.totals.unclassified <= 5, "이름만으로 분류 불가 5개 이하 (" + G.totals.unclassified + ')');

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

D.items.forEach((it) => {
  ok(!!it.group && !!it.groupSlug && Number.isInteger(it.groupRank) && it.groupRank >= 1, (it.id || it.title) + ' group·groupRank');
  ok(typeof it.heat === 'number' && it.heat >= 0 && it.heat <= 1, (it.id || it.title) + ' 인기 점수 0~1');
});
const trendInGroups = flat.filter((x) => x.src === 'trending');
ok(trendInGroups.length === D.items.length, '품목군 파일에 인기 상품 전부 있음');
ok(trendInGroups.every((x) => D.items.find((i) => i.id === x.id && i.groupRank === x.groupRank)), '인기 상품 순위가 두 파일에서 같음');
ok(!flat.some((x) => x.groupSlug === 'etc' && x.group !== '확인 필요'), "'기타' 뭉뚱그림 없음");
ok(flat.some((x) => x.src === 'catalog') && flat.some((x) => x.src === 'trending'), '인기 상품과 내 구매가 함께 묶임');
ok(flat.filter((x) => x.src === 'trending').every((x) => (x.points || []).length >= 1), '인기 상품 가격추이 점 있음');

/* 9. 화면 — 품목군별 랭킹 기본 보기 */
ok(js.includes('품목군별 랭킹') && js.includes('전체 상품'), '보기 전환(품목군별 랭킹/전체 상품)');
ok(/data\/groups\.json/.test(js), '품목군 정적 JSON 을 읽음');
ok(/tr-group/.test(js) && /tr-jump/.test(js), '품목군 섹션·바로가기 렌더');
ok(/groupRank/.test(js) && /tr-origin/.test(js), '품목군 순위·출처 배지 렌더');
ok(/관측 1일차/.test(js) && /구매 .*회/.test(js), '가격추이·구매 기록 표시');
const css = fs.readFileSync(path.join(ROOT, 'assets/trending.css'), 'utf8');
ok(/\.tr-group\s*\{/.test(css) && /\.tr-origin\s*\{/.test(css), '품목군 스타일');
ok(/\.tr-seg-btn/.test(css) && /\.tr-jump/.test(css), '보기 전환·바로가기 스타일');
ok(idx.includes('품목군으로 묶고'), '공개 카탈로그 안내 문구에 품목군 설명');

console.log(fail ? fail + ' FAILED' : 'TRENDING ALL PASS');
process.exit(fail ? 1 : 0);
