#!/usr/bin/env python3
"""한국 IP(iMac) 핫딜 썸네일 수집 — 원문 글 → og:image/본문 이미지 → 글 안의 판매 링크 OG 이미지.

클라우드(미국 IP)에서는 어미새(403)·루리웹(timeout) 원문 글을 읽을 수 없고
퀘이사존 이미지 CDN(img2.quasarzone.com)도 403 이다. 그래서 집 아이맥이

  1) 어미새·루리웹 글 페이지를 읽어  og:image → 본문 첫 상품 이미지  순으로 사진을 찾고,
     글에 사진이 없으면  본문의 바깥 판매 링크(브랜드몰·스팀·네이버 등)의 og:image 를 읽는다.
  2) 클라우드에서 못 받는 호스트(--mirror-hosts, 기본 img2.quasarzone.com)의 이미지 원본을
     `media/<hash>.<ext>` 로 내려받는다 — 클라우드가 WebP 로 바꿔 저장소에 넣는다.

결과는 `--out` 디렉터리의 `img_pages.json` 한 파일로 남는다(hotdeal-data 브랜치로 업로드):

    {"updatedAt": "...", "pages": {"<원문 URL>": {"image": "...", "from": "og:image", "images": [...], "link": "...", "at": "..."}},
     "media": {"<이미지 URL>": "<파일명>"}}

    python3 scripts/hotdeal/kr_images.py --out ~/Developer/hotdeal-kr --budget-s 70
    python3 scripts/hotdeal/kr_images.py --out /tmp/x --budget-s 1000 --limit 200   # 첫 백필
"""
from __future__ import annotations

import argparse
import hashlib
import json
import re
import sys
import time
import urllib.request
from pathlib import Path
from urllib.parse import urlparse

sys.path.insert(0, str(Path(__file__).resolve().parent.parent))
from hotdeal import common as C  # noqa: E402

SELF_HOSTS = ("eomisae.co.kr", "ruliweb.com", "algumon.com", "quasarzone.com", "clien.net",
              "ppomppu.co.kr", "dealbada.com", "pyw31337.github.io")
LINK_SKIP = ("google.", "doubleclick.", "googlesyndication", "facebook.", "twitter.", "x.com",
             "instagram.", "youtube.", "youtu.be", "apps.apple.com", "play.google.com", "apps.microsoft",
             "policy", "terms", "privacy", "javascript:", "mailto:")
JUNK = re.compile(r"(logo|icon|btn|button|banner|spacer|blank|noimage|no_image|default|sprite|profile|"
                  r"emoji|advert|/ad/|pixel|1x1|spinner|loading|ruliweb_bi|favicon|og-default|share)", re.I)
META_RX = [
    re.compile(r'<meta[^>]+(?:property|name)=["\'](?:og:image(?::secure_url)?|twitter:image(?::src)?)["\'][^>]*content=["\']([^"\']+)["\']', re.I),
    re.compile(r'<meta[^>]+content=["\']([^"\']+)["\'][^>]*(?:property|name)=["\'](?:og:image(?::secure_url)?|twitter:image(?::src)?)["\']', re.I),
]
IMG_RX = re.compile(r"<img\b[^>]*>", re.I)
ATTR_SRC = re.compile(r'\b(?:data-src|data-original|data-lazy-src|data-echo|data-url|src)\s*=\s*["\']([^"\']+)["\']', re.I)
ATTR_SRCSET = re.compile(r'\b(?:data-srcset|srcset)\s*=\s*["\']([^"\']+)["\']', re.I)
ANCHOR_RX = re.compile(r'<a\b[^>]*href=["\'](https?://[^"\']+)["\'][^>]*>', re.I)
ARTICLE_RX = [re.compile(r"<article\b[^>]*>(.*?)</article>", re.S | re.I)]
VIEW_RX = [re.compile(r'<(?:div|section|td)[^>]+(?:id|class)=["\'][^"\']*(?:view_content|board_main|view-con|rd_body|article)[^"\']*["\'][^>]*>(.*)', re.S | re.I)]
PAGE_MAX = 600_000
IMG_MAX = 6_000_000
CT_EXT = {"image/webp": ".webp", "image/jpeg": ".jpg", "image/jpg": ".jpg", "image/png": ".png",
          "image/gif": ".gif", "image/avif": ".avif"}


def host_of(u: str) -> str:
    try:
        return urlparse(u).netloc.lower()
    except Exception:  # noqa: BLE001
        return ""


