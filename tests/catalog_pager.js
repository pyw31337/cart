// 카탈로그는 '더 보기'가 아니라 50개씩 페이지 번호로 보여 준다: node tests/catalog_pager.js
const assert = require("node:assert");
const fs = require("node:fs");
const js = fs.readFileSync(__dirname + "/../assets/catalog-page.js", "utf8");
const html = fs.readFileSync(__dirname + "/../catalog/index.html", "utf8");
assert.ok(/var PAGE = 50;/.test(js), "한 페이지 50개");
assert.ok(!/S\.shown|\$\("more"\)/.test(js), "더 보기 로직이 남아 있지 않다");
assert.ok(/id="pager"/.test(html) && !/id="more"/.test(html), "HTML 에 페이지 번호 영역만 있다");
assert.ok(/p\.set\("page"/.test(js) && /qs\.get\("page"\)/.test(js), "페이지 번호가 주소에 남고 복원된다");
console.log("CATALOG PAGER PASS");
