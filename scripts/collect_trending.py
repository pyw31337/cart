#!/usr/bin/env python3
"""렛츠카트 인기 상품 100+ 일일 수집기 (에누리 쇼핑베스트 → 정적 JSON).

무엇을 모으나
  · 에누리 '쇼핑베스트'(https://m.enuri.com/m/m_best.jsp) 는 마켓별 인기 상품 순위를 JSON 으로 준다.
      GET /m/ajax/main/getBestGoods_v4.jsp?spm_cd=<마켓코드>   (0=HOT, 536=G마켓, 4027=옥션, 5910=11번가,
      75=GS SHOP, 49=롯데ON, 57=현대Hmall, 6193=동원mall, 7908=이랜드몰, 34612=LG전자 …)
  · 각 상품의 `model_no` 가 에누리 카탈로그 번호다. https://mobile.enuri.com/catalog/<model_no> 의
    JSON-LD(Product) 에서 실제 값만 뽑는다 — 최저가·최고가·판매처 수, 평점, 리뷰수, 실제 구매후기(본문·별점·날짜),
    스펙 요약(description), 브랜드, 분류(breadcrumb), 이미지.
  · 지어낸 값은 쓰지 않는다. 없는 값(정가·할인율 등)은 null 로 두고 화면에서도 숨긴다.

어디에 쓰나 (D1 쓰기 0행 — docs/d1-write-budget.md §4 정적 분리)
  · data/trending.json          오늘의 인기 상품 목록(사진·후기·스펙·가격·순위·품목군·판매처 링크)
  · data/trending_series.json   상품별 일별 최저가 [["YYYY-MM-DD", 가격], …] 180일 보관
  · data/groups.json            인기 상품 + 내 구매 카탈로그를 품목군으로 묶은 랭킹(그룹·순위·가격대)
  · assets/trending-media/<id>.webp   사진 400px WebP(q75) — 링크 깨짐 방지용 자체 보관

예절
  · robots.txt: `Allow: /`, `Disallow: /api/*`, `Crawl-delay: 1` → /api/ 경로는 쓰지 않고 요청 간 1초 이상 쉰다.
  · 하루 1회만 실행한다(마켓 10회 + 상품 상세 N회).

사용
  python3 scripts/collect_trending.py                 # 오늘 날짜로 수집(기본 150개)
  python3 scripts/collect_trending.py --limit 180
  python3 scripts/collect_trending.py --no-media      # 사진은 건너뛰고 기존 파일 유지
  python3 scripts/collect_trending.py --dry-run       # 파일 쓰기 없이 요약만
  python3 scripts/collect_trending.py --date 2026-12-06

  자동화(매일):  python3 scripts/collect_trending.py --commit --push
                 (수집 → 정적 JSON 갱신 → git commit/push. D1 은 건드리지 않는다.)
"""
from __future__ import annotations

import argparse
import datetime as dt
import hashlib
import io
import json
import os
import re
import subprocess
import sys
import time
import urllib.error
import urllib.parse
import urllib.request
import gzip
from pathlib import Path

ROOT = Path(__file__).resolve().parents[1]
DATA = ROOT / "data"
MEDIA = ROOT / "assets" / "trending-media"
TRENDING = DATA / "trending.json"
SERIES = DATA / "trending_series.json"
GROUPS = DATA / "groups.json"
CATALOG = DATA / "catalog.json"
PARTIAL = DATA / "trending.partial.json"

sys.path.insert(0, str(Path(__file__).resolve().parent / "lib"))
from groups_build import build as build_group_rankings  # noqa: E402  (scripts/lib/groups_build.py)

BEST_URL = "https://m.enuri.com/m/ajax/main/getBestGoods_v4.jsp?spm_cd={code}"
CATALOG_URL = "https://mobile.enuri.com/catalog/{model}"
BEST_PAGE = "https://m.enuri.com/m/m_best.jsp"

UA = ("Mozilla/5.0 (iPhone; CPU iPhone OS 17_0 like Mac OS X) AppleWebKit/605.1.15 "
      "(KHTML, like Gecko) Version/17.0 Mobile/15E148 Safari/604.1")
HEADERS = {
    "User-Agent": UA,
    "Accept-Language": "ko-KR,ko;q=0.9",
    "Accept": "text/html,application/xhtml+xml,application/json;q=0.9,*/*;q=0.8",
    "Accept-Encoding": "gzip",
    "Referer": BEST_PAGE,
}

