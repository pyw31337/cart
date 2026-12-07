#!/usr/bin/env python3
"""번개장터 중고 검색 — SPA 라 서버 HTML 로는 목록이 오지 않는다.

경로(2026-12-08 실측)
- `m.bunjang.co.kr/search/products?q=` → `/keywords/<q>` 로 302, HTML 은 2.6KB 껍데기.
- `api.bunjang.co.kr/api/1/find_v2.json` → 404(폐기)
- `api/search/v8/web/search` → `policyKey` 필수(400→500)
- 브라우저(한국 exit)로 열면 4,670건이 렌더되고 모델·기간·제외키워드 필터가 동작한다.

그래서 수집은 **브라우저 하베스트**로 한다 — 브라우저 세션(또는 iMac Playwright)이
`data/hotdeals/harvest/bunjang-<query slug>-<timestamp>.json` 을 남기면 이 모듈이 최신 것을 읽는다.
하베스트 파일 형식: {source, query, harvestedAt, listings:[{id,title,price,postedAt,region,url,image}]}
"""
from __future__ import annotations

import json
import re
from pathlib import Path

from .. import common as C

HARVEST = C.ROOT / "data" / "hotdeals" / "harvest"


def _slug(s: str) -> str:
    return re.sub(r"[^a-z0-9가-힣]+", "-", s.strip().lower()).strip("-")


def latest_file(query: str, max_age_hours: int = 30) -> Path | None:
    if not HARVEST.exists():
        return None
    slug = _slug(query)
    files = sorted(HARVEST.glob(f"bunjang-{slug}-*.json")) or sorted(HARVEST.glob("bunjang-*.json"))
    for f in reversed(files):
        try:
            data = json.loads(f.read_text(encoding="utf-8"))
        except Exception:
            continue
        if data.get("query") and _slug(data["query"]) != slug:
            continue
        return f
    return None


def fetch(keyword: str, pages: int = 1) -> dict:
    f = latest_file(keyword)
    if not f:
        return {
            "source": "bunjang", "status": 0, "listings": [], "error":
            "하베스트 없음 — 브라우저(한국 exit)에서 수집해야 합니다(scripts/hotdeal/browser_harvest.js 참고)",
        }
    data = json.loads(f.read_text(encoding="utf-8"))
    listings = []
    for it in data.get("listings") or []:
        if not it.get("title"):
            continue
        listings.append({
            "id": it.get("id") or it.get("url", "").rsplit("/", 1)[-1],
            "title": it["title"],
            "price": it.get("price") or 0,
            "postedAt": it.get("postedAt"),
            "region": it.get("region"),
            "url": it.get("url"),
            "image": it.get("image"),
        })
    return {"source": "bunjang", "status": 200, "url": f"harvest:{f.name}", "listings": listings,
            "harvestedAt": data.get("harvestedAt"), "error": None}
