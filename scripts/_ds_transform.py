#!/usr/bin/env python3
"""일회성 변환: 중고시세 신제품가 기준 상식 가드. 각 치환 정확히 1건 assert.

앵커 블록은 줄마다 '|' 마커로 시작한다(웹 편집기 자동 들여쓰기 방지).
block()이 마커 앞부분을 버리고 마커 뒤 들여쓰기를 그대로 쓴다.
"""
import py_compile
from pathlib import Path

ROOT = Path(__file__).resolve().parent.parent


def block(s):
    return "\n".join(line.split("|", 1)[1] if "|" in line else line for line in s.split("\n"))


def sub(text, old, new, label):
    old, new = block(old), block(new)
    n = text.count(old)
    assert n == 1, f"{label}: 앵커 {n}건 (기대 1건)"
    print(f"ok: {label}")
    return text.replace(old, new, 1)


def main():
    used_path = ROOT / "scripts" / "hotdeal" / "used.py"
    js_path = ROOT / "assets" / "used-page.js"
    py = used_path.read_text(encoding="utf-8")
    js = js_path.read_text(encoding="utf-8")

    # 1. MODELS 교체 + 기준가/상식 가드 함수
    py = sub(py, '''|MODELS = [
|    {"key": "iphone13", "label": "아이폰 13", "query": "아이폰 13", "need": ["아이폰", "13"]},
|    {"key": "iphone13-mini", "label": "아이폰 13 미니", "query": "아이폰 13 미니", "need": ["아이폰", "13", "미니"]},
|    {"key": "iphone15", "label": "아이폰 15", "query": "아이폰 15", "need": ["아이폰", "15"]},
|    {"key": "galaxy-s23", "label": "갤럭시 S23", "query": "갤럭시 S23", "need": ["갤럭시", "s23"]},
|    {"key": "switch", "label": "닌텐도 스위치", "query": "닌텐도 스위치", "need": ["스위치"]},
|    {"key": "airfryer", "label": "에어프라이어", "query": "에어프라이어", "need": ["에어프라이어"]},
|    {"key": "dyson-v8", "label": "다이슨 V8", "query": "다이슨 v8", "need": ["다이슨", "v8"]},
|    {"key": "macbook-air-m1", "label": "맥북 에어 M1", "query": "맥북 에어 m1", "need": ["맥북", "에어"]},
|]''', '''|MODELS = [
|    {"key": "iphone13", "label": "아이폰 13", "query": "아이폰 13", "need": ["아이폰", "13"],
|     "newRef": 1090000, "exclude": ["프로"]},
|    {"key": "iphone13-mini", "label": "아이폰 13 미니", "query": "아이폰 13 미니", "need": ["아이폰", "13", "미니"],
|     "newRef": 950000},
|    {"key": "iphone15", "label": "아이폰 15", "query": "아이폰 15", "need": ["아이폰", "15"],
|     "newRef": 1250000, "exclude": ["프로", "플러스"]},
|    {"key": "galaxy-s23", "label": "갤럭시 S23", "query": "갤럭시 S23", "need": ["갤럭시", "s23"],
|     "newRef": 1155000, "exclude": ["플러스", "울트라"]},
|    {"key": "switch", "label": "닌텐도 스위치", "query": "닌텐도 스위치", "need": ["스위치"],
|     "newRef": 410000, "floorRatio": 0.25, "sanityRatio": 0.20,
|     "variantRefs": {"기본": 410000, "oled": 465000, "라이트": 279800, "2세대": 758000},
|     "exclude": ["젤다의 전설", "포켓몬스터", "동물의 숲", "마리오카트", "마리오 카트",
|                 "스플래툰", "커비", "아미보", "sd카드", "sd 카드", "메모리카드", "메모리 카드"]},
|    {"key": "airfryer", "label": "에어프라이어", "query": "에어프라이어", "need": ["에어프라이어"]},
|    {"key": "dyson-v8", "label": "다이슨 V8", "query": "다이슨 v8", "need": ["다이슨", "v8"],
|     "newRef": 399000, "floorRatio": 0.08, "sanityRatio": 0.10, "exclude": ["본체만", "본체 만"]},
|    {"key": "macbook-air-m1", "label": "맥북 에어 M1", "query": "맥북 에어 m1", "need": ["맥북", "에어"],
|     "newRef": 1290000, "exclude": ["프로"]},
|]
|
|DEFAULT_FLOOR_RATIO = 0.12
|DEFAULT_SANITY_RATIO = 0.15
|
|
|def ref_of(model: dict, variant: str | None = None):
|    """신제품 기준가. variantRefs 키가 변형명에 부분 일치하면 그 값, 아니면 모델 기준가."""
|    refs = model.get("variantRefs") or {}
|    if variant:
|        for name, ref in refs.items():
|            if name != "기본" and name in variant:
|                return ref
|        if variant in refs:
|            return refs[variant]
|    return model.get("newRef")
|
|
|def sanity_of(model: dict, stats: dict, variant: str | None = None) -> dict:
|    """중앙값이 신제품 기준가의 sanityRatio 미만이면 오염으로 보고 값을 숨긴다."""
|    ref = ref_of(model, variant)
|    if not ref:
|        return stats
|    stats = dict(stats)
|    stats["newRef"] = ref
|    median = stats.get("median")
|    if median is not None:
|        ratio = median / ref
|        stats["refRatio"] = round(ratio, 4)
|        if ratio < model.get("sanityRatio", DEFAULT_SANITY_RATIO):
|            stats["shown"] = False
|            stats["sanity"] = "below-new-ref"
|    return stats
''', "MODELS+ref_of/sanity_of")

    # 2. collect(): 모델 exclude + 기준가 하한 가드
    py = sub(py, '''|        kept, dropped = [], 0
|        for r in rows:
|            key, variant = model_of(r.get("title") or "")
|            if key != model["key"] or excluded(r.get("title") or ""):
|                dropped += 1
|                continue''', '''|        kept, dropped, dropped_floor = [], 0, 0
|        for r in rows:
|            title = r.get("title") or ""
|            key, variant = model_of(title)
|            tokens = _tokens(title)
|            if key != model["key"] or excluded(title) or any(
|                    tok.lower() in tokens for tok in model.get("exclude") or []):
|                dropped += 1
|                continue
|            price = int(r.get("price") or 0)
|            ref = ref_of(model, variant)
|            if ref and price < ref * model.get("floorRatio", DEFAULT_FLOOR_RATIO):
|                dropped += 1
|                dropped_floor += 1
|                continue''', "collect exclude/floor")
    py = sub(py, '''|        out[p] = {"status": res.get("status"), "label": label, "fetched": len(rows),
|                  "kept": len(kept), "dropped": dropped, "listings": kept,
|                  "error": res.get("error")}''', '''|        out[p] = {"status": res.get("status"), "label": label, "fetched": len(rows),
|                  "kept": len(kept), "dropped": dropped, "droppedBelowFloor": dropped_floor,
|                  "listings": kept, "error": res.get("error")}''', "collect droppedBelowFloor")

    # 3. aggregate(): 변형 sanity + 대표 변형 + 반환 메타
    py = sub(py, '''|        entry["all"] = stats_of(pooled)
|        vstats[v] = entry
|    overall = stats_of(all_prices)''', '''|        entry["all"] = sanity_of(model, stats_of(pooled), v)
|        vstats[v] = entry
|    overall = sanity_of(model, stats_of(all_prices))
|    # variantRefs 모델은 변형 혼합 중앙값이 오염되기 쉬워 기본 변형 중앙값을 대표값으로 쓴다.
|    headline_variant = None
|    if model.get("variantRefs") and "기본" in vstats:
|        headline_variant = "기본"
|        overall = dict(vstats["기본"]["all"])''', "aggregate sanity/headline")
    py = sub(py, '''|    med = overall.get("median")
|    with_img = [r for r in rows if r.get("image") and r.get("price")]''', '''|    med = overall.get("median")
|    rep_rows = ([r for r in rows if (r.get("variant") or "기본") == headline_variant]
|                if headline_variant else rows)
|    with_img = [r for r in rep_rows if r.get("image") and r.get("price")]''', "aggregate representative")
    py = sub(py, '''|        "variants": vstats,
|        "all": overall,''', '''|        "variants": vstats,
|        "all": overall,
|        "newRef": model.get("newRef"),
|        "headlineVariant": headline_variant,
|        "sanity": overall.get("sanity"),''', "aggregate return meta")
    py = sub(py, '''|        "platforms": {p: {"label": r.get("label"), "fetched": r.get("fetched"),
|                          "kept": r.get("kept"), "status": r.get("status"), "error": r.get("error")}
|                      for p, r in by_platform.items()},''', '''|        "platforms": {p: {"label": r.get("label"), "fetched": r.get("fetched"),
|                          "kept": r.get("kept"), "droppedBelowFloor": r.get("droppedBelowFloor"),
|                          "status": r.get("status"), "error": r.get("error")}
|                      for p, r in by_platform.items()},''', "aggregate platforms droppedBelowFloor")

    # 4. 히스토리 / policy / 인덱스
    py = sub(py, '''|    hist["days"][day] = {
|        "all": snap["all"],''', '''|    hist["days"][day] = {
|        "all": snap["all"],
|        "newRef": snap.get("newRef"),
|        "headlineVariant": snap.get("headlineVariant"),
|        "sanity": snap.get("sanity"),''', "history meta")
    py = sub(py, '''|        "lowSample": f"n<{LOW_SAMPLE} 이면 표본 부족으로 값 숨김",''', '''|        "lowSample": f"n<{LOW_SAMPLE} 이면 표본 부족으로 값 숨김",
|        "sanity": "중앙값이 신제품 기준가의 모델별 하한 비율 미만이면 오염으로 보고 값 숨김(확인 필요)",''', "policy sanity")
    py = sub(py, '''|            "median": snap["all"].get("median"), "lowSample": snap["all"].get("lowSample"),''', '''|            "median": snap["all"].get("median"), "lowSample": snap["all"].get("lowSample"),
|            "newRef": snap.get("newRef"), "sanity": snap.get("sanity"),
|            "headlineVariant": snap.get("headlineVariant"),''', "index meta")

    # 5. assets/used-page.js card(): sanity면 확인 필요, 기준가 표시.
    #    데이터 재생성 전 구 인덱스에도 오염값이 가격으로 보이지 않도록 기준가 폴백을 둔다.
    js = sub(js, '''|  function card(m) {
|    var low = m.lowSample || !m.sample || m.sample < 8;''', '''|  var NEW_REF_FALLBACK = {
|    "iphone13": [1090000, 0.15], "iphone13-mini": [950000, 0.15],
|    "iphone15": [1250000, 0.15], "galaxy-s23": [1155000, 0.15],
|    "switch": [410000, 0.20], "dyson-v8": [399000, 0.10],
|    "macbook-air-m1": [1290000, 0.15]
|  };
|
|  function card(m) {
|    var low = m.lowSample || !m.sample || m.sample < 8;
|    var fb = NEW_REF_FALLBACK[m.model] || [];
|    var newRef = m.newRef || fb[0] || null;
|    var sanity = m.sanity || (newRef && m.median != null && fb[1] && m.median / newRef < fb[1]
|      ? "below-new-ref" : null);''', "js card sanity/ref")
    js = sub(js, '''|      '<div class="big"><b>' + (low ? "표본 부족" : C.won(m.median)) + "</b>" +
|      (low ? "" : "<span>중앙값</span>") + "</div>" +''', '''|      '<div class="big"><b>' + (sanity ? "확인 필요" : low ? "표본 부족" : C.won(m.median)) + "</b>" +
|      (sanity || low ? "" : "<span>중앙값</span>") + "</div>" +
|      (newRef ? '<p class="meta2">신제품 기준가 <b>' + C.won(newRef) + "</b></p>" : "") +''', "js card price guard")
    js = sub(js, '''|      platformsHtml(m) +''', '''|      (sanity ? "" : platformsHtml(m)) +''', "js card platforms guard")

    used_path.write_text(py, encoding="utf-8")
    js_path.write_text(js, encoding="utf-8")
    py_compile.compile(str(used_path), doraise=True)
    print("py_compile ok")


if __name__ == "__main__":
    main()