MEDIA_MAX_EDGE = 400
MEDIA_QUALITY = 75
REVIEWS_PER_ITEM = 4
REVIEW_MAX_CHARS = 400
SPEC_MAX = 16
SERIES_DAYS = 180

# 에누리 1차 분류 이름 → 우리 분류 코드(키워드 매칭). 모르면 etc.
CATEGORY_RULES = [
    (("가전", "디지털", "모바일", "태블릿", "TV", "카메라"), "digital"),
    (("식품",), "food"),
    (("패션", "뷰티", "명품", "화장품"), "beauty"),
    (("생활", "주방", "세탁", "청소"), "living"),
    (("가구", "인테리어", "침구", "조명"), "interior"),
    (("공구", "자동차"), "auto"),
    (("스포츠", "아웃도어", "레저", "캠핑", "등산"), "sports"),
    (("반려", "취미", "문구"), "pet"),
    (("출산", "유아", "아동"), "baby"),
    (("도서", "음반", "DVD"), "books"),
    (("쿠폰", "티켓", "여행", "서비스"), "coupon"),
]


def category_code(name: str) -> str:
    n = (name or "").strip()
    if not n:
        return "etc"
    for keys, code in CATEGORY_RULES:
        if any(k in n for k in keys):
            return code
    return "etc"


class FetchError(RuntimeError):
    pass


def log(msg: str) -> None:
    print(msg, flush=True)


def http_get(url: str, timeout: int = 25, accept_json: bool = False) -> tuple[bytes, str]:
    headers = dict(HEADERS)
    if accept_json:
        headers["Accept"] = "application/json, text/javascript, */*; q=0.01"
        headers["X-Requested-With"] = "XMLHttpRequest"
    req = urllib.request.Request(url, headers=headers)
    with urllib.request.urlopen(req, timeout=timeout) as r:
        body = r.read()
        if r.headers.get("Content-Encoding") == "gzip":
            body = gzip.decompress(body)
        return body, r.headers.get("Content-Type", "")


def get_json(url: str, attempts: int = 3) -> dict:
    last = None
    for i in range(attempts):
        try:
            body, _ = http_get(url, accept_json=True)
            return json.loads(body.decode("utf-8", "ignore"))
        except Exception as e:  # noqa: BLE001 - 재시도 후 마지막 오류를 올린다
            last = e
            time.sleep(1.5 * (i + 1))
    raise FetchError(f"{url} → {last}")


def get_html(url: str, attempts: int = 3) -> str:
    last = None
    for i in range(attempts):
        try:
            body, _ = http_get(url)
            return body.decode("utf-8", "ignore")
        except urllib.error.HTTPError as e:
            if e.code == 404:
                raise
            last = e
            time.sleep(1.5 * (i + 1))
        except Exception as e:  # noqa: BLE001
            last = e
            time.sleep(1.5 * (i + 1))
    raise FetchError(f"{url} → {last}")


def int_or_none(v):
    if v is None or v == "":
        return None
    if isinstance(v, (int, float)):
        return int(v)
    m = re.search(r"([\d,]+)", str(v))
    return int(m.group(1).replace(",", "")) if m else None


def float_or_none(v):
    if v is None or v == "":
        return None
    try:
        return float(v)
    except (TypeError, ValueError):
        return None


