#!/usr/bin/env python3
"""핫딜 상세 보강 — 에누리 매칭(최저가·이미지) · 가격 기준선 라벨 · 중고 시세 연결.

- 에누리 검색(JSON-LD ItemList)만 쓴다(다나와는 403). 상품명 토큰 유사도 ≥0.45 +
  가격 ±40% 안에서만 매칭한다. 매칭 실패는 실패로 남긴다(없는 값을 지어내지 않는다).
- 가격 기준선은 **실제 관측 길이**로 말한다. 지금은 관측이 짧아 대부분 "관측 N일 최저"이고,
  90일이 쌓이면 자동으로 "90일 최저"가 된다.
- 중고 시세는 `data/hotdeals/used/index.json` 이 있을 때만 붙인다.
"""
from __future__ import annotations

import json
import re
import sys
from pathlib import Path
from urllib.parse import quote

sys.path.insert(0, str(Path(__file__).resolve().parent.parent))
from hotdeal import common as C  # noqa: E402
from hotdeal import normalize as N  # noqa: E402

DATA = C.ROOT / "data" / "hotdeals"
CACHE = DATA / "enuri_cache.json"


def _jaccard(a: set, b: set) -> float:
    return len(a & b) / len(a | b) if a and b else 0.0


def enuri_search(keyword: str, cache: dict) -> list[dict]:
    key = keyword.strip()
    if key in cache:
        return cache[key]
    url = "https://price.enuri.com/search?keyword=" + quote(key)
    status, body, headers = C.http_get(url, referer="https://price.enuri.com/")
    items = []
    if status == 200:
        html = C.decode(body, headers)
        for m in re.finditer(r'<script type="application/ld\+json">(.*?)</script>', html, re.S):
            try:
                d = json.loads(m.group(1))
            except Exception:
                continue
            if not isinstance(d, dict) or d.get("@type") != "ItemList":
                continue
            for el in d.get("itemListElement") or []:
                p = el.get("item") or {}
                offers = p.get("offers") or {}
                low = offers.get("lowPrice")
                if not p.get("name") or low is None:
                    continue
                items.append({
                    "sku": str(p.get("sku") or ""),
                    "name": p.get("name"),
                    "lowPrice": int(low),
                    "highPrice": int(offers.get("highPrice") or low),
                    "image": p.get("image"),
                    "url": p.get("url"),
                    "rating": (p.get("aggregateRating") or {}).get("ratingValue"),
                    "reviews": (p.get("aggregateRating") or {}).get("reviewCount"),
                    "brand": (p.get("brand") or {}).get("name") or "",
                })
            break
    cache[key] = items
    return items


def match(deal: dict, cache: dict):
    """제목 → 에누리 후보 중 이름 유사도·가격 근접 조건을 통과한 첫 상품.

    에누리 검색은 긴 제목을 거의 못 찾는다(실측: 7단어 0건). 그래서 앞 단어부터
    점점 줄여 가며 묻고, 먼저 후보가 나온 질의를 쓴다.
    """
    kw0 = re.sub(r"\[[^\]]*\]", " ", deal.get("title") or "")
    kw0 = re.sub(r"\([^)]*\)", " ", kw0)
    kw0 = re.sub(r"\s+", " ", kw0).strip()
    words = kw0.split()
    tries = []
    for n in (7, 4, 3, 2):
        if len(words) >= n:
            tries.append(" ".join(words[:n]))
    if kw0 and kw0 not in tries:
        tries.insert(0, kw0[:44])
    mine = None
    for kw in tries:
        cands = enuri_search(kw, cache)
        if not cands:
            continue
        if mine is None:
            mine = set(N.tokens(kw))
        price = deal.get("price") or 0
        best = None
        for c in cands:
            j = _jaccard(mine, set(N.tokens(c["name"])))
            if j < 0.4:
                continue
            gap = abs(c["lowPrice"] - price) / max(price, 1) if price else 1
            if price and gap > 0.4:
                continue
            score = j - min(gap, 0.4)
            if not best or score > best[0]:
                best = (score, c)
        if best:
            return best[1], kw
    return None, (tries[-1] if tries else kw0[:44])


