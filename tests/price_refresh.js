// 가격 직접 갱신 선택 로직 + 브랜드관: node tests/price_refresh.js
const assert = require("node:assert");
const { execFileSync } = require("node:child_process");
const py = `
import importlib.util, json
spec = importlib.util.spec_from_file_location("ct", "scripts/collect_trending.py")
m = importlib.util.module_from_spec(spec); spec.loader.exec_module(m)
items = [{"id": "enuri-1", "title": "a"}, {"id": "enuri-2", "title": "b"}, {"id": "enuri-3", "title": "c"}, {"id": "enuri-4", "title": "d"}, {"id": "x-5", "title": "e"}]
series = {"enuri-1": {"points": [["2026-12-07", 1], ["2026-12-21", 1]]},
          "enuri-2": {"points": [["2026-12-22", 1]]},
          "enuri-3": {"points": [["2026-12-18", 1]]}}
picked = [i["id"] for i in m.pick_price_refresh(items, series, "2026-12-22", 5, {"enuri-4"})]
print(json.dumps(picked))
`;
const picked = JSON.parse(execFileSync("python3", ["-I", "-c", py], { cwd: __dirname + "/..", encoding: "utf8" }));
// 오늘 이미 점이 있는 2번, 오늘 순위에서 본 4번, enuri 가 아닌 5번은 빠지고, 기록이 가장 오래된 3번 → 1번 순
assert.deepStrictEqual(picked, ["enuri-3", "enuri-1"]);

// 브랜드관: 제조사(아모레퍼시픽)가 아니라 상품명의 브랜드로 묶는다
const B = require("../assets/brand.js");
const items = [
  { name: "설화수 자음 2종세트 (2025년형)", brand: "아모레퍼시픽" },
  { name: "설화수 탄력 3종세트", brand: "아모레퍼시픽" },
  { name: "설화수 자음생 2종세트", brand: "아모레퍼시픽" },
  { name: "동원F&B 마일드 참치 200g", brand: "동원F&B" },
  { name: "국내산 양파 3kg", brand: "" },
  { name: "국내산 대파", brand: "[불명]" },
  { name: "한번만나오는이름 크림", brand: "" },
];
const ix = B.buildIndex(items);
assert.strictEqual(B.brandOf(items[0], ix), "설화수");
assert.strictEqual(B.brandOf(items[2], ix), "설화수");
assert.strictEqual(B.brandOf(items[3], ix), "동원F&B");
assert.strictEqual(B.brandOf(items[4], ix), "", "국내산은 브랜드가 아니다");
assert.strictEqual(B.brandOf(items[5], ix), "");
assert.strictEqual(B.brandOf(items[6], ix), "", "한 번만 나온 첫 단어는 브랜드로 믿지 않는다");
console.log("PRICE REFRESH + BRAND PASS");
