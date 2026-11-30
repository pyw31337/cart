// functions/_lib/receipt-core.mjs — 오프라인 영수증 파싱·검증·구매행 변환 (순수 함수)
//
// 브라우저(/my 영수증 탭)가 OCR 텍스트를 보내면 여기서 초안을 만들고,
// 사용자가 확인·수정한 초안을 purchase/purchase_line 으로 옮긴다.
// 원칙: 없는 값은 지어내지 않는다. 못 읽은 단가는 비워 두고 경고로 남긴다.

export const MARKETS = {
  emart: '이마트',
  megamart: '메가마트',
  homeplus: '홈플러스',
  lotte_mart: '롯데마트',
  hanaro: '하나로마트',
  costco: '코스트코',
  gs25: 'GS25',
  cu: 'CU',
  sev: '세븐일레븐',
  other: '기타 매장',
};

const STORE_HINTS = [
  ['emart', /이마트|emart/i],
  ['megamart', /메가마트|megamart/i],
  ['homeplus', /홈플러스|homeplus/i],
  ['lotte_mart', /롯데마트|lotte\s*mart/i],
  ['hanaro', /하나로마트|농협|hanaro/i],
  ['costco', /코스트코|costco/i],
  ['gs25', /GS25|지에스25/i],
  ['cu', /(^|\s)CU(\s|$)|씨유/i],
  ['sev', /세븐일레븐|7-?eleven|seven\s*eleven/i],
];

const SKIP_RE = /사업자|대표자?|전화|TEL|주소|카드|승인|할부|부가세|과세|면세|포인트|적립|거스름|잔액|일시|번호|\bNO\.?\b|영수증|매장|계산|담당|www\.|http|※|비고|수량\s*단가|합계|총액|총\s*구입|결제|현금|상품\s*명|단가\s*금액/i;
const TOTAL_RE = /합계|총액|총\s*구입|결제\s*금액|받을\s*금액|판매\s*합계|TOTAL/i;
const DISCOUNT_RE = /할인|쿠폰|에누리|적립\s*사용|포인트\s*사용/i;
const AMOUNT_TAIL = /(\d{1,3}(?:,\d{3})+|\d{2,7})/;

export function hash(str) {
  // FNV-1a 32bit 두 번(다른 시드)으로 16자 — id 용도로 충분하고 결정적이다.
  const s = String(str || '');
  let h1 = 0x811c9dc5, h2 = 0x01000193;
  for (let i = 0; i < s.length; i++) {
    const c = s.charCodeAt(i);
    h1 = (h1 ^ c) >>> 0; h1 = Math.imul(h1, 0x01000193) >>> 0;
    h2 = (h2 + c + i) >>> 0; h2 = Math.imul(h2, 0x85ebca6b) >>> 0;
  }
  const hex = (n) => (n >>> 0).toString(16).padStart(8, '0');
  return hex(h1) + hex(h2);
}

function toInt(v) {
  if (typeof v === 'number' && isFinite(v)) return Math.round(v);
  const s = String(v == null ? '' : v).replace(/[^\d-]/g, '');
  if (!s || s === '-') return null;
  const n = parseInt(s, 10);
  return isNaN(n) ? null : n;
}

function lastAmount(line) {
  const nums = line.match(/\d{1,3}(?:,\d{3})+|\d{2,7}/g);
  if (!nums || !nums.length) return null;
  return toInt(nums[nums.length - 1]);
}

export function parseDate(text) {
  const t = String(text || '');
  let m = t.match(/(20\d{2})\s*[.\-/년]\s*(\d{1,2})\s*[.\-/월]\s*(\d{1,2})/);
  if (!m) {
    m = t.match(/(?:^|\s)(\d{2})\s*[./]\s*(\d{1,2})\s*[./]\s*(\d{1,2})(?:\s|$)/);
    if (m) return isoDate(2000 + +m[1], +m[2], +m[3]);
    return null;
  }
  return isoDate(+m[1], +m[2], +m[3]);
}