def baseline_label(deal: dict) -> dict:
    """관측 이력만으로 말할 수 있는 기준선."""
    obs = deal.get("obs") or []
    prices = [o.get("p") for o in obs if o.get("p")]
    if not prices:
        return {"label": None, "days": 0}
    first = (obs[0].get("t") or deal.get("firstSeen") or "")[:10]
    import datetime

    try:
        d0 = datetime.date.fromisoformat(first)
        days = max(0, (C.now_kst().date() - d0).days)
    except Exception:
        days = 0
    low = min(prices)
    cur = prices[-1]
    if days < 1 or len([p for p in prices if p]) < 2:
        return {"label": None, "days": days, "low": low, "current": cur,
                "hist": [{"t": o.get("t"), "p": o.get("p")} for o in obs[-30:]]}
    if days >= 90:
        scope = "90일"
    elif days >= 30:
        scope = "30일"
    else:
        scope = f"관측 {max(days, 1)}일"
    if cur <= low:
        label = f"{scope} 최저"
    else:
        label = f"{scope} 중"
    return {"label": label, "days": days, "low": low, "current": cur,
            "hist": [{"t": o.get("t"), "p": o.get("p")} for o in obs[-30:]]}


def used_index() -> dict:
    return C.read_json(DATA / "used" / "index.json", {}) or {}


def attach_used(deal: dict, index: dict) -> dict | None:
    from hotdeal import used as U

    key, _variant = U.model_of(deal.get("title") or "")
    if not key:
        return None
    row = next((m for m in index.get("models", []) if m["model"] == key), None)
    if not row:
        return None
    return {"model": key, "label": row["label"], "median": row.get("median"),
            "sample": row.get("sample"), "lowSample": row.get("lowSample"),
            "platforms": row.get("platforms")}


def enrich(deals: list[dict], limit: int = 60, used: bool = True, budget: float | None = None) -> dict:
    cache = C.read_json(CACHE, {}) or {}
    matched = 0
    # `--pending N` 은 "아직 매칭을 시도하지 않은 딜 N건" 이다. 이미 매칭·실패가 기록된 딜을
    # 다시 세면 앞쪽 20건이 매칭된 뒤로는 새 딜을 영영 시도하지 않게 된다.
    todo = [d for d in deals if d.get("enuri") is None][:limit]
    import time

    t0 = time.time()
    tried = 0
    for d in todo:
        if budget and time.time() - t0 > budget:
            break                      # 수집 주기 시간을 넘기지 않는다 — 남은 딜은 다음 주기에
        c, kw = match(d, cache)
        d["enuri"] = c or {"miss": True, "keyword": kw}
        tried += 1
        if c:
            matched += 1
    for d in deals[:limit]:
        d["baseline"] = baseline_label(d)
        if used:
            u = attach_used(d, used_index())
            if u:
                d["used"] = u
            else:
                d.pop("used", None)
    C.write_json(CACHE, cache)
    return {"enriched": min(len(deals), limit), "tried": tried, "matched": matched,
            "left": max(0, len(todo) - tried),
            "matchRate": round(matched / max(1, tried), 3)}


if __name__ == "__main__":
    import argparse

    ap = argparse.ArgumentParser()
    ap.add_argument("--pending", type=int, default=60)
    ap.add_argument("--budget", type=float, default=0, help="매칭 시도 시간 상한(초, 0=무제한)")
    args = ap.parse_args()
    latest = C.read_json(DATA / "latest.json", {}) or {}
    deals = latest.get("deals") or []
    stats = enrich(deals, limit=args.pending, budget=args.budget or None)
    latest["deals"] = deals
    latest["enrich"] = stats
    C.write_json(DATA / "latest.json", latest)
    print(json.dumps(stats, ensure_ascii=False))
