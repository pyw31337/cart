#!/usr/bin/env node
// scripts/export_rebuy_catalog.mjs — D1 원장에서 "2회 이상 구매한 생필품"을 전수로 `data/catalog.json` 에 편입한다.
//
// 왜 필요한가 (2026-12-20 렛츠카트 전면 리뉴얼)
//   · 지금까지 catalog.json 의 rebuy 는 111개뿐이었다 — D1 rebuy_alerts 276건 중 danawa 공개 상품으로
//     남은 것만 들어왔고, 구매 라인에서 정규화된 private 상품 150여 개는 빠져 있었다.
//     사용자 지시: "쿠팡·네이버·컬리·지마켓 등 내가 이용하는 모든 쇼핑 플랫폼에서 2회 이상 구매했던
//     제품들을 수집하고 가격을 추적" — 그래서 2회 이상 구매한 생필품을 전수 편입한다.
//   · 비생필품(보험·세금·구독·예약·내구재·의류)은 `functions/_lib/rebuy-filter.js` 와 같은 판정기로 제외한다.
//     제외된 상품은 catalog 에 남아 있어도 `rebuy` 를 null 로 지운다(원본 D1 레코드는 건드리지 않는다).
//   · 읽기 전용(SELECT only) — D1 쓰기 0행. 결과는 정적 JSON(catalog.json)에만 쓴다.
//
// 함께 담는 것
//   · rebuy.unitAvg / unitKind / unitLabel / unitsPerBuy — purchase_line.unit_json 으로 계산한
//     "내가 실제로 낸 단위가격"과 "한 번 살 때 사는 양". 동종 타사와 단위가격(100g/100ml/1개) 비교의 기준이다.
//   · history — 구매 라인(purchase_line + orders/order_items)의 날짜별 결제가(같은 날은 가장 싼 값).
//   · markets — 어느 마켓에서 샀는지(이름표만; 주문번호·주소·결제수단은 넣지 않는다).
//
// 사용: node scripts/export_rebuy_catalog.mjs [--dry]
import { readFileSync, writeFileSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { createRequire } from 'node:module';
import { query, d1Ready } from './lib/d1.mjs';
const require = createRequire(import.meta.url);
const { autoTrusted, loadList } = require('./lib/media_trust.cjs');

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
// functions/_lib/rebuy-filter.js 는 Pages Functions 용 ESM 이라 package.json type=module 이 아니다 —
// 같은 파일을 그대로 data URL 로 불러와 API·스크립트가 같은 판정기를 쓰게 한다.
const filterSrc = readFileSync(path.join(ROOT, 'functions/_lib/rebuy-filter.js'), 'utf8');
const { classifyRebuyItem } = await import('data:text/javascript;base64,' + Buffer.from(filterSrc).toString('base64'));
const DRY = process.argv.includes('--dry');
const CATALOG = path.join(ROOT, 'data/catalog.json');

const MARKET_META = {
  coupang: ['쿠팡', '#E52528'], kurly: ['컬리', '#6B21A8'], gmarket: ['지마켓', '#0B8A4B'],
  naver: ['네이버쇼핑', '#03C75A'], naverpay: ['네이버페이', '#03C75A'], '11st': ['11번가', '#FF0038'],
  aliexpress: ['알리익스프레스', '#FF4747'], lotteon: ['롯데온', '#E60013'], ohou: ['오늘의집', '#00A5AD'],
  temu: ['테무', '#FB7701'], gsshop: ['GS SHOP', '#0B5AA5'], ssg: ['SSG닷컴', '#C8102E'],
  amazon: ['아마존', '#FF9900'], auction: ['옥션', '#E5261F'], wemakeprice: ['위메프', '#8E2DE2'],
  tmon: ['티몬', '#FF5A5F'], interpark: ['인터파크', '#1D7FE0'], emart: ['이마트몰', '#FFB81C'],
  homeplus: ['홈플러스', '#E60012'], megamart: ['메가마트', '#00A651'], payco: ['PAYCO', '#FA2828'],
  baemin: ['배달의민족', '#2AC1BC'], cafe24: ['카페24', '#2B6CB0'], camfit: ['캠핏', '#8B95A1'],
  yanolja: ['야놀자', '#FF7A00'],
};
const marketName = (code) => (MARKET_META[code] || [code || '기타', '#8B95A1'])[0];

function parseSpec(summary) {
  const out = [];
  let section = null;
  for (const raw of String(summary || '').split(/\s+\/\s+/)) {
    const part = raw.trim();
    if (!part) continue;
    if (part.startsWith('[') && part.endsWith(']')) { section = part.slice(1, -1); continue; }
    const i = part.indexOf(':');
    if (i > 0) out.push({ k: part.slice(0, i).trim(), v: part.slice(i + 1).trim(), s: section });
    else out.push({ k: null, v: part, s: section });
  }
  return out;
}

/** unit_json → {kind, total} — total 은 한 묶음의 기준단위 수량(예: 120g×10 = 1200g) */
function unitTotal(unitJson) {
  if (!unitJson) return null;
  let u; try { u = JSON.parse(unitJson); } catch (e) { return null; }
  const base = String(u.base || '').toLowerCase();
  const qty = Number(u.base_qty || 0) * Number(u.pack || 1);
  if (!(qty > 0)) return null;
  if (base === 'g') return { kind: 'g', per: 100, label: '100g당', total: qty };
  if (base === 'ml') return { kind: 'ml', per: 100, label: '100ml당', total: qty };
  if (base === '개' || base === '입' || base === 'p' || base === '팩' || base === '정') {
    return { kind: 'ea', per: 1, label: '1개당', total: qty };
  }
  if (base === '롤') return { kind: 'roll', per: 1, label: '1롤당', total: qty };
  if (base === '매') return { kind: 'sheet', per: 100, label: '100매당', total: qty };
  return null;
}
const median = (a) => {
  if (!a.length) return null;
  const s = a.slice().sort((x, y) => x - y);
  const m = Math.floor(s.length / 2);
  return s.length % 2 ? s[m] : (s[m - 1] + s[m]) / 2;
};

async function main() {
  if (!d1Ready()) throw new Error('D1 토큰이 없습니다(CF_D1_TOKEN 또는 /workspace/.cf_d1_token)');
  const catalog = JSON.parse(readFileSync(CATALOG, 'utf8'));
  const byId = new Map(catalog.products.map((p) => [p.id, p]));
  const today = new Date(Date.now() + 9 * 3600 * 1000).toISOString().slice(0, 10);

  const [alerts, media, plines, olines, latestObs, matches] = await Promise.all([
    query(`SELECT a.product_id, a.buy_count, a.avg_cycle_days, a.last_bought, a.next_expected,
                  a.avg_price_krw, a.min_price_krw, a.max_price_krw, a.target_price_krw, a.alert_state, a.market_code,
                  p.canonical_name, p.brand, p.category_path, p.unit_label, p.unit_qty, p.unit_base, p.unit_json,
                  p.visibility,
                  s.danawa_name, s.spec_summary, s.rating, s.review_count, s.low_price_krw, s.offer_count,
                  s.product_url, s.brand AS danawa_brand
             FROM rebuy_alerts a
             LEFT JOIN products p ON p.product_id = a.product_id
             LEFT JOIN danawa_specs s ON s.product_id = a.product_id AND s.status = 'ok'`),
    query(`SELECT pm.product_id, pm.role, ma.r2_key FROM product_media pm
             JOIN media_assets ma ON ma.media_id = pm.media_id ORDER BY pm.sort_order`),
    query(`SELECT l.product_id, l.paid_krw, l.unit_json, l.qty, p.ordered_at, p.market_code
             FROM purchase_line l JOIN purchase p ON p.purchase_id = l.purchase_id
            WHERE l.paid_krw > 0 AND l.product_id IS NOT NULL`),
    query(`SELECT i.product_id, i.paid_krw, o.order_date, o.market_code
             FROM order_items i JOIN orders o ON o.order_id = i.order_id
            WHERE i.valid = 1 AND i.paid_krw > 0 AND i.product_id IS NOT NULL`),
    query(`SELECT product_id, price_krw, observed_at, source, collector FROM price_observation
            WHERE collector <> 'purchase' AND price_krw > 0 ORDER BY observed_at ASC`),
    query(`SELECT product_id, status, danawa_name FROM danawa_specs`),
  ]);

  const mediaMap = new Map();
  for (const m of media) if (!mediaMap.has(m.product_id) || m.role === 'primary') mediaMap.set(m.product_id, m.r2_key);
  // 사진 신뢰 판정: 다나와 매칭이 확실하지 않은(low_confidence) 상품은 상품명과 매칭된 상품이 같은 종류일 때만 사진을 쓴다.
  // 사람이 확인한 오매칭(blocked)은 항상 뺀다. 예전에는 '신발 매칭'이 뷰티세트의 대표 사진이 됐다.
  const mediaList = loadList(ROOT);
  const blockedMedia = new Set(mediaList.blocked || []);
  const trustedMedia = new Set(mediaList.trusted || []);
  const matchBy = new Map(matches.map((m) => [m.product_id, m]));
  const isMediaOk = (pid, name) => {
    if (blockedMedia.has(pid)) return false;
    if (trustedMedia.has(pid)) return true; // 사람이 같은 상품으로 확인
    const m = matchBy.get(pid);
    return !m || m.status === 'ok' || autoTrusted(name, m.danawa_name);
  };
  const obsMap = new Map();
  for (const o of latestObs) obsMap.set(o.product_id, { price: o.price_krw, date: o.observed_at, source: o.source });

  // 구매 기록: purchase_line(정본) + order_items(메일 주문) — 날짜별 가장 싼 결제가 하나로 접는다
  const buy = new Map(); // pid -> {lines:[{date, price, unitJson, market}], points: Map(date->price), markets: Map(code->n)}
  const ensure = (pid) => { if (!buy.has(pid)) buy.set(pid, { lines: [], points: new Map(), markets: new Map() }); return buy.get(pid); };
  for (const r of plines) {
    if (!r.product_id) continue;
    const b = ensure(r.product_id);
    const d = String(r.ordered_at || '').slice(0, 10);
    if (d) {
      b.lines.push({ date: d, price: Number(r.paid_krw), unitJson: r.unit_json, qty: Number(r.qty || 1) });
      const prev = b.points.get(d);
      if (prev == null || Number(r.paid_krw) < prev) b.points.set(d, Number(r.paid_krw));
    }
    if (r.market_code) b.markets.set(r.market_code, (b.markets.get(r.market_code) || 0) + 1);
  }
  for (const r of olines) {
    if (!r.product_id) continue;
    const b = ensure(r.product_id);
    const d = String(r.order_date || '').slice(0, 10);
    if (!d) continue;
    const price = Number(r.paid_krw);
    // purchase_line 이 이미 같은 날 같은 값을 담고 있으면 중복으로 세지 않는다
    const already = b.lines.some((x) => x.date === d && x.price === price);
    if (!already) b.lines.push({ date: d, price });
    const prev = b.points.get(d);
    if (prev == null || price < prev) b.points.set(d, price);
    if (r.market_code) b.markets.set(r.market_code, (b.markets.get(r.market_code) || 0) + 1);
  }

  // 반복 구매 단위가격 — purchase_line.unit_json 이 가장 믿을 만하다
  function purchaseUnit(pid, b) {
    if (!b) return null;
    const groups = {};
    for (const ln of b.lines) {
      const u = unitTotal(ln.unitJson);
      if (!u) continue;
      const g = (groups[u.kind] = groups[u.kind] || { kind: u.kind, per: u.per, label: u.label, paid: 0, units: 0, totals: [] });
      g.paid += ln.price; g.units += u.total; g.totals.push(u.total);
    }
    const kinds = Object.values(groups).sort((x, y) => y.totals.length - x.totals.length);
    if (!kinds.length) return null;
    const g = kinds[0];
    if (!(g.units > 0)) return null;
    return {
      kind: g.kind, per: g.per, label: g.label,
      unitAvg: Math.round((g.paid / g.units) * g.per),
      unitsPerBuy: Math.round(median(g.totals)),
      lines: g.totals.length,
    };
  }

  const results = { added: 0, updated: 0, excluded: 0, kept: 0, staleCleared: 0 };
  const keptIds = new Set();
  for (const a of alerts) {
    const pid = a.product_id;
    if (!pid || !a.canonical_name) continue;
    const verdict = classifyRebuyItem({ name: a.canonical_name, category: a.category_path, market: a.market_code });
    const existing = byId.get(pid);
    if (!verdict.keep) {
      results.excluded++;
      if (existing) { existing.rebuy = null; existing.unit = null; existing.unitPrice = null; existing.alerts = null; }
      continue;
    }
    results.kept++;
    keptIds.add(pid);
    const b = buy.get(pid);
    const pu = purchaseUnit(pid, b);
    const low = a.low_price_krw != null ? Number(a.low_price_krw) : null;
    const obs = obsMap.get(pid) || null;
    const current = low != null ? low : (obs ? obs.price : null);
    const rebuy = {
      cycle: a.avg_cycle_days,
      next: a.next_expected,
      avg: a.avg_price_krw,
      min: a.min_price_krw,
      max: a.max_price_krw,
      target: a.target_price_krw,
      count: a.buy_count,
      days: b ? b.points.size : null,
      label: pid,
      state: a.alert_state || null,
      market: a.market_code || null,
      unitKind: pu ? pu.kind : null,
      unitLabel: pu ? pu.label : null,
      unitAvg: pu ? pu.unitAvg : null,
      unitsPerBuy: pu ? pu.unitsPerBuy : null,
      unitLines: pu ? pu.lines : 0,
    };
    const histMap = new Map();
    for (const h of (existing && existing.history) || []) {
      if (h && h.date && Number(h.price) > 0) histMap.set(`${h.date}|${h.source || ''}`, { date: String(h.date).slice(0, 10), price: Math.round(Number(h.price)), source: h.source || 'purchase' });
    }
    if (b) for (const [d, price] of b.points) histMap.set(`${d}|purchase`, { date: d, price: Math.round(price), source: 'purchase' });
    const history = [...histMap.values()].sort((x, y) => (x.date < y.date ? -1 : x.date > y.date ? 1 : 0));

    if (existing) {
      existing.rebuy = rebuy;
      existing.history = history;
      if (current != null && existing.price == null) existing.price = current;
      if (!existing.category && a.category_path) existing.category = a.category_path;
      if (!existing.brand && a.brand) existing.brand = a.brand;
      if (!existing.spec && a.spec_summary) { existing.spec = a.spec_summary; existing.specTable = parseSpec(a.spec_summary); }
      if (!existing.specTable) existing.specTable = existing.specTable || [];
      if (existing.rating == null && a.rating != null) existing.rating = a.rating;
      if (existing.reviews == null && a.review_count != null) existing.reviews = a.review_count;
      if (!existing.danawaName && a.danawa_name) existing.danawaName = a.danawa_name;
      if (!existing.danawaUrl && a.product_url) existing.danawaUrl = a.product_url;
      if (!existing.media && mediaMap.get(pid)) existing.media = mediaMap.get(pid);
      results.updated++;
      continue;
    }
    const cat = a.category_path || '';
    const group = cat.split('>')[0].trim() || '기타';
    const markets = [];
    if (a.market_code) markets.push({ code: a.market_code, label: marketName(a.market_code), price: null, date: null, status: '', url: null, kind: 'purchase' });
      for (const [code, n] of [...((b && b.markets) || new Map())].sort((x, y) => y[1] - x[1])) {
        if (markets.some((m) => m.code === code)) continue;
        markets.push({ code, label: marketName(code), price: null, date: null, status: '', url: null, kind: 'purchase' });
      }
    const item = {
      id: pid,
      name: a.canonical_name,
      brand: a.danawa_brand || a.brand || null,
      category: cat,
      group,
      spec: a.spec_summary || null,
      specTable: parseSpec(a.spec_summary),
      rating: a.rating != null ? Number(a.rating) : null,
      reviews: a.review_count != null ? Number(a.review_count) : null,
      price: current,
      offers: a.offer_count != null ? Number(a.offer_count) : null,
      danawaName: a.danawa_name || null,
      danawaUrl: a.product_url || null,
      media: mediaMap.get(pid) || null,
      tracked: false,
      markets,
      history,
      rebuy,
    };
    catalog.products.push(item);
    byId.set(pid, item);
    results.added++;
  }

  // 사진 신뢰 판정 적용(기존 항목에 남은 예전 사진 포함) + 사람이 지정한 올바른 사진
  let mediaDropped = 0;
  for (const p of catalog.products) {
    const fixed = (mediaList.overrides || {})[p.id];
    if (fixed) { p.media = fixed; continue; }
    if (p.media && !isMediaOk(p.id, p.name)) { p.media = null; mediaDropped++; }
  }
  console.log(`사진 신뢰 판정: ${mediaDropped}개 제외`);

  // 예전 export 가 남긴 rebuy 중 지금 rebuy_alerts 에 없는 것(또는 비생필품으로 제외된 것)은 지운다.
  for (const p of catalog.products) {
    if (p.rebuy && !keptIds.has(p.id)) {
      p.rebuy = null; p.unit = null; p.unitPrice = null; p.alerts = null;
      results.staleCleared++;
    }
  }

  // catalog 정리 — 최신순 통계 재계산
  const ps = catalog.products;
  const groups = {};
  for (const p of ps) groups[p.group || '기타'] = (groups[p.group || '기타'] || 0) + 1;
  catalog.generatedAt = new Date().toISOString();
  catalog.categories = Object.entries(groups).map(([name, count]) => ({ name, count })).sort((a, b) => b.count - a.count);
  catalog.stats = {
    ...(catalog.stats || {}),
    products: ps.length,
    withSpec: ps.filter((p) => p.rating || p.spec).length,
    withImage: ps.filter((p) => p.media).length,
    tracked: ps.filter((p) => p.tracked).length,
    rebuy: ps.filter((p) => p.rebuy).length,
    rated: ps.filter((p) => p.rating).length,
    reviews: ps.reduce((s, p) => s + (Number(p.reviews) || 0), 0),
    rebuyWithUnit: ps.filter((p) => p.rebuy && p.rebuy.unitAvg != null).length,
  };

  const out = JSON.stringify(catalog);
  if (!DRY) writeFileSync(CATALOG, out, 'utf8');
  console.log(JSON.stringify({ date: today, dry: DRY, alerts: alerts.length, ...results, catalog: ps.length, rebuy: catalog.stats.rebuy, rebuyWithUnit: catalog.stats.rebuyWithUnit, bytes: out.length }, null, 1));
}

main().catch((e) => { console.error('FAILED', e.message); process.exit(1); });
