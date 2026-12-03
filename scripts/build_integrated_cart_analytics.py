#!/usr/bin/env python3
"""Integrate Let's Cart full product catalog (302 items), unit-normalized price cross-check,
and Let's Meat KAMIS benchmarks into actionable consumer analytics (mirrored to Let's Buy)."""
from __future__ import annotations

import json
from collections import Counter, defaultdict
from datetime import datetime, timedelta, timezone
from pathlib import Path
from typing import Any

KST = timezone(timedelta(hours=9))
ROOT = Path(__file__).resolve().parents[1]
DEV_ROOT = ROOT.parent


def main() -> int:
    cat_path = ROOT / "data" / "catalog.json"
    cross_path = ROOT / "data" / "price_crosscheck.json"
    kamis_path = DEV_ROOT / "meat" / "data" / "kamis_benchmark.json"

    catalog_doc = json.loads(cat_path.read_text(encoding="utf-8")) if cat_path.exists() else {}
    products = catalog_doc.get("products") or []
    cross_doc = json.loads(cross_path.read_text(encoding="utf-8")) if cross_path.exists() else {}
    cross_items = cross_doc.get("items") or []
    kamis_doc = json.loads(kamis_path.read_text(encoding="utf-8")) if kamis_path.exists() else {}

    cat_counts = Counter(str(p.get("category") or "기타") for p in products)
    unit_by_cat: dict[str, list[dict[str, Any]]] = defaultdict(list)
    for item in cross_items:
        up = item.get("unit_price_normalized")
        if isinstance(up, (int, float)) and up > 0:
            unit_by_cat[str(item.get("category") or "기타")].append({
                "id": item.get("source_id") or item.get("id"),
                "name": item.get("name"),
                "price_krw": item.get("representative_price"),
                "unit_label": item.get("unit_price_label"),
                "unit_price_krw": up,
            })

    best_value_by_cat = []
    for cat, items in sorted(unit_by_cat.items()):
        items.sort(key=lambda x: x["unit_price_krw"])
        best_value_by_cat.append({
            "category": cat,
            "unit_normalized_items": len(items),
            "best_value": items[0],
            "top_3": items[:3],
        })

    payload = {
        "schema": "letscart.integrated_analytics.v1",
        "generated_at": datetime.now(KST).isoformat(),
        "summary": {
            "catalog_products": len(products),
            "categories_count": len(cat_counts),
            "crosschecked_items": len(cross_items),
            "unit_normalized_items": sum(len(v) for v in unit_by_cat.values()),
            "kamis_livestock_benchmarks": len(kamis_doc.get("livestock_benchmarks") or []),
        },
        "category_distribution": dict(cat_counts.most_common()),
        "best_value_by_category": best_value_by_cat,
    }
    cart_out = ROOT / "data" / "integrated_cart_analytics.json"
    cart_out.write_text(json.dumps(payload, ensure_ascii=False, indent=2) + "\n", encoding="utf-8")

    buy_out = DEV_ROOT / "buy" / "docs" / "integrated_cart_analytics.json"
    if buy_out.parent.exists():
        buy_out.write_text(json.dumps(payload, ensure_ascii=False, indent=2) + "\n", encoding="utf-8")

    print(f"[OK] integrated_cart_analytics.json: catalog={len(products)}, unit_categories={len(best_value_by_cat)}")
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
