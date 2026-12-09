#!/usr/bin/env python3
"""매칭된 핫딜의 에누리 상품 페이지에서 **후기 본문·스펙 표**를 직접 수집한다.

`enrich.py` 는 에누리 **검색**(JSON-LD ItemList)으로 딜↔상품 매칭만 한다. 그 결과
(`deal["enuri"]["sku"]`)에는 이름·최저가·별점만 있고, 상세 화면에 필요한 **후기 본문**과
**스펙 표**는 없다. 이 모듈이 매칭 성공한 sku 만 골라 상품 페이지를 읽어 캐시에 채운다.

- 페이지: `https://price.enuri.com/catalog/<sku>` — 서버가 렌더한 React Server
  Component 페이로드(`self.__next_f.push`)에 스펙 표(`specs`)와 후기
  (`initReviewSummary` 3건 + `reviewList` 10건)가 들어 있다. 브라우저 없이 HTML 만으로
  읽히므로 Playwright 가 필요 없다.
  `/api/*` 는 robots `Disallow` 라 열지 않는다(스펙·후기는 서버 렌더분만 쓴다).
- robots: 매 실행(24시간 캐시) `robots.txt` 를 읽어 `/catalog/` 이 막혀 있으면 아무것도
  긁지 않는다. `Crawl-delay: 1` 이므로 요청 간 1.2초를 띄운다.
- 캐시: `data/hotdeals/enuri_products.json` — sku 별 `fetchedAt`. **24시간 안**이면 재사용,
  실패는 6시간 동안 다시 시도하지 않는다.
- 시간: 30분 주기(수집 한 바퀴 180초 제한)를 지키기 위해 회당 `--max-fetch`(기본 20)건,
  전체 `--budget`(기본 50초)에서 멈춘다. 남은 sku 는 다음 주기에 이어서 받는다.

    python3 scripts/hotdeal/enuri_detail.py --max-fetch 20 --budget 50
    python3 scripts/hotdeal/enuri_detail.py --stats          # 캐시 현황만
"""
from __future__ import annotations

import argparse
import json
import re
import sys
import time
from pathlib import Path
from urllib.parse import urlparse

sys.path.insert(0, str(Path(__file__).resolve().parent.parent))
from hotdeal import common as C  # noqa: E402

DATA = C.ROOT / "data" / "hotdeals"
OUT = DATA / "enuri_products.json"
CATALOG = "https://price.enuri.com/catalog/{sku}"
HOST = "price.enuri.com"

TTL_OK = 24 * 3600        # 성공 수집은 24시간 재사용
TTL_FAIL = 6 * 3600       # 실패는 6시간 뒤에 다시
GAP = 1.2                 # robots Crawl-delay: 1 → 1.2초
REVIEWS_KEEP = 10

LD_RE = re.compile(r'<script type="application/ld\+json">(.*?)</script>', re.S)
PUSH_RE = re.compile(r'self\.__next_f\.push\(\[1,(".*?")\]\)</script>', re.S)


# ---------------------------------------------------------------- robots
def robots_ok(cache: dict) -> tuple[bool, str]:
    """`price.enuri.com/robots.txt` 를 24시간 캐시로 읽어 `/catalog/` 허용 여부를 본다."""
    meta = cache.setdefault("_robots", {})
    at = int(meta.get("at") or 0)
    if meta.get("allow") is not None and time.time() - at < TTL_OK:
        return bool(meta["allow"]), meta.get("note") or ""
    status, body, headers = C.http_get("https://price.enuri.com/robots.txt", timeout=15)
    text = C.decode(body, headers) if status == 200 else ""
    allow = False
    note = f"robots status={status}"
    if status == 200:
        # User-agent: * 블록에서 /catalog/ 을 막는 규칙이 있는지만 본다.
        blocked = False
        for line in text.splitlines():
            s = line.strip()
            if s.lower().startswith("disallow:"):
                path = s.split(":", 1)[1].strip()
                if path in ("/", "/catalog", "/catalog/") or path.startswith("/catalog/"):
                    blocked = True
                    note = f"robots Disallow: {path}"
        allow = not blocked
        if allow:
            note = "robots Allow: / (Disallow: /api/*)"
    meta.update({"at": int(time.time()), "allow": allow, "note": note})
    return allow, note


