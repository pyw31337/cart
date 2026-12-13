#!/usr/bin/env python3
"""중고 시세 — 모델키 추출 · 부품/업자 제외 · 플랫폼 분리 · IQR 중앙값.

원칙
- 표본이 적으면(n<8) 값을 보여 주지 않고 "표본 부족"으로 표기한다.
- 플랫폼별 중앙값을 따로 낸다. 중고나라는 매입·업자 글이 섞여 위로, 당근은 개인
  급처가 많아 아래로 치우친다(2026-12-08 실측). 통합값은 보조 지표다.
- 판매자 식별 정보(연락처·상세 위치)는 저장하지 않는다. 시/구 단위 지역과 원문 링크까지만.
"""
from __future__ import annotations

import statistics
from pathlib import Path

from . import common as C
from .sources import bunjang_used, hellomarket, joongna

DATA = C.ROOT / "data" / "hotdeals" / "used"
PLATFORMS = {
    "joongna": ("중고나라", joongna),
    "hellomarket": ("헬로마켓", hellomarket),
    "bunjang": ("번개장터", bunjang_used),
}

# 중고 매물에서 뺄 말 — 부품·액세서리·업자·매입 글
EXCLUDE = [
    "케이스", "필름", "강화유리", "액정보호", "보호필름", "케이블", "충전기", "어댑터",
    "부품", "수리", "액정", "배터리", "헤드", "흡입구", "브러시", "롤러", "연장관", "호스", "먼지통", "구성품", "필터", "키캡", "조이콘", "게임팩", "하우징", "거치대",
    "게임칩", "게임 팩", "게임팩", "칩 판매", "타이틀", "조이콘", "프로콘", "정품독", "충전기",
    "용기", "바스켓", "키트", "피규어", "매입", "삽니다", "구합니다", "대량", "업체", "도매", "당일발송", "최저가매입", "폰매입",
    "파손폰", "고장폰", "불량폰", "부품용", "메인보드", "리퍼", "광고", "AD ", "임대", "렌탈",
]
LOW_SAMPLE = 8

# 시세를 볼 모델 — 사용자가 찾을 만한 것만. (키, 표시, 검색어, 필수 토큰)
MODELS = [
    {"key": "iphone13", "label": "아이폰 13", "query": "아이폰 13", "need": ["아이폰", "13"],
     "newRef": 1090000, "exclude": ["프로"]},
    {"key": "iphone13-mini", "label": "아이폰 13 미니", "query": "아이폰 13 미니", "need": ["아이폰", "13", "미니"],
     "newRef": 950000},
    {"key": "iphone15", "label": "아이폰 15", "query": "아이폰 15", "need": ["아이폰", "15"],
     "newRef": 1250000, "exclude": ["프로", "플러스"]},
    {"key": "galaxy-s23", "label": "갤럭시 S23", "query": "갤럭시 S23", "need": ["갤럭시", "s23"],
     "newRef": 1155000, "exclude": ["플러스", "울트라"]},
    {"key": "switch", "label": "닌텐도 스위치", "query": "닌텐도 스위치", "need": ["스위치"],
     "newRef": 410000, "floorRatio": 0.25, "sanityRatio": 0.20,
     "variantRefs": {"기본": 410000, "oled": 465000, "라이트": 279800, "2세대": 758000},
     "exclude": ["젤다의 전설", "포켓몬스터", "동물의 숲", "마리오카트", "마리오 카트",
                 "스플래툰", "커비", "아미보", "sd카드", "sd 카드", "메모리카드", "메모리 카드"]},
    {"key": "airfryer", "label": "에어프라이어", "query": "에어프라이어", "need": ["에어프라이어"]},
    {"key": "dyson-v8", "label": "다이슨 V8", "query": "다이슨 v8", "need": ["다이슨", "v8"],
     "newRef": 399000, "floorRatio": 0.08, "sanityRatio": 0.10, "exclude": ["본체만", "본체 만"]},
    {"key": "macbook-air-m1", "label": "맥북 에어 M1", "query": "맥북 에어 m1", "need": ["맥북", "에어"],
     "newRef": 1290000, "exclude": ["프로"]},
]

DEFAULT_FLOOR_RATIO = 0.12
DEFAULT_SANITY_RATIO = 0.15


def ref_of(model: dict, variant: str | None = None):
    """신제품 기준가. variantRefs 키가 변형명에 부분 일치하면 그 값, 아니면 모델 기준가."""
    refs = model.get("variantRefs") or {}
    if variant:
        for name, ref in refs.items():
            if name != "기본" and name in variant:
                return ref
        if variant in refs:
            return refs[variant]
    return model.get("newRef")


