#!/usr/bin/env python3
"""iMac 수집 사이클 — 한국 IP 소스 전부를 한 번에, 락 1개로 직렬 실행.

    python3 scripts/hotdeal/imac_run.py                 # 수집 + hotdeal-data 업로드
    python3 scripts/hotdeal/imac_run.py --no-push       # 수집만
    python3 scripts/hotdeal/imac_run.py --force-browser  # 퀘이사존·번개장터도 지금 수집

하는 일(순서 고정, 겹치지 않음)
  1) `~/Development/cart-hotdeal` 을 origin/main 으로 맞춘다(공개 저장소, 인증 불필요)
  2) curl 소스: 뽐뿌(RSS)·루리웹·어미새(`kr_collect.py`) + 에누리 판매처별 가격(`prices/imac_prices.py`) → `~/Developer/hotdeal-kr/*.json`
  3) 브라우저 소스: 퀘이사존(30분 주기)·번개장터 검색어 순환(3시간 주기) — `browser_harvest.py`
  4) 결과를 비공개 저장소 `hotdeal-data` 브랜치로 올린다(/tmp 별도 클론 — 워커 체크아웃은 건드리지 않는다)

메모리 안전
  · 한 사이클에 무거운 프로세스는 하나뿐이다(`fcntl` 잠금 `~/lets_ingest_logs/hotdeal.lock`).
    `com.pyw31337.hotdeal-kr` LaunchAgent 가 이 스크립트를 돌리고, 브라우저 수집기와 curl 수집기도
    같은 락을 쓰므로 사람이 따로 돌려도 겹치지 않는다.
  · 브라우저는 headless·단일 페이지로 잠깐만 뜨고 즉시 닫는다(`browser_harvest.py`).
"""
from __future__ import annotations

import argparse
import datetime
import json
import os
import shutil
import subprocess
import sys
import time
from pathlib import Path

sys.path.insert(0, str(Path(__file__).resolve().parent.parent))
from hotdeal import common as C  # noqa: E402

HOME = Path(os.path.expanduser("~"))
WORK = HOME / "Developer" / "cart-hotdeal"
OUT = HOME / "Developer" / "hotdeal-kr"
LOG_DIR = HOME / "lets_ingest_logs"
STATE = OUT / "imac-state.json"
LOCK = LOG_DIR / "hotdeal.lock"
MWH = HOME / "Developer" / "macmini-workflow-handoff"
VENV_PY = HOME / "Developer" / ".hotdeal-venv" / "bin" / "python"
QS_EVERY_MIN = 30
BJ_EVERY_MIN = 180
BJ_QUERIES = 3


def sh(cmd: str, cwd: Path | None = None, timeout: int = 300) -> subprocess.CompletedProcess:
    return subprocess.run(cmd, shell=True, cwd=str(cwd) if cwd else None, capture_output=True, text=True, timeout=timeout)


def read_state() -> dict:
    try:
        return json.loads(STATE.read_text(encoding="utf-8"))
    except Exception:  # noqa: BLE001
        return {}


def ago_min(ts: str | None) -> float:
    if not ts:
        return 1e9
    try:
        return (datetime.datetime.now(datetime.timezone.utc) - datetime.datetime.fromisoformat(ts)).total_seconds() / 60
    except Exception:  # noqa: BLE001
        return 1e9


