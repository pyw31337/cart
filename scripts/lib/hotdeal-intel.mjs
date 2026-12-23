#!/usr/bin/env node
/**
 * 렛츠카트 핫딜 인텔리전스 파이프라인 — scripts/lib/hotdeal-intel.mjs
 * 1. 상품명 정규화 + 용량/수량/배송 구성 토큰 추출
 * 2. 멀티 커뮤니티(뽐뿌·루리웹·어미새·알구몬·딜바다·클리앙·퀘이사존·아카라이브 등) 및
 *    다일자(어제 vs 오늘 vs 과거 16일+) 동일 상품 중복 병합 & 클러스터링
 * 3. 상품별 가격 히스토리 구축 + 직전 대비 변동, 역대 최저/평균/최고, 역대가 판정
 * 4. 구성 변화(용량/수량/묶음/배송비 변화 및 단위가격 영향) 자동 감지
 * 5. 판매채널(마켓)별 가격 비교 및 최저가 채널 강조
 * 6. 스펙 미수집 상품용 에누리·다나와 스펙 검색 링크 생성
 */

import fs from "node:fs";
import path from "node:path";
import crypto from "node:crypto";
import { fileURLToPath } from "node:url";

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const REPO_ROOT = path.resolve(__dirname, "../..");

const MARKET_PATTERNS = [
  [/쿠팡|coupang|로켓배송|로켓와우|로켓프레시/i, "coupang", "쿠팡"],
  [/네이버|스마트스토어|naver|네멤|네페/i, "naver", "네이버"],
  [/지마켓|g마켓|gmarket|스마일클럽/i, "gmarket", "지마켓"],
  [/옥션|auction/i, "auction", "옥션"],
  [/11번가|11st|아마존11/i, "11st", "11번가"],
  [/카카오|톡딜|선물하기|kakao/i, "kakao", "카카오"],
  [/롯데온|lotteon/i, "lotteon", "롯데온"],
  [/오늘의집|ohou/i, "ohouse", "오늘의집"],
  [/무신사|musinsa/i, "musinsa", "무신사"],
  [/올리브영|oliveyoung/i, "oliveyoung", "올리브영"],
  [/컬리|마켓컬리|kurly/i, "kurly", "컬리"],
  [/ssg|쓱닷컴|신세계몰/i, "ssg", "SSG"],
  [/이마트|emart/i, "emart", "이마트"],
  [/홈플러스|homeplus/i, "homeplus", "홈플러스"],
  [/알리익스프레스|알리|aliexpress/i, "ali", "알리"],
  [/아마존|amazon/i, "amazon", "아마존"],
  [/토스|toss/i, "toss", "토스"],
  [/하이마트|himart/i, "himart", "하이마트"],
  [/스팀|steam/i, "steam", "스팀"],
  [/에픽|epic/i, "epic", "에픽"],
  [/gog/i, "gog", "GOG"],
  [/떠리몰/i, "thirty", "떠리몰"],
];

const NOISE_WORDS = new Set([
  "특가", "초특가", "핫딜", "역대가", "최저가", "할인", "세일", "행사", "기획전",
  "무배", "무료배송", "로켓배송", "로켓와우", "로켓프레시", "당일발송", "새벽배송",
  "쿠폰", "카드할인", "카드", "적립", "체감가", "최종가", "혜택가", "할인가",
  "증정", "사은품", "무료", "공식", "정품", "국내정발", "정발", "직구", "무관세",
  "네이버", "쿠팡", "지마켓", "옥션", "11번가", "카카오", "톡딜", "롯데온", "토스",
  "알리", "아마존", "오늘의집", "무신사", "올리브영", "스팀", "에픽", "스토어",
  "네멤", "유니버스", "와우", "멤버십", "선착순", "한정", "마감임박", "재입고",
  "원", "만원", "만", "천원", "배송비", "유배", "착불", "무료나눔",
  "ss", "fw", "kr", "new", "best", "hot", "sale",
]);