def sanity_of(model: dict, stats: dict, variant: str | None = None) -> dict:
    """중앙값이 신제품 기준가의 sanityRatio 미만이면 오염으로 보고 값을 숨긴다."""
    ref = ref_of(model, variant)
    if not ref:
        return stats
    stats = dict(stats)
    stats["newRef"] = ref
    median = stats.get("median")
    if median is not None:
        ratio = median / ref
        stats["refRatio"] = round(ratio, 4)
        if ratio < model.get("sanityRatio", DEFAULT_SANITY_RATIO):
            stats["shown"] = False
            stats["sanity"] = "below-new-ref"
    return stats



def _tokens(text: str) -> str:
    return " " + (text or "").lower().replace("-", " ") + " "


def model_of(title: str):
    """제목 → (model_key, variant). 여럿 걸리면 더 구체적인(need 가 많은) 모델."""
    t = _tokens(title)
    best = None
    for m in MODELS:
        if all(n.lower() in t for n in m["need"]):
            if not best or len(m["need"]) > len(best["need"]):
                best = m
    if not best:
        return None, None
    return best["key"], variant_of(title, best)


def variant_of(title: str, model: dict) -> str:
    """용량·모델 변형을 따로 센다(128GB / 256GB / 미니 / 프로 …)."""
    import re

    t = _tokens(title)
    v = []
    cap = re.search(r"(\d{2,4})\s*(gb|기가|g)\b", t)
    if cap:
        v.append(cap.group(1) + "gb")
    if model["key"].startswith("iphone") and model["key"] != "iphone13-mini":
        if "미니" in t:
            v.append("미니")
        if "프로 맥스" in t or "promax" in t or "프로맥스" in t:
            v.append("프로맥스")
        elif "프로" in t:
            v.append("프로")
    if model["key"] == "switch":
        if "스위치2" in t or "스위치 2" in t:
            v.append("2세대")
        if "oled" in t:
            v.append("oled")
        if "라이트" in t:
            v.append("라이트")
    return "+".join(sorted(set(v))) or "기본"


def excluded(title: str) -> str | None:
    t = _tokens(title)
    for k in EXCLUDE:
        if k.lower() in t:
            return k
    return None


def iqr_filter(values: list[int]) -> list[int]:
    if len(values) < 4:
        return values
    s = sorted(values)
    q1 = statistics.quantiles(s, n=4)[0]
    q3 = statistics.quantiles(s, n=4)[2]
    lo, hi = q1 - 1.5 * (q3 - q1), q3 + 1.5 * (q3 - q1)
    return [v for v in values if lo <= v <= hi]


def stats_of(prices: list[int]) -> dict:
    vals = iqr_filter([p for p in prices if p and p > 500])
    # IQR 하한이 음수면 1,111원 같은 미끼·오타 가격이 살아남는다
    # (아이폰 13: Q1 260,000원, IQR 213,250원 → 하한 -59,875원).
    # 중앙값 기준 비율 가드를 한 번 더 건다: 0.2×중앙값 미만 / 3×중앙값 초과는 버린다.
    if len(vals) >= 4:
        med = statistics.median(vals)
        vals = [v for v in vals if 0.2 * med <= v <= 3 * med]
    n = len(vals)
    if n == 0:
        return {"n": 0, "median": None, "p25": None, "p75": None, "lowSample": True}
    vals.sort()
    return {
        "n": n,
        "median": int(statistics.median(vals)),
        "p25": int(statistics.quantiles(vals, n=4)[0]) if n >= 4 else min(vals),
        "p75": int(statistics.quantiles(vals, n=4)[2]) if n >= 4 else max(vals),
        "min": min(vals),
        "max": max(vals),
        "lowSample": n < LOW_SAMPLE,
        "shown": n >= LOW_SAMPLE,
    }


