#!/usr/bin/env python3
"""핫딜 썸네일 채우기 — 원문 페이지 → 같은 딜 다른 출처 → 에누리 유사 상품.

핫딜 글은 대개 제목·가격만 있어 썸네일이 비어 있다(`latest.json` 167건 중 93건).
비는 자리를 다음 순서로 채우고, 그래도 없으면 화면이 품목군 아이콘 카드를 그린다.

1. **원문 페이지** — og:image / twitter:image (`img_cache.json`). 뽐뿌·어미새·루리웹은
   클라우드 IP 에서 403/타임아웃이라 집 아이맥(한국 IP)이 채운 캐시를 그대로 쓴다.
2. **같은 딜의 다른 출처** — 알구몬·딜바다 등에 같은 상품이 올라와 있으면 그 사진.
3. **에누리 유사 상품** — 제목 토큰 유사도·가격 근접으로 찾은 상품 사진(`img_match.json`).
   같은 상품이 아닐 수 있으므로 화면에서 '유사 상품 이미지'로 밝힌다.
4. 없으면 비워 두고 품목군 아이콘 카드로 그린다(빈 칸을 만들지 않는다).

    python3 scripts/hotdeal/images.py --fetch-pages     # 원문 페이지 og:image (네트워크)
    python3 scripts/hotdeal/images.py --match-enuri 60  # 에누리 유사 상품 (네트워크)
    python3 scripts/hotdeal/images.py --apply --report  # 캐시만으로 latest.json 갱신
"""
from __future__ import annotations

import argparse
import json
import re
import sys
import time
from collections import Counter
from pathlib import Path

sys.path.insert(0, str(Path(__file__).resolve().parent.parent))
from hotdeal import common as C  # noqa: E402
from hotdeal import normalize as N  # noqa: E402

DATA = C.ROOT / "data" / "hotdeals"
MEDIA_DIR = C.ROOT / "assets" / "hotdeal-media"
MEDIA_URL = "https://pyw31337.github.io/cart/assets/hotdeal-media/"
# 상세 화면용 큰 사진 — 피드 썸네일(320px)과 따로 800px 상자로 만든다.
LG_DIR = MEDIA_DIR / "lg"
LG_URL = MEDIA_URL + "lg/"
PAGE_CACHE = DATA / "img_cache.json"
MATCH_CACHE = DATA / "img_match.json"
MEDIA_CACHE = DATA / "img_media.json"
ENURI_CACHE = DATA / "enuri_cache.json"
# 한국 IP(아이맥)가 읽은 원문 글 사진 캐시 — 어미새·루리웹 글은 클라우드에서 403/timeout 이라
# iMac 의 kr_images.py 가 img_pages.json 과 미러 이미지(media/)를 hotdeal-data 로 올리고
# kr_import.py 가 여기(data/hotdeals/kr/)로 가져온다.
KR_PAGES = DATA / "kr" / "img_pages.json"
KR_MEDIA_DIR = DATA / "kr" / "media"

# og:image 를 읽을 때 쓰는 referer — 핫링크 차단을 피하려고 그 사이트 자신을 가리킨다.
OG_RE = re.compile(
    r"<meta[^>]+(?:property|name)=[\"'](og:image(?::secure_url)?|twitter:image)[\"'][^>]*content=[\"']([^\"']+)[\"']",
    re.I,
)
OG_RE2 = re.compile(
    r"<meta[^>]+content=[\"']([^\"']+)[\"'][^>]*(?:property|name)=[\"'](og:image(?::secure_url)?|twitter:image)[\"']",
    re.I,
)
IMG_RE = re.compile(r"<img[^>]+src=[\"']([^\"']+\.(?:jpg|jpeg|png|webp)[^\"']*)[\"']", re.I)
BAD_IMG = re.compile(r"(logo|icon|btn|banner|spacer|blank|noimage|no_image|default|sprite|profile)", re.I)


def _clean_img(url: str, base: str) -> str:
    if not url:
        return ""
    url = url.strip().replace("&amp;", "&")
    if url.startswith("//"):
        return "https:" + url
    if url.startswith("/"):
        m = re.match(r"https?://[^/]+", base)
        return (m.group(0) if m else "") + url
    return url if url.startswith("http") else ""


def _kr_pages() -> dict:
    d = C.read_json(KR_PAGES, {}) or {}
    return d.get("pages") or {}


