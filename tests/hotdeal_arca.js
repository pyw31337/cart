// 아카라이브 파서 + 핫딜 분류 보강: node tests/hotdeal_arca.js
const assert = require("node:assert");
const { execFileSync } = require("node:child_process");
const py = `
import sys, json
sys.path.insert(0, "scripts")
from hotdeal.sources import arca
from hotdeal import classify as K
from hotdeal import common as C
html = '''<div class="vrow hybrid"><div class="vrow-inner"><div class="vrow-top deal"><span class="vcol col-title"><span class="badges">
<span class="deal-store">쿠팡</span>&nbsp;<a class="badge" href="/b/hotdeal?category=food">식품</a></span>
<a class="title hybrid-title" href="/b/hotdeal/192975054?p=1"><span class="media-icon bi-images"></span> 오뚜기 열라면 120g 10개 <span class="info"></span></a></span></div>
<a class="title hybrid-bottom" href="/b/hotdeal/192975054?p=1"><div class="vrow-bottom deal"><span class="deal-price">5,530원
</span><span class="deal-delivery">무료
</span><span class="vcol col-time"><time datetime="2026-12-21T23:54:39.000Z">12분전</time></span>
<span class="vcol col-view">258</span><span class="vcol col-rate">3</span></div></a></div>
<a class="title preview-image" href="/b/hotdeal/192975054?p=1"><div class="vrow-preview"><img src="//ac.arca.live/x.jpg?type=list" alt=""></div></a></div>
<div class="vrow hybrid"><div class="vrow-inner"><div class="vrow-top deal"><span class="vcol col-title"><a class="title hybrid-title" href="/b/hotdeal/2?p=1">마감 끝난 딜</a></span></div></div></div>'''
orig = C.http_get
C.http_get = lambda *a, **k: (200, html.encode(), {})
r = arca.fetch()
C.http_get = orig
deals = [{"id": "a", "title": "죠리퐁, 74g x 32봉", "market": "coupang"},
         {"id": "b", "title": "Graveyard Keeper", "market": "steam"},
         {"id": "c", "title": "셰프애찬 청양 맵짤이", "market": "etc"},
         {"id": "d", "title": "노스페이스 데이드라이브 온볼패딩 13만", "market": "etc", "categoryHint": None}]
K.classify_all(deals)
print(json.dumps({"items": r["items"], "groups": [d["group"]["slug"] for d in deals]}, ensure_ascii=False))
`;
const out = JSON.parse(execFileSync("python3", ["-c", py], { cwd: __dirname + "/..", encoding: "utf8" }));
assert.strictEqual(out.items.length, 1, "마감 글은 뺀다");
const it = out.items[0];
assert.strictEqual(it.title, "[쿠팡] 오뚜기 열라면 120g 10개 (5,530원/무료)");
assert.strictEqual(it.category, "식품/건강");
assert.strictEqual(it.image, "https://ac.arca.live/x.jpg?type=list");
assert.strictEqual(it.postedAt, "2026-12-22T08:54:39+09:00");
assert.deepStrictEqual(out.groups, ["snack", "game-sw", "sauce", "fashion"]);
console.log("HOTDEAL ARCA PASS");
