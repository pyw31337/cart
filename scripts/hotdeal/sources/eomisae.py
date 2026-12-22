#!/usr/bin/env python3
"""어미새(패션 핫딜) — 한국 IP 에서만 200. robots: 검색·카테고리 파라미터 금지, Crawl-delay 5초.

홈의 실시간 딜 목록은 `<li><a href="/<문서번호>"><h5>순번</h5><span class="eq …">제목</span></a></li>`
꼴로 렌더된다. 제목에 가격이 붙어 오는 경우가 많아 가격 파싱은 공용 규칙을 쓴다.
게시 시각은 목록에 없어 비워 둔다(지어내지 않는다) — 처음 본 시각(firstSeen)으로 대신한다.
"""
from __future__ import annotations

import re

from .. import common as C

URL = "https://eomisae.co.kr/"
BASE = "https://eomisae.co.kr"


def fetch(limit: int = 30) -> dict:
    status, body, headers = C.http_get(URL, referer=BASE + "/")
    html = C.decode(body, headers)
    if status != 200:
        return {"source": "eomisae", "status": status, "url": URL, "items": [], "error": f"HTTP {status}"}
    items = []
    seen = set()
    for m in re.finditer(r'<a href="/(\d{6,})"[^>]*>(.*?)</a>', html, re.S):
        doc, inner = m.group(1), m.group(2)
        if doc in seen:
            continue
        t = re.search(r'<span class="[^"]*text-default[^"]*"[^>]*>(.*?)</span>', inner, re.S)
        title = C.strip_tags(t.group(1)) if t else C.strip_tags(inner)
        title = re.sub(r"^\d+\s*", "", title).strip()
        if len(title) < 8:
            continue
        seen.add(doc)
        items.append({
            "source": "eomisae",
            "sourceLabel": "어미새",
            "title": title,
            "url": f"{BASE}/{doc}",
            "postedAt": None,
            "author": None,
            "board": "핫딜",
            "category": None,  # 어미새는 패션 게시판이지만 식품·생활 글도 많아 게시판 분류를 근거로 쓰지 않는다
            "body": "",
        })
        if len(items) >= limit:
            break
    return {"source": "eomisae", "status": 200, "url": URL, "items": items, "raw": len(items)}
