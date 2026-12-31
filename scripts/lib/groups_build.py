#!/usr/bin/env python3
"""품목군별 랭킹 데이터(data/groups.json) 생성.

- data/trending.json (에누리 인기 상품) + data/catalog.json (내 구매 카탈로그)의
  모든 상품을 같은 품목군으로 묶고, 품목군 안에서 인기 순위를 매긴다.
- data/trending.json 의 각 상품에도 group·groupSlug·groupRank·heat 를 남긴다(수집기가 매일 갱신).
- D1 은 건드리지 않는다(정적 JSON).
"""
from __future__ import annotations

import datetime as dt
import json
import re
import sys
from pathlib import Path

sys.path.insert(0, str(Path(__file__).resolve().parent))

from item_groups import GROUP_BY_SLUG, assign_ranks, classify, heat, norm

ROOT = Path(__file__).resolve().parents[2]
DATA = ROOT / "data"
TRENDING = DATA / "trending.json"
DETAILS = DATA / "trending_details.json"
CATALOG = DATA / "catalog.json"
SERIES = DATA / "trending_series.json"
GROUPS = DATA / "groups.json"

# 품목군 → 기존 대분류 코드(칩 필터가 두 출처에 같이 걸리도록)
GROUP_CATEGORY = {
    "kimchi-fridge": "digital", "fridge": "digital", "vacuum": "digital", "laundry": "digital",
    "air-care": "digital", "kitchen-appliance": "digital", "tv": "digital", "digital": "digital",
    "shampoo": "beauty", "oral": "beauty", "fashion": "beauty", "beauty": "beauty",
    "jewelry": "beauty",
    "water": "food", "coffee": "food", "soda": "food", "dairy": "food", "soy": "food",
    "juice": "food", "baby": "food", "noodle": "food", "snack": "food", "bakery": "food",
    "dessert": "food", "canned": "food", "instant-rice": "food", "kimchi": "food",
    "seaweed": "food", "seafood": "food", "meat": "food", "fruit": "food", "nuts": "food",
    "vegetable": "food", "rice": "food", "sauce": "food", "frozen-meal": "food",
    "supplement": "food", "pet": "pet",
    "toilet-paper": "living", "wet-wipes": "living", "detergent": "living",
    "dish-soap": "living", "cleaning": "living", "freshener": "living", "mask": "living",
    "kitchenware": "living", "bedding": "interior", "sports": "sports", "auto": "auto",
    "books": "books", "hobby": "pet", "ticket": "coupon", "service": "coupon",
    "home-goods": "living", "stationery": "living", "etc": "etc",
}


def read_json(path: Path, default):
    try:
        return json.loads(path.read_text("utf-8"))
    except (OSError, json.JSONDecodeError):
        return default


def _serialize_like_existing(path: Path, data) -> str:
    """기존 파일의 JSON 형식(들여쓰기·구분자·끝 줄바꿈)을 그대로 따른다.

    main 기준: trending_details.json 은 indent=2, 나머지 트렌딩 파일은 한 줄 compact,
    모두 끝에 줄바꿈이 있다. 파일이 없으면 compact + 끝 줄바꿈.
    """
    indent = None
    trailing_nl = True
    try:
        old = path.read_text("utf-8")
    except (OSError, UnicodeDecodeError):
        old = None
    if old is not None:
        trailing_nl = old.endswith("\n")
        m = re.match(r"[\[\{]\r?\n([ \t]+)", old)
        if m:
            indent = m.group(1)
    if indent is not None:
        raw = json.dumps(data, ensure_ascii=False, indent=indent)
    else:
        raw = json.dumps(data, ensure_ascii=False, separators=(",", ":"))
    return raw + ("\n" if trailing_nl else "")


def write_json(path: Path, data) -> int:
    path.parent.mkdir(parents=True, exist_ok=True)
    raw = _serialize_like_existing(path, data)
    path.write_text(raw, "utf-8")
    return len(raw.encode("utf-8"))


def _classify_trending(it: dict, details: dict | None = None) -> dict:
    # 대분류('가전/TV'·'식품/유아')는 넓어서 약하게, 중·소분류는 세게 본다(classify 가중치).
    parts = [x for x in [it.get("categoryName"), it.get("subCategory"), it.get("leaf")] if x]
    cat = " ".join(parts)
    spec = it.get("specText") or ((details or {}).get(it.get("id"), {}) or {}).get("specText") or ""
    return classify(name=it.get("title") or "", category=cat, category_parts=parts,
                    spec=spec, brand=it.get("brand") or "")


def _classify_catalog(p: dict) -> dict:
    cat = " ".join([x for x in [p.get("category") or "", p.get("group") or ""] if x])
    return classify(name=p.get("name") or "", category=cat,
                    spec=p.get("spec") or "", brand=p.get("brand") or "")


