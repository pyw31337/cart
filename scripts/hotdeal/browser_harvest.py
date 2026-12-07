#!/usr/bin/env python3
"""퀘이사존(핫딜)·번개장터(중고) 브라우저 수집기 — 집 iMac 의 Playwright(한국 IP).

왜 브라우저인가 (2026-12-08 iMac 실측)
  · 퀘이사존 `/bbs/qb_saleinfo`: 서버 HTML 은 Cloudflare 확인(403, 50KB 챌린지). 실제 브라우저로 열면
    목록 33행이 서버 렌더로 내려온다 — 챌린지만 브라우저가 넘긴다.
  · 번개장터: SPA 라서 서버 HTML 에 목록이 없고, 내부 검색 API(`find_v2.json`)는 404,
    `/keywords/<검색어>` 는 브라우저에서 매물 카드가 렌더된다.

메모리 안전장치 (iMac 은 16GB 이고 상시 메모리 압력이 높다)
  · headless, 컨텍스트 1개·페이지 1개, 이미지·미디어·폰트·스타일시트 차단, 뷰포트 고정
  · 전체 예산(`--budget-s`, 기본 180초) 초과 시 SIGALRM 으로 즉시 중단하고 finally 에서 `browser.close()`
  · 같은 락(`~/lets_ingest_logs/hotdeal.lock`)을 kr_collect 사이클과 공유해 동시에 뜨지 않는다
  · 실행 1회에 퀘이사존 1회 + 번개장터 검색어 2개(순환)만 연다 — 페이지 수를 고정한다

로봇 정책
  · 시작할 때 두 사이트의 robots.txt 를 브라우저로 읽어(24시간 캐시) 금지 경로면 열지 않는다.
  · 확인하지 못하면(챌린지 등) `unknown` 으로 남기고, 저빈도(30분 1회)만 유지한다.

    python3 scripts/hotdeal/browser_harvest.py --sources all --out ~/Developer/hotdeal-kr
    python3 scripts/hotdeal/browser_harvest.py --sources quasarzone --print
"""
from __future__ import annotations

import argparse
import datetime
import json
import os
import re
import signal
import sys
import time
from pathlib import Path

sys.path.insert(0, str(Path(__file__).resolve().parent.parent))
from hotdeal import common as C  # noqa: E402

HARVEST = C.ROOT / "data" / "hotdeals" / "harvest"
JS_FILE = Path(__file__).resolve().parent / "browser_harvest.js"
LOCK_PATH = Path(os.path.expanduser("~/lets_ingest_logs/hotdeal.lock"))
UA = ("Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/537.36 "
      "(KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36")

QS_URL = "https://quasarzone.com/bbs/qb_saleinfo"
BJ_URL = "https://m.bunjang.co.kr/keywords/%s"  # 검색어는 반드시 URL 인코딩해서 넣는다
ROBOTS_CACHE = HARVEST / "robots-cache.json"


class Budget(Exception):
    pass


def _slug(s: str) -> str:
    return re.sub(r"[^a-z0-9가-힣]+", "-", (s or "").strip().lower()).strip("-")


def take_lock():
    """다른 수집기(핫딜 크론)와 겹치지 않게 비차단 배타 잠금. 못 잡으면 None."""
    LOCK_PATH.parent.mkdir(parents=True, exist_ok=True)
    fh = open(LOCK_PATH, "a+")
    try:
        import fcntl

        fcntl.flock(fh.fileno(), fcntl.LOCK_EX | fcntl.LOCK_NB)
    except Exception:  # noqa: BLE001
        fh.close()
        return None
    return fh


def _robots_match(pattern: str, path: str) -> bool:
    """robots 패턴(* 와일드카드, $ 끝 고정)과 경로를 정규식으로 비교."""
    pat = pattern
    anchored = pat.endswith("$")
    pat = pat.rstrip("$")
    rx = "^" + re.escape(pat).replace(r"\*", ".*") + ("$" if anchored else "")
    return re.match(rx, path) is not None


