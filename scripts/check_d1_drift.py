#!/usr/bin/env python3
"""원격 D1 `letscart` 드리프트 감시 — 정본 기준선(baseline)과 행 수를 대조한다.

Phase 0(2026-11-30) 산출물. 정본 `letscart.db` 를 원격에 재적재한 뒤의 행 수를
`data/d1_baseline.json` 에 고정하고, 매일 원격을 읽어 다음을 판정한다.

  clean  원격 행 수가 기준선과 같다                                   → exit 0
  drift  행이 줄었다(데이터 소실) 또는 5% 넘게 늘었다(예상 밖 대량 쓰기) → exit 1
  error  관측 실패(토큰 없음·API 오류·응답 형식 이상)                  → exit 2

개인 API 는 항상 `valid = 1` 만 읽으므로, 쓰기 주체가 새 주문을 넣어 행이 조금
늘어난 경우는 드리프트로 보지 않는다(5% 상한). 기준선을 갱신할 때는
`--write-baseline` 로 현재 원격을 새 기준으로 저장한다(D1 재적재 직후에만).

사용
  python3 scripts/check_d1_drift.py             # 표로 보고
  python3 scripts/check_d1_drift.py --json      # 기계 판독(감시 check.sh 용)
  python3 scripts/check_d1_drift.py --write-baseline   # 재적재 직후 기준선 재고정
"""
import argparse
import json
import os
import sys
import time
import urllib.error
import urllib.request
from pathlib import Path

ACCOUNT = "219da05ef86405073e2fa53d350a7716"
DB_ID = "f84b8de7-3592-48fd-9fe3-56b4b346370b"
BASE = f"https://api.cloudflare.com/client/v4/accounts/{ACCOUNT}/d1/database/{DB_ID}"
HERE = Path(__file__).resolve().parents[1]
BASELINE = HERE / "data" / "d1_baseline.json"

# 감시 대상 = D1 개인·공개 테이블 (app_setting·thumb_upload_day 는 운영용이라 뺀다)
TABLES = ["markets", "products", "danawa_specs", "price_history", "media_assets", "product_media",
          "rebuy_signals", "ledger_shopping", "orders", "order_items", "ledger_matches", "rebuy_alerts",
          "market_collection_status",
          # Phase 1 SSOT v2 — 링크 v2 가 읽는 표도 감시한다(비면 라임리 연계가 조용히 멈춘다)
          "brand", "category", "purchase", "purchase_line", "offer", "price_observation", "watch",
          "rebuy_cycle", "external_ref", "collect_run", "link_state"]
GROWTH_LIMIT = 0.05   # 기준선 대비 +5% 초과 증가는 이상


def token():
    env = os.environ.get("CF_D1_TOKEN")
    if env:
        return env.strip()
    for p in (Path("/workspace/.cf_d1_token"), Path.home() / ".cf_d1_token", Path("/workspace/.cf_token")):
        try:
            if p.exists():
                v = p.read_text().strip()
                if v:
                    return v
        except OSError:
            continue
    raise RuntimeError("D1 토큰을 찾지 못했습니다 (/workspace/.cf_d1_token)")


def query(tok, sql, attempts=3):
    body = json.dumps({"sql": sql}).encode()
    last = None
    for i in range(attempts):
        req = urllib.request.Request(BASE + "/query", data=body, method="POST",
                                     headers={"Authorization": "Bearer " + tok,
                                              "Content-Type": "application/json"})
        try:
            with urllib.request.urlopen(req, timeout=30) as r:
                res = json.loads(r.read())
            if not res.get("success"):
                raise RuntimeError(str(res.get("errors"))[:300])
            return res["result"][0]["results"]
        except urllib.error.HTTPError as e:
            last = f"HTTP {e.code}"
        except Exception as e:  # noqa: BLE001
            last = str(e)[:200]
        time.sleep(1.2 * (i + 1))
    raise RuntimeError(f"D1 조회 실패: {last}")