def _kr_media() -> dict:
    d = C.read_json(KR_PAGES, {}) or {}
    return d.get("media") or {}


def _pages_cache() -> dict:
    """클라우드 캐시 + 한국 IP 수집 캐시를 합친 원문→사진 표."""
    pages = dict(C.read_json(PAGE_CACHE, {}) or {})
    for u, row in _kr_pages().items():
        if row.get("image") and not (pages.get(u) or {}).get("image"):
            pages[u] = row
    return pages


def page_image(url: str) -> dict:
    """원문 페이지에서 og:image → 본문 첫 상품 이미지 순으로."""
    if not url:
        return {}
    host = re.sub(r"^https?://([^/]+).*", r"\1", url)
    st, body, headers = C.http_get(url, referer="https://" + host + "/", timeout=20)
    if st != 200:
        return {"status": st}
    html = C.decode(body, headers)
    for rx in (OG_RE, OG_RE2):
        m = rx.search(html)
        if m:
            img = _clean_img(m.group(2) if rx is OG_RE else m.group(1), url)
            if img:
                return {"status": 200, "image": img, "from": "og:image"}
    for m in IMG_RE.finditer(html):
        cand = _clean_img(m.group(1), url)
        if cand and not BAD_IMG.search(cand):
            return {"status": 200, "image": cand, "from": "img"}
    return {"status": 200, "image": ""}


def fetch_pages(deals: list[dict], only_missing: bool = True, limit: int = 200, pause: float = 1.2) -> dict:
    cache = C.read_json(PAGE_CACHE, {}) or {}
    kr = _kr_pages()
    todo, seen_host, stats = [], Counter(), Counter()
    for d in deals:
        if only_missing and d.get("image"):
            continue
        u = d.get("url") or ""
        if not u or u in cache or (kr.get(u) or {}).get("image"):
            continue
        todo.append(u)
    for u in todo[:limit]:
        host = re.sub(r"^https?://([^/]+).*", r"\1", u)
        if seen_host[host]:
            time.sleep(pause)          # 같은 사이트에 연속 요청하지 않는다
        res = page_image(u)
        cache[u] = dict(res, at=C.now_iso())
        seen_host[host] += 1
        stats["ok" if res.get("image") else "none"] += 1
        if res.get("status") != 200:
            stats[f"http{res.get('status')}"] += 1
    C.write_json(PAGE_CACHE, cache)
    return {"tried": len(todo[:limit]), **stats}


def _tokens(s: str) -> set:
    return set(N.tokens(s or ""))


def cross_deal(deals: list[dict]) -> list[dict]:
    """같은 상품이 다른 출처에 사진과 함께 올라왔으면 그 사진을 쓴다(제목 토큰 일치)."""
    have = [(d, _tokens(d.get("title")), set(d.get("qty") or [])) for d in deals if d.get("image")]
    out = []
    for d in deals:
        if d.get("image"):
            continue
        t = _tokens(d.get("title"))
        if len(t) < 2:
            continue
        q = set(d.get("qty") or [])
        best = None
        for other, ot, oq in have:
            if q and oq and q != oq:
                continue
            inter = t & ot
            if len(inter) < 3:
                continue
            j = len(inter) / len(t | ot)
            if j < 0.62:
                continue
            if not best or j > best[0]:
                best = (j, other)
        if best:
            out.append((d, best[1]))
    return out


def match_enuri(deals: list[dict], limit: int = 60) -> dict:
    """에누리 유사 상품 사진 — enrich.match 로 상품을 찾고, 카탈로그 og:image 를 읽는다.

    검색 JSON-LD 의 image(photo3.enuri.info)는 지금 404 라, 상품 카탈로그 페이지의
    og:image(img.danuri.io)를 쓴다.
    """
    from hotdeal import enrich as E

    cache = C.read_json(ENURI_CACHE, {}) or {}
    store = C.read_json(MATCH_CACHE, {}) or {}
    todo = [d for d in deals if not d.get("image") and not store.get(d.get("id") or "", {}).get("image")][:limit]
    ok = 0
    for d in todo:
        try:
            c, kw = E.match(d, cache)
        except Exception as e:
            store[d["id"]] = {"miss": True, "error": f"{type(e).__name__}: {e}", "at": C.now_iso()}
            continue
        img = ""
        if c:
            cu = c.get("url") or ""
            if cu:
                meta = page_image(cu)
                img = meta.get("image") or ""
            img = img or ""
        if c and img:
            store[d["id"]] = {"image": img, "name": c.get("name"), "kw": kw,
                              "enuriUrl": c.get("url"), "lowPrice": c.get("lowPrice"), "at": C.now_iso()}
            ok += 1
        else:
            store[d["id"]] = {"miss": True, "kw": kw, "at": C.now_iso()}
        time.sleep(0.6)
    C.write_json(ENURI_CACHE, cache)
    C.write_json(MATCH_CACHE, store)
    return {"tried": len(todo), "matched": ok, "rate": round(ok / max(1, len(todo)), 3)}


