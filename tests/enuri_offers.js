// 에누리 판매처별 가격 파서·병합·샤드 해시: node tests/enuri_offers.js
const assert = require("node:assert");
const fs = require("node:fs");
const { execFileSync } = require("node:child_process");
const raw = JSON.parse(fs.readFileSync(__dirname + "/fixtures/enuri_pricelist.json", "utf8"));
const py = `
import sys, json
sys.path.insert(0, "scripts")
from prices import enuri_offers as E, merge_offers as M, imac_prices as P
raw = json.load(open("tests/fixtures/enuri_pricelist.json"))
html = 'x initCatalogLowestPrice\\\\":{\\\\"specialPrice\\\\":{},\\\\"priceList\\\\":' + json.dumps(raw, ensure_ascii=False).replace('"', '\\\\"') + ',\\\\"z\\\\":1'
offers = E.parse_offers(html)
day = {"date": "2026-12-22", "items": {"enuri-1": {"price": 105090, "offerCount": 765, "offers": offers}}}
day2 = {"date": "2026-12-23", "items": {"enuri-1": {"price": 100000, "offerCount": 700, "offers": offers[:2]}}}
shards = {}
M.merge_day(shards, day); M.merge_day(shards, day2); M.merge_day(shards, day2)
rec = shards[M.shard_of("enuri-1")]["enuri-1"]
series = {"enuri-1": {"points": [["2026-12-23", 1]]}, "enuri-2": {"points": [["2026-12-07", 1], ["2026-12-21", 1]]}, "enuri-3": {"points": []}, "x-4": {"points": []}}
print(json.dumps({"offers": offers, "low": rec["low"], "shops": {k: v["pts"] for k, v in rec["shops"].items()},
                  "shard": [M.shard_of(i) for i in ("enuri-127662161", "enuri-1", "a")],
                  "pick": P.pick(series, {"enuri-3"}, "2026-12-23", 5),
                  "ship": [E.shipping_of(t) for t in ("무료배송", "3,000원", "", "착불")],
                  "origin": [E.origin_of("알리익스프레스", None), E.origin_of("G마켓", None), E.origin_of("어느몰", "해외배송")]}, ensure_ascii=False))
`;
const out = JSON.parse(execFileSync("python3", ["-c", py], { cwd: __dirname + "/..", encoding: "utf8" }));
const o = out.offers;
assert.strictEqual(o.length, 6);
assert.strictEqual(o[0].shop, "옥션"); assert.strictEqual(o[0].shipping, 0); assert.strictEqual(o[0].total, 105090);
const gm = o[1];
assert.deepStrictEqual(gm.card, { name: "꼭현대카드", price: 115320 }); assert.strictEqual(gm.total, 118320); assert.strictEqual(gm.limit, null);
assert.deepStrictEqual(o[4].member, { name: "N+멤버십 혜택가", price: 117610 }); assert.strictEqual(o[4].bestPrice, 117610);
assert.strictEqual(o[4].naverPlus, true);
assert.deepStrictEqual(out.low, [["2026-12-22", 105090], ["2026-12-23", 100000]], "같은 날 두 번 읽으면 덮어쓴다");
assert.deepStrictEqual(out.shops["536"], [["2026-12-22", 115320, 3000, 115320], ["2026-12-23", 115320, 3000, 115320]], "판매처 안에서 가장 싼 오퍼를 대표로 쓴다");
assert.deepStrictEqual(out.ship, [0, 3000, null, null]);
assert.deepStrictEqual(out.origin, ["overseas", "domestic", "overseas"]);
assert.deepStrictEqual(out.pick, ["enuri-2", "enuri-1"], "오늘 읽은 것·비에누리는 건너뛰고 오래된 점부터");
// 브라우저의 offerShard 와 파이썬 shard_of 가 같은 값을 내는지
const src = fs.readFileSync(__dirname + "/../assets/product-detail.js", "utf8");
const m = src.match(/function offerShard\(id\) \{[\s\S]*?\n  \}/);
const offerShard = new Function(m[0] + "; return offerShard;")();
["enuri-127662161", "enuri-1", "a"].forEach((id, i) => assert.strictEqual(offerShard(id), out.shard[i], id));
console.log("ENURI OFFERS PASS");
