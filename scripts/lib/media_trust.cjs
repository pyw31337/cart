// 상품 대표 사진 신뢰 판정 — 다나와 매칭이 낮은 신뢰(low_confidence)일 때 엉뚱한 사진(예: 뷰티세트에 구두)이
// 대표 사진이 되지 않게 한다.
//   · autoTrusted: 상품명과 매칭된 다나와 상품명의 대분류(taxonomy)가 같고, 핵심 단어가 충분히 겹쳐야 통과.
//   · data/media_blocklist.json: 사람이 확인한 오매칭(blocked)과 올바른 사진 지정(overrides).
const fs = require("node:fs");
const path = require("node:path");
const T = require("../../assets/taxonomy.js");

const STOP = new Set(["new", "세트", "기획", "기획세트", "정품", "공식", "일반구매", "병행", "병행수입", "무료", "배송", "선물", "선물세트", "국내산", "리필", "개입", "택1"]);
function tokens(s) {
  return String(s || "").toLowerCase()
    .replace(/\[[^\]]*\]|\([^)]*\)/g, " ")
    .split(/[^0-9a-z가-힣]+/)
    .filter((w) => w.length >= 2 && !/^\d+(ml|g|kg|l|개|입|매|롤|팩|구|장)?$/.test(w) && !STOP.has(w));
}
function l1(name) { return T.classify({ name, groupSlug: null }).split(".")[0]; }

function grams(s) {
  const t = tokens(s).join("");
  const g = new Set();
  for (let i = 0; i < t.length - 1; i++) g.add(t.slice(i, i + 2));
  return g;
}
function autoTrusted(name, matchedName) {
  if (!matchedName) return true;               // 매칭 정보가 없으면 판단 근거가 없다 — 그대로 둔다
  if (l1(name) !== l1(matchedName)) return false;
  const a = grams(name), b = grams(matchedName);
  if (!a.size || !b.size) return false;
  let hit = 0;
  a.forEach((w) => { if (b.has(w)) hit++; });
  return hit / Math.min(a.size, b.size) >= 0.6;
}

function loadList(root) {
  const f = path.join(root || path.join(__dirname, "..", ".."), "data/media_blocklist.json");
  try { return JSON.parse(fs.readFileSync(f, "utf8")); } catch (e) { return { blocked: [], overrides: {} }; }
}

module.exports = { autoTrusted, loadList, tokens };
