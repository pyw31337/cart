#!/usr/bin/env python3
"""퀘이사존 핫딜 — 서버 HTML 은 Cloudflare 확인(403)으로 막혀 있어 브라우저 하베스트로 읽는다.

실측(2026-12-08)
- 클라우드 curl / iMac curl: 403 (Cloudflare 보안 확인, 50KB 챌린지)
- 브라우저(한국 exit)에서 열면 33행이 그대로 렌더되고, 행마다 분류·마켓·가격·배송·작성자·시간이 있다.

그래서 `scripts/hotdeal/browser_harvest.js` 를 브라우저 세션에서 실행해
`data/hotdeals/harvest/quasarzone-<timestamp>.json` 을 남기면, 이 모듈이 최신 파일을 읽는다.
"""
from __future__ import annotations

import json
from pathlib import Path

from .. import common as C

HARVEST = C.ROOT / "data" / "hotdeals" / "harvest"


def latest_file() -> Path | None:
    if not HARVEST.exists():
        return None
    files = sorted(HARVEST.glob("quasarzone-*.json"))
    return files[-1] if files else None


def fetch(limit: int = 40) -> dict:
    f = latest_file()
    if not f:
        return {"source": "quasarzone", "status": 0, "items": [], "error":
                "하베스트 없음 — 브라우저(한국 exit)에서 scripts/hotdeal/browser_harvest.js 를 실행해야 합니다"}
    data = json.loads(f.read_text(encoding="utf-8"))
    harvested = data.get("harvestedAt") or C.now_iso()

    def posted_at(text):
        """‘N분/시간/일 전’ → ISO. 목록에 절대 시각이 없어 하베스트 시각 기준으로만 계산한다."""
        import datetime
        m = __import__("re").search(r"(\d+)\s*(분|시간|일) 전", text or "")
        if not m:
            return None
        n = int(m.group(1))
        unit = m.group(2)
        delta = {"분": datetime.timedelta(minutes=n), "시간": datetime.timedelta(hours=n), "일": datetime.timedelta(days=n)}[unit]
        try:
            base = datetime.datetime.fromisoformat(harvested)
        except Exception:
            return None
        return (base - delta).replace(microsecond=0).isoformat()

    items = []
    for r in (data.get("listings") or [])[:limit]:
        if not r.get("title") or r.get("ended"):
            continue
        price = r.get("price")
        items.append({
            "source": "quasarzone",
            "sourceLabel": "퀘이사존",
            "title": r["title"],
            "url": r.get("url"),
            "price": price,
            "shipping": 0 if r.get("shippingFree") else None,
            "postedAt": r.get("postedAt") or posted_at(r.get("postedText")),
            "author": r.get("author"),
            "board": "핫딜",
            "category": r.get("category"),
            "image": r.get("image"),
            "body": "",
        })
    return {"source": "quasarzone", "status": 200, "url": f"harvest:{f.name}",
            "harvestedAt": data.get("harvestedAt"), "items": items, "raw": len(items)}
