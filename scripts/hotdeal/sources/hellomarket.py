#!/usr/bin/env python3
"""헬로마켓 검색 — `__NEXT_DATA__` 의 `searchData.itemList`(30건/페이지)."""
from __future__ import annotations

import json
import re
from urllib.parse import quote

from .. import common as C

BASE = "https://www.hellomarket.com"
SEARCH = BASE + "/search?q="


def fetch(keyword: str, pages: int = 1) -> dict:
    url = SEARCH + quote(keyword)
    status, body, headers = C.http_get(url, referer=BASE + "/")
    html = C.decode(body, headers)
    if status != 200:
        return {"source": "hellomarket", "status": status, "url": url, "listings": [], "error": f"HTTP {status}"}
    m = re.search(r'<script id="__NEXT_DATA__" type="application/json">(.*?)</script>', html, re.S)
    if not m:
        return {"source": "hellomarket", "status": status, "url": url, "listings": [], "error": "no __NEXT_DATA__"}
    try:
        data = json.loads(m.group(1))
        items = data["props"]["initialState"]["searchData"]["itemList"]
    except Exception as e:
        return {"source": "hellomarket", "status": status, "url": url, "listings": [], "error": f"parse {e}"}
    listings = []
    for it in items:
        idx = it.get("itemIdx")
        if not idx:
            continue
        ts = it.get("timestamp")
        posted = C.now_iso()
        if ts:
            import datetime
            posted = datetime.datetime.fromtimestamp(ts / 1000, C.KST).replace(microsecond=0).isoformat()
        listings.append({
            "id": idx,
            "title": (it.get("title") or "").strip(),
            "price": it.get("price") or 0,
            "postedAt": posted,
            "region": None,
            "url": f"{BASE}/item/{idx}",
            "image": it.get("imageUrl"),
            "state": (it.get("sellState") or {}).get("name"),
            "condition": (it.get("usedType") or {}).get("name"),
        })
    return {"source": "hellomarket", "status": 200, "url": url, "listings": listings, "error": None}