# ------------------------------------------------------------------ 1. 순위 수집
def fetch_rankings(delay: float) -> tuple[list[dict], dict]:
    """HOT + 마켓별 베스트 목록 → 후보 목록(마켓별 순위 라운드로빈) + 메타."""
    first = get_json(BEST_URL.format(code=0))
    if not first.get("success", True):
        raise FetchError("쇼핑베스트 응답 success=false")
    tabs = first.get("tablist") or []
    snapshot = first.get("timeText") or ""
    lists = {"0": first.get("list") or []}
    time.sleep(delay)
    for tab in tabs:
        code = str(tab.get("shopCode") or "")
        if not code or code == "0":
            continue
        try:
            data = get_json(BEST_URL.format(code=code))
        except FetchError as e:
            log(f"  ! 마켓 {tab.get('shopName')} 순위 실패: {e}")
            time.sleep(delay)
            continue
        if data.get("success") and data.get("list"):
            lists[code] = data["list"]
        time.sleep(delay)

    shop_names = {str(t.get("shopCode")): t.get("shopName") for t in tabs}
    hot_pos: dict[str, int] = {}
    for i, item in enumerate(lists.get("0") or [], 1):
        model = str(item.get("model_no") or "").strip()
        if model and model != "0" and model not in hot_pos:
            hot_pos[model] = i

    candidates: list[dict] = []
    seen: set[str] = set()

    def add(item: dict, code: str, rank: int | None):
        model = str(item.get("model_no") or "").strip()
        if not model or model == "0" or model in seen:
            return
        seen.add(model)
        candidates.append({
            "model": model,
            "shopCode": code,
            "shopName": item.get("shop_nm") or shop_names.get(code) or "",
            "rank": rank,
            "hotPos": hot_pos.get(model),
            "listPrice": int_or_none(item.get("gd_prc")),
            "listName": (item.get("gd_nm") or "").strip(),
            "listImage": item.get("imgurl") or "",
            "sellerUrl": item.get("pc_gd_url") or "",
            "cateCode": item.get("cate_cd") or "",
            "brandList": (item.get("brand") or "").strip(),
            "delivery": item.get("deliveryinfo") or "",
        })

    # 마켓별 베스트는 실제 판매 순위(1..N). 1위끼리 → 2위끼리 … 라운드로빈으로 섞어
    # "여러 마켓에서 잘 팔리는 것"을 고르게 담는다(순서 = 우리 인기 순서).
    shop_order = [c for c in lists.keys() if c != "0"]
    max_rank = max((len(lists[c]) for c in shop_order), default=0)
    for rank in range(1, max_rank + 1):
        for code in shop_order:
            items = lists.get(code) or []
            if rank <= len(items):
                add(items[rank - 1], code, rank)
    # 마켓 순위에 없는 HOT 큐레이션 상품은 뒤에 붙인다.
    for i, item in enumerate(lists.get("0") or [], 1):
        add(item, str(item.get("spm_cd") or "0"), None)

    meta = {
        "snapshot": snapshot,
        "tabs": [{"code": str(t.get("shopCode")), "name": t.get("shopName")} for t in tabs],
        "listCounts": {code: len(items) for code, items in lists.items()},
        "candidateCount": len(candidates),
    }
    return candidates, meta


# ------------------------------------------------------------------ 2. 상품 상세
LD_RE = re.compile(r'<script type="application/ld\+json">(.*?)</script>', re.S)


def parse_specs(desc: str) -> tuple[list[dict], str]:
    if not desc:
        return [], ""
    text = re.sub(r"\s+", " ", desc).strip()
    parts = [p.strip() for p in text.replace("ㆍ", "·").split("/") if p.strip()]
    out: list[dict] = []
    for p in parts[:SPEC_MAX]:
        if ":" in p:
            k, v = p.split(":", 1)
            out.append({"k": k.strip(), "v": v.strip()})
        else:
            out.append({"k": "", "v": p})
    return out, text[:600]


def fetch_catalog(model: str) -> dict | None:
    """카탈로그 페이지 → 실데이터 dict. 404 는 None."""
    url = CATALOG_URL.format(model=model)
    try:
        html = get_html(url)
    except urllib.error.HTTPError as e:
        if e.code == 404:
            return None
        raise
    product = None
    crumbs: list[str] = []
    for m in LD_RE.finditer(html):
        raw = m.group(1)
        try:
            d = json.loads(raw)
        except json.JSONDecodeError:
            continue
        if d.get("@type") == "Product":
            product = d
        elif d.get("@type") == "BreadcrumbList":
            items = d.get("itemListElement") or []
            crumbs = [str(x.get("name") or "").strip() for x in items if x.get("name")]
    if not product:
        return None

    offers = product.get("offers") or {}
    price = int_or_none(offers.get("lowPrice")) or int_or_none(offers.get("price"))
    rating = product.get("aggregateRating") or {}
    reviews = []
    for r in (product.get("review") or [])[:REVIEWS_PER_ITEM]:
        body = re.sub(r"\s+", " ", str(r.get("reviewBody") or "")).strip()
        if not body:
            continue
        if len(body) > REVIEW_MAX_CHARS:
            body = body[:REVIEW_MAX_CHARS].rstrip() + "…"
        reviews.append({
            "author": str((r.get("author") or {}).get("name") or ""),
            "rating": float_or_none((r.get("reviewRating") or {}).get("ratingValue")),
            "date": str(r.get("datePublished") or ""),
            "text": body,
        })

    images = product.get("image") or []
    if isinstance(images, str):
        images = [images]
    desc = str(product.get("description") or "")
    specs, spec_text = parse_specs(desc)

    # breadcrumb: Home > 1차 > 2차 > … > 상품명
    path = [c for c in crumbs if c and c != "Home"]
    if path and product.get("name") and path[-1] == product.get("name"):
        path = path[:-1]
    top = path[0] if path else ""
    sub = path[1] if len(path) > 1 else ""
    leaf = str(product.get("category") or (path[-1] if path else ""))

    return {
        "name": (product.get("name") or "").strip(),
        "brand": str((product.get("brand") or {}).get("name") or "").strip(),
        "category": leaf,
        "path": path[:4],
        "topCategory": top,
        "subCategory": sub,
        "price": price,
        "priceMax": int_or_none(offers.get("highPrice")),
        "offerCount": int_or_none(offers.get("offerCount")),
        "inStock": "InStock" in str(offers.get("availability") or ""),
        "rating": float_or_none(rating.get("ratingValue")),
        "reviewCount": int_or_none(rating.get("ratingCount") or rating.get("reviewCount")),
        "reviews": reviews,
        "specs": specs,
        "specText": spec_text,
        "imageRemote": (images[0] if images else ""),
        "catalogUrl": url,
    }


