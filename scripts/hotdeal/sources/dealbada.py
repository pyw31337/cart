#!/usr/bin/env python3
"""딜바다 국내핫딜 — 목록 1~2페이지(15건/쪽). robots 차단 규칙 없음."""
from __future__ import annotations

import re

from .. import common as C

URL = "https://www.dealbada.com/bbs/board.php?bo_table=deal_domestic"
BASE = "https://www.dealbada.com"


def _rows(html: str):
    parts = re.split(r"<tr class=", html)
    for p in parts[1:]:
        if "td_subject" in p:
            yield p


def fetch(limit: int = 20, page: int = 1) -> dict:
    url = URL if page == 1 else f"{URL}&page={page}"
    status, body, headers = C.http_get(url, referer="https://www.dealbada.com/")
    html = C.decode(body, headers)
    if status != 200:
        return {"source": "dealbada", "status": status, "url": url, "items": [], "error": f"HTTP {status}"}
    items = []
    for row in _rows(html):
        m = re.search(r'<td class="td_subject">\s*<a href="([^"]+)"\s*>(.*?)</a>', row, re.S)
        if not m:
            continue
        href, inner = m.group(1), m.group(2)
        title = C.strip_tags(inner)
        if not title:
            continue
        href = href.replace("&amp;", "&")
        if href.startswith("//"):
            href = "https:" + href
        elif href.startswith("/"):
            href = BASE + href
        cat = re.search(r'<td class="td_cate">\s*<a[^>]*>([^<]+)</a>', row)
        date = re.search(r'<td class="td_date">([^<]+)</td>', row)
        num = re.search(r'<td class="td_num">\s*(\d+)\s*</td>', row)
        nick = re.search(r'<div class="div_nickname">\s*([^<]+)</div>', row)
        img = re.search(r"<img src='([^']+)'", row)
        posted = None
        if date:
            v = date.group(1).strip()
            if re.match(r"\d{2}-\d{2}$", v):
                y = C.now_kst().year
                posted = C.parse_kst(f"{y}-{v} 00:00:00")
            elif re.match(r"\d{2}:\d{2}", v):
                posted = C.parse_kst(f"{C.kst_today()} {v}:00")
            else:
                posted = C.parse_kst(v)
        items.append({
            "source": "dealbada",
            "sourceLabel": "딜바다",
            "title": title,
            "url": href,
            "postedAt": posted,
            "author": nick.group(1).strip() if nick else None,
            "board": "국내핫딜",
            "category": cat.group(1).strip() if cat else None,
            "image": img.group(1) if img else None,
            "views": num.group(1) if num else None,
        })
        if len(items) >= limit:
            break
    return {"source": "dealbada", "status": 200, "url": url, "items": items, "raw": len(items)}
