#!/usr/bin/env python3
"""브라우저 하베스트 TSV → JSON 변환 (번개장터).

브라우저 세션에서 `id\t가격\t제목\t'N시간 전'` 줄을 받아 두고 이 스크립트로 JSON 을 만든다.
게시 시각은 하베스트 시각에서 역산한다(목록에 절대 시각이 없으므로).
"""
from __future__ import annotations

import argparse
import datetime
import json
from pathlib import Path

import sys
sys.path.insert(0, str(Path(__file__).resolve().parent.parent))
from hotdeal import common as C


def parse_delta(text: str):
    text = (text or "").strip()
    if not text:
        return None
    n = "".join(ch for ch in text.split(" ")[0] if ch.isdigit())
    if not n:
        return None
    n = int(n)
    if "분" in text:
        return datetime.timedelta(minutes=n)
    if "시간" in text:
        return datetime.timedelta(hours=n)
    if "일" in text:
        return datetime.timedelta(days=n)
    return None


def main(argv=None):
    ap = argparse.ArgumentParser()
    ap.add_argument("--tsv", required=True)
    ap.add_argument("--query", required=True)
    ap.add_argument("--out", required=True)
    ap.add_argument("--at", default=None, help="하베스트 시각(ISO). 기본 지금")
    args = ap.parse_args(argv)
    at = datetime.datetime.fromisoformat(args.at) if args.at else C.now_kst()
    listings = []
    for line in Path(args.tsv).read_text(encoding="utf-8").splitlines():
        if not line.strip():
            continue
        parts = line.split("\t")
        if len(parts) < 3:
            continue
        pid, price, title = parts[0], parts[1], parts[2]
        posted = parts[3] if len(parts) > 3 else ""
        delta = parse_delta(posted)
        listings.append({
            "id": pid,
            "title": title.strip(),
            "price": int(price) if price.strip().isdigit() else None,
            "postedAt": (at - delta).replace(microsecond=0).isoformat() if delta else None,
            "postedText": posted.strip() or None,
            "region": None,
            "url": f"https://m.bunjang.co.kr/products/{pid}",
            "image": None,
        })
    out = Path(args.out)
    out.parent.mkdir(parents=True, exist_ok=True)
    payload = {
        "source": "bunjang",
        "query": args.query,
        "harvestedAt": at.replace(microsecond=0).isoformat(),
        "note": "브라우저(한국 exit)에서 m.bunjang.co.kr 키워드 검색 목록을 읽어 뽑은 하베스트. 광고 행은 뺐다.",
        "listings": listings,
    }
    out.write_text(json.dumps(payload, ensure_ascii=False, indent=1) + "\n", encoding="utf-8")
    print(json.dumps({"ok": True, "query": args.query, "n": len(listings), "out": str(out)}, ensure_ascii=False))


if __name__ == "__main__":
    main()