_REFERERS = (
    ("danuri.io", "https://price.enuri.com/"),
    ("dealbada.com", "https://dealbada.com/"),
    ("clien.net", "https://www.clien.net/"),
    ("eomisae.co.kr", "https://eomisae.co.kr/"),
    ("quasarzone.com", "https://quasarzone.com/"),
    ("ruliweb.com", "https://bbs.ruliweb.com/"),
)


def _referer_for(url: str) -> str:
    host = re.sub(r"^https?://([^/]+).*", r"\1", url).lower()
    for suf, ref in _REFERERS:
        if host == suf or host.endswith("." + suf):
            return ref
    return "https://" + host + "/"


BAD_CACHE = DATA / "img_bad.json"


def image_flaw(im) -> str | None:
    """썸네일로 쓰면 안 되는 사진이면 이유를, 괜찮으면 None.

    · flat   — 거의 단색(로고·빈 이미지·품절 표시)
    · streak — 가로줄만 보이는 깨진 이미지(원본 CDN 이 중간에 끊긴 경우)
    · tiny   — 너무 작아 늘리면 뭉개진다
    """
    try:
        import numpy as np
        w, h = im.size
        if min(w, h) < 60:
            return "tiny"
        small = im.convert("RGB").resize((64, 64))
        q = (np.asarray(small) >> 4).reshape(-1, 3)
        if len({tuple(x) for x in q}) <= 14:
            return "flat"
        g = np.asarray(im.convert("L").resize((96, 96))).astype(float)
        dv = float(np.abs(np.diff(g, axis=0)).mean())
        dh = float(np.abs(np.diff(g, axis=1)).mean())
        lo, hi = min(dv, dh), max(dv, dh)
        if lo < 4 and hi / max(lo, 0.1) >= 8:
            return "streak"
    except Exception:
        return None
    return None


def audit_media(write: bool = False) -> dict:
    """이미 저장된 썸네일을 훑어 깨진 것을 걸러 낸다 — 걸러진 딜은 다음 후보(다른 출처·에누리 유사 상품)로 넘어간다."""
    from PIL import Image
    store = C.read_json(MEDIA_CACHE, {}) or {}
    bad = C.read_json(BAD_CACHE, {}) or {}
    found = {}
    for did, row in list(store.items()):
        f = MEDIA_DIR / f"{did}.webp"
        if not f.exists():
            continue
        try:
            why = image_flaw(Image.open(f))
        except Exception:
            why = "unreadable"
        if why:
            found[did] = why
    if write and found:
        for did, why in found.items():
            bad[did] = {"why": why, "origin": (store.get(did) or {}).get("origin")}
            store.pop(did, None)
            for f in (MEDIA_DIR / f"{did}.webp", LG_DIR / f"{did}.webp"):
                f.unlink(missing_ok=True)
        C.write_json(MEDIA_CACHE, store)
        C.write_json(BAD_CACHE, bad)
    return {"checked": len(store), "flawed": len(found), "reasons": dict(Counter(found.values())),
            "titles": list(found)[:20]}


def download(url: str, dest: Path, box: int = 360, quality: int = 82, timeout: int = 25, retries: int = 1) -> bool:
    """이미지 1장 → WebP(기본 360px 상자). 핫링크 차단은 브라우저 UA·referer 로 푼다.

    원본이 상자보다 작으면 늘리지 않는다(작은 사진을 억지로 키우면 더 흐려진다).
    """
    headers = {
        "User-Agent": C.UA,
        "Accept": "image/avif,image/webp,image/*,*/*;q=0.8",
        "Referer": _referer_for(url),
    }
    st, body, _ = C.http_get(url, headers=headers, timeout=timeout, retries=retries)
    if st != 200 or len(body) < 300:
        return False
    try:
        from io import BytesIO

        from PIL import Image

        im = Image.open(BytesIO(body))
        if image_flaw(im):
            return False
        im = im.convert("RGB")
        im.thumbnail((box, box))
        dest.parent.mkdir(parents=True, exist_ok=True)
        im.save(dest, "WEBP", quality=quality, method=5)
        return True
    except Exception:
        return False


