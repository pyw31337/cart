#!/usr/bin/env python3
"""전체 서비스 일일 점검 — 예약(schedule) 워크플로의 실패·지연과 데이터 갱신일을 실측한다.

사용: python3 scripts/ops/service_health.py [--json out.json] [--repos a,b] [--days 14]
필요: gh CLI (REST만 사용). 읽기 전용이며 아무것도 바꾸지 않는다.

판정(모두 실측값, 하드코딩된 점수 없음):
- FAIL   : 가장 최근 완료된 예약 실행이 실패/시간초과이고 그 뒤 성공이 없다.
- STALE  : cron 주기의 2.5배 + 6시간 동안 예약 실행 기록이 없다(비활성·누락).
- FLAKY  : 최근 --days 일 예약 실행 중 실패 비율이 30% 이상이나 마지막은 성공.
- DATA   : service_health.json 에 적은 데이터 경로의 마지막 커밋이 허용 일수보다 오래됐다.
- SHRINK : 데이터 파일 크기가 7일 전보다 40% 넘게 줄었다.
"""
import argparse, base64, datetime as dt, json, re, subprocess, sys
from pathlib import Path

OWNER = "pyw31337"
DEFAULT_REPOS = ("cart all music macmini-workflow-handoff news law lets calendar camp culture "
                 "limery cctv people cultureflow-ai-test metro pick insu art meat asset hair yasu").split()
NOW = dt.datetime.now(dt.timezone.utc)


def gh(path):
    r = subprocess.run(["gh", "api", path], capture_output=True, text=True)
    if r.returncode != 0:
        return None
    try:
        return json.loads(r.stdout)
    except ValueError:
        return None


def parse_ts(s):
    return dt.datetime.fromisoformat(s.replace("Z", "+00:00"))


def period_hours(cron):
    """cron 한 줄의 대략적인 실행 간격(시간). 이해 못 하면 24."""
    f = cron.split()
    if len(f) != 5:
        return 24.0
    minute, hour, dom, _mon, dow = f
    if dow != "*":
        days = len([x for x in re.split(r"[,]", dow) if x])
        return 168.0 / max(days, 1)
    if dom != "*":
        return 24.0 * 31 / max(len(dom.split(",")), 1)
    if hour == "*":
        m = re.match(r"\*/(\d+)", minute)
        return (int(m.group(1)) / 60.0) if m else 1.0
    m = re.match(r"\*/(\d+)", hour)
    if m:
        return float(m.group(1))
    if "," in hour:
        return 24.0 / len(hour.split(","))
    return 24.0


def workflow_crons(repo, path):
    d = gh(f"repos/{OWNER}/{repo}/contents/{path}")
    if not d or "content" not in d:
        return []
    txt = base64.b64decode(d["content"]).decode("utf-8", "replace")
    # 주석 처리된 schedule/cron 은 무시한다.
    return re.findall(r"^[ \t]*-?[ \t]*cron:[ \t]*['\"]([^'\"]+)['\"]", txt, re.M)


