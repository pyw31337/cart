#!/usr/bin/env python3
"""핫딜 상세 화면용 정적 보강 — 큰 사진·상품 정보·후기·가격 추이·비슷한 상품.

상세 화면(`assets/hotdeal.js` `detailHTML`)은 `data/hotdeals/latest.json` 만으로 그리면
사진 한 장과 제목뿐이다. 이 모듈은 이미 있는 정적 데이터만 읽어(네트워크 없음) 딜마다
아래를 붙여 `data/hotdeals/detail.json` 으로 남긴다.

- gallery : 큰 사진(800px 캐시가 있으면 그것) + 사진 출처 캡션
- specs   : 제목에서 읽은 구성·단가 + (매칭된) 에누리 상품 스펙 표
- reviews : 매칭된 에누리 상품의 후기 본문 4건 — `data/hotdeals/enuri_products.json`
            (없으면 `data/trending_details.json` 의 카탈로그 후기)
- series  : `data/trending_series.json` 의 일별 시계열, 없으면 딜 자체 관측(2회 이상)
- similar : `data/groups.json` 같은 품목군 상품 4개(사진·가격)

에누리 매칭(`deal["enuri"]["sku"]`)이 있으면 `enuri_detail.py` 가 그 상품 페이지에서
받아 둔 **스펙 표·후기 본문**을 그대로 쓴다(네트워크는 여기서 쓰지 않는다). 매칭이 안 되면
reviews/series 를 비워 두고, 화면이 "후기 데이터 없음 · 원문에서 확인" 이라고 정직하게 말한다.

    python3 scripts/hotdeal/detail.py --build --report
"""
from __future__ import annotations

import argparse
import json
import re
import sys
from pathlib import Path

sys.path.insert(0, str(Path(__file__).resolve().parent.parent))
from hotdeal import common as C  # noqa: E402
from hotdeal import normalize as N  # noqa: E402

ROOT = C.ROOT
DATA = ROOT / "data"
HD = DATA / "hotdeals"
OUT = HD / "detail.json"
BASE = "https://pyw31337.github.io/cart/"
SCHEMA = "letscart.hotdeal.detail.v1"

MODEL_RE = re.compile(r"\d")
REVIEW_MAX = 260


def _load(path: Path, default=None):
    return C.read_json(path, default)


def _tokens(s: str) -> set:
    return set(N.tokens(s or ""))


def _price_gap(a, b):
    if not a or not b:
        return None
    return abs(b - a) / max(a, 1)


def _is_model(tok: str) -> bool:
    return len(tok) >= 4 and (bool(MODEL_RE.search(tok)) or tok.isupper() or tok.isdigit())


def catalog_index(trending: dict) -> list[tuple[set, dict]]:
    out = []
    for it in (trending or {}).get("items") or []:
        if not it.get("id") or not it.get("title"):
            continue
        out.append((_tokens(it["title"]), it))
    return out


def match(deal: dict, index: list[tuple[set, dict]]) -> dict | None:
    """딜 → 에누리 카탈로그 상품. sku 가 같으면 그대로, 아니면 제목 토큰·가격으로.

    제목 매칭은 보수적으로 — 자카드 0.5 이상에 (3개 이상 겹침 또는 모델명 겹침) 이고
    가격 차이가 35% 안일 때만 인정한다. 애매하면 매칭하지 않는다(후기를 잘못 붙이지 않게).
    """
    en = deal.get("enuri") or {}
    sku = str(en.get("sku") or "")
    if sku and not en.get("miss"):
        for _ts, it in index:
            if it["id"] == "enuri-" + sku:
                return {"id": it["id"], "how": "sku", "score": 1.0}
    tt = _tokens(deal.get("title") or "")
    if len(tt) < 2:
        return None
    best = None
    for ts, it in index:
        inter = tt & ts
        if not inter:
            continue
        j = len(inter) / len(tt | ts)
        if j < 0.5:
            continue
        if len(inter) < 3 and not any(_is_model(c) for c in inter):
            continue
        gap = _price_gap(deal.get("price"), it.get("price"))
        if gap is not None and gap > 0.35:
            continue
        score = j - (gap or 0) * 0.3
        if not best or score > best[0]:
            best = (score, it)
    if not best:
        return None
    return {"id": best[1]["id"], "how": "title", "score": round(best[0], 3)}


