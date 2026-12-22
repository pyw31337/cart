"""수집 소스 모듈 — 허용 범위와 금지 목록을 여기 한 곳에 적는다.

| source | 실행 위치 | 허용 |
|---|---|---|
| ppomppu | iMac(한국 IP) | RSS 만 (`/zboard/` HTML 은 403) — 클라우드 IP 는 빈 응답 |
| ppomppu2 | iMac(한국 IP) | 휴대폰뽐뿌 RSS |
| arca | 클라우드 | 핫딜 채널 목록 1페이지 (쿼리 금지) |
| clien | 클라우드 | 알뜰구매 목록 1페이지 (쿼리 금지) |
| dealbada | 클라우드 | 국내핫딜 목록 1~2페이지 |
| ruliweb | iMac(한국 IP) | 게시판 목록·글 (`/search`·`*cate=` 금지) |
| algumon | (중단) | 사이트가 자동 접근을 차단 — 우회하지 않는다 |
| eomisae | iMac(한국 IP) | 목록·글, 검색·카테고리 금지, 5초 간격 |
| quasarzone | 브라우저(한국 exit) | 핫딜 게시판 (Cloudflare 확인은 브라우저가 통과) |

금지(코드 상수): fmkorea, coolenjoy (robots `Disallow: /`), danawa(차단), 당근 검색 경로.
"""
from __future__ import annotations

CLOUD_SOURCES = ["clien", "dealbada", "arca"]
# 뽐뿌 RSS 는 2026-12-11 부터 클라우드 IP 에 빈 응답을 준다. 집 iMac(한국 IP)에서는 정상(2026-12-22 실측)이라 KR 로 옮겼다.
KR_SOURCES = ["ppomppu", "ppomppu2", "ruliweb", "eomisae"]
# 알구몬은 자동 접근에 '접근 차단됨' 안내 페이지(403)를 돌려준다 — 우회하지 않고 수집에서 뺀다.
DISABLED = {"algumon": "사이트가 자동 접근을 막는다(접근 차단 안내 페이지)"}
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
