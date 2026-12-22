#!/usr/bin/env python3
"""중복 딜 클러스터링 — 3단(서명 → 유사도 → 가드).

같은 딜이 뽐뿌·루리웹·클리앙에 다르게 적혀 올라오는 것이 정상이다.
사용자는 "같은 딜은 하나로 묶고 출처를 여러 개 배지로" 보길 원한다.

1) 딜 서명이 같으면 같은 딜(결정적).
2) 제목 토큰 Jaccard ≥ 0.62 이고 가격이 가까우면 같은 딜(확률적).
3) 가드: 수량·구성 토큰(18+18개 vs 3개)과 모델 변형 토큰(V8 vs V8 카본)이
   다르면 같은 상품이라도 합치지 않는다.

대표 선정: ①가격 최저 ②게시 시각 최초 ③출처 신뢰도 순.
"""
from __future__ import annotations

from collections import Counter

from . import normalize as N

SOURCE_TRUST = {
    "ppomppu": 1.0, "ppomppu2": 0.95, "ruliweb": 0.9, "clien": 0.85, "quasarzone": 0.85,
    "algumon": 0.7, "dealbada": 0.7, "eomisae": 0.75, "arca": 0.8,
}
JACCARD_MIN = 0.62


def prep(item: dict) -> dict:
    """수집 원본 1건 → 비교 가능한 정규화 레코드."""
    title = item.get("title") or ""
    market, market_label, rest = N.split_market(title)
    market_from = "prefix" if market else None
    if not market and item.get("market"):
        market = item["market"]
        market_label = item.get("marketLabel") or market
        market_from = "source"
    # `[마켓]` 표기가 없으면 제목 문장 → 링크 호스트 → 본문 순으로 찾는다.
    if not market:
        code, label, hit = N.market_from_text(rest if rest else title)
        if code:
            market, market_label, market_from = code, label, "title:" + hit
    if not market:
        code, label = N.market_from_url(item.get("url") or "")
        if code:
            market, market_label, market_from = code, label, "url"
    if not market:
        code, label, ev = N.body_market(item.get("body") or "")
        if code:
            market, market_label, market_from = code, label, "body"
    price, list_price, shipping = N.parse_prices(title)
    if item.get("price") and not price:
        price = int(item["price"])
    if item.get("listPrice") and not list_price:
        list_price = int(item["listPrice"])
    if item.get("shipping") is not None and shipping is None:
        shipping = item["shipping"]
    clean = N.clean_title(rest if rest else title)
    pkey = N.product_key(title, item.get("body") or "", [item.get("url")] if item.get("url") else [])
    rec = {
        "source": item["source"],
        "sourceLabel": item.get("sourceLabel") or item["source"],
        "url": item.get("url"),
        "title": title,
        "titleClean": clean,
        "market": market or "etc",
        "marketLabel": market_label or (item.get("marketLabel") or "기타"),
        "marketFrom": market_from,
        "price": price,
        "listPrice": list_price,
        "shipping": shipping,
        "postedAt": item.get("postedAt"),
        "author": item.get("author"),
        "board": item.get("board"),
        "category": item.get("category"),
        "body": (item.get("body") or "")[:400],
        "image": item.get("image"),
        "pkey": pkey,
        "tokens": set(N.tokens(clean)),
        "qty": N.qty_tokens(title),
        "variant": N.variant_tokens(rest if rest else title),
        "_trust": SOURCE_TRUST.get(item["source"], 0.5),
    }
    rec["signature"] = N.signature(rec["market"], pkey, price, rec["postedAt"] or "")
    return rec


def jaccard(a: set, b: set) -> float:
    if not a or not b:
        return 0.0
    return len(a & b) / len(a | b)


def price_close(a, b) -> bool:
    if not a or not b:
        return True  # 한쪽 가격 미상이면 가격으로 막지 않는다(다른 가드가 본다)
    return abs(a - b) <= max(300, int(max(a, b) * 0.05))


def same_deal(a: dict, b: dict) -> bool:
    if a["signature"] == b["signature"]:
        return True
    if not price_close(a["price"], b["price"]):
        return False
    if a["qty"] != b["qty"]:
        return False
    if a["variant"] != b["variant"]:
        return False
    common = a["tokens"] & b["tokens"]
    if len(common) < 2:
        return False
    j = jaccard(a["tokens"], b["tokens"])
    if j >= JACCARD_MIN:
        return True
    # 서로 다른 사이트가 같은 상품 링크(상품 ID)를 달았으면 실질적으로 같은 딜이다.
    if a["pkey"] == b["pkey"] and a["pkey"].startswith("url:"):
        return True
    return False


