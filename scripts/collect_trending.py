#!/usr/bin/env python3
"""렛츠카트 인기 상품 대량 수집기 (에누리 마켓 랭킹 + 카테고리 인기순 → 정적 JSON).

무엇을 모으나
  · 에누리 '쇼핑베스트'(https://m.enuri.com/m/m_best.jsp) — 마켓별 판매 인기 순위를 JSON 으로 준다.
      GET /m/ajax/main/getBestGoods_v4.jsp?spm_cd=<마켓코드>
      (0=HOT, 536=G마켓, 4027=옥션, 5910=11번가, 75=GS SHOP, 49=롯데ON, 57=현대Hmall,
       6193=동원mall, 7908=이랜드몰, 34612=LG전자 …)
  · 에누리 가격비교 카테고리 '인기순'(https://price.enuri.com/list?category=<코드>) — 서버가 렌더한
      JSON-LD ItemList(Product 40개)에 판매 인기 순위(position)와 최저가·판매처 수·평점·리뷰수가 있다.
      카테고리 코드는 에누리 sitemap(https://www.enuri.com/sitemap_lp.xml)의 중분류 172개 중
      대분류가 고루 섞이도록 58개를 골라 두었다(CATEGORY_CODES). 매일 그중 일부를 돌아가며 본다.
  · 각 상품의 model_no/sku 가 에누리 카탈로그 번호다. https://mobile.enuri.com/catalog/<번호> 의
      JSON-LD(Product) 에서 실제 값만 뽑는다 — 최고가·판매처 수, 평점, 리뷰수, 실제 구매후기,
      스펙 요약(description), 브랜드, 분류(breadcrumb), 이미지.
  · 다나와(prod.danawa.com)는 이 네트워크에서 Access Denied 로 막혀 프로빙에서 제외했다.
  · 지어낸 값은 쓰지 않는다. 없는 값(정가·할인율 등)은 null 로 두고 화면에서도 숨긴다.

누적 보존 (카탈로그는 줄지 않는다)
  · 오늘 순위에서 빠진 상품도 data/trending.json 에 lastSeen 을 남겨 그대로 둔다.
  · 매일 마켓 랭킹 + 카테고리 일부를 돌며 가격·순위·평점을 갱신하고, 새 상품을 --new-limit 만큼 더한다.
  · 가격추이(data/trending_series.json)·사진(assets/trending-media/)·품목군(data/groups.json)은
    누적된 모든 상품에 대해 유지된다.

어디에 쓰나 (D1 쓰기 0행 — docs/d1-write-budget.md §4 정적 분리)
  · data/trending.json          누적 상품 목록(가벼운 요약 — 가격·순위·분류·사진·링크·품목군)
  · data/trending_details.json  상품별 후기·스펙(목록이 무거워지지 않게 상세 창에서만 읽는다)
  · data/trending_series.json   상품별 일별 최저가 [["YYYY-MM-DD", 가격], …] 180일 보관
  · data/groups.json            인기 상품 + 내 구매 카탈로그를 품목군으로 묶은 랭킹
  · assets/trending-media/<id>.webp   사진 400px WebP(q75) — 링크 깨짐 방지용 자체 보관

예절
  · robots.txt: `Allow: /`, `Disallow: /api/*`, `Crawl-delay: 1` → /api/ 경로는 쓰지 않고 요청 간 1초 이상 쉰다.
  · 하루 1회만 실행한다(마켓 10회 + 카테고리 N회 + 새 상품 상세 N회).

사용
  python3 scripts/collect_trending.py                    # 오늘 날짜로 증분 수집
  python3 scripts/collect_trending.py --fresh-categories 58 --new-limit 700   # 첫 대량 수집
  python3 scripts/collect_trending.py --limit 3000 --new-limit 120            # 매일 증분(상한까지)
  python3 scripts/collect_trending.py --limit 2500 --new-limit 200            # 상한을 더 키울 때
  python3 scripts/collect_trending.py --verify            # 저장된 정적 데이터 자체 검사
  python3 scripts/collect_trending.py --dry-run           # 파일 쓰기 없이 요약만

  자동화(매일):  python3 scripts/collect_trending.py --commit --push
                 (수집 → 정적 JSON 갱신 → git commit/push. D1 은 건드리지 않는다.)
"""
from __future__ import annotations

import argparse
import datetime as dt
import gzip
import io
import json
import os
import re
import subprocess
import sys
import time
import urllib.error
import urllib.request
from pathlib import Path

ROOT = Path(__file__).resolve().parents[1]
DATA = ROOT / "data"
MEDIA = ROOT / "assets" / "trending-media"
TRENDING = DATA / "trending.json"
DETAILS = DATA / "trending_details.json"
SERIES = DATA / "trending_series.json"
GROUPS = DATA / "groups.json"
PARTIAL = DATA / "trending.partial.json"

sys.path.insert(0, str(Path(__file__).resolve().parent / "lib"))
from groups_build import build as build_group_rankings  # noqa: E402  (scripts/lib/groups_build.py)

BEST_URL = "https://m.enuri.com/m/ajax/main/getBestGoods_v4.jsp?spm_cd={code}"
CATALOG_URL = "https://mobile.enuri.com/catalog/{model}"
BEST_PAGE = "https://m.enuri.com/m/m_best.jsp"
PRICE_LIST_URL = "https://price.enuri.com/list?category={code}"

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

# 에누리 중분류(4자리) 172개 중 대분류가 고루 섞이도록 3칸씩 골라 둔 58개.
# (sitemap_lp.xml 기준 · 2026-12-07) 매일 이 목록을 돌아가며 일부만 본다.
CATEGORY_CODES = [
    "0201", "0502", "0801", "1201", "1605", "2211", "0305", "0602", "0904", "1435",
    "1803", "0211", "0507", "0806", "1203", "1614", "2403", "0405", "0705", "1015",
    "1504", "2109", "0359", "0606", "0908", "1452", "1828", "0237", "0513", "0810",
    "1208", "1634", "0241", "0514", "0814", "1455", "2122", "0423", "0710", "1242",
    "1642", "0246", "0711", "1245", "1644", "0611", "0930", "1647", "0713", "1516",
    "0715", "1657", "0949", "0718", "0719", "0720", "1663", "1699",
]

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


# ------------------------------------------------------------------ 원천별 상태
# 에누리 price./mobile. 호스트는 클라우드(GitHub 러너) IP 에 403 을 준다(2026-12-22 실측,
# 2026-12-29~30 러너 로그). 원천마다 성공·실패·HTTP 상태를 기록해 data/trending_collect_status.json
# 에 남기고, 403 처럼 다시 해도 같은 응답이면 재시도하지 않고 연속 403 이면 그 원천을 이번 실행에서 멈춘다.
KST = dt.timezone(dt.timedelta(hours=9))
STATUS = DATA / "trending_collect_status.json"
BLOCK_STATUSES = {401, 403, 429}
BREAKER_LIMIT = 3  # 같은 원천에서 연속 차단 응답이 이만큼이면 남은 요청을 건너뛴다