# ------------------------------------------------------------------ 3. 사진
def media_path(item_id: str) -> Path:
    return MEDIA / f"{item_id}.webp"


def save_webp(raw: bytes, dest: Path) -> None:
    from PIL import Image
    im = Image.open(io.BytesIO(raw))
    im.load()
    if im.mode not in ("RGB", "L"):
        im = im.convert("RGB")
    im.thumbnail((MEDIA_MAX_EDGE, MEDIA_MAX_EDGE), Image.LANCZOS)
    dest.parent.mkdir(parents=True, exist_ok=True)
    tmp = dest.with_suffix(".tmp")
    im.save(tmp, "WEBP", quality=MEDIA_QUALITY, method=6)
    os.replace(tmp, dest)


def ensure_media(item_id: str, url: str, prev: dict | None, force: bool) -> bool:
    """사진 파일 확보. 이미 같은 원본으로 저장했으면 재사용. 성공 여부 반환."""
    dest = media_path(item_id)
    if not force and prev and prev.get("imageRemote") == url and dest.exists():
        return True
    if not url:
        return dest.exists()
    last = None
    for i in range(2):
        try:
            raw, _ = http_get(url)
            if len(raw) < 800:
                raise FetchError("이미지 응답이 너무 작다")
            save_webp(raw, dest)
            return True
        except Exception as e:  # noqa: BLE001
            last = e
            time.sleep(1.2)
    log(f"  ! 사진 실패 {item_id}: {last}")
    return dest.exists()


# ------------------------------------------------------------------ 4. 시계열
def load_json(path: Path, default: dict) -> dict:
    try:
        return json.loads(path.read_text("utf-8"))
    except (OSError, json.JSONDecodeError):
        return default


def update_series(old: dict, items: list[dict], date: str) -> dict:
    series = dict(old.get("series") or {})
    for it in items:
        key = it["id"]
        rec = series.get(key) or {"name": it["title"], "points": []}
        rec["name"] = it["title"]
        pts = [p for p in rec.get("points", []) if isinstance(p, list) and len(p) == 2 and p[0] != date]
        pts.append([date, it["price"]])
        pts.sort(key=lambda p: p[0])
        cutoff = (dt.date.fromisoformat(date) - dt.timedelta(days=SERIES_DAYS)).isoformat()
        rec["points"] = [p for p in pts if p[0] >= cutoff]
        series[key] = rec
    return series


def trend_stats(points: list) -> dict:
    prices = [p[1] for p in points if p[1]]
    if not prices:
        return {"min": None, "max": None, "last": None, "first": None}
    return {"min": min(prices), "max": max(prices), "first": prices[0], "last": prices[-1]}


