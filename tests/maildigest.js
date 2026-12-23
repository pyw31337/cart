// tests/maildigest.js — scripts/lib/mail-digest.mjs 렌더러 회귀 테스트(DB 없음·순수 함수)
const assert = require('node:assert');
const fs = require('node:fs');
const path = require('node:path');

(async () => {
  const md = await import(path.join(__dirname, '..', 'scripts', 'lib', 'mail-digest.mjs'));
  let fail = 0;
  const ok = (cond, msg) => { console.log((cond ? 'PASS' : 'FAIL') + ' ' + msg); if (!cond) fail++; };

  const today = '2026-12-22';
  const tracker = [
    {
      id: 'kurly-1', platform: 'kurly', platformLabel: '컬리', title: '테스트 돼지불고기 1kg', unitLabel: '1kg 1팩',
      livePrice: 11041, targetPrice: 12140, liveDate: '2026-12-22', liveStatus: '판매중',
      cycleDays: 94, nextDate: '2026-10-04', count: 4, avgPrice: 12905, minPrice: 12140, maxPrice: 13490,
      url: 'https://www.kurly.com/goods/1',
      note: '11,041원(정가 15,290·27% 할인, 100g당 1,104원) — 12-21 12,990 → **-1,949(-15.0%)**: 일반 SKU에 상품할인 재적용. **목표 12,140 이하 진입**(재진입). 구매주기 경과',
    },
    {
      id: 'naver-1', platform: 'naver', platformLabel: '네이버쇼핑', title: '테스트 딸기 모찌 130g', unitLabel: '130g 1팩',
      livePrice: 4500, targetPrice: 4500, liveDate: '2026-12-22', liveStatus: '판매중',
      cycleDays: null, nextDate: '비정기', count: 1, avgPrice: 5690, minPrice: 5690, maxPrice: 5690,
      url: 'https://smartstore.naver.com/main/products/1',
      note: '4,500원 · **재입고(판매중 전환)** — stockQuantity 12. 목표 4,500원 도달',
    },
    {
      id: 'coupang-1', platform: 'coupang', platformLabel: '쿠팡', title: '테스트 우유 1.8L', unitLabel: '1.8L',
      livePrice: 3690, targetPrice: 3690, liveDate: '2026-12-06', liveStatus: '판매중',
      cycleDays: 11, nextDate: '2026-12-28', count: 5, avgPrice: 3750, minPrice: 3690, maxPrice: 4680,
      url: 'https://mc.coupang.com/ssr/sdp/link?vendorItemId=1', note: '3,690원(정가, 할인 없음) — 12-04와 동일.',
    },
  ];
  const alerts = [
    { id: 'a1', watchId: 'kurly-1', kind: 'price', label: tracker[0].title, price: 11041, target: 12140, pct: -9.1, reason: '목표가 진입 — 직전 12990원 → 11041원 (목표 12140원)', market: 'kurly', url: tracker[0].url, createdAt: today + 'T09:20:00+09:00', payload: {} },
    { id: 'a2', watchId: 'naver-1', kind: 'restock', label: tracker[1].title, price: 4500, target: 4500, pct: null, reason: '품절 → 판매중', market: 'naver', url: tracker[1].url, createdAt: today + 'T09:20:00+09:00', payload: {} },
  ];
  const obsByWatch = {
    'kurly-1': { prevDate: '2026-12-21', prevPrice: 12990, prevInStock: 1, todayDate: today, todayPrice: 11041, todayInStock: 1 },
    'naver-1': { prevDate: '2026-12-06', prevPrice: 4500, prevInStock: 0, todayDate: today, todayPrice: 4500, todayInStock: 1 },
    'coupang-1': { prevDate: '2026-12-21', prevPrice: 3690, prevInStock: 1, todayDate: today, todayPrice: 3690, todayInStock: 1 },
  };
  const renewal = JSON.parse(fs.readFileSync(path.join(__dirname, '..', 'data', 'renewal_alerts.json'), 'utf8'));
  const hotdeals = JSON.parse(fs.readFileSync(path.join(__dirname, '..', 'data', 'hotdeals', 'latest.json'), 'utf8'));

  const IMG = 'https://letscart.pages.dev/media/products/31/31d83a388cb7e89a.webp';
  const model = md.buildDigestModel({ today, alerts, tracker, renewal, hotdeals, obsByWatch, images: { 'kurly-1': IMG } });
  ok(model.counts.total === 2 && model.counts.price === 1 && model.counts.restock === 1, '요약 카운트(목표가 1·재입고 1)');
  ok(model.tracked.total === 3 && model.tracked.updatedToday === 2 && model.tracked.stale === 1, '추적 갱신/미확인 카운트');
  ok(model.coreAlerts[0].kind === 'price' && model.coreAlerts[0].kindLabel === '목표가 이하', '핵심 알림 정렬·라벨');
  ok(model.coreAlerts[0].factLines.some((l) => l.includes('100g당') || l.includes('정가 15,290원')), '정가·단위가 표기');
  ok(model.coreAlerts[1].changeText === '품절 → 판매중' && model.coreAlerts[1].tags.includes('재고 12개'), '재입고 카드');
  ok(model.radar.length === 1 && model.radar[0].dir === 'down' && model.radar[0].pctText === '-15.0%', '가격 변동 레이더(하락)');
  ok(model.platforms.find((p) => p.code === 'coupang').stale === 1, '플랫폼 미확인 카운트');

  const subject = md.digestSubject(model);
  ok(/^렛츠카트 아침 리포트 12\.22 \(화\) — 알림 2건 \(목표가 1 · 재입고 1\)$/.test(subject), '제목 형식 (' + subject + ')');

  const bundle = md.renderDigestBundle(model);
  const html = bundle.html, text = bundle.text;
  ok(html.startsWith('<!DOCTYPE html>') && html.includes('lang="ko"'), 'HTML 문서 시작');
  ok(!/<(script|link|iframe)\b/i.test(html), 'HTML 에 script·외부 link·iframe 없음');
  ok(html.includes('https://pyw31337.github.io/cart/me/#watch') && html.includes('https://letscart.pages.dev/hotdeal'), '푸터 바로가기 링크');
  ok(html.includes('오늘의 핵심 알림') && html.includes('가격 변동 레이더') && html.includes('동종 타사 갈아타기') && html.includes('인기 핫딜') && html.includes('플랫폼별 수집 현황'), 'HTML 섹션 6종');
  ok(html.includes('11,041원') && html.includes('▼ 1,949원 (-15.0%)') && html.includes('3F6B00'), '가격·변동·포인트 색');

  // ── 썸네일 병기: 핵심 카드 88px · 주기/유지/레이더 48px · 동종타사/핫딜 56px, 없으면 플레이스홀더
  ok(model.coreAlerts[0].image === IMG, '핵심 알림 1 썸네일 URL');
  ok(model.coreAlerts[1].image === null, '이미지 없는 핵심 알림은 null');
  ok(model.radar.length === 1 && model.radar[0].image === IMG, '레이더 행 썸네일 URL');
  ok(model.cycleSoon.every((x) => 'image' in x) && model.belowTarget.every((x) => 'image' in x), '주기·유지 행 image 필드');
  ok(html.includes(`<img src="${IMG}" width="88" height="88" alt="테스트 돼지불고기 1kg"`), '핵심 카드 88px 썸네일 img');
  ok(html.includes('border-radius:10px;object-fit:cover'), '핵심 카드 둥근 썸네일 스타일');
  ok(html.includes(`<img src="${IMG}" width="48" height="48"`), '레이더 48px 썸네일 img');
  ok(!/<img[^>]+alt="테스트 딸기 모찌 130g"/.test(html), '이미지 없는 카드는 깨진 img 없이 플레이스홀더');
  ok(html.includes('>테스<') && html.includes('border:1px solid #E3E6DB'), '플레이스홀더 이니셜·중립 테두리');
  ok(md.initials('[KF365] 한돈 고추장양념 돼지불고기 1kg (냉장)') === '한돈', '플레이스홀더 이니셜 추출');
  ok(model.rivals.length > 0 && model.rivals.every((r) => /^https:\/\/pyw31337\.github\.io\/cart\/assets\/trending-media\//.test(r.image || '')), '동종타사 썸네일 절대 URL');
  ok(model.hotdeals.length > 0 && model.hotdeals.every((d) => /^https?:\/\//.test(d.image || '')), '핫딜 썸네일 URL');
  ok(html.includes('width="112" height="112"'), '동종타사·핫딜 112px 2열 그리드 썸네일');
  ok(text.includes('썸네일: ' + IMG), '플레인텍스트 핵심 알림 썸네일 URL');
  const st = md.imageStats(model);
  ok(st.coreAlerts.total === 2 && st.coreAlerts.withImage === 1 && st.total.placeholders === st.total.total - st.total.withImage && st.total.placeholders === 3, 'imageStats 집계(플레이스홀더 3)');
  ok(md.digestSubject(model, { prefix: '[썸네일 적용] ' }).startsWith('[썸네일 적용] 렛츠카트 아침 리포트 12.22 (화) — '), '제목 접두어 옵션');
  ok(text.includes('렛츠카트 아침 장보기 리포트') && text.includes('■ 가격 변동 레이더') && text.includes('■ 플랫폼별 수집 현황'), '플레인텍스트 폴백 섹션');
  ok(bundle.emlRaw.includes('multipart/alternative') && bundle.emlRaw.includes('Content-Type: text/html; charset=UTF-8'), 'EML 멀티파트(텍스트+HTML)');
  ok(bundle.emlRaw.includes('\r\nFrom: pyw213@naver.com\r\n'), 'EML From 은 계정 주소만(naver-mail 규칙)');
  const b64part = bundle.emlRaw.split('Content-Type: text/html; charset=UTF-8')[1].split('\r\n\r\n')[1].split('\r\n--')[0].replace(/\r\n/g, '');
  ok(Buffer.from(b64part, 'base64').toString('utf8') === html, 'EML HTML 파트 디코딩 일치');
  ok(/^[0-9a-f]{64}$/.test(bundle.emlSha256) && /^<[^>]+>$/.test(bundle.emlMessageId), 'EML sha256·Message-ID');

  // 핫딜 Top 은 장보기·생활 품목군만(패션·디지털·게임 제외)
  const picked = md.pickHotdeals(hotdeals.deals, today, 5);
  ok(picked.length <= 5 && picked.every((d) => d.url && d.price >= 1000 && d.price <= 200000), '핫딜 Top 5 규칙');
  ok(!picked.some((d) => /샥즈|SHOKZ|DDR|스팀/i.test(d.title)), '핫딜 비생필품 제외');

  // 동종 타사 갈아타기 — 비생필품 제외·중복 제거
  const rivals = md.pickRivals(renewal.rivalAlerts, 4);
  ok(rivals.length === 4 && new Set(rivals.map((r) => r.rivalId)).size === 4, '갈아타기 중복 제거 4건');
  ok(rivals.every((r) => r.belowPct >= 3 && r.productGroup !== '뷰티·화장품'), '갈아타기 비생필품 제외');

  // PNG 꺾은선 그래프 + CID MIME 첨부 검증
  ok(Array.isArray(bundle.attachments) && bundle.attachments.length >= 5, 'PNG 꺾은선 그래프 CID 첨부 생성 (' + (bundle.attachments ? bundle.attachments.length : 0) + '건)');
  ok(bundle.attachments.every((a) => Buffer.isBuffer(a.content) && a.content.slice(0, 4).equals(Buffer.from([0x89, 0x50, 0x4e, 0x47]))), '모든 첨부가 유효한 PNG 시그니처');
  ok(html.includes('src="cid:chart_01"') && !/<svg\b/i.test(html), 'HTML 은 cid: PNG 꺾은선 그래프 사용 (SVG 0개)');
  ok(bundle.previewHtml.includes('data:image/png;base64,') && !bundle.previewHtml.includes('cid:chart_01'), 'previewHtml 은 로컬 미리보기용 data URI 인라인');
  ok(bundle.emlRaw.includes('multipart/related') && bundle.emlRaw.includes('Content-ID: <chart_01>'), 'EML multipart/related + Content-ID 포함');

  console.log(fail ? `${fail} FAILED` : 'ALL PASS');
  process.exit(fail ? 1 : 0);
})().catch((e) => { console.error('FAILED', e.stack || e.message); process.exit(1); });