def _abs(u: str, base: str) -> str:
    u = (u or "").strip().replace("&amp;", "&")
    if not u or u.startswith("data:"):
        return ""
    if u.startswith("//"):
        return "https:" + u
    if u.startswith("/"):
        p = urlparse(base)
        return f"{p.scheme}://{p.netloc}{u}"
    return u if u.startswith("http") else ""


def _fetch(url: str, referer: str | None = None, timeout: int = 20, max_bytes: int = PAGE_MAX,
           accept: str = "text/html,application/xhtml+xml,*/*;q=0.8") -> tuple[int, bytes, dict, str]:
    h = {"User-Agent": C.UA, "Accept": accept, "Accept-Language": "ko-KR,ko;q=0.9,en;q=0.5"}
    if referer:
        h["Referer"] = referer
    req = urllib.request.Request(url, headers=h)
    try:
        with urllib.request.urlopen(req, timeout=timeout) as r:
            body = r.read(max_bytes)
            return r.status, body, dict(r.headers), r.geturl()
    except Exception as e:  # noqa: BLE001
        return getattr(e, "code", 0) or 0, str(e).encode()[:300], {}, url


def _area(html: str) -> str:
    """본문 영역만 잘라 사이트 크롬(배너·프로필·메뉴) 이미지를 거른다."""
    for rx in ARTICLE_RX:
        m = rx.search(html)
        if m and len(m.group(1)) > 200:
            return m.group(1)
    for rx in VIEW_RX:
        m = rx.search(html)
        if m:
            return m.group(1)
    return html


def _meta_image(html: str, base: str) -> str:
    for rx in META_RX:
        for m in rx.finditer(html):
            img = _abs(m.group(1), base)
            if img and not JUNK.search(img):
                return img
    return ""


def _body_images(html: str, base: str) -> list[str]:
    out = []
    for tag in IMG_RX.findall(_area(html)):
        cand = ""
        ms = ATTR_SRC.search(tag)
        if ms:
            cand = _abs(ms.group(1), base)
        if not cand:
            mset = ATTR_SRCSET.search(tag)
            if mset:
                first = mset.group(1).split(",")[0].strip().split(" ")[0]
                cand = _abs(first, base)
        if not cand or JUNK.search(cand) or cand.lower().endswith(".svg"):
            continue
        if cand not in out:
            out.append(cand)
        if len(out) >= 6:
            break
    return out


def _out_links(html: str, base: str) -> list[str]:
    out, seen = [], set()
    for href in ANCHOR_RX.findall(_area(html)):
        u = href.replace("&amp;", "&").strip()
        if u in seen:
            continue
        seen.add(u)
        h = host_of(u)
        if not h or any(s in h for s in SELF_HOSTS) or any(sk in u.lower() for sk in LINK_SKIP):
            continue
        out.append(u)
        if len(out) >= 3:
            break
    return out


def page_image(url: str) -> dict:
    """원문 글 1건 → {image, from, images, link, images_link, status, at}."""
    h = host_of(url)
    referer = "https://" + h + "/"
    st, body, headers, final = _fetch(url, referer=referer)
    if st != 200:
        return {"status": st, "image": "", "from": "", "images": [], "at": C.now_iso()}
    html = C.decode(body, headers)
    imgs = _body_images(html, final)
    og = _meta_image(html, final)
    if og:
        imgs = [og] + [x for x in imgs if x != og]
    links = _out_links(html, final)
    row = {"status": 200, "image": imgs[0] if imgs else "", "from": "og:image" if (og and imgs and imgs[0] == og) else ("img" if imgs else ""),
           "images": imgs[:4], "links": links, "at": C.now_iso()}
    # 글에 사진이 없으면 글 안의 판매 링크에서 OG 이미지를 읽는다(스팀·브랜드몰·네이버 등).
    if not row["image"]:
        for lk in links:
            lst, lbody, lheaders, lfinal = _fetch(lk, referer=url, timeout=12, max_bytes=250_000)
            if lst != 200:
                continue
            limg = _meta_image(C.decode(lbody, lheaders), lfinal)
            if limg:
                row.update({"image": limg, "from": "link:og", "link": lk})
                break
    return row