# ------------------------------------------------------------------ 5. 조립
def build_item(cand: dict, cat: dict, date: str, now_iso: str, with_media: bool,
               prev_item: dict | None, force_media: bool) -> dict:
    item_id = f"enuri-{cand['model']}"
    top = cat["topCategory"]
    code = category_code(top)
    has_media = False
    if with_media:
        has_media = ensure_media(item_id, cat["imageRemote"] or cand["listImage"], prev_item, force_media)
    else:
        has_media = media_path(item_id).exists()

    # 가격: 순위 목록에 실린 그 판매처의 판매가를 정본으로 삼는다(하루 사이 같은 조건으로 비교 가능).
    price = cand["listPrice"] or cat["price"]
    # 카탈로그 최저가는 판매처가 낱개·사은품 단위로 잘못 올린 값이 섞인다 — 판매가의 40% 밑이면 비운다.
    lowest = cat["price"]
    if lowest and price and lowest < price * 0.4:
        lowest = None
    price_max = cat["priceMax"]
    if price_max and price and (price_max > price * 20 or price_max < price):
        price_max = None

    return {
        "id": item_id,
        "platform": "enuri",
        "shop": cand["shopCode"],
        "shopName": cand["shopName"],
        "rank": cand["rank"],
        "hot": cand["hotPos"],
        "category": code,
        "categoryName": top or "기타",
        "subCategory": cat["subCategory"],
        "leaf": cat["category"],
        "title": cat["name"],
        "brand": cat["brand"] or cand["brandList"],
        "price": price,
        "lowestPrice": lowest,
        "priceMax": price_max,
        "originalPrice": None,
        "discountRate": None,
        "rating": cat["rating"],
        "reviewCount": cat["reviewCount"],
        "offerCount": cat["offerCount"],
        "inStock": cat["inStock"],
        "reviews": cat["reviews"],
        "specs": cat["specs"],
        "specText": cat["specText"],
        "image": f"assets/trending-media/{item_id}.webp" if has_media else "",
        "imageRemote": cat["imageRemote"] or cand["listImage"],
        "url": cand["sellerUrl"] or cat["catalogUrl"],
        "catalogUrl": cat["catalogUrl"],
        "collectedAt": now_iso,
        "date": date,
    }


def summarize(items: list[dict], series: dict) -> list[dict]:
    out = []
    for it in items:
        pt = (series.get(it["id"]) or {}).get("points") or []
        st = trend_stats(pt)
        out.append({
            "id": it["id"], "date": it["date"], "price": it["price"],
            "min": st["min"], "max": st["max"], "points": len(pt),
        })
    return out


def verify() -> int:
    """저장된 정적 데이터가 화면·계약을 만족하는지 다시 본다(Node 없이 돌 수 있게)."""
    data = load_json(TRENDING, {})
    series = load_json(SERIES, {"series": {}})
    items = data.get("items") or []
    errs = []
    if not data.get("ok"):
        errs.append("trending.json ok!=true")
    if len(items) < 100:
        errs.append(f"상품 {len(items)}개 < 100")
    if data.get("count") != len(items):
        errs.append("count 불일치")
    if sum(c.get("count", 0) for c in data.get("categories") or []) != len(items):
        errs.append("분류 합계 불일치")
    no_review = [i for i in items if not i.get("reviews")]
    no_image = [i for i in items if not i.get("image") or not media_path(i["id"]).exists()]
    bad_price = [i for i in items if not isinstance(i.get("price"), int) or i["price"] < 500]
    bad_url = [i for i in items if not str(i.get("url", "")).startswith("http")]
    if no_review:
        errs.append(f"후기 없는 상품 {len(no_review)}")
    if no_image:
        errs.append(f"사진 없는 상품 {len(no_image)} (예: {no_image[0]['id']})")
    if bad_price:
        errs.append(f"가격 이상 {len(bad_price)}")
    if bad_url:
        errs.append(f"링크 이상 {len(bad_url)}")
    today = data.get("date")
    miss_series = [i for i in items if not ((series.get("series") or {}).get(i["id"], {}).get("points"))]
    if miss_series:
        errs.append(f"시계열 없는 상품 {len(miss_series)}")
    else:
        mism = [i for i in items
                if [p for p in series["series"][i["id"]]["points"] if p[0] == today] and
                [p for p in series["series"][i["id"]]["points"] if p[0] == today][0][1] != i["price"]]
        if mism:
            errs.append(f"오늘 가격 불일치 {len(mism)}")

    # 품목군 랭킹 계약 — 모든 상품이 품목군과 순위를 가져야 한다.
    groups = load_json(GROUPS, {})
    g_items = [x for g in (groups.get("groups") or []) for x in (g.get("items") or [])]
    g_by_id = {x.get("id"): x for x in g_items if x.get("src") == "trending"}
    if not groups.get("ok"):
        errs.append("groups.json 없음/ok!=true")
    elif groups.get("date") != data.get("date"):
        errs.append(f"품목군 날짜 불일치({groups.get('date')} != {data.get('date')})")
    else:
        totals = groups.get("totals") or {}
        if totals.get("trending") != len(items):
            errs.append(f"품목군 인기 상품 수 불일치({totals.get('trending')} != {len(items)})")
        if totals.get("items") != len(g_items) or totals.get("items") != sum(
                len(g.get("items") or []) for g in groups.get("groups") or []):
            errs.append("품목군 합계 불일치")
        no_group = [i for i in items if not i.get("group") or not i.get("groupSlug") or not i.get("groupRank")]
        if no_group:
            errs.append(f"품목군·순위 없는 인기 상품 {len(no_group)}")
        for g in groups.get("groups") or []:
            its = g.get("items") or []
            ranks = sorted(x.get("groupRank") for x in its)
            if not its or ranks != list(range(1, len(its) + 1)):
                errs.append(f"순위 이상: {g.get('label')}")
            for x in its:
                if x.get("group") != g.get("label") or x.get("groupSlug") != g.get("slug"):
                    errs.append(f"품목군 불일치: {x.get('id')}")
                    break
        if len(g_by_id) != len(items) or any(i.get("id") not in g_by_id for i in items):
            errs.append("품목군에 빠진 인기 상품")
        unclassified = totals.get("unclassified", 0)
        if unclassified and unclassified / max(1, totals.get("items", 1)) > 0.02:
            errs.append(f"분류 불가 상품 과다 {unclassified}")
        grp_media = [x for x in g_items if x.get("src") == "trending" and x.get("image") and
                     not media_path(str(x["id"])).exists()]
        if grp_media:
            errs.append(f"품목군 사진 누락 {len(grp_media)}")
    media = list(MEDIA.glob("*.webp")) if MEDIA.exists() else []
    total_kb = sum(p.stat().st_size for p in media) // 1024

    print(f"[verify] {data.get('date')} · 상품 {len(items)} · 후기 {len(items) - len(no_review)} · "
          f"사진 {len(items) - len(no_image)} · 시계열 {len(series.get('series') or {})} · "
          f"사진 파일 {len(media)}개 {total_kb}KB")
    if errs:
        print("[verify] FAIL: " + " / ".join(errs))
        return 1
    print("[verify] PASS")
    return 0


