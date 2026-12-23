import assert from "node:assert/strict";
import {
  specSearchUrls,
  extractComposition,
  normalizeTitle,
  detectCompositionDiff,
  analyzeHotdeals,
} from "../scripts/lib/hotdeal-intel.mjs";

let pass = 0;
function test(name, fn) {
  fn();
  pass++;
  console.log("PASS", name);
}

test("specSearchUrls strips promo/mall brackets and prices", () => {
  const u = specSearchUrls("[쿠팡] [특가] 오뚜기 진라면 매운맛 120g 10개 (5,530원/무배)");
  assert.ok(!u.query.includes("쿠팡"), "should strip mall");
  assert.ok(!u.query.includes("특가"), "should strip promo");
  assert.ok(!u.query.includes("5,530"), "should strip price");
  assert.ok(u.query.includes("오뚜기 진라면 매운맛"), "should keep core product");
  assert.ok(u.enuri.startsWith("https://www.enuri.com/search.jsp?keyword="));
  assert.ok(u.danawa.startsWith("https://search.danawa.com/dsearch.php?query="));
});

test("specSearchUrls prepends brand when missing from title", () => {
  const u = specSearchUrls("무선청소기 CX PRO N", "캐치웰");
  assert.ok(u.query.startsWith("캐치웰 "));
});

test("extractComposition parses weight, volume, packCount, shipping", () => {
  const c1 = extractComposition("오뚜기 진라면 매운맛 120g, 10개 무배");
  assert.equal(c1.weightG, 120);
  assert.equal(c1.packCount, 10);
  assert.equal(c1.totalWeightG, 1200);
  assert.equal(c1.shipping, "무료배송");

  const c2 = extractComposition("코카콜라 제로 190ml 30캔 유배");
  assert.equal(c2.volumeMl, 190);
  assert.equal(c2.packCount, 30);
  assert.equal(c2.totalVolumeMl, 5700);
  assert.equal(c2.shipping, "유료배송");
});

test("normalizeTitle merges same product with different pack sizes & promo tags", () => {
  const a = normalizeTitle("[쿠팡] 코카콜라 제로 350ml 24캔 (15,740원/무배)");
  const b = normalizeTitle("[롯데온] 코카콜라 제로 190ml 30개 역대가 13,190원");
  assert.equal(a.sortedKey, b.sortedKey);
});

test("analyzeHotdeals deduplicates across communities & days, detects comp diff & channel spread", () => {
  const res = analyzeHotdeals({
    latestDate: "2026-12-23",
    dailyFeeds: [
      {
        date: "2026-12-21",
        deals: [
          {
            id: "d1",
            title: "코카콜라 제로 350ml 24캔",
            price: 15740,
            market: "lotteon",
            marketLabel: "롯데온",
            source: "ppomppu",
            sourceLabel: "뽐뿌",
            url: "https://ppomppu.co.kr/1",
            postedAt: "2026-12-21T10:00:00+09:00",
          },
        ],
      },
    ],
    latestDeals: [
      {
        id: "d2",
        title: "코카콜라 제로 190ml 30개",
        price: 13190,
        market: "coupang",
        marketLabel: "쿠팡",
        source: "eomisae",
        sourceLabel: "어미새",
        url: "https://eomisae.co.kr/2",
        postedAt: "2026-12-23T08:00:00+09:00",
      },
      {
        id: "d3",
        title: "[쿠팡] 코카콜라 제로 190ml 30개 무배",
        price: 13190,
        market: "coupang",
        marketLabel: "쿠팡",
        source: "algumon",
        sourceLabel: "알구몬",
        url: "https://algumon.com/3",
        postedAt: "2026-12-23T09:00:00+09:00",
      },
    ],
  });

  assert.equal(res.clusters.length, 1, "should merge all 3 posts into 1 product cluster");
  const c = res.clusters[0];
  assert.equal(c.sourceCount, 3, "should record 3 communities (뽐뿌, 어미새, 알구몬)");
  assert.equal(c.dayCount, 2, "should span 2 days");
  assert.equal(c.priceStats.current, 13190);
  assert.equal(c.priceStats.previous, 15740);
  assert.equal(c.priceStats.delta, -2550);
  assert.equal(c.priceStats.isAllTimeLow, false, "unit price rose despite lower pack price so not all-time low");
  assert.ok(c.compositionDiff && c.compositionDiff.changed, "should detect 8.4L -> 5.7L composition change");
  assert.equal(c.channels.length, 2, "should compare 쿠팡 vs 롯데온");
  assert.equal(c.channelSpread, 2550);
});

console.log("ALL", pass, "hotdeal-intel tests passed.");
