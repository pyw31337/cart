#!/usr/bin/env python3
"""클리앙 알뜰구매 — 목록 1페이지(30~33건). robots: `Allow: /service/board/`, `Disallow: /*?*`.

쿼리 파라미터 없는 목록만 읽는다(정렬·페이지 파라미터 금지).
"""
from __future__ import annotations

import re
from html import unescape

from .. import common as C

URL = "https://www.clien.net/service/board/jirum"
BASE = "https://www.clien.net"


def _blocks(html: str):
    idx = [m.start() for m in re.finditer(r'<div class="list_item[^"]*"', html)]
    for i, start in enumerate(idx):
        end = idx[i + 1] if i + 1 < len(idx) else len(html)
        yield html[start:end]


def fetch(limit: int = 40) -> dict:
    status, body, headers = C.http_get(URL, referer="https://www.clien.net/")
    html = C.decode(body, headers)
    if status != 200:
        return {"source": "clien", "status": status, "url": URL, "items": [], "error": f"HTTP {status}"}
    items = []
    for blk in _blocks(html):
        if "notice" in blk[:120] or "sold_out" in blk[:90]:
            continue
        # 새 목록은 글 링크에 추적 쿼리(?od=…&po=…)가 붙는다 — robots 가 `/*?` 를 금지하므로
        # 쿼리를 떼고 글 주소(/service/board/jirum/<번호>)만 쓴다.
        sn = re.search(r'data-board-sn=(\d+)', blk)
        href = re.search(r'href="(/service/board/jirum/(\d+))', blk)
        if not (sn or href):
            continue
        article_no = sn.group(1) if sn else href.group(2)
        path = f"/service/board/jirum/{article_no}"
        t2 = re.search(r'<span class="list_subject"[^>]*title="([^"]+)"', blk)
        if t2:
            title = unescape(t2.group(1)).strip()
        else:
            m = re.search(r'<a[^>]*data-role="list-title-text"[^>]*>(.*?)</a>', blk, re.S)
            title = C.strip_tags(m.group(1)) if m else ""
        if not title:
            continue
        ts = re.search(r'<span class="timestamp">([^<]+)</span>', blk)
        posted = C.parse_kst(ts.group(1)) if ts else None
        nick = re.search(r'<span class="nickname">.*?alt="([^"]*)"', blk, re.S) or re.search(r'<span class="nickname">\s*([^<]{1,30})</span>', blk)
        author = unescape(nick.group(1)).strip() if nick else None
        cat = re.search(r'<a[^>]*class="icon_keyword[^"]*"[^>]*>([^<]+)</a>', blk) or re.search(r'<span class="icon_keyword[^"]*">([^<]+)</span>', blk)
        img = re.search(r'<a class="list_thumbnail"[^>]*>\s*<img src="([^"]+)"', blk)
        prev = re.search(r'<div class="list_preview"><pre>(.*?)</pre>', blk, re.S)
        hit = re.search(r'<span class="hit">([^<]+)</span>', blk)
        items.append({
            "source": "clien",
            "sourceLabel": "클리앙",
            "title": title,
            "url": BASE + path,
            "postedAt": posted,
            "author": author,
            "board": "알뜰구매",
            "category": unescape(cat.group(1)).strip() if cat else None,
            "body": C.strip_tags(prev.group(1))[:400] if prev else "",
            "image": img.group(1) if img else None,
            "views": hit.group(1).strip() if hit else None,
        })
        if len(items) >= limit:
            break
    return {"source": "clien", "status": 200, "url": URL, "items": items, "raw": len(items)}