def reindex() -> int:
    """이미 모은 data/trending.json 의 분류 코드만 다시 계산한다(네트워크·D1 없음)."""
    data = load_json(TRENDING, {})
    items = data.get("items") or []
    if not items:
        log("trending.json 이 없습니다.")
        return 2
    for it in items:
        it["category"] = category_code(it.get("categoryName", ""))
    cats: dict[str, dict] = {}
    shops: dict[str, dict] = {}
    for it in items:
        c = cats.setdefault(it["category"], {"code": it["category"], "name": it["categoryName"], "count": 0})
        c["count"] += 1
        s = shops.setdefault(it["shop"], {"code": it["shop"], "name": it["shopName"], "count": 0})
        s["count"] += 1
    data["categories"] = sorted(cats.values(), key=lambda x: -x["count"])
    data["shops"] = sorted(shops.values(), key=lambda x: -x["count"])
    TRENDING.write_text(json.dumps(data, ensure_ascii=False, separators=(",", ":")), "utf-8")
    log("분류 재계산: " + ", ".join(f"{c['name']}({c['code']}) {c['count']}" for c in data["categories"]))
    return 0


def git(args: list[str]) -> tuple[int, str]:
    p = subprocess.run(["git", "-C", str(ROOT)] + args, capture_output=True, text=True)
    return p.returncode, (p.stdout + p.stderr).strip()