export function specSearchUrls(productName, brand = "") {
  let s = String(productName || "").trim();
  s = s
    .replace(/\[[^\]]*\]/g, " ")
    .replace(/【[^】]*】/g, " ")
    .replace(/\([^)]*(원|무배|유배|배송|할인|쿠폰|체감|최종|적립|스토어|특가|무료|카드|만)[^)]*\)/gi, " ")
    .replace(/\b\d{1,3}(?:,\d{3})+\s*원?\b/g, " ")
    .replace(/\b\d+(?:\.\d+)?\s*만\s*원?\b/g, " ")
    .replace(/\b(무배|무료배송|로켓배송|로켓와우|특가|초특가|역대가|최저가|체감가|최종가|할인|쿠폰적용|카드할인|당일발송|사은품|증정|국내정발)\b/gi, " ")
    .replace(/[\/|·•~!?*+,]+/g, " ")
    .replace(/\s+/g, " ")
    .trim();

  const cleanBrand = String(brand || "").trim();
  if (
    cleanBrand &&
    !/^(기타|불명|\[불명\]|없음|-)$/i.test(cleanBrand) &&
    !s.toLowerCase().includes(cleanBrand.toLowerCase())
  ) {
    s = (cleanBrand + " " + s).trim();
  }

  if (s.length > 52) {
    const words = s.split(" ");
    let acc = "";
    for (const w of words) {
      if ((acc + " " + w).trim().length > 52) break;
      acc = (acc + " " + w).trim();
    }
    if (acc.length >= 4) s = acc;
  }

  const query = s || String(productName || "").trim().slice(0, 48);
  return {
    query,
    enuri: "https://www.enuri.com/search.jsp?keyword=" + encodeURIComponent(query),
    danawa: "https://search.danawa.com/dsearch.php?query=" + encodeURIComponent(query),
  };
}

export function extractComposition(rawTitle, shippingField = null, specObj = null) {
  const s = String(rawTitle || "");
  let weightG = null;
  let volumeMl = null;
  let packCount = null;

  const wMatches = [...s.matchAll(/(\d+(?:\.\d+)?)\s*(kg|킬로|g|그램)(?![a-zA-Z가-힣])/gi)];
  if (wMatches.length) {
    const m = wMatches[0];
    const val = parseFloat(m[1]);
    const unit = m[2].toLowerCase();
    if (Number.isFinite(val) && val > 0) {
      weightG = unit === "kg" || unit === "킬로" ? Math.round(val * 1000) : Math.round(val);
    }
  }

  const vMatches = [...s.matchAll(/(\d+(?:\.\d+)?)\s*(ml|mL|리터|l)(?![a-zA-Z가-힣])/gi)];
  if (vMatches.length) {
    const m = vMatches[0];
    const val = parseFloat(m[1]);
    const unit = m[2].toLowerCase();
    if (Number.isFinite(val) && val > 0) {
      volumeMl = unit === "l" || unit === "리터" ? Math.round(val * 1000) : Math.round(val);
    }
  }

  const plusMatch = s.match(/\b(\d+)\s*\+\s*(\d+)\b/);
  const xMatch = s.match(/(?:[xX×*]\s*(\d{1,3})\b|\b(\d{1,3})\s*(?:개입|개|입|팩|봉|봉지|캔|병|박스|box|통|포|매|롤|정|캡슐|구|줄|묶음|세트|set))/i);
  if (plusMatch) {
    const a = parseInt(plusMatch[1], 10);
    const b = parseInt(plusMatch[2], 10);
    if (a > 0 && b > 0 && a + b <= 100) packCount = a + b;
  }
  if (xMatch) {
    const n = parseInt(xMatch[1] || xMatch[2], 10);
    if (Number.isFinite(n) && n > 0 && n <= 500) {
      packCount = packCount ? Math.max(packCount, n) : n;
    }
  }

  if (specObj && typeof specObj === "object") {
    if (!weightG && specObj.unit === "g" && specObj.total) weightG = Math.round(Number(specObj.total));
    if (!volumeMl && specObj.unit === "ml" && specObj.total) volumeMl = Math.round(Number(specObj.total));
    if (!packCount && specObj.count && Number(specObj.count) > 0) packCount = Math.round(Number(specObj.count));
  }

  const mult = packCount && packCount > 1 ? packCount : 1;
  const totalWeightG = weightG
    ? (specObj && specObj.unit === "g" && specObj.total ? Math.round(Number(specObj.total)) : weightG * mult)
    : null;
  const totalVolumeMl = volumeMl
    ? (specObj && specObj.unit === "ml" && specObj.total ? Math.round(Number(specObj.total)) : volumeMl * mult)
    : null;

  let shipping = "미표기";
  const shipStr = String(shippingField == null ? "" : shippingField) + " " + s;
  if (/무배|무료배송|로켓배송|로켓와우|free/i.test(shipStr) || shippingField === 0) {
    shipping = "무료배송";
  } else if (/유배|유료|착불|\d{1,2},?\d{3}\s*원?\s*배송|배송비/i.test(shipStr) || (typeof shippingField === "number" && shippingField > 0)) {
    shipping = "유료배송";
  }

  const parts = [];
  if (weightG) {
    const wStr = weightG >= 1000 ? +(weightG / 1000).toFixed(2) + "kg" : weightG + "g";
    parts.push(packCount && packCount > 1 ? wStr + " × " + packCount + "개" : wStr);
  } else if (volumeMl) {
    const vStr = volumeMl >= 1000 ? +(volumeMl / 1000).toFixed(2) + "L" : volumeMl + "ml";
    parts.push(packCount && packCount > 1 ? vStr + " × " + packCount + "개" : vStr);
  } else if (packCount) {
    parts.push(packCount + "개 구성");
  }
  if (shipping !== "미표기") parts.push(shipping);

  return {
    weightG,
    volumeMl,
    packCount,
    totalWeightG,
    totalVolumeMl,
    shipping,
    text: parts.join(" · "),
  };
}