# ---------------------------------------------------------------- 파싱
def _rsc(html: str) -> str:
    """`self.__next_f.push` 문자열을 이어 붙여 서버 렌더 페이로드 텍스트를 만든다."""
    out = []
    for m in PUSH_RE.finditer(html):
        try:
            out.append(json.loads(m.group(1)))
        except Exception:
            continue
    return "".join(out)


def _dehydrated(buf: str) -> list[dict]:
    """페이로드 안의 TanStack Query 직렬화 객체(`{"dehydratedAt":…,"state":…}`)를 모두 꺼낸다."""
    dec = json.JSONDecoder()
    out, pos = [], 0
    while True:
        i = buf.find('{"dehydratedAt"', pos)
        if i < 0:
            return out
        try:
            obj, end = dec.raw_decode(buf[i:])
            out.append(obj)
            pos = i + end
        except Exception:
            pos = i + 1


def _json_ld_product(html: str) -> dict:
    for m in LD_RE.finditer(html):
        try:
            d = json.loads(m.group(1))
        except Exception:
            continue
        if isinstance(d, dict) and d.get("@type") == "Product":
            return d
    return {}


def _specs(buf: str) -> list[dict]:
    """`"specs":[{"label":{"raw":…,"visible":…},"values":[{"raw":…}]}]` → [{k,v}]."""
    i = buf.find('"specs":[')
    if i < 0:
        return []
    try:
        arr, _end = json.JSONDecoder().raw_decode(buf[i + len('"specs":'):])
    except Exception:
        return []
    rows = []
    for s in arr if isinstance(arr, list) else []:
        label = (s.get("label") or {})
        if label.get("visible") is False:
            continue                      # 사이트가 숨긴 행(등록일 등)은 스펙 표가 아니다
        k = re.sub(r"\s+", " ", str(label.get("raw") or "")).strip()
        if "(상세검색)" in k:      # 검색 필터용 파생 라벨 — 상품 스펙 표가 아니다
            continue
        vals = [re.sub(r"\s+", " ", str(v.get("raw") or "")).strip()
                for v in (s.get("values") or []) if isinstance(v, dict)]
        vals = [v for v in vals if v]
        if not k or not vals:
            continue
        rows.append({"k": k, "v": " · ".join(vals)})
        if len(rows) >= 14:
            break
    return rows


def _reviews(objs: list[dict], sku: str) -> tuple[list[dict], str | None, int | None]:
    """후기 목록(10건) + 요약(3건) → [{rating,date,mall,option,title,text}] · 별점 · 개수."""
    summary = {}
    items: dict[str, dict] = {}
    for o in objs:
        qk = o.get("queryKey") or []
        if len(qk) < 2 or qk[0] != "catalog" or str(qk[2] if len(qk) > 2 else "") != str(sku):
            continue
        data = ((o.get("state") or {}).get("data") or {})
        if qk[1] == "overview":
            s = data.get("initReviewSummary") or {}
            if s:
                summary = s
        elif qk[1] == "reviewList":
            for r in data.get("reviews") or []:
                rid = str(r.get("reviewId") or "")
                if rid:
                    items[rid] = r
    for r in summary.get("reviews") or []:
        rid = str(r.get("reviewId") or "")
        if rid and rid not in items:
            items[rid] = r
    out = []
    seen_text: set[str] = set()
    for r in items.values():
        text = re.sub(r"\s+", " ", str(r.get("reviewContent") or "")).strip()
        if not text:
            continue
        key = re.sub(r"[^0-9a-z가-힣]", "", text.lower())[:120]
        if key in seen_text:
            continue                     # 같은 후기가 목록·요약에 중복으로 온다
        seen_text.add(key)
        date = str(r.get("date") or "").replace(".", "-")[:10]
        out.append({
            "rating": r.get("rating"),
            "date": date,
            "mall": str(r.get("mallName") or ""),
            "option": str(r.get("option") or ""),
            "author": str(r.get("userId") or ""),
            "title": re.sub(r"\s+", " ", str(r.get("reviewTitle") or "")).strip()[:80],
            "text": text[:600] + ("…" if len(text) > 600 else ""),
        })
        if len(out) >= REVIEWS_KEEP:
            break
    rating = summary.get("rating")
    count = summary.get("reviewCount")
    try:
        rating = float(rating) if rating not in (None, "") else None
    except Exception:
        rating = None
    try:
        count = int(str(count).replace(",", "")) if count not in (None, "") else None
    except Exception:
        count = None
    if not count:
        rating, count = None, None      # 후기 0건이면 별점 0.0 을 내보내지 않는다
    return out, rating, count