def collect(model: dict, platforms: list[str], pages: int = 1) -> dict:
    """한 모델의 플랫폼별 매물 수집 → 매물 목록(저장은 제목·가격·지역·링크만)."""
    out = {}
    for p in platforms:
        label, mod = PLATFORMS[p]
        try:
            res = mod.fetch(model["query"], pages=pages) if p != "bunjang" else mod.fetch(model["query"])
        except Exception as e:
            out[p] = {"status": 0, "error": f"{type(e).__name__}: {e}", "listings": []}
            continue
        rows = res.get("listings") or []
        kept, dropped, dropped_floor = [], 0, 0
        for r in rows:
            title = r.get("title") or ""
            key, variant = model_of(title)
            tokens = _tokens(title)
            if key != model["key"] or excluded(title) or any(
                    tok.lower() in tokens for tok in model.get("exclude") or []):
                dropped += 1
                continue
            price = int(r.get("price") or 0)
            ref = ref_of(model, variant)
            if ref and price < ref * model.get("floorRatio", DEFAULT_FLOOR_RATIO):
                dropped += 1
                dropped_floor += 1
                continue
            kept.append({
                "platform": p,
                "id": str(r.get("id")),
                "title": (r.get("title") or "")[:120],
                "price": int(r.get("price") or 0),
                "variant": variant,
                "postedAt": r.get("postedAt"),
                "region": r.get("region"),
                "url": r.get("url"),
                "image": r.get("image"),
            })
        out[p] = {"status": res.get("status"), "label": label, "fetched": len(rows),
                  "kept": len(kept), "dropped": dropped, "droppedBelowFloor": dropped_floor,
                  "listings": kept, "error": res.get("error")}
    return out


