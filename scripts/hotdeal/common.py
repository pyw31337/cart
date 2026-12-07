"""수집 공용 — HTTP 1회 요청, UA, 캐시, robots 준수 목록.

수집기는 쓰기가 없다. 응답이 오면 정적 JSON 으로만 남긴다.
같은 사이트에 짧은 간격으로 연속 요청하지 않는다(소스 모듈이 간격을 지킨다).
"""
from __future__ import annotations

import gzip
import json
import re
import time
import urllib.error
import urllib.request
from datetime import datetime, timedelta, timezone
from html import unescape
from pathlib import Path

KST = timezone(timedelta(hours=9))
KST_NAME = "Asia/Seoul"
UA = ("Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/605.1.15 "
      "(KHTML, like Gecko) Version/17.0 Safari/605.1.15")
ROOT = Path(__file__).resolve().parents[2]

# 수집 금지 — robots 정책으로 코드에도 상수로 둔다.
FORBIDDEN = {
    "fmkorea.com": "robots.txt User-agent: * Disallow: / (2026-12-08 실측)",
    "coolenjoy.net": "robots.txt User-agent: * Disallow: / (Googlebot·Yeti만 허용)",
    "danawa.com": "자동 요청 차단(Akamai 403)",
    "www.daangn.com/kr/buy-sell/s/": "robots.txt Disallow: 검색 경로",
}


def now_kst() -> datetime:
    return datetime.now(KST)


def now_iso() -> str:
    return now_kst().replace(microsecond=0).isoformat()


def http_get(url: str, *, referer: str | None = None, timeout: int = 25, headers: dict | None = None,
             retries: int = 1, allow_gzip: bool = True) -> tuple[int, bytes, dict]:
    """GET 1회(+재시도 1). (status, body_bytes, headers) — 예외는 상태 0 으로 돌려준다."""
    if not url.startswith("http"):
        raise ValueError("url must be http(s)")
    h = {
        "User-Agent": UA,
        "Accept": "text/html,application/xhtml+xml,application/xml;q=0.9,*/*;q=0.8",
        "Accept-Language": "ko-KR,ko;q=0.9,en;q=0.5",
        "Accept-Encoding": "gzip" if allow_gzip else "identity",
        "Cache-Control": "no-cache",
    }
    if referer:
        h["Referer"] = referer
    if headers:
        h.update(headers)
    last = (0, b"", {})
    for attempt in range(retries + 1):
        req = urllib.request.Request(url, headers=h)
        try:
            with urllib.request.urlopen(req, timeout=timeout) as r:
                body = r.read()
                if r.headers.get("Content-Encoding") == "gzip" and allow_gzip:
                    body = gzip.decompress(body)
                return r.status, body, dict(r.headers)
        except urllib.error.HTTPError as e:
            return e.code, e.read()[:20000], dict(e.headers or {})
        except Exception as e:  # timeout·DNS·reset
            last = (0, str(e).encode()[:400], {})
            if attempt < retries:
                time.sleep(1.5)
    return last


def decode(body: bytes, headers=None) -> str:
    enc = "utf-8"
    ct = (headers or {}).get("Content-Type") or (headers or {}).get("content-type") or ""
    m = re.search(r"charset=([\w-]+)", ct, re.I)
    if m:
        enc = m.group(1).lower()
    for e in ([enc] if enc else []) + ["utf-8", "euc-kr", "cp949"]:
        try:
            return body.decode(e, errors="strict")
        except Exception:
            continue
    return body.decode("utf-8", errors="replace")


TAG_RE = re.compile(r"<[^>]+>")


def text_of(html: str) -> str:
    t = re.sub(r"<(script|style)[^>]*>.*?</\1>", " ", html, flags=re.S | re.I)
    t = TAG_RE.sub(" ", t)
    t = unescape(t)
    return re.sub(r"\s+", " ", t).strip()


def strip_tags(s: str) -> str:
    return text_of(s or "")


def parse_kst(value: str, fmt: str = "%Y-%m-%d %H:%M:%S", *, assume_kst=True) -> str | None:
    if not value:
        return None
    value = value.strip()
    try:
        dt = datetime.strptime(value, fmt)
        if assume_kst:
            dt = dt.replace(tzinfo=KST)
        return dt.isoformat()
    except Exception:
        return None


def rss_time(value: str) -> str | None:
    """RSS pubDate(RFC1123, GMT) → KST ISO."""
    if not value:
        return None
    from email.utils import parsedate_to_datetime

    try:
        dt = parsedate_to_datetime(value.strip())
        return dt.astimezone(KST).replace(microsecond=0).isoformat()
    except Exception:
        return None


def read_json(path: str | Path, default=None):
    p = Path(path) if not str(path).startswith("/") else Path(path)
    try:
        return json.loads(Path(p).read_text(encoding="utf-8"))
    except Exception:
        return default


def write_json(path: str | Path, data) -> None:
    p = Path(path)
    p.parent.mkdir(parents=True, exist_ok=True)
    tmp = p.with_suffix(p.suffix + ".tmp")
    tmp.write_text(json.dumps(data, ensure_ascii=False, indent=1) + "\n", encoding="utf-8")
    tmp.replace(p)


def kst_today() -> str:
    return now_kst().strftime("%Y-%m-%d")


def ago_iso(minutes: int) -> str:
    return (now_kst() - timedelta(minutes=minutes)).replace(microsecond=0).isoformat()
