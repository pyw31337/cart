#!/usr/bin/env python3
"""핫딜 수집 실행기 — 수집 → 중복 병합 → 분류 → 정적 JSON.

    python3 scripts/hotdeal/run.py --sources ppomppu,clien,dealbada --export --stats
    python3 scripts/hotdeal/run.py --sources all --export
    python3 scripts/hotdeal/run.py --list

- 쓰기: `data/hotdeals/latest.json` · `feed/YYYY-MM-DD.json` · `state.json` · `sources.json`
- D1 쓰기는 없다(반영은 `scripts/d1_diff.py` 계열이 따로 한다).
- 한 소스가 실패해도 나머지는 계속 간다. 소스별 마지막 성공 시각을 남겨 watchdog 이 읽는다.
"""
from __future__ import annotations

import argparse
import json
import sys
import traceback
from pathlib import Path

sys.path.insert(0, str(Path(__file__).resolve().parent.parent))

from hotdeal import common as C  # noqa: E402
from hotdeal import dedupe, classify, sources as S  # noqa: E402
from hotdeal import images as IMG, spec as SPEC, totals  # noqa: E402

DATA = C.ROOT / "data" / "hotdeals"
MAX_KEEP_DAYS = 3
MAX_LATEST = 400

# 실행 위치별 소스 묶음 — 클라우드 예약작업은 자기 것만, iMac 은 한국 IP 소스만 돌린다.
MODE_SOURCES = {
    "cloud": S.CLOUD_SOURCES,
    "kr": S.KR_SOURCES,
    "browser": S.BROWSER_SOURCES,
    "all": S.CLOUD_SOURCES + S.KR_SOURCES,
}


def load_state() -> dict:
    return C.read_json(DATA / "state.json", {"deals": {}, "health": {}, "version": 1}) or {"deals": {}, "health": {}}


def today_feed(state: dict) -> list:
    active = []
    seen_ids = set()
    for sig, d in state["deals"].items():
        if d.get("lastSeen", "")[:10] < C.kst_today():
            continue
        # 같은 딜이 여러 출처 서명으로 저장돼도 피드에는 대표 1건만 싣는다.
        if d.get("primary") is False:
            continue
        if d.get("id") in seen_ids:
            continue
        seen_ids.add(d.get("id"))
        active.append(d)
    active.sort(key=lambda d: (d.get("postedAt") or d.get("firstSeen") or ""), reverse=True)
    return active[:MAX_LATEST]


def export(state: dict) -> dict:
    deals = today_feed(state)
    stats = classify.classify_all(deals)
    # 정렬용 파생 값
    for d in deals:
        if d.get("price") and d.get("listPrice") and d["listPrice"] > d["price"]:
            d["discountPct"] = round((1 - d["price"] / d["listPrice"]) * 100)
        else:
            d.pop("discountPct", None)
    latest = {
        "ok": True,
        "schema": "letscart.hotdeals.v1",
        "generatedAt": C.now_iso(),
        "date": C.kst_today(),
        "sources": state.get("health", {}),
        "stats": stats,
        "deals": deals,
    }
    # 썸네일(원문·같은 딜·에누리 유사 상품)과 수량 단가를 매번 다시 붙인다.
    image_stats = IMG.apply(deals)
    # 에누리 비교·가격 기준선은 네트워크 없이 이전 결과를 되살리고 다시 계산한다(매번 새로 긁지 않는다).
    from hotdeal import enrich as EN

    prev_json = C.read_json(DATA / "latest.json", {}) or {}
    prev_enuri = {d.get("id"): d.get("enuri") for d in (prev_json.get("deals") or []) if d.get("enuri")}
    # 매칭 결과는 state 에도 남긴다 — 피드는 자정에 비워지지만 같은 딜이 다시 올라오면
    # 에누리 검색을 다시 하지 않고 그대로 되살린다(후기·스펙도 sku 로 이어진다).
    state_enuri = {d.get("id"): d.get("enuri") for d in (state.get("deals") or {}).values()
                   if d.get("id") and d.get("enuri") and not (d.get("enuri") or {}).get("miss")}
    for d in deals:
        if not d.get("enuri"):
            d["enuri"] = prev_enuri.get(d.get("id")) or state_enuri.get(d.get("id"))
        # 마켓이 '기타'로 남은 딜은 원제목(`titleRaw`, [마켓] 표기 보존)·링크·본문에서 다시 찾는다.
        if d.get("market") in (None, "", "etc"):
            from hotdeal import normalize as NJ

            code, label, hit = NJ.market_from_text(d.get("titleRaw") or "")
            ev = "titleRaw:" + (hit or "")
            if not code:
                code, label = NJ.market_from_url(d.get("url") or "")
                ev = "url"
            if not code:
                code, label, _ev = NJ.body_market(d.get("body") or "")
                ev = "body"
            if code:
                d["market"], d["marketLabel"], d["marketFrom"] = code, label, ev
        d["baseline"] = EN.baseline_label(d)
        s = SPEC.spec_of(d)
        if s:
            d["spec"] = s
            if s.get("unitPrice"):
                d["unitPrice"] = s["unitPrice"]
                d["unitText"] = s["unitText"]
            else:
                d.pop("unitPrice", None)
                d.pop("unitText", None)
        else:
            d.pop("spec", None)
            d.pop("unitPrice", None)
            d.pop("unitText", None)
    # 매칭 결과를 state 에 다시 남긴다(다음 주기·다음 날 같은 딜이 와도 다시 검색하지 않는다).
    by_id = {}
    for sig, rec in (state.get("deals") or {}).items():
        if rec.get("id"):
            by_id.setdefault(rec["id"], []).append(rec)
    for d in deals:
        if d.get("id") and d.get("enuri") and not (d["enuri"] or {}).get("miss"):
            for rec in by_id.get(d["id"]) or []:
                rec["enuri"] = d["enuri"]
    latest["totals"] = {
        "deals": len(deals),
        "multiSource": sum(1 for d in deals if len(d.get("sources") or []) > 1),
        "withImage": sum(1 for d in deals if d.get("image")),
        "withUnitPrice": sum(1 for d in deals if d.get("unitPrice")),
        "imageKinds": image_stats,
    }
    return latest


