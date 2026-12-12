#!/usr/bin/env python3
"""중고나라 검색 — Next.js 스트림(RSC) 페이로드의 `items[]` 를 읽는다.

`https://web.joongna.com/search/<키워드>` 는 200 이고, 판매완료 제외가 기본이다.
내부 API(api.joongna.com/api/search)는 403 이라 쓰지 않는다.
저장은 제목·가격·등록일·시/구 지역·원문 링크까지만 — 판매자 정보는 남기지 않는다.
"""
from __future__ import annotations

import json
import re
from urllib.parse import quote

from .. import common as C

BASE = "https://web.joongna.com"
SEARCH = BASE + "/search/"


def _payload_items(html: str):
    dec = json.JSONDecoder()
    pos = 0
    while True:
        p = html.find("self.__next_f.push", pos)
        if p < 0:
            return
        q = html.find('[1,"', p)
        if q < 0:
            return
        start = q + 4
        j = start
        while True:
            j = html.find('"', j)
            if j < 0:
                return
            if html[j - 1] != "\\":
                break
            j += 1
        chunk = html[start:j]
        pos = j + 1
        try:
            text = json.loads('"' + chunk + '"')
        except Exception:
            continue
        idx = text.find('"items":[')
        if idx < 0:
            continue
        try:
            items, _ = dec.raw_decode(text[text.find("[", idx):])
        except Exception:
            continue
        if isinstance(items, list) and items and isinstance(items[0], dict) and "seq" in items[0]:
            return items


def fetch(keyword: str, pages: int = 1) -> dict:
    url = SEARCH + quote(keyword)
    status, body, headers = C.http_get(url, referer=BASE + "/")
    html = C.decode(body, headers)
    if status != 200:
        return {"source": "joongna", "status": status, "url": url, "listings": [], "error": f"HTTP {status}"}
    raw = _payload_items(html) or []
    listings = []
    for it in raw:
        seq = it.get("seq")
        if not seq:
            continue
        locs = it.get("locationNames") or []
        region = None
        if locs:
            parts = str(locs[0]).split()
            region = " ".join(parts[:2]) if len(parts) >= 2 else parts[0]
        # image: RSC 페이로드의 `url` 필드가 썸네일 이미지 URL인지 상품 페이지 URL인지
        # 미검증 (2026-12-12: 이 VM에서 web.joongna.com은 차단 페이지가 돌아와 확인 불가).
        # 이미지 URL로 보이는 값만 남기고, 아니면 비운다 — 상품 페이지 URL을
        # <img src>에 넣으면 깨진다. 한국 IP 러너에서 원본 아이템 1건을 로그로
        # 확인한 뒤, 실제 썸네일 필드명을 여기에 적을 것.
        img = it.get("url") or ""
        if img and not (img.lower().endswith((".jpg", ".jpeg", ".png", ".webp", ".gif"))
                        or "image" in img.lower() or "thumb" in img.lower()):
            img = None
        listings.append({
            "id": seq,
            "title": (it.get("title") or "").strip(),
            "price": it.get("price") or 0,
            "postedAt": (it.get("sortDate") or "").replace(" ", "T") + "+09:00" if it.get("sortDate") else None,
            "region": region,
            "url": f"{BASE}/product/{seq}",
            "image": img,
            "wish": it.get("wishCount"),
        })
    return {"source": "joongna", "status": 200, "url": url, "listings": listings,
            "total": next((1 for _ in []), None), "error": None}
