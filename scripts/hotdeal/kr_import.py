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
HARVEST = C.ROOT / "data" / "hotdeals" / "harvest"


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
    # 브라우저 하베스트(퀘이사존·번개장터) — 아이맥 Playwright 가 올린 latest/harvest/*.json
    harvest = {}
    names = _git(repo, "-c", "core.quotepath=false", "ls-tree", "-r", "--name-only",
                 f"origin/{args.branch}", "mac-worker/hotdeal/latest/harvest").splitlines()
    names = [n.strip().strip('"') for n in names]
    for name in names:
        base = name.rsplit("/", 1)[-1]
        if not (base.startswith("quasarzone-") or base.startswith("bunjang-")) or not base.endswith(".json"):
            continue
        raw = _git(repo, "show", f"origin/{args.branch}:{name}")
        if not raw.strip():
            continue
        try:
            data = json.loads(raw)
        except Exception as e:  # noqa: BLE001
            harvest[base] = {"ok": False, "error": f"parse {e}"}
            continue
        HARVEST.mkdir(parents=True, exist_ok=True)
        C.write_json(HARVEST / base, data)
        harvest[base] = {"ok": True, "n": len(data.get("listings") or []), "at": data.get("harvestedAt")}
        # 같은 검색어의 옛 하베스트는 남기지 않는다(최신 2개만).
        if base.startswith("bunjang-"):
            slug = "-".join(base.split("-")[:1] + base.split("-")[1:-1])
            olds = sorted(HARVEST.glob(slug + "-*.json"))[:-2]
            for f in olds:
                f.unlink(missing_ok=True)
    # 썸네일 페이지 캐시·미러 이미지 — 아이맥이 한국 IP 로 읽은 원문 글 사진(img_pages.json + media/)
    raw = _git(repo, "show", f"origin/{args.branch}:mac-worker/hotdeal/latest/img_pages.json")
    if raw.strip():
        try:
            data = json.loads(raw)
            C.write_json(OUT / "img_pages.json", data)
            mdir = OUT / "media"
            mdir.mkdir(parents=True, exist_ok=True)
            got = 0
            for _u, name in (data.get("media") or {}).items():
                if not name or "/" in name or "\\" in name:
                    continue
                dest = mdir / name
                if dest.exists():
                    continue
                blob = subprocess.run(["git", "-C", str(repo), "show",
                                       f"origin/{args.branch}:mac-worker/hotdeal/latest/media/{name}"],
                                      capture_output=True, timeout=60).stdout
                if blob:
                    dest.write_bytes(blob)
                    got += 1
            summary["img_pages"] = {"ok": True, "pages": len(data.get("pages") or {}),
                                    "media": len(data.get("media") or {}), "new_media": got}
        except Exception as e:  # noqa: BLE001
            summary["img_pages"] = {"ok": False, "error": f"parse {e}"}
    # 판매처별 가격(에누리, 카드할인·배송비 포함) — 아이맥 imac_prices.py 가 올린 latest/prices/*.json
    try:
        pdir = C.ROOT / "data" / "hotdeals" / "kr" / "prices"
        names = [n.strip().strip('"') for n in _git(repo, "-c", "core.quotepath=false", "ls-tree", "-r", "--name-only",
                                                    f"origin/{args.branch}", "mac-worker/hotdeal/latest/prices").splitlines()]
        got = 0
        for name in names:
            if not name.endswith(".json"):
                continue
            raw = _git(repo, "show", f"origin/{args.branch}:{name}")
            if raw.strip():
                pdir.mkdir(parents=True, exist_ok=True)
                (pdir / name.rsplit("/", 1)[-1]).write_text(raw, encoding="utf-8")
                got += 1
        summary["prices"] = {"ok": True, "files": got}
    except Exception as e:  # noqa: BLE001
        summary["prices"] = {"ok": False, "error": str(e)[:120]}
    print(json.dumps({"ok": True, "at": C.now_iso(), "sources": summary, "harvest": harvest},
                     ensure_ascii=False, indent=1))
    return 0


if __name__ == "__main__":
    sys.exit(main())