def robots_allowed(page, origin: str, path: str, log: list) -> str:
    """robots.txt 를 브라우저로 읽어 경로 허용 여부를 판단. 반환: allow|deny|unknown.

    Chromium 은 `*` 그룹만 본다(우리 UA 는 일반 브라우저). 규칙은 표준대로
    **가장 길게 매칭된 규칙**이 이기고, 길이가 같으면 Allow 가 이긴다.
    """
    cache = {}
    if ROBOTS_CACHE.exists():
        try:
            cache = json.loads(ROBOTS_CACHE.read_text(encoding="utf-8"))
        except Exception:  # noqa: BLE001
            cache = {}
    entry = cache.get(origin)
    if not entry or time.time() - entry.get("fetched", 0) > 86400:
        text, status = "", 0
        try:
            resp = page.goto(origin + "/robots.txt", wait_until="domcontentloaded", timeout=20000)
            status = resp.status if resp else 0
            text = page.inner_text("body")[:12000]
        except Exception as e:  # noqa: BLE001
            log.append({"robots": origin, "error": str(e)[:120]})
        if status == 200 and "user-agent" in text.lower():
            cache[origin] = {"fetched": time.time(), "status": status, "text": text}
            try:
                ROBOTS_CACHE.parent.mkdir(parents=True, exist_ok=True)
                ROBOTS_CACHE.write_text(json.dumps(cache, ensure_ascii=False, indent=1), encoding="utf-8")
            except Exception:  # noqa: BLE001
                pass
            log.append({"robots": origin, "fetched": status, "bytes": len(text)})
            entry = cache[origin]
        else:
            log.append({"robots": origin, "blocked": status})
            return "unknown"
    text = (entry or {}).get("text") or ""

    groups, cur = [], None
    for raw in text.splitlines():
        line = raw.split("#")[0].strip()
        if not line:
            continue
        k, _, v = line.partition(":")
        k, v = k.strip().lower(), v.strip()
        if k == "user-agent":
            if cur is None or cur["rules"]:
                cur = {"ua": [], "rules": []}
                groups.append(cur)
            cur["ua"].append(v.lower())
        elif k in ("allow", "disallow") and cur is not None:
            cur["rules"].append((k, v))
    star = next((g for g in groups if "*" in g["ua"]), None)
    if not star:
        return "unknown"
    best = None
    for kind, pat in star["rules"]:
        if not pat:
            continue
        if _robots_match(pat, path):
            score = (len(pat), 1 if kind == "allow" else 0)
            if best is None or score > best[0]:
                best = (score, kind, pat)
    if best is None:
        return "allow"
    return "allow" if best[1] == "allow" else "deny"


def _evaluate(page, fn: str) -> dict:
    """browser_harvest.js 의 추출 함수를 페이지 안에서 실행한다(단일 출처).

    파일은 node 스크립트라 첫 줄 shebang(`#!`)이 있다 — 함수 본문에 넣으면 문법 오류가 나므로 뺀다.
    """
    src = JS_FILE.read_text(encoding="utf-8")
    src = "\n".join(line for line in src.splitlines() if not line.startswith("#!"))
    return page.evaluate("() => {\n" + src + "\nreturn " + fn + "();\n}")


def wait_rows(page, selector: str, deadline: float, min_count: int = 3) -> int:
    count = 0
    while time.time() < deadline:
        try:
            count = page.eval_on_selector_all(selector, "els => els.length")
        except Exception:  # noqa: BLE001
            count = 0
        if count >= min_count:
            return count
        page.wait_for_timeout(2500)
    return count


def harvest_quasarzone(page, deadline: float, log: list) -> dict:
    t0 = time.time()
    resp = page.goto(QS_URL, wait_until="domcontentloaded", timeout=45000)
    status = resp.status if resp else 0
    n = wait_rows(page, ".v2-list-row--hotdeal", min(deadline, time.time() + 30))
    if n == 0:
        title = ""
        try:
            title = page.title()
        except Exception:  # noqa: BLE001
            pass
        return {"source": "quasarzone", "status": status, "listings": [], "error": "목록 0행(챌린지 미통과?) title=%s" % title[:60],
                "sec": round(time.time() - t0, 1)}
    data = _evaluate(page, "extractQuasarzone")
    data["status"] = status
    data["sec"] = round(time.time() - t0, 1)
    log.append({"quasarzone": {"status": status, "rows": len(data.get("listings") or []), "sec": data["sec"]}})
    return data