function isoDate(y, mo, d) {
  if (!(mo >= 1 && mo <= 12 && d >= 1 && d <= 31)) return null;
  const dt = new Date(Date.UTC(y, mo - 1, d));
  if (dt.getUTCMonth() !== mo - 1 || dt.getUTCDate() !== d) return null;
  return `${y}-${String(mo).padStart(2, '0')}-${String(d).padStart(2, '0')}`;
}

export function parseReceiptText(text) {
  const lines = String(text || '').split(/\r?\n/).map((l) => l.replace(/\s+/g, ' ').trim()).filter(Boolean);
  const warnings = [];
  const out = { storeName: null, marketCode: null, purchasedAt: null, totalKrw: null, lines: [], warnings };

  out.purchasedAt = parseDate(text);
  if (!out.purchasedAt) warnings.push('날짜를 찾지 못했습니다 — 직접 입력하세요.');

  for (const [code, rx] of STORE_HINTS) {
    const hit = lines.find((l) => rx.test(l));
    if (hit) {
      out.marketCode = code;
      out.storeName = hit.replace(/^[*▶\-\s]+/, '').slice(0, 60);
      break;
    }
  }
  if (!out.storeName) {
    const first = lines.find((l) => /[가-힣a-zA-Z]{2,}/.test(l) && !/\d{3,}/.test(l));
    if (first) out.storeName = first.slice(0, 60);
    warnings.push('매장명을 확실히 읽지 못했습니다 — 확인해 주세요.');
  }

  let totalLine = null;
  for (const l of lines) {
    if (TOTAL_RE.test(l) && !SKIP_RE.test(l.replace(TOTAL_RE, ''))) totalLine = l;
  }
  if (totalLine) out.totalKrw = lastAmount(totalLine);
  if (out.totalKrw == null) warnings.push('합계 금액을 찾지 못했습니다.');

  for (const raw of lines) {
    if (TOTAL_RE.test(raw)) continue;
    if (SKIP_RE.test(raw)) continue;
    if (parseDate(raw) && /\d{1,2}:\d{2}/.test(raw)) continue;

    let name = '', qty = 1, unit = null, paid = null;
    const AMT = '(-?\\d{1,3}(?:,\\d{3})+|-?\\d{2,7})';
    let m = raw.match(new RegExp('^(.+?)\\s+(\\d{1,3})\\s+(-?\\d{1,3}(?:,\\d{3})+|-?\\d{2,7})\\s+(-?\\d{1,3}(?:,\\d{3})+|-?\\d{2,7})$'));
    if (m) {
      name = m[1]; qty = Math.max(1, toInt(m[2]) || 1); unit = toInt(m[3]); paid = toInt(m[4]);
    } else if ((m = raw.match(new RegExp('^(.+?)\\s+' + AMT + '\\s+' + AMT + '$')))) {
      name = m[1]; unit = toInt(m[2]); paid = toInt(m[3]);
    } else if ((m = raw.match(new RegExp('^(.+?)\\s+' + AMT + '$')))) {
      name = m[1]; paid = toInt(m[2]);
    } else {
      continue;
    }
    name = name.replace(/^[*▶\-\s]+/, '').replace(/[.\s]+$/, '').trim();
    if (name.length < 2 || !/[가-힣a-zA-Z]/.test(name)) continue;
    if (!paid) continue;
    const discount = DISCOUNT_RE.test(name);
    out.lines.push({
      name: name.slice(0, 100),
      qty,
      unitKrw: unit,
      paidKrw: discount ? -Math.abs(paid) : paid,
      isDiscount: discount,
    });
    if (out.lines.length >= 200) break;
  }
  if (!out.lines.length) warnings.push('상품 줄을 읽지 못했습니다 — 직접 입력하세요.');
  if (out.totalKrw == null && out.lines.length) {
    out.totalKrw = out.lines.reduce((s, l) => s + (l.paidKrw || 0), 0);
    warnings.push('합계를 읽지 못해 상품 줄 합계로 채웠습니다.');
  }
  return out;
}

