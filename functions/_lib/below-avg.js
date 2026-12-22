// functions/_lib/below-avg.js — '내 평균가보다 지금 싼 상품'의 판정을 한 곳에서 가져온다 (2026-12-22)
//
// D1 danawa_specs.low_price_krw 는 수집이 멈추면 몇 주 전 값이 그대로 남고, 내 평균 구매가와 묶음 크기도
// 다를 수 있다. 그 둘을 바로 빼면 있지도 않은 절약이 나온다. 가격 기준일(14일 이내)과 용량을 맞춰 본
// 결과는 scripts/build_rebuy_intel.py 가 data/renewal_alerts.json 의 myAlerts 에 적어 둔다.

/** 정적 JSON(data/renewal_alerts.json). 개인 주문 행은 없다. 못 읽으면 null. */
export async function loadRivalDoc(request, env) {
  try {
    if (!env || !env.ASSETS || typeof env.ASSETS.fetch !== 'function') return null;
    const res = await env.ASSETS.fetch(new URL('/data/renewal_alerts.json', request.url));
    if (!res || !res.ok) return null;
    return await res.json();
  } catch (e) { return null; }
}

export const FRESH_DAYS = 14;

/** 상품 id → 확인된 알림. 문서를 못 읽으면 null(호출부가 예전 계산으로 물러난다).
 *  파일 생성이 밀려도 오래된 가격이 '지금'으로 나가지 않게, 읽는 시점에 기준일을 한 번 더 본다. */
export function verifiedBelowAvg(doc, now = Date.now()) {
  if (!doc || !Array.isArray(doc.myAlerts)) return null;
  const fresh = (d) => (now - Date.parse(d + 'T00:00:00+09:00')) / 86400000 <= FRESH_DAYS + 1;
  return new Map(doc.myAlerts.filter((a) => a.priceDate && fresh(a.priceDate)).map((a) => [a.id, a]));
}