export function computeUnitPrice(price, comp, existingUnitPrice = null, existingUnitText = null) {
  const p = Number(price);
  if (!Number.isFinite(p) || p <= 0) {
    return { unitPrice: null, unitLabel: null, unitKey: null };
  }
  if (comp.totalWeightG && comp.totalWeightG >= 10) {
    const up = Math.round((p / comp.totalWeightG) * 100);
    if (up > 0 && up < 1000000) {
      return { unitPrice: up, unitLabel: "100g당 " + up.toLocaleString("ko-KR") + "원", unitKey: "100g" };
    }
  }
  if (comp.totalVolumeMl && comp.totalVolumeMl >= 10) {
    const up = Math.round((p / comp.totalVolumeMl) * 100);
    if (up > 0 && up < 1000000) {
      return { unitPrice: up, unitLabel: "100ml당 " + up.toLocaleString("ko-KR") + "원", unitKey: "100ml" };
    }
  }
  if (comp.packCount && comp.packCount >= 2) {
    const up = Math.round(p / comp.packCount);
    if (up > 0 && up < 10000000) {
      return { unitPrice: up, unitLabel: "1개당 " + up.toLocaleString("ko-KR") + "원", unitKey: "1ea" };
    }
  }
  if (existingUnitPrice && Number(existingUnitPrice) > 0 && existingUnitText) {
    const ut = String(existingUnitText);
    return {
      unitPrice: Math.round(Number(existingUnitPrice)),
      unitLabel: ut,
      unitKey: ut.includes("100g") ? "100g" : ut.includes("100ml") ? "100ml" : "ea",
    };
  }
  return { unitPrice: null, unitLabel: null, unitKey: null };
}

export function inferMarket(deal) {
  const curCode = String(deal.market || "").trim();
  const curLabel = String(deal.marketLabel || "").trim();
  if (curCode && curCode !== "etc" && curLabel && curLabel !== "기타") {
    return { code: curCode, label: curLabel };
  }
  const hay = (deal.titleRaw || "") + " " + (deal.title || "") + " " + (deal.url || "");
  for (const [re, code, label] of MARKET_PATTERNS) {
    if (re.test(hay)) return { code, label };
  }
  return { code: "etc", label: "기타" };
}

export function normalizeTitle(rawTitle) {
  let s = String(rawTitle || "").toLowerCase();
  s = s
    .replace(/\[[^\]]*\]/g, " ")
    .replace(/【[^】]*】/g, " ")
    .replace(/\([^)]*(원|무배|유배|배송|할인|쿠폰|체감|최종|적립|스토어|특가|무료|만)[^)]*\)/gi, " ")
    .replace(/\b\d{1,3}(?:,\d{3})+\s*원?\b/g, " ")
    .replace(/\b\d+(?:\.\d+)?\s*만\s*원?\b/g, " ")
    .replace(/\b\d+\s*원\b/g, " ")
    .replace(/\b\d+(?:\.\d+)?\s*(?:kg|g|ml|l|리터|킬로|그램)(?![a-zA-Z가-힣])/gi, " ")
    .replace(/\b\d+\s*\+\s*\d+\b/g, " ")
    .replace(/(?:[xX×*]\s*\d{1,3}\b|\b\d{1,3}\s*(?:개입|개|입|팩|봉|봉지|캔|병|박스|box|통|포|매|롤|정|캡슐|구|줄|묶음|세트|set))/gi, " ")
    .replace(/[^a-z0-9가-힣]+/g, " ")
    .replace(/\s+/g, " ")
    .trim();

  const tokens = s.split(" ").filter((t) => {
    if (!t || t.length < 2) return false;
    if (/^\d+$/.test(t)) return false;
    if (NOISE_WORDS.has(t)) return false;
    return true;
  });

  const uniq = [...new Set(tokens)];
  const sortedKey = [...uniq].sort().join(" ");
  return { normalized: uniq.join(" "), tokens: uniq, sortedKey };
}

