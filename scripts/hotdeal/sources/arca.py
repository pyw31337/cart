#!/usr/bin/env python3
"""아카라이브 핫딜 채널 — 목록 1페이지(약 25건). robots: `Allow: /`, `Disallow: /u/ /b/my`.

목록에 판매처(deal-store)·분류 배지·가격·배송비·썸네일이 구조화되어 있어 제목을 따로 해석하지 않아도 된다.
쿼리(`?category=`·`?p=`)는 쓰지 않고 기본 목록만 읽는다.
"""
from __future__ import annotations

import re
from html import unescape

from .. import common as C

URL = "https://arca.live/b/hotdeal"
BASE = "https://arca.live"

# 아카라이브 분류 배지 → 렛츠카트 게시판 분류(classify.BOARD_CATEGORY_MAP 의 키)
CATEGORY = {
    "식품": "식품/건강", "의류": "패션/의류", "가전": "가전/TV", "PC": "PC/하드웨어", "디지털": "컴퓨터/디지털",
    "생활": "생활용품", "게임": "게임S/W", "상품권": "상품권/쿠폰", "화장품": "뷰티/미용", "도서": "도서/음반",
    "여행": "문화/공연", "유아": "생활용품",
}


def _rows(html: str):
    idx = [m.start() for m in re.finditer(r'<div class="vrow hybrid">', html)]
    for i, start in enumerate(idx):
        yield html[start:(idx[i + 1] if i + 1 < len(idx) else len(html))]


def fetch(limit: int = 40) -> dict:
    status, body, headers = C.http_get(URL, referer="https://arca.live/")
    if status != 200:
        return {"source": "arca", "status": status, "url": URL, "items": [], "error": f"HTTP {status}"}
    html = C.decode(body, headers)
    items = []
    for blk in _rows(html):
        href = re.search(r'<a class="title hybrid-title" href="(/b/hotdeal/(\d+))', blk)
        if not href:
            continue
        tm = re.search(r'<a class="title hybrid-title"[^>]*>(.*?)</a>', blk, re.S)
        title = ""
        if tm:
            inner = re.sub(r'<span class="info">.*?</span>', "", tm.group(1), flags=re.S)
            title = re.sub(r"\s+", " ", unescape(C.strip_tags(inner))).strip()
        if not title or "마감" in title[:6] or "품절" in title[:6]:
            continue
        store = re.search(r'<span class="deal-store">([^<]+)</span>', blk)
        cat = re.search(r'<a class="badge" href="/b/hotdeal\?category=[^"]*">([^<]+)</a>', blk)
        price = re.search(r'<span class="deal-price">\s*([^<]*?)\s*(?:<|$)', blk)
        ship = re.search(r'<span class="deal-delivery">\s*([^<]*?)\s*(?:<|$)', blk)
        tmv = re.search(r'<time datetime="([^"]+)"', blk)
        img = re.search(r'<div class="vrow-preview">\s*<img src="([^"]+)"', blk)
        views = re.search(r'<span class="vcol col-view">\s*([\d,]+)', blk)
        rate = re.search(r'<span class="vcol col-rate">\s*(-?\d+)', blk)
        store_t = unescape(store.group(1)).strip() if store else ""
        price_t = unescape(price.group(1)).strip() if price else ""
        ship_t = unescape(ship.group(1)).strip() if ship else ""
        # 기존 파서가 `[마켓] 제목 (가격/배송)` 형식을 이해하므로 그 모양으로 맞춘다.
        raw = (f"[{store_t}] " if store_t else "") + title
        extra = "/".join(x for x in (price_t, ship_t) if x and x != "-")
        if extra:
            raw += f" ({extra})"
        src = img.group(1).replace("&amp;", "&") if img else None
        if src and src.startswith("//"):
            src = "https:" + src
        posted = None
        if tmv:
            try:
                from datetime import datetime, timezone, timedelta
                posted = datetime.fromisoformat(tmv.group(1).replace("Z", "+00:00")).astimezone(
                    timezone(timedelta(hours=9))).isoformat(timespec="seconds")
            except Exception:
                posted = None
        cat_t = unescape(cat.group(1)).strip() if cat else ""
        items.append({
            "source": "arca", "sourceLabel": "아카라이브",
            "title": raw, "url": BASE + href.group(1), "postedAt": posted,
            "board": "핫딜", "category": CATEGORY.get(cat_t, cat_t) or None,
            "body": "", "image": src,
            "views": views.group(1) if views else None,
            "recommend": int(rate.group(1)) if rate else None,
        })
        if len(items) >= limit:
            break
    return {"source": "arca", "status": 200, "url": URL, "items": items, "raw": len(items)}