def prune(state: dict) -> None:
    cutoff = (C.now_kst().replace(hour=0, minute=0, second=0, microsecond=0) - __import__("datetime").timedelta(days=MAX_KEEP_DAYS)).strftime("%Y-%m-%d")
    keep = {}
    for sig, d in state["deals"].items():
        if (d.get("lastSeen") or d.get("firstSeen") or "")[:10] >= cutoff:
            # 관측 이력은 최근 48점만
            if d.get("obs") and len(d["obs"]) > 48:
                d["obs"] = d["obs"][-48:]
            keep[sig] = d
    state["deals"] = keep


def collect(source: str, limit: int) -> dict:
    # 한국 IP 소스는 iMac 이 올린 수집분이 있으면 그것을 먼저 쓴다(클라우드는 직접 못 읽는다).
    if source in S.KR_SOURCES:
        imported = C.read_json(DATA / "kr" / f"{source}.json", None)
        if imported and imported.get("items"):
            return {"source": source, "status": 200, "items": imported["items"][:limit],
                    "importedAt": imported.get("collectedAt"), "raw": len(imported["items"])}
    mod = S.load(source)
    try:
        if source == "ppomppu2":
            res = mod.fetch("ppomppu2", limit=limit)
        else:
            res = mod.fetch(limit=limit)
    except TypeError:
        res = mod.fetch()
    except Exception as e:
        res = {"source": source, "status": 0, "items": [], "error": f"{type(e).__name__}: {e}"}
    return res


