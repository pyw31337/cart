#!/usr/bin/env python3
"""렛츠카트 규모 수치 — `data/totals.json`.

랜딩 히어로가 `20 품목 60 상품`처럼 샘플 수만 세던 것을 실제 수집 규모로 바꾼다.
숫자는 각 정적 JSON 에서 그때그때 센다(지어내지 않는다).

- 카탈로그: `data/catalog.json` products (다나와 매칭 구매 상품)
- 인기: `data/trending.json` items (에누리 쇼핑베스트·카테고리 인기)
- 품목군: `data/groups.json` groups (두 출처를 묶은 공통 분류)
- 핫딜: `data/hotdeals/latest.json` deals (오늘 수집분)
"""
from __future__ import annotations

import sys
from pathlib import Path

sys.path.insert(0, str(Path(__file__).resolve().parent.parent))
from hotdeal import common as C  # noqa: E402

DATA = C.ROOT / "data"


def build() -> dict:
    catalog = C.read_json(DATA / "catalog.json", {}) or {}
    trending = C.read_json(DATA / "trending.json", {}) or {}
    groups = C.read_json(DATA / "groups.json", {}) or {}
    hot = C.read_json(DATA / "hotdeals" / "latest.json", {}) or {}

    cat_products = catalog.get("products") or []
    tr_items = trending.get("items") or []
    deals = hot.get("deals") or []

    total = len(cat_products) + len(tr_items)
    out = {
        "ok": True,
        "generatedAt": C.now_iso(),
        "products": total,
        "groups": len(groups.get("groups") or []),
        "catalog": len(cat_products),
        "trending": len(tr_items),
        "hotdeals": len(deals),
        "hotdealsWithImage": sum(1 for d in deals if d.get("image")),
        "hotdealSources": len([k for k, v in (hot.get("sources") or {}).items() if (v or {}).get("status") == 200]),
        "markets": len({d.get("market") for d in deals if d.get("market") and d.get("market") != "etc"}),
        "trendingDate": trending.get("date"),
        "catalogDate": (catalog.get("generatedAt") or "")[:10],
        "hotdealAt": hot.get("generatedAt"),
    }
    return out


def write() -> dict:
    data = build()
    C.write_json(DATA / "totals.json", data)
    return data


if __name__ == "__main__":
    import json

    print(json.dumps(write(), ensure_ascii=False, indent=1))