class UnionFind:
    def __init__(self, n):
        self.p = list(range(n))

    def find(self, x):
        while self.p[x] != x:
            self.p[x] = self.p[self.p[x]]
            x = self.p[x]
        return x

    def union(self, a, b):
        ra, rb = self.find(a), self.find(b)
        if ra != rb:
            self.p[rb] = ra


def cluster(items: list[dict]) -> tuple[list[dict], dict]:
    recs = [prep(i) for i in items
            if not N.is_notice(i.get("title") or "") and not N.is_noise(i.get("title") or "")]
    uf = UnionFind(len(recs))
    # 블로킹: 토큰 하나를 공유하는 후보끼리만 비교(수백 건이면 충분).
    buckets: dict[str, list[int]] = {}
    for i, r in enumerate(recs):
        for t in sorted(r["tokens"])[:8] or [r["signature"]]:
            for j in buckets.get(t, []):
                if uf.find(i) == uf.find(j):
                    continue
                if same_deal(recs[i], recs[j]):
                    uf.union(i, j)
            buckets.setdefault(t, []).append(i)
    groups: dict[int, list[dict]] = {}
    for i, r in enumerate(recs):
        groups.setdefault(uf.find(i), []).append(r)

    deals = []
    merged_pairs = 0
    for members in groups.values():
        merged_pairs += max(0, len(members) - 1)
        members.sort(key=lambda r: (
            r["price"] if r["price"] else 10 ** 9,
            r["postedAt"] or "9999",
            -r["_trust"],
        ))
        rep = members[0]
        # 쇼핑몰은 대표(가장 싼 글) 대신 마켓이 가장 분명한 글에서 가져온다 — 여러 곳에
        # 올라온 같은 딜에서 `[카카오]` 표기가 있는 쪽을 놓치지 않는다.
        mk = next((m for m in members if m.get("market") and m["market"] != "etc"), rep)
        sources = []
        seen = set()
        seen_label = set()
        for m in members:
            key = (m["source"], m["url"])
            if key in seen or m["sourceLabel"] in seen_label:
                continue
            seen.add(key)
            seen_label.add(m["sourceLabel"])
            sources.append({
                "source": m["source"], "label": m["sourceLabel"], "url": m["url"],
                "postedAt": m["postedAt"], "price": m["price"],
            })
        sigs = {m["signature"] for m in members}
        deals.append({
            "id": N.deal_id(rep["signature"]),
            "signature": rep["signature"],
            "sigs": sorted(sigs),
            "market": mk["market"],
            "marketLabel": mk["marketLabel"],
            "marketFrom": mk.get("marketFrom"),
            "title": rep["titleClean"] or rep["title"],
            "titleRaw": rep["title"],
            "price": rep["price"],
            "listPrice": rep["listPrice"],
            "shipping": rep["shipping"],
            "url": rep["url"],
            "source": rep["source"],
            "sourceLabel": rep["sourceLabel"],
            "sources": sources,
            "postedAt": min((m["postedAt"] for m in members if m["postedAt"]), default=None),
            "firstSeen": min((m.get("firstSeen") for m in members if m.get("firstSeen")), default=None),
            "author": rep["author"],
            "board": rep["board"] or rep["sourceLabel"],
            "categoryHint": rep["category"],
            "body": rep["body"],
            "image": next((m["image"] for m in members if m.get("image")), None),
            "tokens": sorted(rep["tokens"])[:40],
            "qty": sorted(rep["qty"]),
            "variant": sorted(rep["variant"]),
            "pkey": rep["pkey"],
        })
    deals.sort(key=lambda d: (d["postedAt"] or "", d["price"] or 0), reverse=True)
    stats = {
        "raw": len(recs),
        "deals": len(deals),
        "merged": merged_pairs,
        "mergeRate": round(merged_pairs / len(recs), 3) if recs else 0,
        "multiSource": sum(1 for d in deals if len({x["label"] for x in d["sources"]}) > 1),
        "bySource": dict(Counter(r["source"] for r in recs)),
    }
    return deals, stats
