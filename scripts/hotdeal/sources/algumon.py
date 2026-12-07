#!/usr/bin/env python3
"""알구몬 — 여러 커뮤니티의 핫딜을 모아 보여 주는 집계 사이트(한국 IP 전용).

robots: `Allow: /` (`/api`·`/session`·`/l/d/` 만 금지). 목록 페이지의 JSON-LD
`mainEntity.ItemList` 에 20건(이름·주소·이미지·작성시각)이 그대로 들어 있다.
집계 사이트라 같은 딜이 원본(뽐뿌·루리웹)과 겹친다 — 중복 병합의 좋은 시험대다.
"""
from __future__ import annotations

import json
import re

from .. import common as C

URL = "https://www.algumon.com/"


def fetch(limit: int = 24) -> dict:
    status, body, headers = C.http_get(URL, referer=URL)
    html = C.decode(body, headers)
    if status != 200:
        return {"source": "algumon", "status": status, "url": URL, "items": [], "error": f"HTTP {status}"}
    items = []
    for m in re.finditer(r'<script type="application/ld\+json">(.*?)</script>', html, re.S):
        try:
            d = json.loads(m.group(1))
        except Exception:
            continue
        main = d.get("mainEntity") if isinstance(d, dict) else None
        if not main or main.get("@type") != "ItemList":
            continue
        for el in main.get("itemListElement") or []:
            it = el.get("item") or {}
            name = (it.get("name") or "").strip()
            url = it.get("url") or el.get("url")
            if not name or not url:
                continue
            items.append({
                "source": "algumon",
                "sourceLabel": "알구몬",
                "title": name,
                "url": url,
                "postedAt": (it.get("dateCreated") or "")[:19] or None,
                "author": None,
                "board": "핫딜 모음",
                "image": it.get("image"),
                "body": "",
            })
            if len(items) >= limit:
                break
        break
    return {"source": "algumon", "status": 200, "url": URL, "items": items, "raw": len(items)}
