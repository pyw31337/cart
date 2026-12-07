#!/usr/bin/env python3
"""한국 IP(iMac) 수집분 가져오기 — 비공개 저장소 `hotdeal-data` 브랜치 → `data/hotdeals/kr/`.

아이맥은 20~30분마다 `scripts/hotdeal/kr_collect.py` 를 돌려 결과를 `hotdeal-data` 브랜치에 올린다.
클라우드는 이 스크립트로 그 파일만 받아 피드에 합친다(아이맥이 꺼져 있으면 마지막 수집분 그대로).

    python3 scripts/hotdeal/kr_import.py
    python3 scripts/hotdeal/kr_import.py --repo repos/macmini-workflow-handoff
"""
from __future__ import annotations

import argparse
import json
import subprocess
import sys
from pathlib import Path

sys.path.insert(0, str(Path(__file__).resolve().parent.parent))
from hotdeal import common as C  # noqa: E402
from hotdeal import sources as S  # noqa: E402

OUT = C.ROOT / "data" / "hotdeals" / "kr"


def _git(repo: Path, *args) -> str:
    return subprocess.run(["git", "-C", str(repo), *args], capture_output=True, text=True, timeout=60).stdout


def main(argv=None) -> int:
    ap = argparse.ArgumentParser()
    ap.add_argument("--repo", default=str(C.ROOT.parent / "macmini-workflow-handoff"))
    ap.add_argument("--branch", default="hotdeal-data")
    args = ap.parse_args(argv)
    repo = Path(args.repo)
    if not repo.exists():
        print(json.dumps({"ok": False, "error": f"repo not found: {repo}"}))
        return 1
    _git(repo, "fetch", "-q", "origin", f"+refs/heads/{args.branch}:refs/remotes/origin/{args.branch}")
    summary = {}
    for src in S.KR_SOURCES:
        path = f"mac-worker/hotdeal/latest/{src}.json"
        raw = _git(repo, "show", f"origin/{args.branch}:{path}")
        if not raw.strip():
            summary[src] = {"ok": False, "error": "not in branch"}
            continue
        try:
            data = json.loads(raw)
        except Exception as e:
            summary[src] = {"ok": False, "error": f"parse {e}"}
            continue
        C.write_json(OUT / f"{src}.json", data)
        summary[src] = {"ok": True, "count": data.get("count"), "collectedAt": data.get("collectedAt")}
    print(json.dumps({"ok": True, "at": C.now_iso(), "sources": summary}, ensure_ascii=False, indent=1))
    return 0


if __name__ == "__main__":
    sys.exit(main())
