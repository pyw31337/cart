#!/usr/bin/env python3
"""핫딜 수집 감시 — 소스가 멈추면 바로 알린다(사용자 원칙: 멈춘 것을 나중에 알게 되는 것 금지).

- 소스별 `data/hotdeals/sources.json`: 마지막 성공 시각·연속 실패 횟수.
- 판정: ①연속 2회 이상 실패 ②마지막 성공이 3시간 넘음 → alert_event(kind='hotdeal-source') 기록.
  같은 소스에 대해 6시간에 한 번만 알린다(dedupe_key).
- 발송은 기존 스크립트가 맡는다: node scripts/send_alerts.mjs --send --push-only --kinds hotdeal-source

    python3 scripts/hotdeal/watchdog.py            # 판정만
    python3 scripts/hotdeal/watchdog.py --write    # alert_event 기록
"""
from __future__ import annotations

import argparse
import json
import sys
from datetime import datetime, timedelta
from pathlib import Path

sys.path.insert(0, str(Path(__file__).resolve().parent.parent))
from hotdeal import common as C  # noqa: E402

DATA = C.ROOT / "data" / "hotdeals"


def main(argv=None) -> int:
    ap = argparse.ArgumentParser()
    ap.add_argument("--write", action="store_true")
    ap.add_argument("--stale-hours", type=float, default=3)
    args = ap.parse_args(argv)
    sources = C.read_json(DATA / "sources.json", {}) or {}
    now = C.now_kst()
    problems = []
    for name, h in sources.items():
        fails = int(h.get("fails") or 0)
        last_ok = h.get("lastSuccess")
        stale = False
        if last_ok:
            try:
                stale = (now - datetime.fromisoformat(last_ok)) > timedelta(hours=args.stale_hours)
            except Exception:
                stale = False
        if fails >= 2 or stale or not last_ok:
            problems.append({
                "source": name,
                "label": h.get("label") or name,
                "fails": fails,
                "lastSuccess": last_ok,
                "status": h.get("status"),
                "error": h.get("error"),
            })
    out = {"ok": True, "checkedAt": C.now_iso(), "sources": len(sources), "problems": problems}
    print(json.dumps(out, ensure_ascii=False, indent=1))
    if args.write and problems:
        # alert_event 기록은 node 쪽 D1 클라이언트를 쓴다(토큰·SQL 한 곳).
        js = DATA / "_watchdog_events.json"
        C.write_json(js, problems)
        import subprocess
        subprocess.run(["node", str(C.ROOT / "scripts/hotdeal/watchdog_record.mjs"), str(js)], check=False)
    return 0


if __name__ == "__main__":
    sys.exit(main())