CAPTION = {
    "deal": "같은 상품을 올린 다른 출처의 사진입니다",
    "enuri": "같은 상품 사진을 찾지 못해 에누리 유사 상품 사진을 씁니다",
    "page": "원문 페이지에서 가져온 사진입니다",
}


def gallery(deal: dict, media: dict, catalog_item: dict | None) -> list[dict]:
    """사진 목록 — 딜 사진 먼저, 매칭된 카탈로그 사진이 다르면 한 장 더.

    `src` 는 큰 사본(800px 캐시)이 있으면 그것, `small` 은 피드 썸네일(320px).
    """
    out = []
    did = deal.get("id") or ""
    row = media.get(did) or {}
    if deal.get("image"):
        big = row.get("urlLg") or deal.get("image")
        small = row.get("url") or deal.get("image")
        out.append({
            "src": big,
            "small": small if small != big else None,
            "kind": deal.get("imageKind") or "source",
            "caption": CAPTION.get(deal.get("imageKind") or ""),
            "alt": deal.get("imageAlt") or deal.get("title") or "",
        })
    if catalog_item and catalog_item.get("image"):
        img = catalog_item["image"]
        if not img.startswith("http"):
            img = BASE + img.lstrip("/")
        if all(x["src"] != img for x in out):
            out.append({
                "src": img,
                "small": None,
                "kind": "catalog",
                "caption": "에누리 카탈로그 사진 — 같은 상품으로 검색된 상품",
                "alt": catalog_item.get("title") or "",
            })
    # 우리 서버에 있는 사진을 먼저 — 원문 CDN 이 핫링크를 막아도 첫 화면이 비지 않게.
    out.sort(key=lambda p: 0 if str(p.get("src", "")).startswith(BASE) else 1)
    return out


def spec_rows(deal: dict, details_item: dict | None, catalog_item: dict | None) -> list[list[str]]:
    rows: list[list[str]] = []

    def add(k, v):
        if not v:
            return
        v = re.sub(r"\s+", " ", str(v)).strip()
        if not v or len(v) > 60:
            return
        if any(r[0] == k for r in rows):
            return
        # 브랜드와 같은 값을 반복하는 제조사 행은 한 줄로 접는다.
        if k == "제조사" and any(r[0] == "브랜드" and r[1] == v for r in rows):
            return
        rows.append([k, v])

    spec = deal.get("spec") or {}
    dim = spec.get("dim") or ""
    scraped = [s.get("k") for s in (catalog_item or {}).get("_specs") or []] if isinstance(catalog_item, dict) else []
    # 에누리 스펙 표에 용량·중량이 따로 있을 때는 딜 제목의 양을 '딜 구성'으로 구분해 적는다
    # (예: 딜 "3개 948g" vs 카탈로그 옵션 "316g" — 둘 다 사실이라 섞으면 모순처럼 보인다).
    deal_key = "용량·중량" if dim in ("g", "ml") else "구성·수량"
    if {"용량", "중량"} & set(scraped) and deal_key == "용량·중량":
        deal_key = "딜 구성"
    add(deal_key, spec.get("totalText"))
    add("단위가격", deal.get("unitText"))
    # 브랜드는 매칭된 카탈로그 상품의 값만 쓴다(검색 매칭의 brand 는 다른 상품일 수 있다).
    add("브랜드", (catalog_item or {}).get("brand"))
    if details_item:
        feats, pairs = [], []
        for s in details_item.get("specs") or []:
            k = (s.get("k") or "").strip()
            v = (s.get("v") or "").strip()
            if not v or v.startswith("["):
                continue
            if k:
                pairs.append((k, v))
            elif len(v) <= 14 and len(feats) < 4:
                feats.append(v)
        if feats:
            add("특징", " · ".join(feats))
        for k, v in pairs:
            if len(rows) >= 12:
                break
            add(k, v)
    if catalog_item:
        # 카탈로그 제목의 대괄호 표기(`[20팩]`)는 구성 단서 — 있을 때만 한 줄.
        m = re.search(r"\[([^\]]{1,20})\]", catalog_item.get("title") or "")
        if m and not any(r[0] == "구성" for r in rows):
            add("구성", m.group(1))
    if catalog_item and catalog_item.get("leaf"):
        parts = []
        for p in str(catalog_item["leaf"]).split(">"):
            p = p.strip()
            if p and p not in parts:
                parts.append(p)
        add("분류", " · ".join(parts))
    return rows