def _brand(specs: list[dict], product: dict) -> str:
    for s in specs:
        if s["k"] in ("브랜드", "제조사"):
            return s["v"]
    return str((product.get("brand") or {}).get("name") or "").strip()


def fetch_product(sku: str) -> dict:
    """상품 페이지 1회 → 상세·후기·스펙. 실패는 `{"error":…}`."""
    sku = str(sku)
    if not sku.isdigit():
        return {"error": "bad sku"}
    url = CATALOG.format(sku=sku)
    if urlparse(url).hostname != HOST:
        return {"error": "bad host"}
    status, body, headers = C.http_get(url, referer="https://price.enuri.com/", timeout=20)
    if status != 200:
        return {"error": f"status {status}"}
    html = C.decode(body, headers)
    buf = _rsc(html)
    product = _json_ld_product(html)
    objs = _dehydrated(buf)
    specs = _specs(buf)
    reviews, rating, count = _reviews(objs, sku)
    offers = product.get("offers") or {}
    agg = product.get("aggregateRating") or {}
    try:
        low = int(offers.get("lowPrice") or 0) or None
    except Exception:
        low = None
    img = product.get("image") or []
    if isinstance(img, str):
        img = [img]
    name = str(product.get("name") or "").strip()
    if not name and not specs and not reviews:
        return {"error": "빈 페이지(RSC 파싱 실패)"}
    if rating is None:
        try:
            rating = float(agg.get("ratingValue")) if agg.get("ratingValue") else None
        except Exception:
            rating = None
    if count is None:
        try:
            count = int(agg.get("ratingCount")) if agg.get("ratingCount") else None
        except Exception:
            count = None
    return {
        "sku": sku,
        "name": re.sub(r"\s+", " ", name),
        "brand": _brand(specs, product),
        "category": str(product.get("category") or "").strip(),
        "price": low,
        "image": img[0] if img else "",
        "rating": rating,
        "reviewCount": count,
        "reviews": reviews,
        "specs": specs,
        "specText": str(product.get("description") or "")[:600],
        "url": f"https://price.enuri.com/catalog/{sku}",
        "fetchedAt": C.now_iso(),
    }


# ---------------------------------------------------------------- 수집
def _age_sec(stamp: str | None) -> float:
    """ISO 시각(KST) → 지난 초. 없거나 깨졌으면 아주 큼."""
    if not stamp:
        return 1e9
    try:
        import datetime
        return (C.now_kst() - datetime.datetime.fromisoformat(stamp[:19]).replace(tzinfo=C.KST)).total_seconds()
    except Exception:
        return 1e9