def main(argv=None) -> int:
    ap = argparse.ArgumentParser(description="렛츠카트 인기 상품 100+ 수집기")
    ap.add_argument("--limit", type=int, default=150, help="저장할 상품 수(기본 150)")
    ap.add_argument("--min-reviews", type=int, default=1, help="최소 리뷰 수(기본 1)")
    ap.add_argument("--delay", type=float, default=1.0, help="요청 간 최소 간격(초, 기본 1.0)")
    ap.add_argument("--date", default=None, help="기준 날짜(YYYY-MM-DD, 기본 오늘 KST)")
    ap.add_argument("--no-media", action="store_true", help="사진 내려받기 생략")
    ap.add_argument("--refresh-media", action="store_true", help="사진을 원본 URL 이 같아도 다시 만든다")
    ap.add_argument("--fresh", action="store_true", help="오늘 모은 것을 무시하고 처음부터 다시 받는다")
    ap.add_argument("--dry-run", action="store_true", help="파일을 쓰지 않고 요약만")
    ap.add_argument("--commit", action="store_true", help="변경분을 git commit")
    ap.add_argument("--push", action="store_true", help="commit 후 git push")
    ap.add_argument("--json", action="store_true", help="결과 요약을 JSON 한 줄로 출력")
    ap.add_argument("--reindex", action="store_true", help="모은 데이터의 분류 코드만 다시 계산하고 종료")
    ap.add_argument("--groups-only", action="store_true", help="품목군 랭킹(data/groups.json)만 다시 만들고 종료")
    ap.add_argument("--verify", action="store_true", help="저장된 정적 데이터를 검사만 하고 종료")
    args = ap.parse_args(argv)

    if args.reindex:
        return reindex()
    if args.groups_only:
        out = build_group_rankings()
        log(f"[groups] {out['items']}개 상품 · {out['groups']}개 품목군 · "
            f"확인 필요 {out['unclassified']} · {out['bytes']/1024:.0f}KB")
        return 0
    if args.verify:
        return verify()

    now = dt.datetime.now().astimezone()
    date = args.date or now.date().isoformat()
    now_iso = now.isoformat(timespec="seconds")
    started = time.time()

    log(f"[trending] {date} 수집 시작 (limit={args.limit}, delay={args.delay}s)")

    candidates, meta = fetch_rankings(args.delay)
    log(f"  후보 {len(candidates)}개 · 스냅샷 {meta['snapshot']} · 마켓 {len(meta['tabs'])}")

    prev = load_json(PARTIAL, {}) if PARTIAL.exists() else load_json(TRENDING, {})
    prev_by_id = {it.get("id"): it for it in (prev.get("items") or []) if it.get("id")}
    # 같은 날 재실행(중단 후 이어달리기)이면 이미 모은 상품은 그대로 살린다 — 원본 값이 같다.
    resume = {}
    if not args.fresh and prev.get("date") == date:
        need = {"lowestPrice", "specText", "hot", "category"}
        resume = {i: it for i, it in prev_by_id.items()
                  if it.get("date") == date and need.issubset(it.keys())}
    if resume:
        log(f"  이어달리기: 오늘 모은 {len(resume)}개는 다시 받지 않습니다")
    old_series = load_json(SERIES, {"series": {}})

    items: list[dict] = []
    skipped = {"no_catalog": 0, "no_reviews": 0, "no_price": 0, "error": 0, "dupe_name": 0,
               "implausible_price": 0}
    seen_signature = set()

    for cand in candidates:
        if len(items) >= args.limit:
            break
        item_id = f"enuri-{cand['model']}"
        if item_id in resume:
            resumed = dict(resume[item_id])
            resumed["category"] = category_code(resumed.get("categoryName", ""))
            items.append(resumed)
            continue
        url = CATALOG_URL.format(model=cand["model"])
        try:
            cat = fetch_catalog(cand["model"])
        except Exception as e:  # noqa: BLE001
            skipped["error"] += 1
            log(f"  ! 상세 실패 {cand['model']}: {e}")
            time.sleep(args.delay)
            continue
        if not cat or not cat["name"]:
            skipped["no_catalog"] += 1
            time.sleep(args.delay)
            continue
        if not cat["price"] or cat["price"] <= 0:
            skipped["no_price"] += 1
            time.sleep(args.delay)
            continue
        # 원본 판매처가 낱개·사은품 단위로 올려 최저가가 비상식적으로 낮은 경우는 뺀다.
        if (cand["listPrice"] or cat["price"]) < 500:
            skipped["implausible_price"] += 1
            time.sleep(args.delay)
            continue
        if (cat["reviewCount"] or 0) < args.min_reviews or not cat["reviews"]:
            skipped["no_reviews"] += 1
            time.sleep(args.delay)
            continue
        sig = (cat["name"], cat["price"])
        if sig in seen_signature:
            skipped["dupe_name"] += 1
            time.sleep(args.delay)
            continue
        seen_signature.add(sig)

        item_id = f"enuri-{cand['model']}"
        item = build_item(cand, cat, date, now_iso, not args.no_media, prev_by_id.get(item_id),
                          args.refresh_media)
        items.append(item)
        # 중간 저장 — 실행이 중간에 끝나도 다음 실행이 이어받는다.
        if not args.dry_run and len(items) % 20 == 0:
            DATA.mkdir(parents=True, exist_ok=True)
            PARTIAL.write_text(json.dumps({
                "ok": True, "date": date, "generatedAt": now_iso, "snapshot": meta["snapshot"],
                "partial": True, "count": len(items), "items": items,
            }, ensure_ascii=False, separators=(",", ":")), "utf-8")
        if len(items) % 10 == 0:
            log(f"  … {len(items)}개 ({item['shopName']} {item['title'][:24]})")
        time.sleep(args.delay)

    if not items:
        log("수집된 상품이 없습니다 — 기존 파일을 그대로 둡니다.")
        return 2

    series = update_series(old_series, items, date)
    stats = summarize(items, series)

    cats: dict[str, dict] = {}
    shops: dict[str, dict] = {}
    for it in items:
        c = cats.setdefault(it["category"], {"code": it["category"], "name": it["categoryName"], "count": 0})
        c["count"] += 1
        s = shops.setdefault(it["shop"], {"code": it["shop"], "name": it["shopName"], "count": 0})
        s["count"] += 1

    payload = {
        "ok": True,
        "date": date,
        "generatedAt": now_iso,
        "snapshot": meta["snapshot"],
        "source": {
            "name": "에누리 쇼핑베스트",
            "url": "https://m.enuri.com/m/m_best.jsp",
            "detail": "마켓별 인기 상품 순위 · 에누리 카탈로그(최저가·평점·후기·스펙)",
            "note": "가격은 판매처 최저가입니다. 정가·할인율은 원본에 없어 비웁니다.",
        },
        "count": len(items),
        "requested": args.limit,
        "candidates": len(candidates),
        "marketsTabs": meta["tabs"],
        "skipped": skipped,
        "categories": sorted(cats.values(), key=lambda x: -x["count"]),
        "shops": sorted(shops.values(), key=lambda x: -x["count"]),
        "stats": stats,
        "items": items,
    }
    series_payload = {
        "ok": True,
        "generatedAt": now_iso,
        "days": SERIES_DAYS,
        "items": len(series),
        "series": {k: {"name": v.get("name", ""), "points": v.get("points", [])} for k, v in series.items()},
    }

    if args.dry_run:
        log(f"[dry-run] 상품 {len(items)}개, 시계열 {len(series)}개 — 파일 쓰지 않음")
    else:
        DATA.mkdir(parents=True, exist_ok=True)
        TRENDING.write_text(json.dumps(payload, ensure_ascii=False, separators=(",", ":")), "utf-8")
        SERIES.write_text(json.dumps(series_payload, ensure_ascii=False, separators=(",", ":")), "utf-8")
        log(f"  저장: {TRENDING.relative_to(ROOT)} ({TRENDING.stat().st_size/1024:.0f}KB) · "
            f"{SERIES.relative_to(ROOT)} ({SERIES.stat().st_size/1024:.0f}KB)")
        if PARTIAL.exists():
            PARTIAL.unlink()
        # 품목군 랭킹(공개 카탈로그 + 오늘 인기 상품)을 같은 실행에서 다시 만든다.
        try:
            gsum = build_group_rankings(snapshot=meta["snapshot"])
            log(f"  품목군 랭킹: {gsum['items']}개 상품 · {gsum['groups']}개 품목군 · "
                f"확인 필요 {gsum['unclassified']} · {gsum['bytes']/1024:.0f}KB")
            summary_groups = {k: gsum[k] for k in ("groups", "items", "unclassified")}
        except Exception as e:  # noqa: BLE001 - 인기 상품 수집은 살리고 실패를 드러낸다
            log(f"  ! 품목군 랭킹 생성 실패: {e}")
            summary_groups = {"error": str(e)}

    media_n = sum(1 for it in items if it["image"])
    summary = {
        "ok": True,
        "date": date,
        "count": len(items),
        "withImage": media_n,
        "withReviews": sum(1 for it in items if it["reviews"]),
        "categories": {c["name"]: c["count"] for c in payload["categories"]},
        "shops": {s["name"]: s["count"] for s in payload["shops"]},
        "skipped": skipped,
        "series": len(series),
        "groups": summary_groups if not args.dry_run else None,
        "seconds": round(time.time() - started, 1),
    }
    log(f"[trending] {len(items)}개 완료 · 사진 {media_n} · 시계열 {len(series)} · "
        f"{summary['seconds']}s · 건너뜀 {skipped}")

    if args.commit and not args.dry_run:
        rc, out = git(["add", "data/trending.json", "data/trending_series.json", "data/groups.json",
                       "assets/trending-media"])
        rc2, out2 = git(["commit", "-m", f"chore(trending): 인기 상품 {len(items)}개 수집 ({date})"])
        if rc2 not in (0,) and "nothing to commit" not in out2:
            log(f"  ! commit 실패: {out2}")
        if args.push:
            rc3, out3 = git(["push", "origin", "HEAD:main"])
            log(f"  push: {'ok' if rc3 == 0 else out3}")

    if args.json:
        print(json.dumps(summary, ensure_ascii=False))
    return 0


if __name__ == "__main__":
    sys.exit(main())