function jaccard(aSet, bSet) {
  if (!aSet.size || !bSet.size) return 0;
  let inter = 0;
  for (const x of aSet) if (bSet.has(x)) inter++;
  const union = aSet.size + bSet.size - inter;
  return union ? inter / union : 0;
}

export function detectCompositionDiff(prevEntry, currEntry) {
  if (!prevEntry || !currEntry) return null;
  const p = prevEntry.comp || {};
  const c = currEntry.comp || {};
  const changes = [];

  if (p.totalWeightG && c.totalWeightG && p.totalWeightG !== c.totalWeightG) {
    const pct = Math.round(((c.totalWeightG - p.totalWeightG) / p.totalWeightG) * 100);
    const pf = p.totalWeightG >= 1000 ? +(p.totalWeightG / 1000).toFixed(2) + "kg" : p.totalWeightG + "g";
    const cf = c.totalWeightG >= 1000 ? +(c.totalWeightG / 1000).toFixed(2) + "kg" : c.totalWeightG + "g";
    changes.push("용량 " + pf + " → " + cf + " (" + (pct > 0 ? "+" : "") + pct + "%)");
  } else if (p.totalVolumeMl && c.totalVolumeMl && p.totalVolumeMl !== c.totalVolumeMl) {
    const pct = Math.round(((c.totalVolumeMl - p.totalVolumeMl) / p.totalVolumeMl) * 100);
    const pf = p.totalVolumeMl >= 1000 ? +(p.totalVolumeMl / 1000).toFixed(2) + "L" : p.totalVolumeMl + "ml";
    const cf = c.totalVolumeMl >= 1000 ? +(c.totalVolumeMl / 1000).toFixed(2) + "L" : c.totalVolumeMl + "ml";
    changes.push("용량 " + pf + " → " + cf + " (" + (pct > 0 ? "+" : "") + pct + "%)");
  } else if (p.packCount && c.packCount && p.packCount !== c.packCount) {
    const pct = Math.round(((c.packCount - p.packCount) / p.packCount) * 100);
    changes.push("수량 " + p.packCount + "개 → " + c.packCount + "개 (" + (pct > 0 ? "+" : "") + pct + "%)");
  }

  const shippingChanged =
    p.shipping && c.shipping && p.shipping !== "미표기" && c.shipping !== "미표기" && p.shipping !== c.shipping;
  if (shippingChanged) {
    changes.push("배송 " + p.shipping + " → " + c.shipping);
  }

  if (!changes.length) return null;

  let unitDeltaPct = null;
  if (prevEntry.unitPrice && currEntry.unitPrice && prevEntry.unitKey && prevEntry.unitKey === currEntry.unitKey) {
    unitDeltaPct = Math.round(((currEntry.unitPrice - prevEntry.unitPrice) / prevEntry.unitPrice) * 100);
    if (unitDeltaPct !== 0) {
      changes.push("단가 " + (unitDeltaPct > 0 ? "+" : "") + unitDeltaPct + "%");
    }
  }

  return {
    changed: true,
    summary: changes.join(" · "),
    prevComposition: p.text || "",
    currComposition: c.text || "",
    unitDeltaPct,
    shippingChanged: !!shippingChanged,
  };
}