def main(argv=None) -> int:
    ap = argparse.ArgumentParser()
    ap.add_argument("--sources", default="cloud", help="쉼표 목록 또는 cloud|kr|browser|all")
    ap.add_argument("--limit", type=int, default=20)
    ap.add_argument("--export", action="store_true")
    ap.add_argument("--dry-run", action="store_true")
    ap.add_argument("--stats", action="store_true")
    ap.add_argument("--list", action="store_true")
    args = ap.parse_args(argv)

    if args.list:
        print("cloud:", ",".join(S.CLOUD_SOURCES))
        print("kr   :", ",".join(S.KR_SOURCES))
        print("browser:", ",".join(S.BROWSER_SOURCES))
        return 0

    names = MODE_SOURCES.get(args.sources) if args.sources in MODE_SOURCES else [s.strip() for s in args.sources.split(",") if s.strip()]
    state = load_state()
    state.setdefault("deals", {})
    state.setdefault("health", {})
    report = {}
    raw_items = []
    for src in names:
        res = collect(src, args.limit)
        health = state["health"].get(src, {})
        now = C.now_iso()
        ok = res.get("status") == 200 and res.get("items")
        health.update({
            "source": src,
            "label": S.SOURCE_LABEL.get(src, src),
            "lastRun": now,
            "status": res.get("status"),
            "count": len(res.get("items") or []),
            "error": res.get("error"),
        })
        if ok:
            health["lastSuccess"] = now
            health["fails"] = 0
        else:
            health["fails"] = int(health.get("fails") or 0) + 1
        state["health"][src] = health
        report[src] = {"status": res.get("status"), "count": len(res.get("items") or []), "error": res.get("error")}
        raw_items.extend(res.get("items") or [])

    deals, dstats = dedupe.cluster(raw_items)
    now = C.now_iso()
    new_count = updated = 0
    for d in deals:
        for sig in d["sigs"]:
            prev = state["deals"].get(sig)
            if prev:
                prev["primary"] = (sig == d["signature"])
                prev["lastSeen"] = now
                prev["lastPrice"] = d.get("price")
                prev["sources"] = d.get("sources")
                prev["url"] = prev.get("url") or d.get("url")
                # 마켓·본문은 새로 파싱한 값이 더 정확하다(예전에 '기타'로 들어간 딜 교정).
                if d.get("market") and d["market"] != "etc" and prev.get("market") in (None, "", "etc"):
                    prev["market"] = d["market"]
                    prev["marketLabel"] = d.get("marketLabel")
                    prev["marketFrom"] = d.get("marketFrom")
                if not prev.get("image") and d.get("image"):
                    prev["image"] = d["image"]
                obs = prev.setdefault("obs", [])
                if not obs or obs[-1].get("p") != d.get("price"):
                    obs.append({"t": now, "p": d.get("price")})
                updated += 1
            else:
                rec = dict(d)
                rec["primary"] = (sig == d["signature"])
                rec["firstSeen"] = now
                rec["lastSeen"] = now
                rec["obs"] = [{"t": now, "p": d.get("price")}]
                state["deals"][sig] = rec
                new_count += 1
    prune(state)

    out = {
        "runAt": now,
        "sources": report,
        "raw": dstats["raw"],
        "deals": dstats["deals"],
        "new": new_count,
        "merged": dstats["merged"],
        "mergeRate": dstats["mergeRate"],
    }
    if args.stats:
        out["bySource"] = dstats["bySource"]
        out["multiSource"] = dstats["multiSource"]
        print(json.dumps(out, ensure_ascii=False, indent=1))
    else:
        print(f"[hotdeal] sources={len(names)} raw={dstats['raw']} deals={dstats['deals']} "
              f"new={new_count} merged={dstats['merged']} ({dstats['mergeRate']:.0%})")

    if args.dry_run:
        return 0

    if args.export:
        latest = export(state)
        C.write_json(DATA / "latest.json", latest)
        # 상세 화면 보강(큰 사진·스펙·후기·추이·비슷한 상품) — 정적 데이터만 읽는다.
        try:
            from hotdeal import detail as DT

            C.write_json(DATA / "detail.json", DT.build(latest["deals"]))
        except Exception as e:  # 상세 보강 실패가 피드 수집을 막지 않는다.
            print(f"[hotdeal] detail.json skipped: {type(e).__name__}: {e}")
        C.write_json(DATA / "feed" / f"{C.kst_today()}.json", {
            "date": C.kst_today(), "generatedAt": latest["generatedAt"], "deals": latest["deals"],
        })
        C.write_json(DATA / "state.json", state)
        C.write_json(DATA / "sources.json", state["health"])
        try:
            import subprocess
            r_intel = subprocess.run(["node", str(C.ROOT / "scripts" / "lib" / "hotdeal-intel.mjs")], cwd=str(C.ROOT), capture_output=True, text=True, timeout=60)
            if r_intel.returncode == 0 and r_intel.stdout.strip():
                print(r_intel.stdout.strip())
            elif r_intel.returncode != 0:
                print(f"[hotdeal] intel.json skipped: exit {r_intel.returncode} {r_intel.stderr[:160]}")
        except Exception as e:
            print(f"[hotdeal] intel.json skipped: {type(e).__name__}: {e}")
        totals.write()
        print(f"[hotdeal] exported {len(latest['deals'])} deals → data/hotdeals/latest.json "
              f"(coverage {latest['stats']['coverage']:.1%}, image {latest['totals']['withImage']}/{len(latest['deals'])}, "
              f"unit {latest['totals']['withUnitPrice']})")
    return 0


if __name__ == "__main__":
    try:
        sys.exit(main())
    except Exception:
        traceback.print_exc()
        sys.exit(1)