def from_raw(raw_path: Path, dest: Path, box: int = 360, quality: int = 82) -> bool:
    """아이맥이 미러한 이미지 원본 파일 → WebP(기본 360px 상자)."""
    try:
        from io import BytesIO

        from PIL import Image

        im = Image.open(raw_path)
        if image_flaw(im):
            return False
        im = im.convert("RGB")
        im.thumbnail((box, box))
        dest.parent.mkdir(parents=True, exist_ok=True)
        im.save(dest, "WEBP", quality=quality, method=5)
        return True
    except Exception:
        return False


def cache_media(deals: list[dict], limit: int = 300, large: bool = True) -> dict:
    """원격 썸네일을 저장소 안 WebP 로 복사 — CDN 만료·핫링크 차단과 무관하게 남긴다.

    클라우드에서 받지 못하는 호스트(퀘이사존 img2 등)는 아이맥이 미러한 원본
    (`data/hotdeals/kr/media/<파일>`)을 쓴다.
    상세 갤러리용 800px 사본(`assets/hotdeal-media/lg/<id>.webp`)도 함께 만든다.
    """
    store = C.read_json(MEDIA_CACHE, {}) or {}
    kr_media = _kr_media()
    done = 0
    failed = 0
    large_done = 0
    for d in deals[:limit]:
        img = d.get("image") or ""
        did = d.get("id") or ""
        if not img.startswith("http") or not did:
            continue
        if not store.get(did, {}).get("url"):
            dest = MEDIA_DIR / f"{did}.webp"
            ok = dest.exists()
            if not ok:
                # 아이맥이 미러한 원본이 있으면 그것을 먼저 쓴다 — 클라우드에서 막힌 호스트도 있고, 빠르다.
                raw_name = kr_media.get(img) or ""
                raw_path = KR_MEDIA_DIR / raw_name if raw_name else None
                if raw_path is not None and raw_path.exists():
                    ok = from_raw(raw_path, dest)
            if not ok:
                ok = download(img, dest, timeout=10, retries=0)
            if not ok:
                failed += 1
                continue
            store[did] = {"url": MEDIA_URL + dest.name, "kind": d.get("imageKind") or "source",
                          "alt": d.get("imageAlt") or d.get("title") or "", "origin": img}
            done += 1
        if large and store.get(did, {}).get("origin") and not store[did].get("urlLg"):
            if cache_large_one(store[did], did, kr_media):
                large_done += 1
    C.write_json(MEDIA_CACHE, store)
    return {"cached": done, "failed": failed, "large": large_done, "total": len(store)}


def cache_large_one(row: dict, did: str, kr_media: dict | None = None) -> bool:
    dest = LG_DIR / f"{did}.webp"
    if not dest.exists():
        ok = False
        raw_name = (kr_media if kr_media is not None else _kr_media()).get(row.get("origin") or "") or ""
        raw_path = KR_MEDIA_DIR / raw_name if raw_name else None
        if raw_path is not None and raw_path.exists():
            ok = from_raw(raw_path, dest, box=800, quality=80)
        if not ok:
            ok = download(row.get("origin") or "", dest, box=800, quality=80, timeout=10, retries=0)
        if not ok:
            return False
    row["urlLg"] = LG_URL + dest.name
    return True


def cache_large(deals: list[dict], limit: int = 200) -> dict:
    """이미 캐시된 사진의 큰 사본만 채운다(원본이 사라졌으면 실패로 남긴다)."""
    store = C.read_json(MEDIA_CACHE, {}) or {}
    kr_media = _kr_media()
    todo = [d for d in deals if store.get(d.get("id") or "", {}).get("origin") and not store[d["id"]].get("urlLg")]
    ok = 0
    for d in todo[:limit]:
        if cache_large_one(store[d["id"]], d["id"], kr_media):
            ok += 1
    C.write_json(MEDIA_CACHE, store)
    return {"tried": len(todo[:limit]), "large": ok, "missing": len(todo) - ok}