export function analyzeHotdeals({ dailyFeeds = [], latestDeals = [], latestDate = "" } = {}) {
  const rawRecords = [];

  function pushDeal(d, fallbackDate, isToday) {
    if (!d || !d.title) return;
    const date = String(d.postedAt || d.firstSeen || d.lastSeen || fallbackDate || "").slice(0, 10) || fallbackDate || "";
    const market = inferMarket(d);
    const comp = extractComposition(d.titleRaw || d.title, d.shipping, d.spec);
    const price = d.price != null && Number.isFinite(Number(d.price)) && Number(d.price) > 0 ? Math.round(Number(d.price)) : null;
    const unit = computeUnitPrice(price, comp, d.unitPrice, d.unitText);
    const norm = normalizeTitle(d.title);

    const srcs = Array.isArray(d.sources) && d.sources.length
      ? d.sources.map((s) => ({
          source: s.source || s.key || d.source || "unknown",
          label: s.label || d.sourceLabel || s.source || "커뮤니티",
          url: s.url || d.url || "",
          postedAt: s.postedAt || d.postedAt || d.firstSeen || date,
          price: s.price != null ? Number(s.price) : price,
        }))
      : [{
          source: d.source || "unknown",
          label: d.sourceLabel || d.source || "커뮤니티",
          url: d.url || "",
          postedAt: d.postedAt || d.firstSeen || date,
          price,
        }];

    const enuriSku = d.enuri && !d.enuri.miss && d.enuri.sku ? String(d.enuri.sku) : null;

    rawRecords.push({
      id: d.id || null,
      date,
      ts: String(d.postedAt || d.firstSeen || d.lastSeen || date),
      isToday: !!isToday,
      title: String(d.title).trim(),
      titleRaw: String(d.titleRaw || d.title).trim(),
      price,
      listPrice: d.listPrice != null ? Number(d.listPrice) : null,
      discountPct: d.discountPct != null ? Number(d.discountPct) : null,
      market: market.code,
      marketLabel: market.label,
      url: d.url || "",
      image: d.image || null,
      group: d.group || { slug: "etc", label: "기타", emoji: "🛒" },
      sources: srcs,
      source: srcs[0].source,
      sourceLabel: srcs[0].label,
      comp,
      unitPrice: unit.unitPrice,
      unitLabel: unit.unitLabel,
      unitKey: unit.unitKey,
      enuriSku,
      enuri: d.enuri && !d.enuri.miss ? d.enuri : null,
      norm,
      tokenSet: new Set(norm.tokens),
    });
  }

  for (const feed of dailyFeeds) {
    const fDate = feed.date || "";
    const arr = Array.isArray(feed.deals) ? feed.deals : [];
    for (const d of arr) pushDeal(d, fDate, fDate === latestDate);
  }
  for (const d of latestDeals) {
    pushDeal(d, latestDate, true);
  }

  const seenExact = new Map();
  const dedupedRecords = [];
  for (const r of rawRecords) {
    const urlKey = r.url
      ? r.date + "|" + r.source + "|" + r.url
      : r.date + "|" + r.source + "|" + r.norm.sortedKey + "|" + r.price;
    const prev = seenExact.get(urlKey);
    if (prev) {
      if (r.isToday) prev.isToday = true;
      if (!prev.image && r.image) prev.image = r.image;
      if (prev.price == null && r.price != null) prev.price = r.price;
      if (prev.market === "etc" && r.market !== "etc") {
        prev.market = r.market;
        prev.marketLabel = r.marketLabel;
      }
      if (!prev.id && r.id) prev.id = r.id;
      if (r.id && r.isToday) prev.id = r.id;
      continue;
    }
    seenExact.set(urlKey, r);
    dedupedRecords.push(r);
  }

  const clusters = [];
  const bySku = new Map();
  const bySortedKey = new Map();
  const tokenIndex = new Map();

  function addToIndex(cIdx, rec) {
    if (rec.enuriSku && !bySku.has(rec.enuriSku)) bySku.set(rec.enuriSku, cIdx);
    if (rec.norm.sortedKey && !bySortedKey.has(rec.norm.sortedKey)) bySortedKey.set(rec.norm.sortedKey, cIdx);
    for (const tok of rec.norm.tokens.slice(0, 4)) {
      if (!tokenIndex.has(tok)) tokenIndex.set(tok, []);
      const arr = tokenIndex.get(tok);
      if (arr[arr.length - 1] !== cIdx) arr.push(cIdx);
    }
  }

  for (const rec of dedupedRecords) {
    let targetIdx = -1;
    if (rec.enuriSku && bySku.has(rec.enuriSku)) {
      targetIdx = bySku.get(rec.enuriSku);
    } else if (rec.norm.sortedKey && bySortedKey.has(rec.norm.sortedKey)) {
      targetIdx = bySortedKey.get(rec.norm.sortedKey);
    } else if (rec.norm.tokens.length >= 2) {
      const candCounts = new Map();
      for (const tok of rec.norm.tokens) {
        const list = tokenIndex.get(tok);
        if (!list) continue;
        for (const ci of list) candCounts.set(ci, (candCounts.get(ci) || 0) + 1);
      }
      let bestScore = 0;
      for (const [ci, overlap] of candCounts.entries()) {
        if (overlap < 2) continue;
        const score = jaccard(rec.tokenSet, clusters[ci].repTokenSet);
        if (score >= 0.65 && score > bestScore) {
          bestScore = score;
          targetIdx = ci;
        }
      }
    }

    if (targetIdx >= 0) {
      clusters[targetIdx].items.push(rec);
      addToIndex(targetIdx, rec);
    } else {
      const cIdx = clusters.length;
      clusters.push({ repTokenSet: rec.tokenSet, items: [rec] });
      addToIndex(cIdx, rec);
    }
  }

  const analyzed = [];
  for (const c of clusters) {
    const items = c.items.slice().sort((a, b) => String(a.ts).localeCompare(String(b.ts)));
    const todayItems = items.filter((x) => x.isToday);
    const isToday = todayItems.length > 0;
    const latestPool = isToday ? todayItems : items;

    const latest = latestPool.slice().sort((a, b) => {
      const sa = (a.price != null ? 4 : 0) + (a.market !== "etc" ? 2 : 0) + (a.image ? 1 : 0);
      const sb = (b.price != null ? 4 : 0) + (b.market !== "etc" ? 2 : 0) + (b.image ? 1 : 0);
      if (sb !== sa) return sb - sa;
      return String(b.ts).localeCompare(String(a.ts));
    })[0];

    const bestImage = (items.slice().reverse().find((x) => x.image) || {}).image || null;
    const bestGroup = (items.slice().reverse().find((x) => x.group && x.group.slug !== "etc") || latest).group;

    const srcMap = new Map();
    let totalPosts = 0;
    for (const it of items) {
      for (const s of it.sources) {
        totalPosts++;
        const k = s.label || s.source;
        const cur = srcMap.get(k);
        if (!cur) {
          srcMap.set(k, {
            source: s.source,
            label: s.label,
            count: 1,
            latestDate: it.date,
            latestUrl: s.url || it.url,
          });
        } else {
          cur.count++;
          if (it.date >= cur.latestDate) {
            cur.latestDate = it.date;
            if (s.url || it.url) cur.latestUrl = s.url || it.url;
          }
        }
      }
    }
    const sources = [...srcMap.values()].sort((a, b) => b.count - a.count);

    const histSeen = new Set();
    const history = [];
    for (const it of items) {
      if (it.price == null) continue;
      const hk = it.date + "|" + it.market + "|" + it.price + "|" + it.comp.text;
      if (histSeen.has(hk)) continue;
      histSeen.add(hk);
      history.push({
        date: it.date,
        price: it.price,
        unitPrice: it.unitPrice,
        unitLabel: it.unitLabel,
        unitKey: it.unitKey,
        market: it.market,
        marketLabel: it.marketLabel,
        source: it.source,
        sourceLabel: it.sourceLabel,
        composition: it.comp.text || "",
        shipping: it.comp.shipping,
        title: it.title,
        url: it.url,
        comp: it.comp,
      });
    }

    let priceStats = {
      current: latest.price,
      previous: null,
      previousDate: null,
      delta: null,
      deltaPct: null,
      min: null,
      max: null,
      avg: null,
      vsAvgPct: null,
      isAllTimeLow: false,
      trend: "new",
      observations: history.length,
    };

    if (history.length) {
      const prices = history.map((h) => h.price);
      const min = Math.min(...prices);
      const max = Math.max(...prices);
      const avg = Math.round(prices.reduce((s, v) => s + v, 0) / prices.length);
      const cur = latest.price != null ? latest.price : history[history.length - 1].price;

      let prevEntry = null;
      for (let i = history.length - 2; i >= 0; i--) {
        if (history[i].date < latest.date) {
          prevEntry = history[i];
          break;
        }
      }
      if (!prevEntry) {
        for (let i = history.length - 2; i >= 0; i--) {
          if (history[i].price !== cur) {
            prevEntry = history[i];
            break;
          }
        }
      }
      const previous = prevEntry ? prevEntry.price : null;
      const delta = previous != null && cur != null ? cur - previous : null;
      const deltaPct = previous != null && previous > 0 && cur != null ? Math.round(((cur - previous) / previous) * 100) : null;
      const vsAvgPct = avg > 0 && cur != null ? Math.round(((cur - avg) / avg) * 100) : null;
      const compUnits = latest.unitKey ? history.filter((h) => h.unitKey === latest.unitKey && h.unitPrice != null).map((h) => h.unitPrice) : [];
      const minUnit = compUnits.length >= 2 ? Math.min(...compUnits) : null;
      const isAllTimeLow = history.length >= 2 && cur != null && cur <= min && max > min && (minUnit == null || latest.unitPrice == null || latest.unitPrice <= minUnit);
      const trend = delta == null ? "new" : delta < 0 ? "down" : delta > 0 ? "up" : "flat";

      priceStats = {
        current: cur,
        previous,
        previousDate: prevEntry ? prevEntry.date : null,
        delta,
        deltaPct,
        min,
        max,
        avg,
        vsAvgPct,
        isAllTimeLow,
        trend,
        observations: history.length,
      };
    }

    let compositionDiff = null;
    if (history.length >= 2) {
      const currH = history[history.length - 1];
      for (let i = history.length - 2; i >= 0; i--) {
        const diff = detectCompositionDiff(history[i], currH);
        if (diff) {
          compositionDiff = { ...diff, prevDate: history[i].date };
          break;
        }
      }
    }

    const chanMap = new Map();
    for (const it of items) {
      if (it.price == null) continue;
      if (it.market === "etc" && items.some((x) => x.market !== "etc")) continue;
      const cur = chanMap.get(it.market);
      if (!cur || it.date > cur.date || (it.date === cur.date && it.price < cur.latestPrice)) {
        chanMap.set(it.market, {
          market: it.market,
          marketLabel: it.marketLabel,
          latestPrice: it.price,
          minPrice: cur ? Math.min(cur.minPrice, it.price) : it.price,
          unitPrice: it.unitPrice,
          unitLabel: it.unitLabel,
          unitKey: it.unitKey,
          date: it.date,
          url: it.url,
          sourceLabel: it.sourceLabel,
          composition: it.comp.text || "",
        });
      } else if (cur && it.price < cur.minPrice) {
        cur.minPrice = it.price;
      }
    }
    const channels = [...chanMap.values()].sort((a, b) => {
      if (a.unitPrice && b.unitPrice && a.unitKey === b.unitKey) return a.unitPrice - b.unitPrice;
      return a.latestPrice - b.latestPrice;
    });
    if (channels.length) channels[0].isLowest = true;
    const chPrices = channels.map((x) => x.latestPrice);
    const chMinP = chPrices.length ? Math.min(...chPrices) : 0;
    const chMaxP = chPrices.length ? Math.max(...chPrices) : 0;
    const channelSpread = channels.length >= 2 ? chMaxP - chMinP : 0;
    const channelSpreadPct = channels.length >= 2 && chMaxP > 0 ? Math.round((channelSpread / chMaxP) * 100) : 0;

    const dates = [...new Set(items.map((x) => x.date).filter(Boolean))].sort();
    const clusterSeed = latest.enuriSku || latest.norm.sortedKey || latest.title;
    const clusterId = "hc_" + crypto.createHash("sha1").update(clusterSeed).digest("hex").slice(0, 12);
    const compactHistory = history.slice(-16).map(({ comp, ...rest }) => rest);

    analyzed.push({
      clusterId,
      isToday,
      canonicalTitle: latest.title,
      image: bestImage,
      group: bestGroup,
      latestDealId: latest.id,
      memberDealIds: [...new Set(todayItems.map((x) => x.id).filter(Boolean))],
      latestDate: latest.date,
      firstDate: dates[0] || latest.date,
      dayCount: dates.length,
      postCount: totalPosts,
      sourceCount: sources.length,
      sources,
      latestPrice: latest.price,
      listPrice: latest.listPrice,
      discountPct: latest.discountPct,
      latestMarket: latest.market,
      latestMarketLabel: latest.marketLabel,
      latestUrl: latest.url,
      latestUnitPrice: latest.unitPrice,
      latestUnitLabel: latest.unitLabel,
      latestComposition: latest.comp.text || "",
      priceStats,
      compositionDiff,
      channels,
      channelSpread,
      channelSpreadPct,
      history: compactHistory,
      specLinks: specSearchUrls(latest.title),
    });
  }

  const todayClusters = analyzed
    .filter((c) => c.isToday)
    .sort((a, b) => {
      const pa = a.latestPrice != null ? 1 : 0;
      const pb = b.latestPrice != null ? 1 : 0;
      if (pb !== pa) return pb - pa;
      const sa = (a.sourceCount > 1 ? 2 : 0) + (a.dayCount > 1 ? 2 : 0) + (a.channels.length > 1 ? 2 : 0) + (a.compositionDiff ? 1 : 0);
      const sb = (b.sourceCount > 1 ? 2 : 0) + (b.dayCount > 1 ? 2 : 0) + (b.channels.length > 1 ? 2 : 0) + (b.compositionDiff ? 1 : 0);
      if (sb !== sa) return sb - sa;
      return String(b.latestDate).localeCompare(String(a.latestDate));
    });

  const historicHighlights = analyzed
    .filter((c) => !c.isToday && (c.dayCount >= 2 || c.sourceCount >= 2 || c.channels.length >= 2 || c.compositionDiff))
    .sort((a, b) => {
      if (b.latestDate !== a.latestDate) return b.latestDate.localeCompare(a.latestDate);
      return b.postCount - a.postCount;
    })
    .slice(0, 120);

  const mergedDuplicatesToday = todayClusters.reduce((s, c) => s + Math.max(0, c.memberDealIds.length - 1), 0);

  return {
    schema: "letscart.hotdeal-intel.v1",
    generatedAt: new Date().toISOString(),
    latestDate,
    feedDays: dailyFeeds.length,
    summary: {
      totalRawRecords: rawRecords.length,
      totalClustersAllTime: analyzed.length,
      todayRawDeals: latestDeals.length,
      todayClusters: todayClusters.length,
      mergedDuplicatesToday,
      crossDayMatches: todayClusters.filter((c) => c.dayCount >= 2).length,
      multiSourceClusters: todayClusters.filter((c) => c.sourceCount >= 2).length,
      multiChannelClusters: todayClusters.filter((c) => c.channels.length >= 2).length,
      compositionChanges: todayClusters.filter((c) => c.compositionDiff).length,
      allTimeLows: todayClusters.filter((c) => c.priceStats.isAllTimeLow).length,
      historicCrossDayTotal: analyzed.filter((c) => c.dayCount >= 2).length,
      historicMultiSourceTotal: analyzed.filter((c) => c.sourceCount >= 2).length,
      historicMultiChannelTotal: analyzed.filter((c) => c.channels.length >= 2).length,
      historicCompositionChangesTotal: analyzed.filter((c) => c.compositionDiff).length,
    },
    clusters: todayClusters,
    recentTracked: historicHighlights,
  };
}