def now_kst() -> str:
    return dt.datetime.now(KST).isoformat(timespec="seconds")


def to_kst(iso: str | None) -> str | None:
    """ISO 시각을 KST(+09:00) 표기로 바꾼다. 해석할 수 없으면 그대로 둔다."""
    if not iso:
        return iso
    try:
        d = dt.datetime.fromisoformat(str(iso).replace("Z", "+00:00"))
    except ValueError:
        return iso
    if d.tzinfo is None:
        d = d.replace(tzinfo=KST)
    return d.astimezone(KST).isoformat(timespec="seconds")


def _new_source() -> dict:
    return {"attempted": 0, "ok": 0, "failed": 0, "skipped": 0, "httpStatus": None,
            "lastError": None, "consecutiveBlocked": 0, "open": False}


SOURCES: dict[str, dict] = {}


def reset_sources() -> None:
    SOURCES.clear()
    for name in ("market", "category", "catalog", "priceRefresh"):
        SOURCES[name] = _new_source()


reset_sources()


def http_status_of(err: BaseException | None) -> int | None:
    """예외(또는 그 원인 문자열)에서 HTTP 상태 코드를 꺼낸다."""
    seen = 0
    while err is not None and seen < 4:
        if isinstance(err, urllib.error.HTTPError):
            return err.code
        err = err.__cause__
        seen += 1
    return None


def status_from_text(msg: str) -> int | None:
    m = re.search(r"HTTP Error (\d{3})", msg or "")
    return int(m.group(1)) if m else None


def source_blocked(name: str) -> bool:
    return bool(SOURCES.get(name, {}).get("open"))


def note_source(name: str, ok: bool, err: BaseException | None = None, status: int | None = None) -> None:
    st = SOURCES.setdefault(name, _new_source())
    st["attempted"] += 1
    if ok:
        st["ok"] += 1
        st["consecutiveBlocked"] = 0
        if st["httpStatus"] is None or st["failed"] == 0:
            st["httpStatus"] = status or 200
        return
    st["failed"] += 1
    code = status if status is not None else http_status_of(err)
    if code is None and err is not None:
        code = status_from_text(str(err))
    st["httpStatus"] = code if code is not None else st["httpStatus"]
    st["lastError"] = (str(err) if err is not None else f"HTTP {code}")[:300]
    if code in BLOCK_STATUSES:
        st["consecutiveBlocked"] += 1
        if st["consecutiveBlocked"] >= BREAKER_LIMIT and not st["open"]:
            st["open"] = True
            log(f"  ! {name}: HTTP {code} 가 {BREAKER_LIMIT}회 연속 — 이번 실행에서 이 원천의 남은 요청을 건너뜁니다")
    else:
        st["consecutiveBlocked"] = 0


def note_skip(name: str) -> None:
    SOURCES.setdefault(name, _new_source())["skipped"] += 1


def log(msg: str) -> None:
    print(msg, flush=True)


def http_get(url: str, timeout: int = 30, accept_json: bool = False) -> tuple[bytes, str]:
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
        except urllib.error.HTTPError as e:
            last = e
            if e.code in BLOCK_STATUSES or e.code == 404:
                break  # 차단·없음 응답은 곧바로 다시 불러도 같다
            time.sleep(1.5 * (i + 1))
        except Exception as e:  # noqa: BLE001 - 재시도 후 마지막 오류를 올린다
            last = e
            time.sleep(1.5 * (i + 1))
    raise FetchError(f"{url} → {last}") from last


def get_html(url: str, attempts: int = 3, referer: str | None = None) -> str:
    last = None
    for i in range(attempts):
        try:
            headers = {}
            if referer:
                headers = {"Referer": referer}
            req = urllib.request.Request(url, headers={**HEADERS, **headers})
            with urllib.request.urlopen(req, timeout=30) as r:
                body = r.read()
                if r.headers.get("Content-Encoding") == "gzip":
                    body = gzip.decompress(body)
                return body.decode("utf-8", "ignore")
        except urllib.error.HTTPError as e:
            if e.code == 404:
                raise
            last = e
            if e.code in BLOCK_STATUSES:
                break  # 차단 응답은 곧바로 다시 불러도 같다
            time.sleep(1.5 * (i + 1))
        except Exception as e:  # noqa: BLE001
            last = e
            time.sleep(1.5 * (i + 1))
    raise FetchError(f"{url} → {last}") from last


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


# ------------------------------------------------------------------ 1. 마켓 순위
def fetch_rankings(delay: float) -> tuple[list[dict], dict]:
    """HOT + 마켓별 베스트 목록 → 후보 목록(마켓별 순위 라운드로빈) + 메타."""
    try:
        first = get_json(BEST_URL.format(code=0))
    except FetchError as e:
        note_source("market", False, e)
        raise
    if not first.get("success", True):
        note_source("market", False, FetchError("쇼핑베스트 응답 success=false"))
        raise FetchError("쇼핑베스트 응답 success=false")
    tabs = first.get("tablist") or []
    snapshot = first.get("timeText") or ""
    lists = {"0": first.get("list") or []}
    note_source("market", bool(lists["0"]), None if lists["0"] else FetchError("쇼핑베스트 HOT 목록이 비어 있음"))
    time.sleep(delay)
    for tab in tabs:
        code = str(tab.get("shopCode") or "")
        if not code or code == "0":
            continue
        if source_blocked("market"):
            note_skip("market")
            continue
        try:
            data = get_json(BEST_URL.format(code=code))
        except FetchError as e:
            note_source("market", False, e)
            log(f"  ! 마켓 {tab.get('shopName')} 순위 실패: {e}")
            time.sleep(delay)
            continue
        if data.get("success") and data.get("list"):
            lists[code] = data["list"]
            note_source("market", True)
        else:
            note_source("market", False, FetchError("마켓 목록이 비어 있음"))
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
            "source": "best",
            "shopCode": code,
            "shopName": item.get("shop_nm") or shop_names.get(code) or "",
            "rank": rank,
            "hotPos": hot_pos.get(model),
            "cateRank": None,
            "cateName": "",
            "cateCode": "",
            "listPrice": int_or_none(item.get("gd_prc")),
            "listName": (item.get("gd_nm") or "").strip(),
            "listImage": item.get("imgurl") or "",
            "sellerUrl": item.get("pc_gd_url") or "",
            "brandList": (item.get("brand") or "").strip(),
            "listRating": None,
            "listReviews": None,
            "listOfferCount": None,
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


# ------------------------------------------------------------------ 2. 카테고리 인기순
FLIGHT_RE = re.compile(r'self\.__next_f\.push\(\[1,("(?:[^"\\]|\\.)*")\]\)')