def apply(deals: list[dict], verbose: bool = False) -> dict:
    """캐시만으로 썸네일을 정한다(네트워크 없음). run.export 가 매번 호출한다."""
    pages = _pages_cache()
    matches = C.read_json(MATCH_CACHE, {}) or {}
    media = C.read_json(MEDIA_CACHE, {}) or {}
    bad = C.read_json(BAD_CACHE, {}) or {}
    stats = Counter()

    for d in deals:
        did = d.get("id") or ""
        if did in bad and not media.get(did, {}).get("url"):
            # 깨진 사진으로 판정된 딜 — 원래 사진을 버리고 다른 후보로 채운다.
            if d.get("image") and (d.get("image") or "") == (bad[did].get("origin") or ""):
                d["image"] = None
        if media.get(did, {}).get("url"):
            d["image"] = media[did]["url"]
            d["imageKind"] = media[did].get("kind") or d.get("imageKind") or "source"
            d["imageAlt"] = d.get("imageAlt") or media[did].get("alt") or d.get("title") or ""
            stats["cached"] += 1
        elif d.get("image"):
            d.setdefault("imageKind", "source")
            stats["keep"] += 1
        elif pages.get(d.get("url") or "", {}).get("image"):
            d["image"] = pages[d["url"]]["image"]
            d["imageKind"] = "page"
            stats["page"] += 1
        elif matches.get(did, {}).get("image"):
            m = matches[did]
            d["image"] = m["image"]
            d["imageKind"] = "enuri"
            d["imageAlt"] = m.get("name") or ""
            stats["enuri"] += 1
        else:
            d["image"] = None
            d["imageKind"] = None
            stats["none"] += 1

    for d, other in cross_deal(deals):
        d["image"] = other["image"]
        d["imageKind"] = "deal"
        d["imageAlt"] = other.get("title") or ""
        d["imageVia"] = other.get("id")
        stats["none"] -= 1
        stats["deal"] += 1

    for i, d in enumerate(deals):
        if d.get("image"):
            d["imageAlt"] = d.get("imageAlt") or d.get("title") or ""
        if verbose:
            print(f"{i:3} {d.get('imageKind') or '-':7} {d['title'][:50]}")
    return dict(stats)


def report(deals: list[dict]) -> dict:
    c = Counter(d.get("imageKind") or "none" for d in deals)
    return {"deals": len(deals), "withImage": sum(1 for d in deals if d.get("image")), "kinds": dict(c)}


def main(argv=None) -> int:
    ap = argparse.ArgumentParser()
    ap.add_argument("--fetch-pages", action="store_true")
    ap.add_argument("--match-enuri", type=int, default=0)
    ap.add_argument("--cache-media", type=int, default=0)
    ap.add_argument("--cache-large", type=int, default=0)
    ap.add_argument("--audit-media", action="store_true", help="저장된 썸네일 중 깨진 것(단색·가로줄·너무 작음)을 걸러 낸다")
    ap.add_argument("--apply", action="store_true")
    ap.add_argument("--report", action="store_true")
    ap.add_argument("--limit", type=int, default=200)
    ap.add_argument("--write", action="store_true", help="latest.json 에 반영")
    args = ap.parse_args(argv)

    latest = C.read_json(DATA / "latest.json", {}) or {}
    deals = latest.get("deals") or []

    if args.audit_media:
        print(json.dumps(audit_media(write=args.write), ensure_ascii=False))
    if args.fetch_pages:
        print(json.dumps(fetch_pages(deals, limit=args.limit), ensure_ascii=False))
    if args.match_enuri:
        print(json.dumps(match_enuri(deals, limit=args.match_enuri), ensure_ascii=False))
    if args.cache_media:
        print(json.dumps(cache_media(deals, limit=args.cache_media), ensure_ascii=False))
    if args.cache_large:
        print(json.dumps(cache_large(deals, limit=args.cache_large), ensure_ascii=False))
    if args.apply or args.write:
        stats = apply(deals, verbose=args.report)
        print(json.dumps(stats, ensure_ascii=False))
    if args.report or args.write:
        print(json.dumps(report(deals), ensure_ascii=False))
    if args.write:
        latest["deals"] = deals
        totals = latest.setdefault("totals", {})
        totals["withImage"] = sum(1 for d in deals if d.get("image"))
        if args.apply or args.write:
            totals["imageKinds"] = {k: v for k, v in stats.items()}
        C.write_json(DATA / "latest.json", latest)
    return 0


if __name__ == "__main__":
    sys.exit(main())