def _image_bytes(url: str, referer: str, timeout: int = 20) -> tuple[bytes | None, str]:
    """이미지 원본 바이트. urllib 로 안 되면 curl 로 한 번 더(퀘이사존 img2 는 TLS 지문으로 Python 을 403)."""
    st, body, headers, _ = _fetch(url, referer=referer, timeout=timeout, max_bytes=IMG_MAX,
                                  accept="image/avif,image/webp,image/*,*/*;q=0.8")
    ct = ""
    for k, v in headers.items():
        if k.lower() == "content-type":
            ct = str(v).split(";")[0].strip().lower()
    if st == 200 and len(body) >= 400 and ct.startswith("image/"):
        return body, ct
    import os
    import subprocess
    import tempfile

    tmp = ""
    try:
        fd, tmp = tempfile.mkstemp(suffix=".img")
        os.close(fd)
        r = subprocess.run(
            ["curl", "-sS", "-L", "--max-time", str(timeout), "-A", C.UA, "-e", referer,
             "-H", "Accept: image/avif,image/webp,image/*,*/*;q=0.8",
             "-o", tmp, "-w", "%{http_code} %{content_type}", url],
            capture_output=True, text=True, timeout=timeout + 8)
        parts = (r.stdout or "").strip().split(" ")
        code = parts[0] if parts else ""
        ctype = (parts[1] if len(parts) > 1 else "").split(";")[0].strip().lower()
        if code == "200" and ctype.startswith("image/"):
            data = Path(tmp).read_bytes()
            if len(data) >= 400:
                return data, ctype
    except Exception:  # noqa: BLE001
        pass
    finally:
        if tmp:
            try:
                os.unlink(tmp)
            except Exception:  # noqa: BLE001
                pass
    return None, ""


def mirror(url: str, media_dir: Path, media: dict, mirror_hosts: tuple[str, ...]) -> None:
    """클라우드가 못 받는 호스트의 이미지 원본을 media/<hash>.<ext> 로 내려받는다."""
    h = host_of(url)
    if not h:
        return
    if "*" not in mirror_hosts and not any(h == mh or h.endswith("." + mh) for mh in mirror_hosts):
        return
    if url in media and (media_dir / media[url]).exists():
        return
    ref_host = "quasarzone.com" if "quasarzone" in h else ("ruliweb.com" if "ruliweb" in h else h)
    if "eomisae" in h:
        ref_host = "eomisae.co.kr"
    body, ct = _image_bytes(url, "https://" + ref_host + "/")
    if not body:
        return
    ext = CT_EXT.get(ct, ".img")
    name = hashlib.sha1(url.encode()).hexdigest()[:16] + ext
    media_dir.mkdir(parents=True, exist_ok=True)
    dest = media_dir / name
    if not dest.exists():
        dest.write_bytes(body)
    media[url] = name


def load_json(path: Path, default):
    try:
        return json.loads(path.read_text(encoding="utf-8"))
    except Exception:  # noqa: BLE001
        return default


