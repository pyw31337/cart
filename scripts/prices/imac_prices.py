#!/usr/bin/env python3
"""iMac 가격 수집 — 에누리 카탈로그 상품의 판매처별 가격(카드할인·배송비 포함)을 매일 한 점씩 쌓는다.

왜 iMac 인가: 에누리 카탈로그 페이지는 클라우드 IP 에서 403 이고 집 iMac(한국 IP)에서만 열린다(2026-12-22 실측).
`imac_run.py` 가 30분마다 이 스크립트를 부르고, 한 번에 예산(기본 80초) 안에서 여러 상품만 읽는다.
하루에 한 번씩 돌아 모든 상품이 하루 한 번 갱신되도록 '오늘 아직 안 읽은 것 중 기록이 가장 오래된 것'부터 고른다.

  python3 scripts/prices/imac_prices.py --out ~/Developer/hotdeal-kr --budget-s 80

출력: <out>/prices/YYYY-MM-DD.json  (최근 3일치만 남긴다)
  {"date", "collectedAt", "items": {"enuri-<모델>": {"price", "offerCount", "offers": [정규화된 오퍼…]}}}

예절: robots Crawl-delay 1 → 요청 사이 1.2초 이상, 한 사이클 예산 안에서만.
"""
from __future__ import annotations

import argparse
import datetime as dt
import json
import sys
import time
import urllib.error
from pathlib import Path

HERE = Path(__file__).resolve().parent
sys.path.insert(0, str(HERE.parent))
sys.path.insert(0, str(HERE.parent / "hotdeal"))
from prices import enuri_offers as E  # noqa: E402

ROOT = HERE.parent.parent
KEEP_DAYS = 3
MAX_OFFERS = 12


def pick(series: dict, done: set[str], today: str, n: int) -> list[str]:
    """오늘 아직 안 읽은 에누리 상품 중 마지막 점이 가장 오래된(점이 적은) 것부터 n개."""
    cands = []
    for iid, rec in series.items():
        if not iid.startswith("enuri-") or iid in done:
            continue
        pts = (rec or {}).get("points") or []
        last = pts[-1][0] if pts else ""
        cands.append((last, len(pts), iid))
    cands.sort()
    return [c[2] for c in cands[:n]]


def low_price(html: str):
    """JSON-LD 의 lowPrice/offerCount — 판매처 표가 비었을 때의 대체값."""
    import re
    for m in re.finditer(r'<script type="application/ld\+json">(.*?)</script>', html, re.S):
        try:
            d = json.loads(m.group(1))
        except Exception:  # noqa: BLE001
            continue
        if d.get("@type") == "Product":
            o = d.get("offers") or {}
            try:
                return int(o.get("lowPrice") or o.get("price")), int(o.get("offerCount") or 0)
            except (TypeError, ValueError):
                return None, None
    return None, None


def main(argv=None) -> int:
    ap = argparse.ArgumentParser()
    ap.add_argument("--out", required=True)
    ap.add_argument("--budget-s", type=int, default=80)
    ap.add_argument("--max", type=int, default=60)
    ap.add_argument("--delay", type=float, default=1.2)
    args = ap.parse_args(argv)

    import collect_trending as T  # noqa: E402  (scripts/collect_trending.py)

    today = dt.datetime.now().astimezone().date().isoformat()
    out = Path(args.out).expanduser() / "prices"
    out.mkdir(parents=True, exist_ok=True)
    path = out / f"{today}.json"
    day = {"date": today, "items": {}}
    if path.exists():
        try:
            day = json.loads(path.read_text(encoding="utf-8"))
        except Exception:  # noqa: BLE001
            pass
    items = day.setdefault("items", {})
    series = json.loads((ROOT / "data" / "trending_series.json").read_text(encoding="utf-8")).get("series", {})
    todo = pick(series, set(items), today, args.max)

    started = time.time()
    ok = fail = 0
    for iid in todo:
        if time.time() - started > args.budget_s:
            break
        model = iid.split("enuri-", 1)[1]
        try:
            html = T.get_html(T.CATALOG_URL.format(model=model), attempts=1)
        except urllib.error.HTTPError as e:
            fail += 1
            if e.code == 404:
                items[iid] = {"price": None, "offerCount": 0, "offers": [], "gone": True}
            time.sleep(args.delay)
            continue
        except Exception:  # noqa: BLE001
            fail += 1
            time.sleep(args.delay)
            continue
        offers = E.parse_offers(html)
        lo, cnt = low_price(html)
        offers.sort(key=lambda o: (o["bestPrice"] or 10**12))
        price = (offers[0]["bestPrice"] if offers else None) or lo
        if price:
            items[iid] = {"price": price, "offerCount": cnt or len(offers), "offers": offers[:MAX_OFFERS]}
            ok += 1
        else:
            fail += 1
        time.sleep(args.delay)

    day["collectedAt"] = dt.datetime.now().astimezone().isoformat(timespec="seconds")
    path.write_text(json.dumps(day, ensure_ascii=False, separators=(",", ":")), encoding="utf-8")
    for old in sorted(out.glob("*.json"))[:-KEEP_DAYS]:
        old.unlink(missing_ok=True)
    print(json.dumps({"ok": True, "date": today, "read": ok, "failed": fail, "doneToday": len(items),
                      "remaining": max(0, sum(1 for k in series if k.startswith("enuri-")) - len(items)),
                      "sec": round(time.time() - started, 1)}, ensure_ascii=False))
    return 0


if __name__ == "__main__":
    sys.exit(main())