def _points_from_history(history) -> tuple[list, list]:
    pts = []
    seen = {}
    for h in history or []:
        if not isinstance(h, dict):
            continue
        if h.get("source") == "purchase":     # 공개 파일 — 구매일·결제가는 싣지 않는다
            continue
        d, p = h.get("date"), h.get("price")
        if not isinstance(p, int) or p <= 0:
            continue
        if not re.match(r"^\d{4}-\d{2}-\d{2}$", str(d or "")):
            continue
        seen[d] = p
    for d in sorted(seen):
        pts.append([d, seen[d]])
    return pts[-60:], [[h.get("date"), h.get("price"), h.get("source") or ""]
                       for h in (history or [])
                       if isinstance(h, dict) and h.get("price") and h.get("source") != "purchase"][-60:]


def build(snapshot: str | None = None, now: dt.datetime | None = None) -> dict:
    tr = read_json(TRENDING, {})
    ca = read_json(CATALOG, {})
    de = read_json(DETAILS, {})
    details = de.get("items") or {}
    se = read_json(SERIES, {"series": {}})
    series = se.get("series") or {}
    now = now or dt.datetime.now().astimezone()
    date = tr.get("date") or now.date().isoformat()

    items: list[dict] = []

    # 1) 에누리 인기 상품 (사진은 저장소 상대 경로, 가격추이는 매일 쌓인 시계열)
    for it in tr.get("items") or []:
        g = _classify_trending(it, details)
        pts = (series.get(it.get("id"), {}) or {}).get("points") or []
        pts = [[p[0], p[1]] for p in pts if isinstance(p, list) and len(p) == 2 and p[1]]
        items.append({
            "id": it.get("id"), "src": "trending",
            "name": it.get("title") or "", "brand": it.get("brand") or "",
            "price": it.get("price") if isinstance(it.get("price"), int) else None,
            "rating": it.get("rating"), "reviews": it.get("reviewCount"),
            "shop": it.get("shopName") or "", "shopCode": str(it.get("shop") or ""),
            "image": it.get("image") or "",
            "url": it.get("url") or "", "catalogUrl": it.get("catalogUrl") or "",
            "hot": it.get("hot"), "rank": it.get("rank"),
            "group": g["label"], "groupSlug": g["slug"],
            "points": pts[-60:],
            "heat": heat(reviews=it.get("reviewCount"), rating=it.get("rating"),
                         hot=it.get("hot"), rank=it.get("rank") or it.get("cateRank")),
        })

    # 2) 내 구매 카탈로그 (사진은 R2 절대 URL, 가격은 내 구매·다나와 기록)
    media_base = ca.get("mediaBase") or ""
    seen: dict[tuple, dict] = {}
    for p in ca.get("products") or []:
        g = _classify_catalog(p)
        name = p.get("name") or ""
        price = p.get("price") if isinstance(p.get("price"), int) else None
        key = (norm(name), price)
        if key in seen:                      # 같은 이름·같은 가격의 중복 구매행은 한 장으로
            seen[key]["dupes"] = int(seen[key].get("dupes") or 1) + 1
            seen[key]["purchases"] = int(seen[key].get("purchases") or 0) + \
                int((p.get("rebuy") or {}).get("count") or 0)
            continue
        pts, hist = _points_from_history(p.get("history"))
        markets = p.get("markets") or []
        m0 = markets[0] if markets else None
        item = {
            "id": p.get("id") or name, "src": "catalog",
            "name": name, "brand": p.get("brand") or "",
            "price": price,
            "rating": p.get("rating"), "reviews": p.get("reviews"),
            "shop": (m0 or {}).get("label") or "내 구매",
            "shopCode": (m0 or {}).get("code") or "",
            "image": (media_base + p["media"]) if p.get("media") and media_base else "",
            "url": (m0 or {}).get("url") or p.get("danawaUrl") or "",
            "catalogUrl": p.get("danawaUrl") or "",
            "hot": None, "rank": None,
            "group": g["label"], "groupSlug": g["slug"],
            "points": pts, "history": hist,
            "purchases": int((p.get("rebuy") or {}).get("count") or 0),
            "markets": [{"label": m.get("label") or "", "price": m.get("price"),
                         "url": m.get("url") or "", "status": m.get("status") or ""}
                        for m in markets[:4] if isinstance(m, dict)],
            "dupes": 1,
            "heat": heat(reviews=p.get("reviews"), rating=p.get("rating"), hot=None, rank=None),
        }
        seen[key] = item
        items.append(item)

    # 3) 품목군으로 묶고 순위 매기기
    by: dict[str, list[dict]] = {}
    for it in items:
        by.setdefault(it["groupSlug"], []).append(it)
    groups = []
    for slug, its in by.items():
        meta = GROUP_BY_SLUG.get(slug) or {"slug": slug, "label": its[0]["group"], "emoji": "🏷️"}
        assign_ranks(its)
        ordered = sorted(its, key=lambda x: x["groupRank"])
        prices = [x["price"] for x in ordered if x.get("price")]
        groups.append({
            "slug": slug, "label": meta["label"], "emoji": meta["emoji"],
            "category": GROUP_CATEGORY.get(slug, "etc"),
            "count": len(ordered),
            "trending": sum(1 for x in ordered if x["src"] == "trending"),
            "catalog": sum(1 for x in ordered if x["src"] == "catalog"),
            "priced": len(prices),
            "priceMin": min(prices) if prices else None,
            "priceMax": max(prices) if prices else None,
            "heatMax": max((x.get("heat") or 0) for x in ordered),
            "items": ordered,
        })
    # 인기 상품이 있는 품목군 → 그 품목군 1위의 인기 점수 → 상품 수 → 이름 순.
    # (모든 품목군을 그대로 펼친다)
    groups.sort(key=lambda g: (-(1 if g["trending"] else 0), -g["heatMax"], -g["trending"],
                               -g["count"], g["label"]))

    totals = {
        "items": len(items),
        "groups": len(groups),
        "trending": sum(1 for x in items if x["src"] == "trending"),
        "catalog": sum(1 for x in items if x["src"] == "catalog"),
        "priced": sum(1 for x in items if x.get("price")),
        "withPoints": sum(1 for x in items if len(x.get("points") or []) >= 2),
        "unclassified": sum(1 for x in items if x["groupSlug"] == "etc"),
    }
    payload = {
        "ok": True,
        "date": date,
        "generatedAt": now.isoformat(timespec="seconds"),
        "snapshot": snapshot or tr.get("snapshot") or "",
        "source": {
            "trending": "data/trending.json (에누리 쇼핑베스트)",
            "catalog": "data/catalog.json (내 구매·다나와 카탈로그)",
        },
        "policy": {
            "rank": "품목군 안 순위 = 리뷰 규모 45% + 에누리 HOT 순위 25% + 마켓·카테고리 판매순위 20% + 평점 10%",
            "note": "내 구매 상품은 HOT·판매순위가 없어 리뷰·평점만으로 계산합니다. "
                    "카테고리 인기순으로만 들어온 상품은 그 순위를 판매순위로 씁니다. "
                    "값이 없는 항목은 0으로 계산하고 화면에서 숨깁니다. 동점은 리뷰수 → 평점 → 가격 순.",
            "groupOrder": "에누리 인기 상품이 있는 품목군 → 그 품목군 1위의 인기 점수 → 상품 수 순",
        },
        "totals": totals,
        "groups": groups,
    }
    size = write_json(GROUPS, payload)

    # 4) trending.json 각 상품에도 group·groupRank 를 새긴다(수집기·계약 검증용)
    rank_by_id = {x["id"]: x["groupRank"] for x in items if x["src"] == "trending"}
    group_by_id = {x["id"]: x for x in items if x["src"] == "trending"}
    changed = False
    for it in tr.get("items") or []:
        rec = group_by_id.get(it.get("id"))
        if not rec:
            continue
        if (it.get("group") != rec["group"] or it.get("groupSlug") != rec["groupSlug"] or
                it.get("groupRank") != rank_by_id.get(it.get("id")) or
                it.get("heat") != rec["heat"]):
            changed = True
        it["group"] = rec["group"]
        it["groupSlug"] = rec["groupSlug"]
        it["groupRank"] = rank_by_id.get(it.get("id"))
        it["heat"] = rec["heat"]
    if changed:
        write_json(TRENDING, tr)

    return {"ok": True, "groups": len(groups), "items": len(items),
            "trending": totals["trending"], "catalog": totals["catalog"],
            "unclassified": totals["unclassified"], "bytes": size,
            "changedTrending": changed}


if __name__ == "__main__":
    import argparse
    ap = argparse.ArgumentParser(description="렛츠카트 품목군별 랭킹 생성")
    ap.add_argument("--json", action="store_true")
    args = ap.parse_args()
    out = build()
    if args.json:
        print(json.dumps(out, ensure_ascii=False))
    else:
        print(f"[groups] {out['items']}개 상품 · {out['groups']}개 품목군 "
              f"(인기 {out['trending']} · 내 구매 {out['catalog']} · 확인 필요 {out['unclassified']}) "
              f"· {out['bytes']/1024:.0f}KB")