def observe(tok):
    counts = {}
    for t in TABLES:
        rows = query(tok, f"SELECT COUNT(*) AS c FROM {t}")
        if not rows or "c" not in rows[0]:
            raise RuntimeError(f"{t}: 응답에 c 가 없습니다")
        counts[t] = int(rows[0]["c"])
    fresh = query(tok, "SELECT MAX(order_date) AS d FROM orders")[0].get("d")
    prices = query(tok, "SELECT MAX(observed_at) AS d FROM price_history")[0].get("d")
    obs = query(tok, "SELECT MAX(observed_at) AS d FROM price_observation")[0].get("d")
    return counts, {"max_order_date": fresh, "max_price_observed": prices, "max_observation": obs}


def judge(counts, baseline):
    findings = []
    for t in TABLES:
        want = int(baseline.get(t))
        got = int(counts.get(t, 0))
        if got < want:
            findings.append({"table": t, "baseline": want, "remote": got, "delta": got - want,
                             "kind": "lost", "detail": f"{want - got}행 감소"})
        elif want and (got - want) > want * GROWTH_LIMIT:
            findings.append({"table": t, "baseline": want, "remote": got, "delta": got - want,
                             "kind": "surge", "detail": f"{got - want}행 증가({(got-want)/want:.1%})"})
    return findings


def main():
    ap = argparse.ArgumentParser()
    ap.add_argument("--json", action="store_true")
    ap.add_argument("--write-baseline", action="store_true")
    ap.add_argument("--baseline", default=str(BASELINE))
    ap.add_argument("--token-file", default=None)
    args = ap.parse_args()
    if args.token_file:
        os.environ["CF_D1_TOKEN"] = Path(args.token_file).read_text().strip()

    try:
        tok = token()
        counts, fresh = observe(tok)
    except Exception as e:  # noqa: BLE001
        if args.json:
            print(json.dumps({"state": "error", "error": str(e)[:300]}, ensure_ascii=False))
        else:
            print("OBSERVE FAILED:", e)
        return 2

    bpath = Path(args.baseline)
    if args.write_baseline:
        prev = json.loads(bpath.read_text()) if bpath.exists() else {}
        doc = {"updatedAt": time.strftime("%Y-%m-%dT%H:%M:%S%z"), "db": f"letscart/{DB_ID}",
               "counts": counts, "freshness": fresh,
               "note": prev.get("note") or "정본 letscart.db 를 원격 D1 에 재적재한 직후 행 수"}
        bpath.write_text(json.dumps(doc, ensure_ascii=False, indent=1), encoding="utf-8")
        print("baseline written:", bpath, "total", sum(counts.values()))
        return 0

    if not bpath.exists():
        print(json.dumps({"state": "error", "error": f"기준선 없음: {bpath}"}, ensure_ascii=False)
              if args.json else f"ERROR: 기준선 없음 {bpath}")
        return 2
    meta = json.loads(bpath.read_text())
    base = meta.get("counts") or meta
    findings = judge(counts, base)

    if args.json:
        print(json.dumps({"state": "drift" if findings else "clean", "findings": findings,
                          "counts": counts, "baselineUpdatedAt": meta.get("updatedAt"),
                          "freshness": fresh}, ensure_ascii=False))
    else:
        print(f"baseline {meta.get('updatedAt')} · remote checked {time.strftime('%Y-%m-%d %H:%M:%S%z')}")
        for t in TABLES:
            want, got = int(base.get(t, 0)), counts[t]
            mark = "OK" if want == got else f"DIFF {got - want:+d}"
            print(f"  {t:26} {want:6} → {got:6}  {mark}")
        print(f"  최신 주문일 {fresh['max_order_date']} · 최신 가격 관측 {fresh['max_price_observed']}"
              f" · 최신 관측(v2) {fresh.get('max_observation')}")
        if findings:
            print("DRIFT:", "; ".join(f["table"] + " " + f["detail"] for f in findings))
        else:
            print("CLEAN")
    return 1 if findings else 0


if __name__ == "__main__":
    sys.exit(main())