def harvest_bunjang(page, query: str, deadline: float, log: list) -> dict:
    t0 = time.time()
    q = query.strip()
    from urllib.parse import quote

    resp = page.goto(BJ_URL % quote(q), wait_until="domcontentloaded", timeout=45000)
    status = resp.status if resp else 0
    n = wait_rows(page, 'a[href*="/products/"]', min(deadline, time.time() + 22), min_count=4)
    data = {"source": "bunjang", "query": q, "status": status, "listings": [],
            "harvestedAt": datetime.datetime.now(datetime.timezone.utc).astimezone().isoformat(timespec="seconds")}
    if n:
        got = _evaluate(page, "extractBunjang")
        data["listings"] = got.get("listings") or []
    else:
        data["error"] = "카드 0건"
    data["sec"] = round(time.time() - t0, 1)
    log.append({"bunjang": {"query": q, "status": status, "cards": n, "kept": len(data["listings"]), "sec": data["sec"]}})
    return data


def rotate_queries(max_n: int) -> list[str]:
    from hotdeal import used as U  # noqa: E402

    qs = [m["query"] for m in U.MODELS]
    slot = int(time.time() // 1200)  # 20분 사이클마다 다음 묶음
    start = (slot * max_n) % len(qs)
    return [qs[(start + i) % len(qs)] for i in range(max_n)]


def main(argv=None) -> int:
    ap = argparse.ArgumentParser()
    ap.add_argument("--sources", default="all", help="all|quasarzone|bunjang")
    ap.add_argument("--out", default="", help="수집 JSON 을 복사할 디렉터리(hotdeal-data 업로드용)")
    ap.add_argument("--data-dir", default=str(HARVEST), help="하베스트 파일을 남길 디렉터리")
    ap.add_argument("--queries", default="", help="번개장터 검색어(쉼표). 비우면 모델 목록 순환")
    ap.add_argument("--max-queries", type=int, default=2)
    ap.add_argument("--budget-s", type=int, default=180, help="전체 시간 예산(초). 넘으면 즉시 종료")
    ap.add_argument("--print", dest="print_only", action="store_true")
    ap.add_argument("--no-lock", action="store_true", help="이미 락을 가진 상위 실행기(imac_run.py)가 호출할 때")
    args = ap.parse_args(argv)

    data_dir = Path(args.data_dir).expanduser()
    picked = {x.strip() for x in args.sources.split(",") if x.strip()}
    if "all" in picked:
        picked = {"quasarzone", "bunjang"}
    want_q = "quasarzone" in picked
    want_b = "bunjang" in picked
    queries = [q.strip() for q in args.queries.split(",") if q.strip()] or rotate_queries(args.max_queries)

    lock = None if args.no_lock else take_lock()
    if lock is None and not args.no_lock:
        print(json.dumps({"ok": False, "skipped": "locked", "at": C.now_iso()}, ensure_ascii=False))
        return 0

    log: list = []
    result = {"ok": True, "at": C.now_iso(), "sources": {}, "robots": {}}
    deadline = time.time() + args.budget_s

    def _alarm(*_a):
        raise Budget()

    old = signal.signal(signal.SIGALRM, _alarm)
    signal.alarm(args.budget_s + 20)

    pw = browser = ctx = None
    try:
        from playwright.sync_api import sync_playwright

        pw = sync_playwright().start()
        browser = pw.chromium.launch(headless=True, args=[
            "--disable-gpu", "--disable-extensions", "--disable-background-networking",
            "--no-first-run", "--no-default-browser-check", "--mute-audio",
            "--js-flags=--max-old-space-size=256",
        ])
        ctx = browser.new_context(
            locale="ko-KR", user_agent=UA, viewport={"width": 1280, "height": 900},
            java_script_enabled=True, service_workers="block", timezone_id="Asia/Seoul",
        )
        # 이미지·미디어·폰트만 차단한다. CSS 는 남긴다 —
        # 번개장터는 CSS 로딩이 실패하면 "일시적으로 정보를 가져오지 못했습니다" 로 목록이 비었다(2026-12-08 실측:
        # mobile+css 53개 / mobile-nocss 0개 / desktop+css 53개 / desktop-nocss 0개).
        ctx.route("**/*", lambda route: route.abort() if route.request.resource_type in
                  ("image", "media", "font") else route.continue_())
        page = ctx.new_page()
        page.set_default_timeout(30000)

        if want_q:
            verdict = robots_allowed(page, "https://quasarzone.com", "/bbs/qb_saleinfo", log)
            result["robots"]["quasarzone"] = verdict
            if verdict == "deny":
                result["sources"]["quasarzone"] = {"status": 0, "error": "robots 거부", "listings": []}
            else:
                data = harvest_quasarzone(page, deadline, log)
                if time.time() > deadline:
                    raise Budget()
                ts = datetime.datetime.now().strftime("%Y%m%d-%H%M")
                data_dir.mkdir(parents=True, exist_ok=True)
                C.write_json(data_dir / f"quasarzone-{ts}.json", data)
                result["sources"]["quasarzone"] = {"status": data.get("status"), "rows": len(data["listings"]), "sec": data.get("sec"), "error": data.get("error")}
        if want_b and time.time() < deadline:
            verdict = robots_allowed(page, "https://m.bunjang.co.kr", "/keywords/", log)
            result["robots"]["bunjang"] = verdict
            if verdict == "deny":
                result["sources"]["bunjang"] = {"error": "robots 거부"}
            else:
                out = {}
                for i, q in enumerate(queries):
                    if time.time() > deadline - 8:
                        break
                    if i:
                        page.wait_for_timeout(6000)  # 검색어 사이 6초
                    data = harvest_bunjang(page, q, deadline, log)
                    ts = datetime.datetime.now().strftime("%Y%m%d-%H%M")
                    data_dir.mkdir(parents=True, exist_ok=True)
                    C.write_json(data_dir / f"bunjang-{_slug(q)}-{ts}.json", data)
                    out[q] = {"status": data.get("status"), "kept": len(data["listings"]), "sec": data.get("sec")}
                result["sources"]["bunjang"] = out
    except Budget:
        result["ok"] = False
        result["error"] = "budget %ss 초과 — 강제 종료" % args.budget_s
    except Exception as e:  # noqa: BLE001
        result["ok"] = False
        result["error"] = "%s: %s" % (type(e).__name__, str(e)[:200])
    finally:
        signal.alarm(0)
        signal.signal(signal.SIGALRM, old)
        for closer in (lambda: ctx and ctx.close(), lambda: browser and browser.close(), lambda: pw and pw.stop()):
            try:
                closer()
            except Exception:  # noqa: BLE001
                pass
        try:  # 수집 파일을 <out>/harvest/ 로 복사(핫딜-data 브랜치 업로드 → 클라우드 data/hotdeals/harvest/)
            if args.out:
                out = Path(args.out).expanduser() / "harvest"
                out.mkdir(parents=True, exist_ok=True)
                for f in sorted(data_dir.glob("quasarzone-*.json"))[-2:]:
                    (out / f.name).write_bytes(f.read_bytes())
                for f in sorted(data_dir.glob("bunjang-*.json"))[-12:]:
                    (out / f.name).write_bytes(f.read_bytes())
                for f in out.glob("*.json"):  # 7일 넘은 하베스트는 정리(브랜치 크기 억제)
                    try:
                        if time.time() - f.stat().st_mtime > 7 * 86400:
                            f.unlink()
                    except Exception:  # noqa: BLE001
                        pass
        except Exception as e:  # noqa: BLE001
            log.append({"copy_error": str(e)[:120]})
        try:
            lock.close()
        except Exception:  # noqa: BLE001
            pass

    result["log"] = log[-12:]
    result["mem"] = _proc_mem()
    if args.print_only:
        print(json.dumps(result, ensure_ascii=False, indent=1))
    else:
        print(json.dumps(result, ensure_ascii=False))
    return 0 if result.get("ok") else 1


def _proc_mem() -> dict:
    try:
        import resource

        return {"maxrss_mb": round(resource.getrusage(resource.RUSAGE_SELF).ru_maxrss / 1048576.0, 1)}
    except Exception:  # noqa: BLE001
        return {}


if __name__ == "__main__":
    sys.exit(main())