def wanted(deals: list[dict], products: dict) -> tuple[list[str], dict]:
    """매칭 성공 sku 중 캐시가 낡았거나 없는 것 — 최저가가 높은 딜부터."""
    stats = {"matched": 0, "fresh": 0, "todo": 0, "recentFail": 0}
    cands: list[tuple[int, str]] = []
    for d in deals:
        en = d.get("enuri") or {}
        if en.get("miss") or not en.get("sku"):
            continue
        sku = str(en["sku"])
        stats["matched"] += 1
        row = products.get(sku) or {}
        if row.get("error"):
            age = _age_sec(row.get("failedAt"))
        else:
            age = _age_sec(row.get("fetchedAt"))
        if row.get("error"):
            if age < TTL_FAIL:
                stats["recentFail"] += 1
                continue
        elif row.get("fetchedAt") and age < TTL_OK:
            stats["fresh"] += 1
            continue
        # 단가(최저가)가 높은 딜을 먼저 — 상세 화면에 더 자주 열린다.
        cands.append((int(en.get("lowPrice") or 0), sku))
    seen, out = set(), []
    for _p, sku in sorted(cands, reverse=True):
        if sku in seen:
            continue
        seen.add(sku)
        out.append(sku)
    stats["todo"] = len(out)
    return out, stats


def collect(deals: list[dict] | None = None, max_fetch: int = 20, budget: float = 50.0) -> dict:
    store = C.read_json(OUT, {}) or {}
    products = store.setdefault("products", {})
    if deals is None:
        deals = (C.read_json(DATA / "latest.json", {}) or {}).get("deals") or []
    ok, note = robots_ok(store)
    res = {"at": C.now_iso(), "robots": note, "robotsAllow": ok,
           "fetched": 0, "failed": 0, "cached": 0, "pending": 0, "skipped": 0}
    todo, stats = wanted(deals, products)
    res.update(stats)
    res["cached"] = stats["fresh"]
    if not ok:
        res["error"] = "robots 거부 — 수집하지 않음"
        store["updatedAt"] = C.now_iso()
        C.write_json(OUT, store)
        return res
    t0 = time.time()
    for sku in todo[:max_fetch]:
        if time.time() - t0 > budget:
            res["skipped"] = len(todo) - res["fetched"] - res["failed"]
            res["stopped"] = "budget"
            break
        row = fetch_product(sku)
        if row.get("error"):
            products[sku] = {**(products.get(sku) or {}), "error": row["error"],
                             "failedAt": C.now_iso()}
            res["failed"] += 1
        else:
            products[sku] = row
            res["fetched"] += 1
        time.sleep(GAP)                      # robots Crawl-delay: 1
    else:
        res["skipped"] = max(0, len(todo) - res["fetched"] - res["failed"])
    # 오래된 실패 기록은 정리(캐시가 무한정 커지지 않게)
    for sku in [s for s, r in products.items() if r.get("error") and len(products) > 800]:
        products.pop(sku, None)
    store["updatedAt"] = C.now_iso()
    store["robots"] = store.get("_robots", {})
    C.write_json(OUT, store)
    res["total"] = len(products)
    res["withReviews"] = sum(1 for r in products.values() if r.get("reviews"))
    res["withSpecs"] = sum(1 for r in products.values() if r.get("specs"))
    res["elapsed"] = round(time.time() - t0, 1)
    return res


def load() -> dict:
    """detail.py 가 읽는 캐시 — {sku: 상품}. 네트워크 없음."""
    return (C.read_json(OUT, {}) or {}).get("products") or {}


def main(argv=None) -> int:
    ap = argparse.ArgumentParser()
    ap.add_argument("--max-fetch", type=int, default=20, help="이번 실행에서 새로 받을 최대 상품 수")
    ap.add_argument("--budget", type=float, default=50.0, help="이번 실행 수집 시간 상한(초)")
    ap.add_argument("--stats", action="store_true", help="수집 없이 캐시 현황만")
    args = ap.parse_args(argv)
    if args.stats:
        products = load()
        latest = (C.read_json(DATA / "latest.json", {}) or {}).get("deals") or []
        todo, st = wanted(latest, products)
        print(json.dumps({**st, "cached": len(products),
                          "withReviews": sum(1 for r in products.values() if r.get("reviews")),
                          "withSpecs": sum(1 for r in products.values() if r.get("specs")),
                          "todoSkus": todo[:10]}, ensure_ascii=False))
        return 0
    print(json.dumps(collect(max_fetch=args.max_fetch, budget=args.budget), ensure_ascii=False))
    return 0


if __name__ == "__main__":
    sys.exit(main())
