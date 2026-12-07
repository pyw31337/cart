#!/usr/bin/env python3
"""루리웹 핫딜/예판 — 한국 IP(iMac)에서만 200. 게시판 목록·글만 읽는다.

robots: `/search`·`/allbbs`·`*cate=`·`*view=` 등만 금지 → 게시판 경로(/market/board/1020)는 허용.
클라우드(미국)에서는 timeout 이라 이 소스는 iMac 수집기가 맡는다.
"""
from __future__ import annotations

import re
from html import unescape

from .. import common as C

URL = "https://bbs.ruliweb.com/market/board/1020"
BASE = "https://bbs.ruliweb.com"


def _rows(html: str):
    parts = re.split(r"<tr[^>]*class=\"table_body", html)
    for p in parts[1:]:
        yield p


def fetch(limit: int = 35, page: int = 1) -> dict:
    url = URL if page == 1 else f"{URL}?page={page}"
    status, body, headers = C.http_get(url, referer=BASE + "/")
    html = C.decode(body, headers)
    if status != 200:
        return {"source": "ruliweb", "status": status, "url": url, "items": [], "error": f"HTTP {status}"}
    items = []
    for row in _rows(html):
        cls = row[:40]
        if "notice" in cls or "daewon_ad" in cls or "blocktarget" in cls:
            continue
        m = re.search(r'<a class="subject_link[^"]*"[^>]*href="([^"]+)"[^>]*>(.*?)</a>', row, re.S)
        if not m:
            continue
        href = unescape(m.group(1))
        title = C.strip_tags(m.group(2))
        if not title or not href:
            continue
        if href.startswith("/"):
            href = BASE + href
        cat = re.search(r'<td class="divsn">\s*(?:<strong>)?([^<]{1,20})', row)
        writer = re.search(r'<td class="writer[^"]*">.*?<a[^>]*>([^<]{1,24})</a>', row, re.S)
        tm = re.search(r'<td class="time">\s*([0-9.\-: ]+)', row)
        posted = C.parse_kst(tm.group(1).strip(), "%Y.%m.%d") if tm else None
        hit = re.search(r'<td class="hit">\s*([\d,]+)', row)
        rec = re.search(r'<td class="recomd">\s*([\d,]+)?', row)
        items.append({
            "source": "ruliweb",
            "sourceLabel": "루리웹",
            "title": title,
            "url": href,
            "postedAt": posted,
            "author": writer.group(1).strip() if writer else None,
            "board": "핫딜/예판",
            "category": cat.group(1).strip() if cat else None,
            "views": hit.group(1) if hit else None,
        })
        if len(items) >= limit:
            break
    return {"source": "ruliweb", "status": 200, "url": url, "items": items, "raw": len(items)}
