"""수집 소스 모듈 — 허용 범위와 금지 목록을 여기 한 곳에 적는다.

| source | 실행 위치 | 허용 |
|---|---|---|
| ppomppu | 클라우드 | RSS 만 (`/zboard/` HTML 은 403 — 한국 IP 포함) |
| ppomppu2 | 클라우드 | 휴대폰뽐뿌 RSS |
| arca | 클라우드 | 핫딜 채널 목록 1페이지 (쿼리 금지) |
| clien | 클라우드 | 알뜰구매 목록 1페이지 (쿼리 금지) |
| dealbada | 클라우드 | 국내핫딜 목록 1~2페이지 |
| ruliweb | iMac(한국 IP) | 게시판 목록·글 (`/search`·`*cate=` 금지) |
| algumon | iMac(한국 IP) | 목록 페이지 (`/api`·`/session`·`/l/d/` 금지) |
| eomisae | iMac(한국 IP) | 목록·글, 검색·카테고리 금지, 5초 간격 |
| quasarzone | 브라우저(한국 exit) | 핫딜 게시판 (Cloudflare 확인은 브라우저가 통과) |

금지(코드 상수): fmkorea, coolenjoy (robots `Disallow: /`), danawa(차단), 당근 검색 경로.
"""
from __future__ import annotations

CLOUD_SOURCES = ["ppomppu", "ppomppu2", "clien", "dealbada", "arca"]
KR_SOURCES = ["ruliweb", "algumon", "eomisae"]
BROWSER_SOURCES = ["quasarzone"]
ALL_SOURCES = CLOUD_SOURCES + KR_SOURCES + BROWSER_SOURCES

SOURCE_LABEL = {
    "ppomppu": "뽐뿌",
    "ppomppu2": "뽐뿌(휴대폰)",
    "clien": "클리앙",
    "arca": "아카라이브",
    "dealbada": "딜바다",
    "ruliweb": "루리웹",
    "algumon": "알구몬",
    "eomisae": "어미새",
    "quasarzone": "퀘이사존",
}


def load(source: str):
    """소스 이름 → 모듈. 새 소스는 여기에 한 줄만 더한다."""
    if source == "ppomppu":
        from . import ppomppu_rss as m
        return m
    if source == "ppomppu2":
        from . import ppomppu_rss as m
        return m
    if source == "clien":
        from . import clien_board as m
        return m
    if source == "arca":
        from . import arca as m
        return m
    if source == "dealbada":
        from . import dealbada as m
        return m
    if source == "ruliweb":
        from . import ruliweb as m
        return m
    if source == "algumon":
        from . import algumon as m
        return m
    if source == "eomisae":
        from . import eomisae as m
        return m
    if source == "quasarzone":
        from . import quasarzone as m
        return m
    raise KeyError(f"unknown source {source}")