def flight_text(html: str) -> str:
    """Next.js 가 내려보내는 flight 데이터(서버 렌더 JSON)를 이어 붙인다."""
    out = []
    for m in FLIGHT_RE.finditer(html):
        try:
            out.append(json.loads(m.group(1)))
        except json.JSONDecodeError:
            continue
    return "".join(out)


def parse_price_list(html: str, code: str) -> dict | None:
    """price.enuri.com 카테고리 페이지 → {name, path, items:[...]} (JSON-LD ItemList)."""
    text = flight_text(html)
    if not text:
        return None
    m = re.search(r'"categoryFullPath"\s*:\s*"([^"]+)"', text)
    path = m.group(1) if m else ""
    rows = [r for r in text.split("\n") if '"itemListElement"' in r]
    if not rows:
        return None
    row = rows[0]
    start = row.find("{")
    if start < 0:
        return None
    try:
        obj, _ = json.JSONDecoder().raw_decode(row[start:])
    except json.JSONDecodeError:
        return None
    lis = obj.get("itemListElement") or []
    items = []
    for li in lis:
        p = li.get("item") or {}
        off = p.get("offers") or {}
        ar = p.get("aggregateRating") or {}
        model = str(p.get("sku") or "").strip()
        price = int_or_none(off.get("lowPrice"))
        name = str(p.get("name") or "").strip()
        if not model or not name or not price:
            continue
        items.append({
            "model": model,
            "position": int_or_none(li.get("position")) or (len(items) + 1),
            "name": name,
            "price": price,
            "priceMax": int_or_none(off.get("highPrice")),
            "offerCount": int_or_none(off.get("offerCount")),
            "rating": float_or_none(ar.get("ratingValue")),
            "reviews": int_or_none(ar.get("reviewCount")),
            "image": str(p.get("image") or ""),
            "brand": str((p.get("brand") or {}).get("name") or "").strip(),
            "inStock": "InStock" in str(off.get("availability") or ""),
        })
    parts = [x.strip() for x in path.split(">")] if path else []
    return {
        "code": code,
        "name": str(obj.get("name") or (parts[-1] if parts else "")).strip(),
        "path": path,
        "top": parts[0] if parts else "",
        "sub": parts[1] if len(parts) > 1 else "",
        "items": items,
    }


def fetch_categories(codes: list[str], delay: float) -> tuple[list[list[dict]], list[dict]]:
    """카테고리별 인기 상품 → (카테고리별 후보 목록, 메타)."""
    groups: list[list[dict]] = []
    meta: list[dict] = []
    for code in codes:
        if source_blocked("category"):
            note_skip("category")
            continue
        url = PRICE_LIST_URL.format(code=code)
        try:
            html = get_html(url, referer="https://price.enuri.com/")
        except Exception as e:  # noqa: BLE001
            note_source("category", False, e)
            log(f"  ! 카테고리 {code} 실패: {e}")
            time.sleep(delay)
            continue
        parsed = parse_price_list(html, code)
        note_source("category", bool(parsed and parsed["items"]),
                    None if parsed and parsed["items"] else FetchError("상품 목록(JSON-LD ItemList)을 찾지 못함"))
        time.sleep(delay)
        if not parsed or not parsed["items"]:
            log(f"  ! 카테고리 {code}: 상품 목록을 찾지 못했습니다")
            continue
        cands = []
        for it in parsed["items"]:
            cands.append({
                "model": it["model"],
                "source": "cate",
                "shopCode": "",
                "shopName": "에누리",
                "rank": None,
                "hotPos": None,
                "cateRank": it["position"],
                "cateName": parsed["name"],
                "cateCode": code,
                "listPrice": it["price"],
                "listName": it["name"],
                "listImage": it["image"],
                "sellerUrl": "",
                "brandList": it["brand"],
                "listRating": it["rating"],
                "listReviews": it["reviews"],
                "listOfferCount": it["offerCount"],
                "priceMax": it["priceMax"],
                "inStock": it["inStock"],
                "topPath": parsed["top"],
                "subPath": parsed["sub"],
            })
        groups.append(cands)
        meta.append({"code": code, "name": parsed["name"], "path": parsed["path"],
                     "items": len(cands)})
        log(f"  · 카테고리 {code} {parsed['name']}: {len(cands)}개")
    return groups, meta


def interleave(groups: list[list[dict]]) -> list[dict]:
    """카테고리 1위끼리 → 2위끼리 … 로 섞어 모든 카테고리가 고루 앞에 오게 한다."""
    out: list[dict] = []
    if not groups:
        return out
    depth = max(len(g) for g in groups)
    for i in range(depth):
        for g in groups:
            if i < len(g):
                out.append(g[i])
    return out


# ------------------------------------------------------------------ 3. 상품 상세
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
    if "application/ld+json" not in html:
        raise FetchError(f"{url} → 상품 데이터(JSON-LD)가 없는 응답")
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
        # 한 글자짜리 후기("굿", "좋")는 목록에서 의미가 없어 버린다 — tests/trending.js 의 본문 2자 규칙과 맞춘다.
        if len(body) < 2:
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
    # 카탈로그 첫 이미지가 안내용 빈 그림(수백 바이트)인 경우가 있어 페이지의 다른 상품 이미지도 후보로 둔다.
    alts = []
    for u in re.findall(r'https://img\.danuri\.io/catalog-image/[^"\'\\ ]+', html):
        if u not in images and u not in alts:
            alts.append(u)
        if len(alts) >= 4:
            break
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
        "imageAlts": alts,
        "catalogUrl": url,
    }


# ------------------------------------------------------------------ 4. 사진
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


def ensure_media(item_id: str, url, prev: dict | None, force: bool) -> bool:
    """사진 파일 확보. 이미 같은 원본으로 저장했으면 재사용. 성공 여부 반환.

    url 은 문자열 또는 후보 목록이다 — 앞의 이미지가 비어 있거나 깨졌으면 다음 후보를 쓴다.
    """
    dest = media_path(item_id)
    urls = [url] if isinstance(url, str) else [u for u in (url or []) if u]
    if not urls:
        return dest.exists()
    if not force and prev and prev.get("imageRemote") == urls[0] and dest.exists():
        return True
    last = None
    for u in urls[:4]:
        for i in range(2):
            try:
                raw, _ = http_get(u)
                if len(raw) < 800:
                    raise FetchError("이미지 응답이 너무 작다")
                save_webp(raw, dest)
                return True
            except Exception as e:  # noqa: BLE001
                last = e
                time.sleep(1.0)
    log(f"  ! 사진 실패 {item_id}: {last}")
    return dest.exists()


# ------------------------------------------------------------------ 5. 시계열
def load_json(path: Path, default: dict) -> dict:
    try:
        return json.loads(path.read_text("utf-8"))
    except (OSError, json.JSONDecodeError):
        return default