def audit_sample(rows: list, limit: int = 60) -> list:
    """제목 감사 표본: 변형별 가격순 정렬, 전체 limit 이하면 전수, 아니면 변형 비례(최소 4건) 등간격 추출."""
    groups: dict[str, list] = {}
    for r in rows:
        groups.setdefault(r.get("variant") or "기본", []).append(r)
    for group in groups.values():
        group.sort(key=lambda r: r.get("price") or 0)
    if len(rows) <= limit:
        selected = [r for variant in sorted(groups) for r in groups[variant]]
    else:
        alloc = {
            variant: min(len(group), max(4, round(limit * len(group) / len(rows))))
            for variant, group in groups.items()
        }
        while sum(alloc.values()) > limit:
            candidates = [v for v in alloc if alloc[v] > 1]
            if not candidates:
                break
            variant = max(candidates, key=lambda v: (alloc[v], len(groups[v])))
            alloc[variant] -= 1
        while sum(alloc.values()) < limit:
            candidates = [v for v in alloc if alloc[v] < len(groups[v])]
            if not candidates:
                break
            variant = max(
                candidates,
                key=lambda v: (limit * len(groups[v]) / len(rows) - alloc[v], len(groups[v])),
            )
            alloc[variant] += 1
        selected = []
        for variant in sorted(groups):
            group = groups[variant]
            count = alloc[variant]
            if count >= len(group):
                selected.extend(group)
            elif count == 1:
                selected.append(group[len(group) // 2])
            else:
                selected.extend(
                    group[round(i * (len(group) - 1) / (count - 1))] for i in range(count)
                )
    sample = [
        {
            "platform": r.get("platform"),
            "id": r.get("id"),
            "title": (r.get("title") or "")[:120],
            "price": r.get("price"),
            "variant": r.get("variant") or "기본",
            "url": r.get("url"),
        }
        for r in selected
    ]
    sample.sort(key=lambda r: (r["variant"], r["price"] or 0))
    return sample


def aggregate(model: dict, by_platform: dict) -> dict:
    """플랫폼별·변형별 중앙값 + 통합값. 표본 부족은 값 대신 표기."""
    variants: dict[str, dict] = {}
    all_prices = []
    rows = []
    for p, res in by_platform.items():
        for it in res.get("listings") or []:
            v = it.get("variant") or "기본"
            variants.setdefault(v, {}).setdefault(p, []).append(it["price"])
            all_prices.append(it["price"])
            rows.append(it)
    vstats = {}
    for v, per_p in variants.items():
        entry = {"platforms": {}}
        pooled = []
        for p, prices in per_p.items():
            st = stats_of(prices)
            entry["platforms"][p] = st
            pooled.extend(prices)
        entry["all"] = sanity_of(model, stats_of(pooled), v)
        vstats[v] = entry
    overall = sanity_of(model, stats_of(all_prices))
    # variantRefs 모델은 변형 혼합 중앙값이 오염되기 쉬워 기본 변형 중앙값을 대표값으로 쓴다.
    headline_variant = None
    if model.get("variantRefs") and "기본" in vstats:
        headline_variant = "기본"
        overall = dict(vstats["기본"]["all"])
    # 플랫폼별(변형 무관) 중앙값 — 히스토리에 저장해 화면에서 플랫폼 비교에 쓴다.
    plat_all = {}
    for p, res in by_platform.items():
        plat_all[p] = stats_of([it["price"] for it in res.get("listings") or []])
    # 대표 매물: 중앙값에 가장 가까운 가격 순, 이미지가 있는 것만 최대 6건.
    # (카드 썸네일용. 이미지 없는 매물은 빈칸 — 지어내지 않는다.)
    med = overall.get("median")
    rep_rows = ([r for r in rows if (r.get("variant") or "기본") == headline_variant]
                if headline_variant else rows)
    with_img = [r for r in rep_rows if r.get("image") and r.get("price")]
    with_img.sort(key=lambda r: abs(r["price"] - med) if med else 0)
    return {
        "model": model["key"], "label": model["label"], "query": model["query"],
        "observedAt": C.now_iso(),
        "variants": vstats,
        "all": overall,
        "newRef": model.get("newRef"),
        "headlineVariant": headline_variant,
        "sanity": overall.get("sanity"),
        "platformStats": plat_all,
        "representative": with_img[:6],
        "platforms": {p: {"label": r.get("label"), "fetched": r.get("fetched"),
                          "kept": r.get("kept"), "droppedBelowFloor": r.get("droppedBelowFloor"),
                          "status": r.get("status"), "error": r.get("error")}
                      for p, r in by_platform.items()},
        "listings": sorted(rows, key=lambda r: r["price"])[:40],
        "auditSample": audit_sample(rows),
        "auditSampleMeta": {"kept": len(rows), "saved": min(len(rows), 60), "method": "전체 60건 이하 전수" if len(rows) <= 60 else "변형 비례 배분(최소 4건) 후 가격순 등간격 추출, 최대 60건"},
        "sample": len(rows),
    }


def history_path(model_key: str) -> Path:
    return DATA / f"{model_key}.json"


def append_history(model_key: str, day: str, snap: dict) -> dict:
    hist = C.read_json(history_path(model_key), {"model": model_key, "days": {}}) or {"model": model_key, "days": {}}
    hist["days"] = {k: v for k, v in hist.get("days", {}).items() if k >= _days_ago(30)}
    hist["days"][day] = {
        "all": snap["all"],
        "newRef": snap.get("newRef"),
        "headlineVariant": snap.get("headlineVariant"),
        "sanity": snap.get("sanity"),
        "variants": {v: e["all"] for v, e in snap["variants"].items()},
        "platforms": {p: st.get("median") for p, st in (snap.get("platformStats") or {}).items()},
        "representative": snap.get("representative") or [],
        "auditSample": snap.get("auditSample") or [],
        "auditSampleMeta": snap.get("auditSampleMeta") or {},
    }
    hist["updatedAt"] = C.now_iso()
    hist["label"] = snap["label"]
    return hist


def _days_ago(n: int) -> str:
    import datetime

    return (C.now_kst() - datetime.timedelta(days=n)).strftime("%Y-%m-%d")


def run(models=None, platforms=None, pages: int = 1, export: bool = True) -> dict:
    models = models or MODELS
    platforms = platforms or ["joongna", "hellomarket"]
    prev = C.read_json(DATA / "index.json", {}) or {}
    prev_models = {m["model"]: m for m in prev.get("models", [])}
    index = {"generatedAt": C.now_iso(), "models": [], "platforms": platforms, "policy": {
        "exclude": "부품·액세서리·업자·매입 글 제외",
        "outlier": "1.5×IQR 트림 + 중앙값 0.2~3배 범위 후 중앙값",
        "lowSample": f"n<{LOW_SAMPLE} 이면 표본 부족으로 값 숨김",
        "sanity": "중앙값이 신제품 기준가의 모델별 하한 비율 미만이면 오염으로 보고 값 숨김(확인 필요)",
    }}
    results = {}
    for m in models:
        by_p = collect(m, platforms, pages=pages)
        snap = aggregate(m, by_p)
        results[m["key"]] = snap
        if export:
            hist = append_history(m["key"], C.kst_today(), snap)
            C.write_json(history_path(m["key"]), hist)
        prev_models[m["key"]] = {
            "model": m["key"], "label": m["label"], "sample": snap["sample"],
            "median": snap["all"].get("median"), "lowSample": snap["all"].get("lowSample"),
            "newRef": snap.get("newRef"), "sanity": snap.get("sanity"),
            "headlineVariant": snap.get("headlineVariant"),
            "platforms": snap["platforms"], "observedAt": snap["observedAt"],
        }
    index["models"] = [prev_models[m["key"]] for m in MODELS if m["key"] in prev_models]
    if export:
        C.write_json(DATA / "index.json", index)
    return {"index": index, "snapshots": results}
