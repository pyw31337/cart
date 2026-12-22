#!/usr/bin/env python3
"""iMac 가 올린 판매처별 가격(`data/hotdeals/kr/prices/*.json`) → 공개 정적 데이터.

  data/offers/<xx>.json   xx = FNV-1a(상품 id)의 하위 1바이트(16진 2자리) — 상품 상세 창이 자기 조각만 읽는다(수십 KB)
    { "<id>": {"date", "offerCount", "offers": [최신 오퍼…], "low": [[날짜, 최저가]…],
               "shops": {"<판매처코드>": {"name", "pts": [[날짜, 판매가, 배송비, 카드가]…]}}} }
  data/trending_series.json 에는 쓰지 않는다(수집기와 같은 파일을 만지면 병합 충돌이 난다).

오래된 점은 120일까지만 둔다. 같은 날 두 번 읽으면 마지막 값으로 덮는다.
"""
from __future__ import annotations

import json
import sys
from pathlib import Path

ROOT = Path(__file__).resolve().parent.parent.parent
SRC = ROOT / "data" / "hotdeals" / "kr" / "prices"
OUT = ROOT / "data" / "offers"
KEEP = 120


def shard_of(iid: str) -> str:
    """FNV-1a 32비트의 하위 1바이트(16진 2자리) — 브라우저(product-detail.js offerShard)와 같은 식."""
    h = 0x811C9DC5
    for ch in iid:
        h ^= ord(ch)
        h = (h * 0x01000193) & 0xFFFFFFFF
    return format(h & 0xFF, "02x")


def _put(points: list, row: list) -> list:
    pts = [p for p in points if p[0] != row[0]]
    pts.append(row)
    pts.sort(key=lambda p: p[0])
    return pts[-KEEP:]


def merge_day(shards: dict, day: dict) -> int:
    date = day.get("date")
    n = 0
    for iid, rec in (day.get("items") or {}).items():
        offers = rec.get("offers") or []
        if not date or (not offers and not rec.get("price")):
            continue
        sh = shards.setdefault(shard_of(iid), {})
        cur = sh.setdefault(iid, {"low": [], "shops": {}})
        cur["date"] = date
        cur["offerCount"] = rec.get("offerCount")
        cur["offers"] = offers
        if rec.get("price"):
            cur["low"] = _put(cur.get("low") or [], [date, rec["price"]])
        best_by_shop: dict = {}
        for o in offers:
            code = o.get("shopCode") or o.get("shop")
            if not code or not o.get("price"):
                continue
            if code not in best_by_shop or (o.get("bestPrice") or o["price"]) < (best_by_shop[code].get("bestPrice") or best_by_shop[code]["price"]):
                best_by_shop[code] = o
        for code, o in best_by_shop.items():
            s = cur["shops"].setdefault(code, {"name": o.get("shop"), "pts": []})
            s["name"] = o.get("shop")
            s["pts"] = _put(s.get("pts") or [], [date, o["price"], o.get("shipping"), (o.get("card") or {}).get("price")])
        n += 1
    return n


def main() -> int:
    files = sorted(SRC.glob("*.json")) if SRC.exists() else []
    if not files:
        print(json.dumps({"ok": True, "merged": 0, "note": "no imported price files"}))
        return 0
    shards: dict = {}
    OUT.mkdir(parents=True, exist_ok=True)
    for f in OUT.glob("*.json"):
        try:
            shards[f.stem] = json.loads(f.read_text(encoding="utf-8"))
        except Exception:  # noqa: BLE001
            shards[f.stem] = {}
    total = 0
    for f in files:  # 날짜 오름차순 — 같은 날은 나중 값이 이긴다
        try:
            total += merge_day(shards, json.loads(f.read_text(encoding="utf-8")))
        except Exception as e:  # noqa: BLE001
            print(f"skip {f.name}: {e}", file=sys.stderr)
    for k, v in shards.items():
        (OUT / f"{k}.json").write_text(json.dumps(v, ensure_ascii=False, separators=(",", ":")), encoding="utf-8")
    print(json.dumps({"ok": True, "merged": total, "shards": len(shards)}))
    return 0


if __name__ == "__main__":
    sys.exit(main())