def _serialize_like_existing(path: Path, data) -> str:
    """기존 파일의 JSON 형식(들여쓰기·구분자·끝 줄바꿈)을 그대로 따른다.

    main 기준: trending_details.json 은 indent=2, 나머지 트렌딩 파일은 한 줄 compact,
    모두 끝에 줄바꿈이 있다. 파일이 없으면 compact + 끝 줄바꿈.
    """
    indent = None
    trailing_nl = True
    try:
        old = path.read_text("utf-8")
    except (OSError, UnicodeDecodeError):
        old = None
    if old is not None:
        trailing_nl = old.endswith("\n")
        m = re.match(r"[\[\{]\r?\n([ \t]+)", old)
        if m:
            indent = m.group(1)
    if indent is not None:
        raw = json.dumps(data, ensure_ascii=False, indent=indent)
    else:
        raw = json.dumps(data, ensure_ascii=False, separators=(",", ":"))
    return raw + ("\n" if trailing_nl else "")


def dump_json(path: Path, data) -> int:
    """임시 파일에 쓰고 바꿔치기 — 중간에 끊겨도 반쪽짜리 JSON 이 남지 않는다.
    기존 파일의 형식(들여쓰기·끝 줄바꿈)은 유지한다."""
    path.parent.mkdir(parents=True, exist_ok=True)
    raw = _serialize_like_existing(path, data)
    tmp = path.with_suffix(path.suffix + ".tmp")
    tmp.write_text(raw, "utf-8")
    os.replace(tmp, path)
    return len(raw.encode("utf-8"))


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


def pick_price_refresh(items: list[dict], series: dict, date: str, n: int, skip: set[str]) -> list[dict]:
    """오늘 순위에 안 나온 상품 중 가격 기록이 가장 오래됐거나 적은 순으로 n개를 고른다.

    예전에는 가격 점이 '그날 에누리 순위 목록에 나온 상품'에만 찍혀서, 순위에 드나드는 상품은
    2주에 점 두 개뿐인 일이 흔했다. 순위와 상관없이 카탈로그 페이지에서 가격을 직접 읽어 매일 점을 찍는다.
    """
    cands = []
    for it in items:
        iid = it.get("id") or ""
        if not iid.startswith("enuri-") or iid in skip:
            continue
        pts = (series.get(iid) or {}).get("points") or []
        last = pts[-1][0] if pts else ""
        if last == date:
            continue
        cands.append((last, len(pts), iid, it))
    cands.sort(key=lambda c: (c[0], c[1], c[2]))
    return [c[3] for c in cands[:max(0, n)]]


def trend_stats(points: list) -> dict:
    prices = [p[1] for p in points if p[1]]
    if not prices:
        return {"min": None, "max": None, "last": None, "first": None}
    return {"min": min(prices), "max": max(prices), "first": prices[0], "last": prices[-1]}


# ------------------------------------------------------------------ 6. 조립·갱신
def new_item(cand: dict, cat: dict, date: str, now_iso: str, with_media: bool,
             prev_item: dict | None, force_media: bool) -> tuple[dict, dict]:
    """새 상품 하나 → (목록용 요약, 상세용 후기·스펙)."""
    item_id = f"enuri-{cand['model']}"
    top = cat["topCategory"] or cand.get("topPath") or ""
    code = category_code(top)
    media_urls = [cat["imageRemote"]] + (cat.get("imageAlts") or []) + [cand.get("listImage") or ""]
    media_urls = [u for i, u in enumerate(media_urls) if u and u not in media_urls[:i]]
    has_media = ensure_media(item_id, media_urls, prev_item, force_media) \
        if with_media else media_path(item_id).exists()

    # 가격: 마켓 목록에 실린 그 판매처의 판매가를 정본으로 삼는다(하루 사이 같은 조건으로 비교 가능).
    # 카테고리 목록은 카탈로그 최저가 자체이므로 그 값을 쓴다.
    price = cand["listPrice"] or cat["price"]
    lowest = cat["price"]
    if cand["source"] == "cate":
        lowest = price
    # 카탈로그 최저가는 판매처가 낱개·사은품 단위로 잘못 올린 값이 섞인다 — 판매가의 40% 밑이면 비운다.
    if lowest and price and lowest < price * 0.4:
        lowest = None
    price_max = cat["priceMax"] or cand.get("priceMax")
    if price_max and price and (price_max > price * 20 or price_max < price):
        price_max = None
    rating = cat["rating"] if cat["rating"] is not None else cand.get("listRating")
    reviews_n = cat["reviewCount"] if cat["reviewCount"] is not None else cand.get("listReviews")

    item = {
        "id": item_id,
        "platform": "enuri",
        "source": cand["source"],
        "shop": cand["shopCode"],
        "shopName": cand["shopName"] or "에누리",
        "rank": cand["rank"],
        "hot": cand["hotPos"],
        "cateRank": cand["cateRank"],
        "cateName": cand["cateName"],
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
        "rating": rating,
        "reviewCount": reviews_n,
        "offerCount": cat["offerCount"] or cand.get("listOfferCount"),
        "inStock": cat["inStock"],
        "image": f"assets/trending-media/{item_id}.webp" if has_media else "",
        "imageRemote": cat["imageRemote"] or cand["listImage"],
        "url": cand["sellerUrl"] or cat["catalogUrl"],
        "catalogUrl": cat["catalogUrl"],
        "firstSeen": date,
        "lastSeen": date,
        "collectedAt": now_iso,
        "date": date,
    }
    detail = {"reviews": cat["reviews"], "specs": cat["specs"], "specText": cat["specText"]}
    return item, detail


def refresh_item(it: dict, cand: dict, date: str, now_iso: str) -> None:
    """이미 아는 상품을 오늘 목록 값으로 갱신한다(상세는 다시 받지 않는다)."""
    if cand["source"] == "best":
        if cand["listPrice"] and cand["listPrice"] >= 500:
            it["price"] = cand["listPrice"]
        it["rank"] = cand["rank"]
        it["hot"] = cand["hotPos"]
        it["cateRank"] = None
        it["cateName"] = ""
        it["shop"] = cand["shopCode"]
        it["shopName"] = cand["shopName"] or it.get("shopName") or ""
        if cand["sellerUrl"]:
            it["url"] = cand["sellerUrl"]
    else:
        if cand["listPrice"] and cand["listPrice"] >= 500:
            it["price"] = cand["listPrice"]
            it["lowestPrice"] = cand["listPrice"]
        it["rank"] = None
        it["hot"] = None
        it["cateRank"] = cand["cateRank"]
        it["cateName"] = cand["cateName"]
        it["shop"] = ""
        it["shopName"] = "에누리"
        if cand.get("listOfferCount"):
            it["offerCount"] = cand["listOfferCount"]
        if cand.get("listRating") is not None:
            it["rating"] = cand["listRating"]
        if cand.get("listReviews") is not None:
            it["reviewCount"] = cand["listReviews"]
    it["source"] = cand["source"]
    it["lastSeen"] = date
    it["collectedAt"] = now_iso
    it["date"] = date