export function buildHotdealIntelFiles(repoRoot = REPO_ROOT) {
  const hdDir = path.join(repoRoot, "data", "hotdeals");
  const feedDir = path.join(hdDir, "feed");
  const latestPath = path.join(hdDir, "latest.json");
  const outPath = path.join(hdDir, "intel.json");

  const latest = fs.existsSync(latestPath) ? JSON.parse(fs.readFileSync(latestPath, "utf8")) : { date: "", deals: [] };
  const dailyFeeds = [];
  if (fs.existsSync(feedDir)) {
    const files = fs.readdirSync(feedDir).filter((f) => /^\d{4}-\d{2}-\d{2}\.json$/.test(f)).sort();
    for (const f of files) {
      try {
        const j = JSON.parse(fs.readFileSync(path.join(feedDir, f), "utf8"));
        dailyFeeds.push({ date: j.date || f.slice(0, 10), deals: j.deals || [] });
      } catch {
        // skip
      }
    }
  }

  const latestDate = latest.date || (dailyFeeds.length ? dailyFeeds[dailyFeeds.length - 1].date : "");
  const intel = analyzeHotdeals({ dailyFeeds, latestDeals: latest.deals || [], latestDate });
  fs.writeFileSync(outPath, JSON.stringify(intel, null, 2) + "\n", "utf8");
  return { outPath, intel };
}

const isMain = process.argv[1] && path.resolve(process.argv[1]) === path.resolve(fileURLToPath(import.meta.url));
if (isMain) {
  const { outPath, intel } = buildHotdealIntelFiles();
  const s = intel.summary;
  console.log(
    "[hotdeal-intel] " + intel.feedDays + "일 피드(" + s.totalRawRecords + "건) → 전체 " + s.totalClustersAllTime + "개 상품 클러스터 | " +
    "오늘 " + s.todayRawDeals + "건 → " + s.todayClusters + "개 상품 (당일중복 -" + s.mergedDuplicatesToday +
    ", 다일자 " + s.crossDayMatches + ", 멀티커뮤니티 " + s.multiSourceClusters +
    ", 판매채널비교 " + s.multiChannelClusters + ", 구성변화 " + s.compositionChanges +
    ", 역대가 " + s.allTimeLows + ") → " + path.relative(REPO_ROOT, outPath)
  );
}
