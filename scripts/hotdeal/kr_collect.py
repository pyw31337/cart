#!/usr/bin/env python3
"""한국 IP 수집기(iMac) — 뽐뿌(RSS)·루리웹·어미새만 모아 JSON 으로 남긴다.

집 아이맥에서 20~30분마다 launchd 로 돌리고, 결과 파일을 비공개 저장소의
`hotdeal-data` 브랜치로 올린다. 클라우드는 그 파일을 읽어 피드에 합친다.
(클라우드/미국 IP 에서는 루리웹 timeout·알구몬 챌린지·어미새 403 — 2026-12-08 실측)

    python3 scripts/hotdeal/kr_collect.py --out ~/Developer/macmini-workflow-handoff/mac-worker/hotdeal/latest
"""
from __future__ import annotations

import argparse
import json
import sys
import time
from pathlib import Path

sys.path.insert(0, str(Path(__file__).resolve().parent.parent))
from hotdeal import common as C  # noqa: E402
from hotdeal import sources as S  # noqa: E402


def main(argv=None) -> int:
    ap = argparse.ArgumentParser()
    ap.add_argument("--out", required=True, help="JSON 을 남길 디렉터리")
    ap.add_argument("--sources", default="ppomppu,ppomppu2,ruliweb,eomisae")
    ap.add_argument("--limit", type=int, default=35)
    args = ap.parse_args(argv)
    out = Path(args.out).expanduser()
    out.mkdir(parents=True, exist_ok=True)
    summary = {}
    for name in [s.strip() for s in args.sources.split(",") if s.strip()]:
        if name not in S.KR_SOURCES:
            summary[name] = {"error": "not a Korean-IP source"}
            continue
        mod = S.load(name)
        started = time.time()
        try:
            res = mod.fetch(name, limit=args.limit) if name.startswith("ppomppu") else mod.fetch(limit=args.limit)
        except Exception as e:
            res = {"status": 0, "items": [], "error": f"{type(e).__name__}: {e}"}
        items = res.get("items") or []
        C.write_json(out / f"{name}.json", {
            "source": name,
            "label": S.SOURCE_LABEL.get(name, name),
            "collectedAt": C.now_iso(),
            "status": res.get("status"),
            "error": res.get("error"),
            "count": len(items),
            "items": items,
        })
        summary[name] = {"status": res.get("status"), "count": len(items),
                         "sec": round(time.time() - started, 2), "error": res.get("error")}
        # 어미새는 Crawl-delay 5 를 지킨다.
        if name == "eomisae":
            time.sleep(5)
    print(json.dumps({"ok": True, "at": C.now_iso(), "out": str(out), "summary": summary}, ensure_ascii=False))
    return 0


if __name__ == "__main__":
    sys.exit(main())