def review_block(details_item: dict | None, catalog_item: dict | None, en: dict) -> dict | None:
    rating = (catalog_item or {}).get("rating") or en.get("rating")
    count = (catalog_item or {}).get("reviewCount") or en.get("reviews")
    items = []
    for r in ((details_item or {}).get("reviews") or [])[:4]:
        text = re.sub(r"\s+", " ", str(r.get("text") or "")).strip()
        if not text:
            continue
        items.append({
            "rating": r.get("rating"),
            "date": (r.get("date") or "")[:10],
            "author": r.get("author") or "",
            "mall": (r.get("mall") or ""),
            "text": text[:REVIEW_MAX] + ("…" if len(text) > REVIEW_MAX else ""),
        })
    if not items and rating is None and count is None:
        return None
    return {
        "source": "에누리",
        "rating": rating,
        "count": count,
        "url": (catalog_item or {}).get("catalogUrl") or en.get("url"),
        "items": items,
    }


def series_block(deal: dict, series: dict, catalog_item: dict | None) -> dict | None:
    if catalog_item:
        s = series.get(catalog_item["id"])
        pts = [list(p) for p in (s or {}).get("points") or []]
        if len(pts) >= 1:
            return {"kind": "catalog", "id": catalog_item["id"],
                    "name": s.get("name") or catalog_item.get("title"),
                    "points": pts}
    obs = [o for o in (deal.get("obs") or []) if o.get("p")]
    if len(obs) >= 2:
        return {"kind": "deal", "id": deal.get("id"), "name": deal.get("title"),
                "points": [[str(o.get("t") or "")[:10], o.get("p")] for o in obs]}
    return None


def similar_items(group_slug: str, groups: dict, exclude: set) -> list[str]:
    for g in (groups or {}).get("groups") or []:
        if g.get("slug") != group_slug:
            continue
        out = []
        for it in g.get("items") or []:
            if not it.get("image") or it.get("id") in exclude:
                continue
            out.append(it["id"])
            if len(out) >= 4:
                break
        return out
    return []


def product_row(it: dict) -> dict:
    img = it.get("image") or ""
    if img and not img.startswith("http"):
        img = BASE + img.lstrip("/")
    return {
        "n": it.get("name") or it.get("title") or "",
        "p": it.get("price"),
        "i": img,
        "u": it.get("catalogUrl") or it.get("url") or "",
        "s": it.get("shop"),
        "r": it.get("rating"),
        "v": it.get("reviews"),
    }


def enuri_catalog(ep: dict) -> dict:
    """에누리 상품 페이지 수집분(`enuri_products.json`) → 카탈로그 상품 모양."""
    sku = str(ep.get("sku") or "")
    return {
        "id": "enuri-" + sku,
        "title": ep.get("name") or "",
        "brand": ep.get("brand") or "",
        "leaf": ep.get("category") or "",
        "rating": ep.get("rating"),
        "reviewCount": ep.get("reviewCount"),
        "catalogUrl": ep.get("url") or ("https://price.enuri.com/catalog/" + sku),
        "price": ep.get("price"),
        "image": ep.get("image") or "",
        "_specs": [{"k": s.get("k")} for s in (ep.get("specs") or [])],
        "scraped": True,
    }