def public_item(it: dict) -> dict:
    """저장 전 정리 — 후기·스펙은 상세 파일로 분리돼 있다."""
    return {k: v for k, v in it.items() if k not in ("reviews", "specs", "specText")}


def migrate_details(items: list[dict], details: dict) -> int:
    """예전 형식(목록 안에 후기·스펙)을 상세 파일로 옮긴다."""
    moved = 0
    for it in items:
        iid = it.get("id")
        if not iid or iid in details:
            continue
        if "reviews" in it or "specs" in it:
            details[iid] = {"reviews": it.get("reviews") or [],
                            "specs": it.get("specs") or [],
                            "specText": it.get("specText") or ""}
            moved += 1
    return moved


# 누적 보관 상한 기본값(2026-12-10: 1,200 → 2,000). 상한을 올려도 한 번에 늘어나는 것은
# --new-limit(기본 120)까지만이라, 파일·사진 용량과 수집 시간이 하루씩 증분으로 커진다.
DEFAULT_LIMIT = 3000


def verify() -> int:
    """저장된 정적 데이터가 화면·계약을 만족하는지 다시 본다(Node 없이 돌 수 있게)."""
    data = load_json(TRENDING, {})
    series = load_json(SERIES, {"series": {}})
    details = (load_json(DETAILS, {}) or {}).get("items") or {}
    items = data.get("items") or []
    errs = []
    if not data.get("ok"):
        errs.append("trending.json ok!=true")
    if len(items) < 500:
        errs.append(f"상품 {len(items)}개 < 500")
    if data.get("count") != len(items):
        errs.append("count 불일치")
    if sum(c.get("count", 0) for c in data.get("categories") or []) != len(items):
        errs.append("분류 합계 불일치")
    no_review = [i for i in items if not (details.get(i["id"]) or {}).get("reviews")]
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
    if data.get("todayCount") != sum(1 for i in items if i.get("lastSeen") == today):
        errs.append("todayCount 불일치")
    miss_series = [i for i in items if not ((series.get("series") or {}).get(i["id"], {}).get("points"))]
    if miss_series:
        errs.append(f"시계열 없는 상품 {len(miss_series)}")
    else:
        mism = [i for i in items
                if i.get("lastSeen") == today and
                ([p for p in series["series"][i["id"]]["points"] if p[0] == today] or [[None, None]])[0][1] != i["price"]]
        if mism:
            errs.append(f"오늘 가격 불일치 {len(mism)}")
        # 순위 밖 상품은 가격 직접 갱신(#48)으로 오늘 점이 찍힌다 — 그 점은 현재 가격과 같아야 한다
        # (tests/trending.js 와 같은 규칙, #60).
        stale_today = [i for i in items if i.get("lastSeen") != today and
                       any(p[0] == today and p[1] != i["price"]
                           for p in series["series"][i["id"]]["points"])]
        if stale_today:
            errs.append(f"오늘 관측 안 했는데 오늘 점이 있는 상품 {len(stale_today)}")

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

    print(f"[verify] {data.get('date')} · 상품 {len(items)} (오늘 {data.get('todayCount')}) · "
          f"후기 {len(items) - len(no_review)} · 사진 {len(items) - len(no_image)} · "
          f"시계열 {len(series.get('series') or {})} · 사진 파일 {len(media)}개 {total_kb}KB")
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
    dump_json(TRENDING, data)
    log("분류 재계산: " + ", ".join(f"{c['name']}({c['code']}) {c['count']}" for c in data["categories"]))
    return 0


def git(args: list[str]) -> tuple[int, str]:
    p = subprocess.run(["git", "-C", str(ROOT)] + args, capture_output=True, text=True)
    return p.returncode, (p.stdout + p.stderr).strip()


def categories_for(date: str, count: int) -> list[str]:
    """날짜에 따라 카테고리 목록을 돌려가며 count 개를 고른다."""
    n = len(CATEGORY_CODES)
    if count <= 0:
        return []
    if count >= n:
        return list(CATEGORY_CODES)
    off = (dt.date.fromisoformat(date).toordinal() * count) % n
    return [CATEGORY_CODES[(off + i) % n] for i in range(count)]


def write_partial(date: str, now_iso: str, snapshot: str, items: list[dict], details: dict,
                  candidates: list[dict] | None = None, meta: dict | None = None,
                  cate_meta: list[dict] | None = None) -> None:
    if not items:
        return
    dump_json(PARTIAL, {
        "ok": True, "date": date, "generatedAt": now_iso, "snapshot": snapshot,
        "partial": True, "count": len(items),
        "items": [public_item(i) for i in items],
        "candidates": candidates or [],
        "meta": meta or {},
        "categoriesFetched": cate_meta or [],
    })
    dump_json(DETAILS, {"ok": True, "generatedAt": now_iso, "items": details})


def snapshot_files(paths: list[Path]) -> dict:
    """직전 정상 파일을 메모리에 떠 둔다 — 수집이 실패하면 그대로 되돌린다."""
    return {p: (p.read_bytes() if p.exists() else None) for p in paths}


def restore_files(snap: dict) -> list[str]:
    restored = []
    for p, raw in snap.items():
        if raw is None:
            if p.exists():
                p.unlink()
                restored.append(p.name)
        elif not p.exists() or p.read_bytes() != raw:
            p.write_bytes(raw)
            restored.append(p.name)
    return restored


def source_state(name: str) -> str:
    st = SOURCES.get(name) or _new_source()
    if st["attempted"] == 0 and st["skipped"] == 0:
        return "not_run"
    if st["ok"] == 0 and (st["failed"] or st["skipped"]):
        return "failed"
    if st["failed"] or st["skipped"]:
        return "partial"
    return "ok"


# 상태 파일에 쓰는 원천 이름(공개 허용 키).
PUBLIC_SOURCE_NAMES = {"market": "market", "category": "category", "catalog": "catalog", "priceRefresh": "prices"}