def main(argv=None) -> int:
    ap = argparse.ArgumentParser()
    ap.add_argument("--no-push", action="store_true")
    ap.add_argument("--force-browser", action="store_true")
    ap.add_argument("--no-browser", action="store_true")
    ap.add_argument("--no-prices", action="store_true")
    args = ap.parse_args(argv)

    LOG_DIR.mkdir(parents=True, exist_ok=True)
    lock_fh = open(LOCK, "a+")
    try:
        import fcntl

        fcntl.flock(lock_fh.fileno(), fcntl.LOCK_EX | fcntl.LOCK_NB)
    except Exception:  # noqa: BLE001
        print(json.dumps({"ok": False, "skipped": "locked", "at": C.now_iso()}, ensure_ascii=False))
        return 0

    started = time.time()
    state = read_state()
    report: dict = {"ok": True, "at": C.now_iso(), "steps": {}}
    try:
        OUT.mkdir(parents=True, exist_ok=True)
        # 1) 저장소 맞추기
        if not (WORK / ".git").exists():
            sh("git clone -q --depth 1 https://github.com/pyw31337/cart.git cart-hotdeal", cwd=WORK.parent, timeout=180)
        sync = sh("git fetch -q --depth 1 origin main && git reset -q --hard origin/main", cwd=WORK, timeout=120)
        report["steps"]["sync"] = {"rc": sync.returncode, "head": sh("git log --oneline -1", cwd=WORK).stdout.strip()[:80]}

        # 2) curl 소스
        t = time.time()
        r = sh("nice -n 10 python3 scripts/hotdeal/kr_collect.py --out '%s'" % OUT, cwd=WORK, timeout=240)
        try:
            summary = json.loads(r.stdout.strip().splitlines()[-1]) if r.stdout.strip() else {}
        except Exception:  # noqa: BLE001
            summary = {"raw": r.stdout[-300:]}
        report["steps"]["kr_collect"] = {"rc": r.returncode, "sec": round(time.time() - t, 1),
                                         "summary": summary.get("summary") or summary.get("raw"), "err": r.stderr[-200:]}

        # 2-2) 썸네일 찾기 — 어미새·루리웹 원문 글의 og:image/본문 이미지/판매 링크 OG,
        #      클라우드가 못 받는 퀘이사존 이미지 미러(media/). HOTDEAL_IMG_BUDGET 로 첫 백필 시간을 늘린다.
        t = time.time()
        try:
            budget = int(float(os.environ.get("HOTDEAL_IMG_BUDGET", "70")))
            r = sh("nice -n 10 python3 scripts/hotdeal/kr_images.py --out '%s' --budget-s %d" % (OUT, budget),
                   cwd=WORK, timeout=max(240, budget + 150))
            line = r.stdout.strip().splitlines()[-1] if r.stdout.strip() else "{}"
            try:
                im = json.loads(line)
            except Exception:  # noqa: BLE001
                im = {"raw": line[-200:]}
            report["steps"]["kr_images"] = {"rc": r.returncode, "sec": round(time.time() - t, 1),
                                            **({k: v for k, v in im.items() if k != "at"}),
                                            "err": r.stderr[-200:]}
        except Exception as e:  # noqa: BLE001
            report["steps"]["kr_images"] = {"rc": -1, "sec": round(time.time() - t, 1),
                                            "error": "%s: %s" % (type(e).__name__, str(e)[:200])}

        # 2-3) 판매처별 가격 — 에누리 카탈로그(클라우드 403)에서 카드할인·배송비 포함 가격을 매일 한 점씩.
        #      사이클마다 예산 안에서 '오늘 아직 안 읽은 것 중 가장 오래된 상품'부터 읽는다.
        if not args.no_prices:
            t = time.time()
            try:
                budget = int(float(os.environ.get("PRICES_BUDGET", "80")))
                r = sh("nice -n 10 python3 scripts/prices/imac_prices.py --out '%s' --budget-s %d" % (OUT, budget),
                       cwd=WORK, timeout=budget + 90)
                line = r.stdout.strip().splitlines()[-1] if r.stdout.strip() else "{}"
                try:
                    pr = json.loads(line)
                except Exception:  # noqa: BLE001
                    pr = {"raw": line[-200:]}
                report["steps"]["prices"] = {"rc": r.returncode, "sec": round(time.time() - t, 1),
                                             **({k: v for k, v in pr.items() if k != "sec"}), "err": r.stderr[-200:]}
            except Exception as e:  # noqa: BLE001
                report["steps"]["prices"] = {"rc": -1, "sec": round(time.time() - t, 1),
                                             "error": "%s: %s" % (type(e).__name__, str(e)[:200])}

        # 3) 브라우저 소스 (퀘이사존 30분, 번개장터 3시간 — 필요할 때만)
        if not args.no_browser:
            need_q = args.force_browser or ago_min(state.get("lastQuasarzone")) >= QS_EVERY_MIN
            need_b = args.force_browser or ago_min(state.get("lastBunjang")) >= BJ_EVERY_MIN
            if need_q or need_b:
                parts = []
                if need_q:
                    parts.append("quasarzone")
                if need_b:
                    parts.append("bunjang")
                srcs = ",".join(parts)
                py = str(VENV_PY) if VENV_PY.exists() else "python3"
                if not VENV_PY.exists():
                    report["steps"]["browser"] = {"rc": -1, "error": "venv 없음 — mac-worker/probe/pw_install.sh 먼저 실행"}
                else:
                    t = time.time()
                    cmd = ("nice -n 10 '%s' scripts/hotdeal/browser_harvest.py --sources %s --no-lock "
                           "--max-queries %d --budget-s 180 --out '%s'" % (py, srcs, BJ_QUERIES, OUT))
                    r = sh(cmd, cwd=WORK, timeout=260)
                    line = r.stdout.strip().splitlines()[-1] if r.stdout.strip() else "{}"
                    try:
                        b = json.loads(line)
                    except Exception:  # noqa: BLE001
                        b = {"raw": line[-300:]}
                    report["steps"]["browser"] = {"rc": r.returncode, "sec": round(time.time() - t, 1),
                                                  "ok": b.get("ok"), "sources": b.get("sources"),
                                                  "robots": b.get("robots"), "mem": b.get("mem"),
                                                  "error": b.get("error"), "err": r.stderr[-200:]}
                    if need_q:
                        state["lastQuasarzone"] = C.now_iso()
                    if need_b:
                        state["lastBunjang"] = C.now_iso()
        # 4) 업로드
        if not args.no_push:
            t = time.time()
            tmp = Path("/tmp/mwh-data")
            if not (tmp / ".git").exists():
                shutil.rmtree(tmp, ignore_errors=True)
                sh("git clone -q https://github.com/pyw31337/macmini-workflow-handoff.git mwh-data", cwd="/tmp", timeout=180)
            sh("git fetch -q origin hotdeal-data || true", cwd=tmp)
            br = sh("git checkout -q -B hotdeal-data origin/hotdeal-data || git checkout -q -B hotdeal-data origin/main", cwd=tmp)
            dest = tmp / "mac-worker" / "hotdeal" / "latest"
            shutil.rmtree(dest, ignore_errors=True)
            shutil.copytree(OUT, dest, ignore=shutil.ignore_patterns(".venv", "*.log", "__pycache__", "imac-state.json"))
            sh("git add -A mac-worker/hotdeal", cwd=tmp)
            msg = "hotdeal(kr): %s" % datetime.datetime.now().strftime("%Y-%m-%dT%H:%M:%S%z")
            commit = sh("git -c user.name=mac-worker -c user.email=mac-worker@local commit -q -m '%s'" % msg, cwd=tmp)
            push = sh("git push -q origin hotdeal-data", cwd=tmp, timeout=120)
            report["steps"]["push"] = {"rc": push.returncode, "sec": round(time.time() - t, 1),
                                       "committed": commit.returncode == 0, "err": (push.stderr or "")[-200:]}
            if push.returncode != 0:
                # 업로드가 실패하면 클라우드 피드는 이전 하베스트로 남는다 — 성공으로 보고하지 않는다.
                report["ok"] = False
                state["lastPushOk"] = False
            else:
                state["lastPushOk"] = True
    except Exception as e:  # noqa: BLE001
        report["ok"] = False
        report["error"] = "%s: %s" % (type(e).__name__, str(e)[:200])
    finally:
        state["lastRun"] = C.now_iso()
        state["lastOk"] = report.get("ok")
        try:
            STATE.write_text(json.dumps(state, ensure_ascii=False, indent=1), encoding="utf-8")
        except Exception:  # noqa: BLE001
            pass
        try:
            lock_fh.close()
        except Exception:  # noqa: BLE001
            pass
    report["total_sec"] = round(time.time() - started, 1)
    print(json.dumps(report, ensure_ascii=False))
    return 0 if report.get("ok") else 1


if __name__ == "__main__":
    sys.exit(main())