def enuri_details(ep: dict) -> dict:
    """에누리 상품 페이지 수집분 → `trending_details` 아이템 모양(후기·스펙)."""
    return {
        "reviews": [{**r, "text": r.get("text") or ""} for r in (ep.get("reviews") or [])],
        "specs": [{"k": s.get("k") or "", "v": s.get("v") or ""} for s in (ep.get("specs") or [])],
        "specText": ep.get("specText") or "",
    }


def build(deals: list[dict] | None = None) -> dict:
    latest = _load(HD / "latest.json", {}) or {}
    deals = deals if deals is not None else (latest.get("deals") or [])
    trending = _load(DATA / "trending.json", {}) or {}
    details = (_load(DATA / "trending_details.json", {}) or {}).get("items") or {}
    series = (_load(DATA / "trending_series.json", {}) or {}).get("series") or {}
    groups = _load(DATA / "groups.json", {}) or {}
    media = _load(HD / "img_media.json", {}) or {}
    try:
        from hotdeal import enuri_detail as ED

        enuri_products = ED.load()
    except Exception:
        enuri_products = {}

    index = catalog_index(trending)
    by_id = {it["id"]: it for _t, it in index}
    group_by_slug = {}
    for g in groups.get("groups") or []:
        for it in g.get("items") or []:
            group_by_slug[it.get("id")] = it

    items, products, stats = {}, {}, {"deals": len(deals), "matched": 0, "reviews": 0,
                                      "series": 0, "photos": 0, "specs": 0,
                                      "enuriScraped": 0, "reviewItems": 0}
    for d in deals:
        did = d.get("id")
        if not did:
            continue
        m = match(d, index)
        # 에누리 매칭 sku 는 그 상품 페이지에서 직접 받은 스펙·후기가 가장 정확하다.
        en = d.get("enuri") or {}
        ep = enuri_products.get(str(en.get("sku"))) if (en.get("sku") and not en.get("miss")) else None
        cat = by_id.get(m["id"]) if m else None
        det = details.get(m["id"]) if m else None
        if ep:
            cat = enuri_catalog(ep)
            det = enuri_details(ep)
            m = {"id": cat["id"], "how": "sku", "score": 1.0}
            stats["enuriScraped"] += 1
        slug = (d.get("group") or {}).get("slug") or ""
        sim_ids = similar_items(slug, groups, {m["id"]} if m else set())
        for sid in sim_ids:
            it = group_by_slug.get(sid)
            if it and sid not in products:
                products[sid] = product_row(it)

        gal = gallery(d, media, cat)
        rows = spec_rows(d, det, cat)
        rev = review_block(det, cat, d.get("enuri") or {})
        ser = series_block(d, series, cat)

        items[did] = {
            "gallery": gal,
            "specs": rows,
            "match": ({"id": m["id"], "how": m["how"], "score": m["score"],
                       "name": (cat or {}).get("title")} if m else None),
            "reviews": rev,
            "series": ser,
            "similar": sim_ids,
        }
        if gal:
            stats["photos"] += 1
        if m:
            stats["matched"] += 1
        if rev and rev.get("items"):
            stats["reviews"] += 1
            stats["reviewItems"] += len(rev["items"])
        if ser:
            stats["series"] += 1
        if len(rows) > 1:
            stats["specs"] += 1

    out = {
        "ok": True,
        "schema": SCHEMA,
        "generatedAt": C.now_iso(),
        "feedGeneratedAt": latest.get("generatedAt"),
        "products": products,
        "items": items,
        "stats": stats,
    }
    return out


def main(argv=None) -> int:
    ap = argparse.ArgumentParser()
    ap.add_argument("--build", action="store_true")
    ap.add_argument("--report", action="store_true")
    ap.add_argument("--write", action="store_true")
    args = ap.parse_args(argv)
    out = build()
    if args.write or args.build:
        C.write_json(OUT, out)
    print(json.dumps(out["stats"], ensure_ascii=False))
    if args.report:
        pass
    return 0


if __name__ == "__main__":
    sys.exit(main())