def write_status(date: str, outcome: str, kept_previous: bool, saved_partial: bool,
                 message: str, extra: dict | None = None, dry_run: bool = False) -> dict:
    """수집 상태를 data/trending_collect_status.json 에 남긴다(원천별 성공·HTTP 상태·마지막 성공 시각)."""
    prev = load_json(STATUS, {}) or {}
    prev_sources = prev.get("sources") or {}
    checked = now_kst()
    sources = {}
    for name, st in SOURCES.items():
        state = source_state(name)
        last_ok = to_kst((prev_sources.get(PUBLIC_SOURCE_NAMES[name]) or {}).get("lastSuccess"))
        if state in ("ok", "partial"):
            last_ok = checked
        sources[PUBLIC_SOURCE_NAMES[name]] = {
            "state": state,
            "count": st["attempted"],
            "okCount": st["ok"],
            "fails": st["failed"],
            "skipped": st["skipped"],
            "status": st["httpStatus"],
            "error": st["lastError"],
            "lastSuccess": last_ok,
        }
    last_success = to_kst(prev.get("lastSuccess"))
    if not last_success:
        # 상태 파일이 아직 없으면 직전 수집본의 생성 시각을 마지막 성공으로 본다.
        last_success = to_kst((load_json(TRENDING, {}) or {}).get("generatedAt"))
    if outcome == "ok":
        last_success = checked
    # 공개 파일 검사(allowlist 기본 거부)를 통과하도록 이미 허용된 키 이름만 쓴다.
    status = {
        "ok": outcome == "ok",
        "status": outcome,  # ok | partial | kept_previous
        "kept": kept_previous,
        "fallback": saved_partial,  # 일부 원천만 성공해 그 결과를 저장함
        "date": date,
        "checkedAt": checked,
        "lastSuccess": last_success,
        "note": message,
        "sources": sources,
    }
    if extra:
        status.update(extra)
    if not dry_run:
        dump_json(STATUS, status)
    return status


def warn(msg: str) -> None:
    """GitHub Actions 에서는 경고 주석으로, 터미널에서는 그냥 한 줄로 보인다."""
    prefix = "::warning::" if os.environ.get("GITHUB_ACTIONS") == "true" else ""
    log(f"{prefix}[trending] 경고: {msg}")