def main(argv=None) -> int:
    ap = argparse.ArgumentParser()
    ap.add_argument("--out", default=str(Path.home() / "Developer" / "hotdeal-kr"))
    ap.add_argument("--latest", default=str(C.ROOT / "data" / "hotdeals" / "latest.json"))
    ap.add_argument("--budget-s", type=float, default=80.0)
    ap.add_argument("--limit", type=int, default=250)
    ap.add_argument("--eomisae-delay", type=float, default=5.0)
    ap.add_argument("--mirror-hosts", default="*",
                    help="미러할 이미지 호스트(쉼표 목록, * = 클라우드가 못 받는 호스트까지 전부 미러)")
    ap.add_argument("--miss-ttl-h", type=float, default=6.0)
    args = ap.parse_args(argv)

    t0 = time.time()
    out = Path(args.out).expanduser()
    out.mkdir(parents=True, exist_ok=True)
    store_path = out / "img_pages.json"
    store = load_json(store_path, {}) or {}
    pages: dict = store.get("pages") or {}
    media: dict = store.get("media") or {}
    media_dir = out / "media"
    mirror_hosts = tuple(x.strip().lower() for x in args.mirror_hosts.split(",") if x.strip())

    latest = load_json(Path(args.latest), {}) or {}
    deals = latest.get("deals") or []

    # 1) 지금 딜에 쓰이는 이미지(딜이 이미 가진 것 + 원문 글에서 찾은 것)는 바로 미러한다.
    #    클라우드(미국 IP)는 퀘이사존·루리웹 이미지 호스트에 막히므로 아이맥이 원본을 내려받는다.
    keep: set[str] = set()
    for d in deals:
        img = d.get("image") or ""
        if img.startswith("http"):
            keep.add(img)
        row = pages.get(d.get("url") or "")
        if row and row.get("image"):
            keep.add(row["image"])
    mirrored = 0
    for img in list(keep):
        before = img in media
        mirror(img, media_dir, media, mirror_hosts)
        if not before and img in media:
            mirrored += 1

    # 2) 글 페이지에서 사진을 찾을 URL 큐 — 사진 없는 딜 우선, 루리웹 먼저(빠름) → 어미새(5초 간격).
    want: dict[str, str] = {}
    for d in deals:
        if d.get("image"):
            continue
        u = d.get("url") or ""
        if u and any(s in host_of(u) for s in ("eomisae.co.kr", "ruliweb.com")):
            want[u] = d.get("source") or ""
    kr_dir = C.ROOT / "data" / "hotdeals" / "kr"
    for f in sorted(kr_dir.glob("*.json")):
        data = load_json(f, {}) or {}
        for it in data.get("items") or []:
            u = it.get("url") or ""
            if u and any(s in host_of(u) for s in ("eomisae.co.kr", "ruliweb.com")) and u not in want:
                want[u] = it.get("source") or ""

    def fresh(u: str) -> bool:
        row = pages.get(u)
        if not row:
            return False
        if row.get("image"):
            return True
        try:
            import datetime
            at = datetime.datetime.fromisoformat(row.get("at") or "")
            age = (C.now_kst() - at).total_seconds() / 3600
            return age < args.miss_ttl_h
        except Exception:  # noqa: BLE001
            return False

    queue = [u for u in want if not fresh(u)]
    queue.sort(key=lambda u: (0 if "eomisae" not in host_of(u) else 1))
    queue = queue[: args.limit]

    tried = ok = 0
    last_hit = {"eomisae.co.kr": 0.0, "ruliweb.com": 0.0}
    for u in queue:
        if time.time() - t0 > args.budget_s:
            break
        hkey = "eomisae.co.kr" if "eomisae.co.kr" in host_of(u) else "ruliweb.com"
        wait = args.eomisae_delay if hkey == "eomisae.co.kr" else 1.2
        gap = time.time() - last_hit.get(hkey, 0.0)
        if gap < wait:
            time.sleep(min(wait - gap, 6.0))
        if time.time() - t0 > args.budget_s:
            break
        row = page_image(u)
        last_hit[hkey] = time.time()
        pages[u] = row
        tried += 1
        if row.get("image"):
            ok += 1
            keep.add(row["image"])
            mirror(row["image"], media_dir, media, mirror_hosts)

    # 오래된 항목 정리(최근 1500개만) + 참조하지 않는 미러 파일 삭제
    if len(pages) > 1500:
        for u in sorted(pages, key=lambda x: pages[x].get("at") or "")[: len(pages) - 1500]:
            pages.pop(u, None)
    # 최근 3시간 안에 찾은 페이지 사진도 남긴다(딜로 올라오기 전).
    import datetime

    recent_cut = (C.now_kst() - datetime.timedelta(hours=3)).isoformat()
    for row in pages.values():
        if (row.get("at") or "") >= recent_cut and row.get("image"):
            keep.add(row["image"])
    alive = {media[u] for u in keep if u in media}
    if len(alive) > 450 and media_dir.exists():
        recent = sorted(alive, key=lambda n: (media_dir / n).stat().st_mtime if (media_dir / n).exists() else 0, reverse=True)
        alive = set(recent[:450])
    if media_dir.exists():
        for f in media_dir.iterdir():
            if f.is_file() and f.name not in alive:
                try:
                    f.unlink()
                except Exception:  # noqa: BLE001
                    pass
    media = {u: f for u, f in media.items() if f in alive}
    store = {"updatedAt": C.now_iso(), "pages": pages, "media": media}
    tmp = store_path.with_suffix(".tmp")
    tmp.write_text(json.dumps(store, ensure_ascii=False), encoding="utf-8")
    tmp.replace(store_path)
    print(json.dumps({"ok": True, "at": C.now_iso(), "tried": tried, "found": ok, "queued": len(queue),
                      "mirrored": mirrored, "pages": len(pages), "media": len(media),
                      "sec": round(time.time() - t0, 1)}, ensure_ascii=False))
    return 0


if __name__ == "__main__":
    sys.exit(main())