export function validateDraft(draft) {
  const errors = [], warnings = [];
  const d = draft || {};
  if (!d.marketCode || !MARKETS[d.marketCode]) errors.push('마트를 골라 주세요.');
  const dateOk = /^\d{4}-\d{2}-\d{2}$/.test(String(d.purchasedAt || '')) && (() => {
    const [y, mo, da] = String(d.purchasedAt).split('-').map(Number);
    const dt = new Date(Date.UTC(y, mo - 1, da));
    return dt.getUTCFullYear() === y && dt.getUTCMonth() === mo - 1 && dt.getUTCDate() === da;
  })();
  if (!dateOk) errors.push('구매일을 YYYY-MM-DD 로 넣어 주세요.');
  const total = toInt(d.totalKrw);
  if (total == null || total < 0 || total > 10000000) errors.push('합계 금액이 올바르지 않습니다.');
  const lines = Array.isArray(d.lines) ? d.lines : [];
  if (lines.length > 200) errors.push('상품 줄이 너무 많습니다(최대 200).');
  let sum = 0, bad = 0;
  lines.forEach((l, i) => {
    const name = String((l && l.name) || '').trim();
    const paid = toInt(l && l.paidKrw);
    const qty = toInt((l && l.qty) == null ? 1 : l.qty);
    if (name.length < 1 || name.length > 100) { errors.push(`${i + 1}번째 줄 상품명이 올바르지 않습니다.`); bad++; }
    if (paid == null || Math.abs(paid) > 10000000) { errors.push(`${i + 1}번째 줄 금액이 올바르지 않습니다.`); bad++; }
    if (qty == null || qty < 1 || qty > 999) { errors.push(`${i + 1}번째 줄 수량이 올바르지 않습니다.`); bad++; }
    if (!bad) sum += paid || 0;
  });
  if (lines.length && total != null && Math.abs(sum - total) > Math.max(1000, Math.round(total * 0.02))) {
    warnings.push(`상품 줄 합계 ${sum.toLocaleString()}원과 합계 ${total.toLocaleString()}원이 다릅니다.`);
  }
  return { ok: errors.length === 0, errors, warnings };
}

export function receiptIdFor(seed) {
  return 'rcpt_' + hash(seed).slice(0, 16);
}

export function purchaseIdFor(receiptId) {
  return 'receipt:' + String(receiptId);
}

export function buildPurchaseRows(draft, receiptId, nowIso) {
  const total = toInt(draft.totalKrw);
  const lines = (draft.lines || []).map((l, i) => ({
    line_id: `${purchaseIdFor(receiptId)}:${i + 1}`,
    product_raw: String(l.name || '').trim().slice(0, 100),
    qty: toInt(l.qty == null ? 1 : l.qty) || 1,
    unit_price_krw: toInt(l.unitKrw),
    paid_krw: toInt(l.paidKrw) || 0,
    is_discount: l.isDiscount ? 1 : 0,
    note: l.isDiscount ? '영수증 할인 줄' : null,
  }));
  return {
    purchase: {
      purchase_id: purchaseIdFor(receiptId),
      market_code: draft.marketCode,
      order_no: null,
      ordered_at: draft.purchasedAt,
      paid_total_krw: total,
      line_count: lines.length,
      status: 'receipt',
      source: 'receipt',
      source_ref: receiptId,
      created_at: nowIso,
    },
    lines,
  };
}

export function summarizeDraft(draft) {
  const v = validateDraft(draft);
  return {
    ok: v.ok, errors: v.errors, warnings: v.warnings,
    market: MARKETS[draft.marketCode] || null,
    total: toInt(draft.totalKrw),
    lineCount: (draft.lines || []).length,
  };
}