def main(argv=None) -> int:
    ap = argparse.ArgumentParser(description="렛츠카트 인기 상품 대량 수집기")
    ap.add_argument("--limit", type=int, default=DEFAULT_LIMIT,
                    help="누적 보관 상품 상한(기본 3000 — 올리면 --new-limit 만큼씩 증분으로 채운다)")
    ap.add_argument("--new-limit", type=int, default=120, help="이번 실행에서 새로 편입할 상품 수(기본 120)")
    ap.add_argument("--categories", type=int, default=0,
                    help="이번 실행에서 볼 카테고리 수(기본 0=날짜별 10곳)")
    ap.add_argument("--min-reviews", type=int, default=1, help="최소 리뷰 수(기본 1)")
    ap.add_argument("--delay", type=float, default=1.0, help="요청 간 최소 간격(초, 기본 1.0)")
    ap.add_argument("--date", default=None, help="기준 날짜(YYYY-MM-DD, 기본 오늘 KST)")
    ap.add_argument("--price-refresh", type=int, default=150,
                    help="순위에 안 나온 상품의 가격을 카탈로그 페이지에서 직접 읽어 오늘 점을 찍을 개수(기본 150, 0=끔)")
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

    reset_sources()
    now = dt.datetime.now().astimezone()
    date = args.date or now.date().isoformat()
    now_iso = now.isoformat(timespec="seconds")
    started = time.time()
    n_cates = args.categories or 10

    log(f"[trending] {date} 수집 시작 (누적 상한 {args.limit}, 새 상품 {args.new_limit}, "
        f"카테고리 {n_cates}곳, delay={args.delay}s)")

    # 직전 정상본 — 원천이 모두 실패하거나 결과가 비정상(빈 목록·급감)이면 이 바이트 그대로 되돌린다.
    guarded = [TRENDING, DETAILS, SERIES, GROUPS, DATA / "totals.json"]
    before = snapshot_files(guarded)
    prev_count = len((load_json(TRENDING, {}) or {}).get("items") or [])

    def keep_previous(reason: str) -> int:
        restored = [] if args.dry_run else restore_files(before)
        if not args.dry_run and PARTIAL.exists() and PARTIAL.stat().st_mtime >= started - 1:
            PARTIAL.unlink()
        write_status(date, "kept_previous", True, False, reason,
                     None, args.dry_run)
        warn(f"{reason} — 직전 정상 데이터({prev_count}개)를 그대로 유지했습니다"
             + (f" (되돌린 파일: {', '.join(restored)})" if restored else ""))
        return 0

    partial = load_json(PARTIAL, {})
    resumed = (not args.fresh and partial.get("date") == date and partial.get("candidates"))
    if resumed:
        # 중간에 끊긴 실행은 후보 목록을 그대로 이어받는다(카테고리 페이지를 다시 받지 않는다).
        candidates = partial.get("candidates") or []
        meta = partial.get("meta") or {"snapshot": partial.get("snapshot") or "", "tabs": []}
        cate_meta = partial.get("categoriesFetched") or []
        log(f"  이어달리기: 남겨 둔 후보 {len(candidates)}개로 계속합니다")
    else:
        market_error = None
        try:
            best_cands, meta = fetch_rankings(args.delay)
        except Exception as e:  # noqa: BLE001 - 마켓 순위가 막혀도 카테고리 원천은 시도한다
            market_error = e
            best_cands, meta = [], {"snapshot": "", "tabs": []}
            log(f"  ! 마켓 순위 실패: {e}")
        log(f"  마켓 후보 {len(best_cands)}개 · 스냅샷 {meta['snapshot']} · 마켓 {len(meta['tabs'])}")

        codes = categories_for(date, n_cates)
        cate_groups, cate_meta = fetch_categories(codes, args.delay)
        cate_cands = interleave(cate_groups)
        log(f"  카테고리 후보 {len(cate_cands)}개 · {len(cate_groups)}곳")
        if len(cate_meta) < 8:
            prev_data = load_json(TRENDING, {}) or {}
            seen_cate = {}
            for src in (prev_data.get("categoriesFetched") or []):
                if isinstance(src, dict) and src.get("code") and src.get("name"):
                    seen_cate[src["code"]] = {"code": src["code"], "name": src["name"], "count": int(src.get("count") or 0)}
            for src in (prev_data.get("items") or []) + best_cands + cate_cands:
                code = src.get("cate") or src.get("catCode")
                name = src.get("cateName") or src.get("catName")
                if code and name:
                    entry = seen_cate.setdefault(code, {"code": code, "name": name, "count": 0})
                    entry["count"] += 1
            if len(seen_cate) > len(cate_meta):
                cate_meta = sorted(seen_cate.values(), key=lambda m: -m["count"])
            log(f"  카테고리 메타 보완: {len(cate_meta)}곳")

        # 마켓 순위(판매처·판매가·순위)를 먼저, 카테고리 인기순을 뒤에 — 중복은 마켓 쪽을 남긴다.
        candidates = []
        seen_model: set[str] = set()
        for c in best_cands + cate_cands:
            if c["model"] in seen_model:
                continue
            seen_model.add(c["model"])
            candidates.append(c)
        log(f"  합친 후보 {len(candidates)}개(중복 제거)")
        if not candidates and prev_count:
            why = f"마켓 순위 실패({market_error})" if market_error else "마켓 순위 결과 없음"
            cat_st = SOURCES["category"]
            return keep_previous(f"{why} · 카테고리 인기순 {cat_st['ok']}곳 성공/{cat_st['failed']}곳 실패"
                                 + (f"(HTTP {cat_st['httpStatus']})" if cat_st["httpStatus"] else ""))

    # --- 누적 아카이브 불러오기 -----------------------------------------
    prev = load_json(TRENDING, {})
    details = (load_json(DETAILS, {}) or {}).get("items") or {}
    prev_items = [it for it in (prev.get("items") or []) if it.get("id")]
    moved = migrate_details(prev_items, details)
    if moved:
        log(f"  예전 형식 후기·스펙 {moved}개를 상세 파일로 옮겼습니다")
    base: dict[str, dict] = {}
    for raw in prev_items:
        it = public_item(dict(raw))
        it.setdefault("firstSeen", prev.get("date") or it.get("date"))
        it.setdefault("lastSeen", it.get("date"))
        it.setdefault("source", "best" if it.get("rank") else "cate")
        it.setdefault("cateRank", None)
        it.setdefault("cateName", "")
        base[it["id"]] = it
    resume_n = 0
    if resumed:
        for it in partial.get("items") or []:
            iid = it.get("id")
            if iid and details.get(iid):
                base[iid] = public_item(dict(it))
                resume_n += 1
        if resume_n:
            log(f"  이어달리기: 오늘 처리한 {resume_n}개는 다시 받지 않습니다")
    old_series = load_json(SERIES, {"series": {}})
    if not args.dry_run:
        # 후보 목록부터 남겨 둔다 — 중간에 끊겨도 다음 실행이 카테고리 페이지를 다시 받지 않는다.
        write_partial(date, now_iso, meta["snapshot"], list(base.values()), details,
                      candidates=candidates, meta=meta, cate_meta=cate_meta)

    skipped = {"no_catalog": 0, "no_reviews": 0, "no_price": 0, "error": 0, "dupe_name": 0,
               "implausible_price": 0, "over_limit": 0}
    seen_signature = set()
    seen_today: dict[str, dict] = {}
    added = refreshed = 0

    for cand in candidates:
        iid = f"enuri-{cand['model']}"
        if iid in seen_today:
            continue
        old = base.get(iid)
        if old:
            if old.get("lastSeen") == date:
                seen_today[iid] = old
                continue
            refresh_item(old, cand, date, now_iso)
            seen_today[iid] = old
            refreshed += 1
            continue
        if added >= args.new_limit or len(base) >= args.limit:
            skipped["over_limit"] += 1
            continue
        if source_blocked("catalog"):
            note_skip("catalog")
            skipped["error"] += 1
            continue
        url = CATALOG_URL.format(model=cand["model"])
        try:
            cat = fetch_catalog(cand["model"])
        except Exception as e:  # noqa: BLE001
            note_source("catalog", False, e)
            skipped["error"] += 1
            log(f"  ! 상세 실패 {cand['model']}: {e}")
            time.sleep(args.delay)
            continue
        note_source("catalog", bool(cat and cat.get("name")),
                    None if cat and cat.get("name") else FetchError("카탈로그 없음(404) 또는 상품명 없음"),
                    404 if not cat else None)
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
        sig = (cat["name"], cand["listPrice"] or cat["price"])
        if sig in seen_signature:
            skipped["dupe_name"] += 1
            time.sleep(args.delay)
            continue
        seen_signature.add(sig)

        item, detail = new_item(cand, cat, date, now_iso, not args.no_media,
                                base.get(iid), args.refresh_media)
        base[iid] = item
        details[iid] = detail
        seen_today[iid] = item
        added += 1
        # 중간 저장 — 실행이 중간에 끝나도 다음 실행이 이어받는다.
        if not args.dry_run and added % 5 == 0:
            write_partial(date, now_iso, meta["snapshot"], list(base.values()), details,
                          candidates=candidates, meta=meta, cate_meta=cate_meta)
            log(f"  … 새 상품 {added}개 (누적 {len(base)}) · {cand['listName'][:28]}")
        time.sleep(args.delay)

    if skipped["over_limit"]:
        log(f"  누적 상한 {args.limit}개에 걸려 후보 {skipped['over_limit']}개를 건너뛰었습니다"
            f" — 더 모으려면 --limit 를 올리세요(하루 --new-limit 개씩 증분으로 채웁니다)")

    if not base:
        log("수집된 상품이 없습니다 — 기존 파일을 그대로 둡니다.")
        write_status(date, "kept_previous", True, False, "수집된 상품이 없음", None, args.dry_run)
        return 2

    # --- 저장 -----------------------------------------------------------
    # 사진 파일이 있는데 경로가 비어 있는 상품은 채워 준다(다른 실행에서 사진만 받은 경우).
    for it in base.values():
        if not it.get("image") and media_path(it["id"]).exists():
            it["image"] = f"assets/trending-media/{it['id']}.webp"

    # 오늘 관측한 상품을 앞에, 그다음 최근 관측 순. 마켓 순위 → 카테고리 순위 순으로 정렬.
    items = list(base.values())

    def order_key(it):
        is_today = 0 if it.get("lastSeen") == date else 1
        rank = it.get("rank") or 999
        cate = it.get("cateRank") or 999
        return (is_today, 0 if it.get("rank") else 1, rank, 0 if it.get("cateRank") else 1, cate,
                -(it.get("reviewCount") or 0), str(it.get("id")))

    items.sort(key=order_key)

    series = update_series(old_series, list(seen_today.values()), date)

    # 순위에 안 나온 상품도 오래된 순으로 가격을 직접 읽어 오늘 점을 찍는다(가격추이가 듬성듬성하지 않게).
    price_ok = price_fail = 0
    if args.price_refresh > 0:
        picks = pick_price_refresh(items, series, date, args.price_refresh, set(seen_today))
        log(f"  가격 직접 갱신 {len(picks)}개(순위 밖·기록이 오래된 순)")
        touched = []
        for it in picks:
            if source_blocked("catalog") or source_blocked("priceRefresh"):
                note_skip("priceRefresh")
                if SOURCES["priceRefresh"]["httpStatus"] is None:
                    SOURCES["priceRefresh"]["httpStatus"] = SOURCES["catalog"]["httpStatus"]
                price_fail += 1
                continue
            model = str(it["id"]).split("enuri-", 1)[1]
            try:
                cat = fetch_catalog(model)
            except Exception as e:  # noqa: BLE001
                note_source("priceRefresh", False, e)
                price_fail += 1
                log(f"  ! 가격 갱신 실패 {model}: {e}")
                time.sleep(args.delay)
                continue
            price = (cat or {}).get("price")
            if price and price >= 500:
                note_source("priceRefresh", True)
                it["price"] = price
                touched.append(it)
                price_ok += 1
            else:
                note_source("priceRefresh", False, FetchError("가격 없음"))
                price_fail += 1
            time.sleep(args.delay)
        if touched:
            series = update_series({"series": series}, touched, date)
        log(f"  가격 직접 갱신: 성공 {price_ok} · 실패 {price_fail}")

    cats: dict[str, dict] = {}
    shops: dict[str, dict] = {}
    for it in items:
        c = cats.setdefault(it["category"], {"code": it["category"], "name": it["categoryName"], "count": 0})
        c["count"] += 1
        s = shops.setdefault(it["shop"], {"code": it["shop"], "name": it["shopName"], "count": 0})
        s["count"] += 1

    today_items = [i for i in items if i.get("lastSeen") == date]

    # 카테고리 인기순을 한 곳도 못 받았으면, 누적 상품에서 다시 센 값 대신 직전 정상 목록을 그대로 둔다.
    if not resumed and source_state("category") == "failed":
        prev_cates = (load_json(TRENDING, {}) or {}).get("categoriesFetched") or []
        if prev_cates:
            cate_meta = prev_cates
            log(f"  카테고리 인기순 실패 — 직전 categoriesFetched {len(cate_meta)}곳을 유지합니다")

    failed_sources = [n for n in SOURCES if source_state(n) in ("failed", "partial")]
    outcome = "partial" if failed_sources else "ok"
    payload = {
        "ok": True,
        "date": date,
        "generatedAt": now_iso,
        "snapshot": meta["snapshot"],
        "source": {
            "name": "에누리 쇼핑베스트 · 카테고리 인기순",
            "url": "https://m.enuri.com/m/m_best.jsp · https://price.enuri.com/",
            "detail": "마켓별 판매 인기 순위 + 카테고리별 판매 인기순(JSON-LD ItemList) · 에누리 카탈로그(최저가·평점·후기·스펙)",
            "note": "가격은 판매처 판매가 또는 카탈로그 최저가입니다. 정가·할인율은 원본에 없어 비웁니다.",
        },
        "count": len(items),
        "todayCount": len(today_items),
        "newToday": sum(1 for i in items if i.get("firstSeen") == date),
        "requested": args.limit,
        "newLimit": args.new_limit,
        "candidates": len(candidates),
        "marketsTabs": meta["tabs"],
        "categoriesFetched": cate_meta,
        "skipped": skipped,
        "categories": sorted(cats.values(), key=lambda x: -x["count"]),
        "shops": sorted(shops.values(), key=lambda x: -x["count"]),
        "items": items,
    }
    series_payload = {
        "ok": True,
        "generatedAt": now_iso,
        "days": SERIES_DAYS,
        "items": len(series),
        "series": {k: {"name": v.get("name", ""), "points": v.get("points", [])}
                   for k, v in series.items()},
    }
    details_payload = {"ok": True, "generatedAt": now_iso, "items": details}

    # 결과가 비정상이면(빈 목록·직전보다 줄어듦·상세 유실) 직전 정상본으로 되돌린다.
    try:
        prev_details_n = len(((json.loads(before[DETAILS].decode("utf-8")) if before.get(DETAILS) else {}) or {}).get("items") or {})
    except (ValueError, AttributeError):
        prev_details_n = 0
    if not items or (prev_count and len(items) < prev_count):
        return keep_previous(f"수집 결과가 비정상입니다(상품 {len(items)}개, 직전 {prev_count}개)")
    if prev_details_n and len(details) < prev_details_n:
        return keep_previous(f"상세 기록이 줄었습니다({len(details)} < 직전 {prev_details_n})")

    if args.dry_run:
        log(f"[dry-run] 누적 {len(items)}개(오늘 {len(today_items)}·신규 {added}) · "
            f"시계열 {len(series)}개 — 파일 쓰지 않음")
    else:
        DATA.mkdir(parents=True, exist_ok=True)
        dump_json(TRENDING, payload)
        dump_json(SERIES, series_payload)
        dump_json(DETAILS, details_payload)
        log(f"  저장: {TRENDING.name} ({TRENDING.stat().st_size/1024:.0f}KB) · "
            f"{DETAILS.name} ({DETAILS.stat().st_size/1024:.0f}KB) · "
            f"{SERIES.name} ({SERIES.stat().st_size/1024:.0f}KB)")
        if PARTIAL.exists():
            PARTIAL.unlink()
        # 품목군 랭킹(공개 카탈로그 + 누적 인기 상품)을 같은 실행에서 다시 만든다.
        try:
            gsum = build_group_rankings(snapshot=meta["snapshot"])
            log(f"  품목군 랭킹: {gsum['items']}개 상품 · {gsum['groups']}개 품목군 · "
                f"확인 필요 {gsum['unclassified']} · {gsum['bytes']/1024:.0f}KB")
            summary_groups = {k: gsum[k] for k in ("groups", "items", "unclassified")}
        except Exception as e:  # noqa: BLE001 - 인기 상품 수집은 살리고 실패를 드러낸다
            log(f"  ! 품목군 랭킹 생성 실패: {e}")
            summary_groups = {"error": str(e)}

    media_n = sum(1 for it in today_items if it["image"])
    summary = {
        "ok": True,
        "date": date,
        "count": len(items),
        "todayCount": len(today_items),
        "added": added,
        "newToday": sum(1 for i in items if i.get("firstSeen") == date),
        "refreshed": refreshed,
        "withImage": media_n,
        "withReviews": sum(1 for it in today_items if (details.get(it["id"]) or {}).get("reviews")),
        "categories": {c["name"]: c["count"] for c in payload["categories"]},
        "shops": {s["name"]: s["count"] for s in payload["shops"]},
        "skipped": skipped,
        "series": len(series),
        "groups": summary_groups if not args.dry_run else None,
        "seconds": round(time.time() - started, 1),
    }
    log(f"[trending] 누적 {len(items)}개(오늘 {len(today_items)} · 새로 {added} · 갱신 {refreshed}) · "
        f"사진 {media_n} · 시계열 {len(series)} · {summary['seconds']}s · 건너뜀 {skipped}")

    def src_desc(n: str) -> str:
        st = SOURCES[n]
        code = f", HTTP {st['httpStatus']}" if st["httpStatus"] and st["failed"] else ""
        return f"{n} {source_state(n)}(성공 {st['ok']}·실패 {st['failed']}·건너뜀 {st['skipped']}{code})"

    msg = " · ".join(src_desc(n) for n in SOURCES)
    write_status(date, outcome, False, outcome == "partial", msg,
                 {"count": len(items), "todayCount": len(today_items)}, args.dry_run)
    summary["outcome"] = outcome
    summary["sources"] = {n: source_state(n) for n in SOURCES}
    if outcome == "partial":
        warn(f"일부 원천 실패 — 성공한 원천의 결과만 저장했습니다: {msg}")

    if args.commit and not args.dry_run:
        rc, out = git(["add", "data/trending.json", "data/trending_details.json",
                       "data/trending_series.json", "data/groups.json", "assets/trending-media"])
        rc2, out2 = git(["commit", "-m", f"chore(trending): 인기 상품 {len(items)}개 누적 수집 ({date})"])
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