def check_workflows(repo, days, out):
    wfs = gh(f"repos/{OWNER}/{repo}/actions/workflows?per_page=100")
    if not wfs:
        return
    for w in wfs.get("workflows", []):
        if w.get("state") != "active" or w["path"].startswith("dynamic/"):
            continue
        crons = workflow_crons(repo, w["path"])
        if not crons:
            continue
        period = min(period_hours(c) for c in crons)
        runs = (gh(f"repos/{OWNER}/{repo}/actions/workflows/{w['id']}/runs?event=schedule&per_page=30") or {}).get("workflow_runs", [])
        done = [r for r in runs if r["status"] == "completed"]
        item = {"repo": repo, "workflow": w["name"], "path": w["path"], "period_h": round(period, 1), "flags": []}
        new_h = (NOW - parse_ts(w["created_at"])).total_seconds() / 3600
        if not runs and new_h < period * 2.5 + 6:
            item["note"] = "신규 워크플로(첫 예약 실행 대기)"
        elif not runs:
            item["flags"].append("STALE:예약 실행 기록 없음")
        else:
            last = parse_ts(runs[0]["created_at"])
            age_h = (NOW - last).total_seconds() / 3600
            item["last_run"] = runs[0]["created_at"]
            item["last_run_url"] = runs[0]["html_url"]
            if age_h > period * 2.5 + 6:
                item["flags"].append(f"STALE:마지막 예약 실행 {age_h/24:.1f}일 전(주기 약 {period:g}시간)")
            real = [r for r in done if r["conclusion"] != "cancelled"]
            if real:
                item["last_conclusion"] = real[0]["conclusion"]
                recovered = False
                if real[0]["conclusion"] in ("failure", "timed_out", "startup_failure"):
                    # 실패 뒤 다른 이벤트(수동·push)로 성공했으면 복구된 것으로 본다.
                    later = (gh(f"repos/{OWNER}/{repo}/actions/workflows/{w['id']}/runs?per_page=10") or {}).get("workflow_runs", [])
                    recovered = any(r["conclusion"] == "success" and parse_ts(r["created_at"]) > parse_ts(real[0]["created_at"]) for r in later)
                if recovered:
                    item["note"] = f"실패({real[0]['created_at']}) 뒤 다른 실행으로 복구됨"
                elif real[0]["conclusion"] in ("failure", "timed_out", "startup_failure"):
                    item["flags"].append(f"FAIL:최근 예약 실행 {real[0]['conclusion']} ({real[0]['created_at']})")
                    item["fail_url"] = real[0]["html_url"]
                else:
                    cut = NOW - dt.timedelta(days=days)
                    recent = [r for r in real if parse_ts(r["created_at"]) > cut]
                    bad = [r for r in recent if r["conclusion"] in ("failure", "timed_out")]
                    if len(recent) >= 4 and len(bad) / len(recent) >= 0.3:
                        item["flags"].append(f"FLAKY:최근 {len(recent)}회 중 {len(bad)}회 실패")
        out.append(item)


def check_data(repo, cfg, out):
    for ent in cfg.get(repo, []):
        path, max_days = ent["path"], ent.get("max_days", 3)
        ref = f"&sha={ent['branch']}" if ent.get("branch") else ""
        cs = gh(f"repos/{OWNER}/{repo}/commits?path={path}&per_page=1{ref}")
        item = {"repo": repo, "data": path, "max_days": max_days, "flags": []}
        if not cs:
            item["flags"].append("DATA:커밋 기록 없음")
        else:
            when = parse_ts(cs[0]["commit"]["committer"]["date"])
            item["last_commit"] = when.isoformat()
            age = (NOW - when).total_seconds() / 86400
            item["age_days"] = round(age, 1)
            if age > max_days:
                item["flags"].append(f"DATA:마지막 갱신 {age:.1f}일 전 (허용 {max_days}일)")
        if ent.get("size_file"):
            f = gh(f"repos/{OWNER}/{repo}/contents/{ent['size_file']}")
            old = gh(f"repos/{OWNER}/{repo}/commits?path={ent['size_file']}&until="
                     f"{(NOW - dt.timedelta(days=7)).strftime('%Y-%m-%dT%H:%M:%SZ')}&per_page=1")
            if f and old:
                prev = gh(f"repos/{OWNER}/{repo}/contents/{ent['size_file']}?ref={old[0]['sha']}")
                if prev and prev.get("size") and f.get("size") is not None:
                    item["size"], item["size_7d_ago"] = f["size"], prev["size"]
                    if f["size"] < prev["size"] * 0.6:
                        item["flags"].append(f"SHRINK:{prev['size']} → {f['size']} 바이트")
        out.append(item)


def main():
    ap = argparse.ArgumentParser()
    ap.add_argument("--repos", default=",".join(DEFAULT_REPOS))
    ap.add_argument("--days", type=int, default=14)
    ap.add_argument("--json")
    a = ap.parse_args()
    cfg_path = Path(__file__).with_name("service_health.json")
    cfg = json.loads(cfg_path.read_text("utf-8")) if cfg_path.exists() else {}
    items = []
    for repo in a.repos.split(","):
        check_workflows(repo, a.days, items)
        check_data(repo, cfg.get("data", {}), items)
    flagged = [i for i in items if i["flags"]]
    for i in flagged:
        name = i.get("workflow") or i.get("data")
        print(f"[{i['repo']}] {name}: " + " | ".join(i["flags"]))
        if i.get("fail_url"):
            print(f"    {i['fail_url']}")
    print(f"\n점검 {len(items)}건 중 문제 {len(flagged)}건 ({NOW:%Y-%m-%d %H:%M} UTC)")
    if a.json:
        Path(a.json).write_text(json.dumps(items, ensure_ascii=False, indent=1), "utf-8")


if __name__ == "__main__":
    sys.exit(main())
