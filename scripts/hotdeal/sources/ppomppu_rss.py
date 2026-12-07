#!/usr/bin/env python3
"""뽐뿌 핫딜 RSS — 클라우드에서 200으로 열리는 유일한 뽐뿌 경로.

`https://www.ppomppu.co.kr/rss.php?id=ppomppu` (휴대폰뽐뿌 `ppomppu2`, 쿠폰 `coupon`, 이벤트 `event`).
회당 15건, `[마켓] 상품명 (딜가/배송)` 형식. HTML 게시판은 한국 IP 에서도 403 이라 쓰지 않는다.

RSS 는 ETag 가 없고 `Cache-Control: max-age=1` 이다. 그래서 수집기는 내용 해시로
무변경을 판단하고, 무변경이면 내보내기 단계에서 쓰기를 생략한다(run.py).
"""
from __future__ import annotations

import re
from xml.etree import ElementTree as ET

from .. import common as C

FEEDS = {
    "ppomppu": ("https://www.ppomppu.co.kr/rss.php?id=ppomppu", "핫딜"),
    "ppomppu2": ("https://www.ppomppu.co.kr/rss.php?id=ppomppu2", "휴대폰뽐뿌"),
    "coupon": ("https://www.ppomppu.co.kr/rss.php?id=coupon", "쿠폰"),
    "event": ("https://www.ppomppu.co.kr/rss.php?id=event", "이벤트"),
}


def fetch(source: str = "ppomppu", limit: int = 20) -> dict:
    url, board = FEEDS.get(source, FEEDS["ppomppu"])
    status, body, headers = C.http_get(url, referer="https://www.ppomppu.co.kr/")
    if status != 200:
        return {"source": source, "status": status, "url": url, "items": [], "error": f"HTTP {status}"}
    try:
        root = ET.fromstring(body)
    except Exception as e:
        return {"source": source, "status": status, "url": url, "items": [], "error": f"XML {e}"}
    items = []
    for it in root.iter("item"):
        title = (it.findtext("title") or "").strip()
        link = (it.findtext("link") or "").strip()
        desc = (it.findtext("description") or "").strip()
        pub = it.findtext("pubDate") or ""
        author = (it.findtext("author") or "").strip()
        if not title or not link:
            continue
        img = None
        m = re.search(r'<img[^>]+src=["\']([^"\']+)', desc)
        if m:
            img = m.group(1)
        items.append({
            "source": source,
            "sourceLabel": "뽐뿌(휴대폰)" if source == "ppomppu2" else ("뽐뿌(쿠폰)" if source == "coupon" else "뽐뿌"),
            "title": title,
            "url": link.replace("http://", "https://"),
            "postedAt": C.rss_time(pub),
            "author": author,
            "board": board,
            "body": C.strip_tags(desc)[:400],
            "image": img,
        })
        if len(items) >= limit:
            break
    return {"source": source, "status": 200, "url": url, "items": items, "raw": len(items)}
