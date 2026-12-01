#!/usr/bin/env python3
"""렛츠카트 정본(letscart.db) → 원격 D1(letscart) 차이 반영 — 로컬 shadow 방식.

왜 필요한가 (docs/d1-write-budget.md §8)
  예전 d1_diff 는 차이를 계산하려고 원격 표를 통째로 SELECT 했다. 한 번 돌릴 때마다(--plan 포함)
  100만~190만 행을 읽어, 계정 전체 D1 읽기 한도(하루 500만 행)의 93%를 혼자 썼다(2026-12-01 실측).

어떻게 바꿨나
  "마지막으로 원격에 올린 상태"를 로컬 shadow(d1_shadow.db: 표·기본키·행 해시)에 기록한다.
  차이 = 정본 ↔ shadow (둘 다 로컬) → --plan 의 원격 읽기 0행.
  원격에는 바뀐 행만 UPSERT 하고, 원격이 성공을 돌려준 행만 shadow 에 반영한다(중간에 끊겨도 다음
  실행이 남은 것만 다시 올린다 = 멱등).

shadow 를 만드는 법 (딱 한 번)
  --init-from-local   원격이 정본과 같다고 확신할 때(전체 재적재 직후). 원격 읽기 0행.
  --init-from-remote  원격을 rowid 이어 읽기로 한 번 훑어 해시를 만든다(OFFSET 금지). 표 크기만큼 읽음.

개정 feed (2026-12-02)
  행을 실제로 썼으면 `link_state.revision` 을 +1 하고 바뀐 행을 `link_change(rev, kind, id, op)` 에 남긴다
  — 적재분도 라임리 `since=revision` 증분에 실린다. 매핑은 `LINK_KINDS`(purchase·purchase_line→purchase ·
  price_observation→observation · products→product · watch→watch · rebuy_cycle→cycle). 계약에 없는 표는
  남기지 않고, 쓰기 0건이면 revision 도 0 이다. 개정 행 + link_state 1행도 쓰기 예산에 포함된다.
  `--no-bump` 로 끌 수 있다.

사용
  python3 d1_shadow.py --local letscart.db --plan                  # 무엇을 쓸지 세기만(원격 0행)
  python3 d1_shadow.py --local letscart.db --preset live           # 매일 바뀌는 표만 반영
  python3 d1_shadow.py --local letscart.db                         # 모든 표 반영
  python3 d1_shadow.py --local letscart.db --only purchase,offer   # 일부 표만
  python3 d1_shadow.py --local letscart.db --init-from-remote      # shadow 처음 만들기
  python3 d1_shadow.py --local letscart.db --verify                # 원격 행 수 ↔ shadow 행 수 대조(COUNT 만)

종료 코드: 0 정상 · 2 설정/관측 오류 · 3 BLOCKED_BUDGET(예산 초과로 한 행도 안 씀) · 4 QUOTA_EXCEEDED(D1 한도, 재시도 금지)
토큰: 환경변수 CF_D1_TOKEN 또는 /workspace/.cf_d1_token · ~/.cf_d1_token (값은 출력하지 않는다)
"""
from __future__ import annotations

import argparse
import hashlib
import json
import os
import sqlite3
import sys
import time
import urllib.error
import urllib.request
from datetime import datetime, timedelta, timezone
from pathlib import Path

ACCOUNT = "219da05ef86405073e2fa53d350a7716"
DB_ID = "f84b8de7-3592-48fd-9fe3-56b4b346370b"
BASE = f"https://api.cloudflare.com/client/v4/accounts/{ACCOUNT}/d1/database/{DB_ID}"

# 원격에 올리는 표(링크 v2·개인 API 가 읽는 것). 운영용 표(app_setting·thumb_upload_day·link_state·
# link_change·alert_event·push_subscription·watch)는 앱이 원격에서 직접 쓰므로 여기서 데이터로 덮어쓰지 않는다.
# 단 적재 뒤 `link_state`(revision·counts)·`link_change`(개정 feed)는 이 엔진이 직접 갱신한다(아래 bump_link_state).
TABLES = [
    "markets", "brand", "category", "products", "danawa_specs", "media_assets", "product_media",
    "offer", "external_ref", "price_observation", "price_history", "purchase", "purchase_line",
    "orders", "order_items", "ledger_shopping", "ledger_matches", "rebuy_cycle", "rebuy_signals",
    "rebuy_alerts", "market_collection_status", "collect_run",
]
PRESETS = {
    # 매일 바뀌는 표(docs/d1-write-budget.md §6 실측의 변경 표)
    "live": ["purchase", "purchase_line", "price_observation", "external_ref", "market_collection_status",
             "offer", "products", "rebuy_cycle"],
}
# 삭제는 이 표에서만, --prune 일 때만(관계가 걸린 표는 지우지 않는다)
PRUNE_TABLES = {"market_collection_status", "rebuy_signals", "rebuy_alerts", "collect_run", "price_history"}

# 표 → 링크 v2 개정 feed(kind, id 열). 계약(/api/link/v2/changes)이 내보내는 섹션과 1:1 로 맞춘다.
#   purchase_line 은 부모 purchase 로 묶는다(소비자는 구매와 라인을 함께 받는다).
#   offer·external_ref·orders·ledger_* 처럼 계약에 없는 표는 feed 에 남기지 않는다(받을 자리가 없다).
LINK_KINDS = {
    "purchase": ("purchase", "purchase_id"),
    "purchase_line": ("purchase", "purchase_id"),
    "price_observation": ("observation", "obs_id"),
    "products": ("product", "product_id"),
    "watch": ("watch", "watch_id"),
    "rebuy_cycle": ("cycle", "product_id"),
}
LINK_TOMBSTONE_KINDS = {"watch", "product"}   # 삭제 톰스톤을 보내는 kind
LINK_COUNT_TABLES = ["products", "purchase", "purchase_line", "price_observation",
                     "watch", "offer", "rebuy_cycle", "alert_event"]

D1_MAX_PARAMS = 100        # D1 문장 하나에 묶을 수 있는 바인드 값 상한
READ_BUDGET_RUN = 200_000  # 1회 원격 읽기 상한(init-from-remote 포함)
READ_DAILY_CAP = 2_000_000 # 하루 원격 읽기 상한(계정 500만 중 렛츠카트 몫)
KST = timezone(timedelta(hours=9))
# 정본 위치 후보(맥미니 → 아이맥 이전 뒤에도 찾도록). 환경변수 LETSCART_DB 가 있으면 그것이 먼저다.
LOCAL_CANDIDATES = [Path(p).expanduser() for p in filter(None, [
    os.environ.get("LETSCART_DB"), "/workspace/letscart/letscart.db", "/workspace/letscart/data/letscart.db",
    "~/Developer/letscart/letscart.db", "~/workspace/letscart/letscart.db", "letscart.db"])]


class BudgetBlocked(Exception):
    pass


class QuotaExceeded(Exception):
    pass


def quota_day(now: datetime | None = None) -> str:
    """D1 하루 = 00:00 UTC(=09:00 KST) 기준."""
    now = now or datetime.now(timezone.utc)
    return now.astimezone(timezone.utc).strftime("%Y-%m-%d")


# ───────────────────────────── 원격 D1 ─────────────────────────────
def token() -> str:
    env = os.environ.get("CF_D1_TOKEN")
    if env:
        return env.strip()
    for p in (Path("/workspace/.cf_d1_token"), Path.home() / ".cf_d1_token"):
        try:
            if p.exists() and p.read_text().strip():
                return p.read_text().strip()
        except OSError:
            continue
    raise RuntimeError("D1 토큰을 찾지 못했습니다(CF_D1_TOKEN 또는 ~/.cf_d1_token)")


class RemoteD1:
    """D1 REST /query. 응답 meta 의 rows_read·rows_written 을 그대로 누계한다(추정 아님)."""

    def __init__(self, tok: str):
        self.tok = tok
        self.rows_read = 0
        self.rows_written = 0
        self.calls = 0

    def execute(self, sql: str, params: list | None = None, attempts: int = 3) -> list[dict]:
        body = json.dumps({"sql": sql, "params": params or []}).encode()
        last = None
        for i in range(attempts):
            req = urllib.request.Request(BASE + "/query", data=body, method="POST", headers={
                "Authorization": "Bearer " + self.tok, "Content-Type": "application/json"})
            try:
                with urllib.request.urlopen(req, timeout=60) as r:
                    res = json.loads(r.read())
            except urllib.error.HTTPError as e:
                text = e.read().decode("utf-8", "replace")
                if "free tier" in text or "limit" in text.lower() and "exceeded" in text.lower():
                    raise QuotaExceeded(text[:300])
                last = f"HTTP {e.code}: {text[:200]}"
                time.sleep(1.5 * (i + 1))
                continue
            except OSError as e:
                last = str(e)[:200]
                time.sleep(1.5 * (i + 1))
                continue
            if not res.get("success"):
                text = json.dumps(res.get("errors"), ensure_ascii=False)
                if "exceeded" in text and "limit" in text:
                    raise QuotaExceeded(text[:300])
                raise RuntimeError(text[:300])
            out = res["result"][0]
            meta = out.get("meta") or {}
            self.rows_read += int(meta.get("rows_read") or 0)
            self.rows_written += int(meta.get("rows_written") or 0)
            self.calls += 1
            return out.get("results") or []
        raise RuntimeError(f"D1 요청 실패: {last}")


# ───────────────────────────── shadow ─────────────────────────────
SHADOW_DDL = """
CREATE TABLE IF NOT EXISTS shadow (tbl TEXT NOT NULL, pk TEXT NOT NULL, h TEXT NOT NULL, PRIMARY KEY (tbl, pk)) WITHOUT ROWID;
CREATE TABLE IF NOT EXISTS shadow_meta (tbl TEXT PRIMARY KEY, cols TEXT NOT NULL, inited_at TEXT, inited_by TEXT);
"""


def open_shadow(path: Path) -> sqlite3.Connection:
    con = sqlite3.connect(path)
    con.executescript(SHADOW_DDL)
    return con


def table_shape(local: sqlite3.Connection, tbl: str) -> tuple[list[str], list[str]]:
    info = local.execute(f'PRAGMA table_info("{tbl}")').fetchall()
    if not info:
        raise RuntimeError(f"정본에 표가 없습니다: {tbl}")
    cols = [r[1] for r in info]
    pk = [r[1] for r in sorted((r for r in info if r[5]), key=lambda r: r[5])]
    if not pk:
        raise RuntimeError(f"{tbl}: 기본키가 없어 차이 반영을 할 수 없습니다(PRIMARY KEY 를 정해 주세요)")
    return cols, pk


def pk_of(row: dict, pk: list[str]) -> str:
    return json.dumps([row[k] for k in pk], ensure_ascii=False, separators=(",", ":"))


def row_hash(row: dict, cols: list[str]) -> str:
    # 열 이름까지 넣어 해시한다 → 열이 늘거나 줄면 모두 '바뀜'으로 잡혀 다시 올라간다.
    payload = json.dumps([[c, row.get(c)] for c in cols], ensure_ascii=False, separators=(",", ":"), default=str)
    return hashlib.sha256(payload.encode("utf-8")).hexdigest()[:32]


def local_rows(local: sqlite3.Connection, tbl: str, cols: list[str]):
    local.row_factory = sqlite3.Row
    q = "SELECT " + ",".join(f'"{c}"' for c in cols) + f' FROM "{tbl}"'
    for r in local.execute(q):
        yield dict(r)


# ───────────────────────────── 차이 계산(로컬만) ─────────────────────────────
def plan_table(local: sqlite3.Connection, shadow: sqlite3.Connection, tbl: str, prune: bool) -> dict:
    cols, pk = table_shape(local, tbl)
    meta = shadow.execute("SELECT cols FROM shadow_meta WHERE tbl=?", (tbl,)).fetchone()
    if meta is None:
        return {"table": tbl, "error": "shadow 없음 — 첫 반영 때 원격에서 1회 자동으로 만듭니다(또는 --init-from-local)"}
    known = dict(shadow.execute("SELECT pk, h FROM shadow WHERE tbl=?", (tbl,)).fetchall())
    upserts, seen = [], set()
    new = changed = 0
    for row in local_rows(local, tbl, cols):
        key = pk_of(row, pk)
        seen.add(key)
        h = row_hash(row, cols)
        old = known.get(key)
        if old == h:
            continue
        new += old is None
        changed += old is not None
        upserts.append((key, h, row))
    gone = [k for k in known if k not in seen]
    deletes = gone if (prune and tbl in PRUNE_TABLES) else []
    return {"table": tbl, "cols": cols, "pk": pk, "upserts": upserts, "deletes": deletes,
            "new": new, "changed": changed, "gone": len(gone), "prunable": tbl in PRUNE_TABLES}


def estimate_writes(local: sqlite3.Connection, p: dict) -> int:
    """D1 rows_written ≈ 바뀐 행 × (1 + 그 표의 색인 수). 갱신은 바뀐 색인만 쓰지만 넉넉히 잡는다."""
    n_idx = len(local.execute(f'PRAGMA index_list("{p["table"]}")').fetchall())
    return (len(p["upserts"]) + len(p["deletes"])) * (1 + n_idx)


# ───────────────────────────── 반영 ─────────────────────────────
def upsert_sql(tbl: str, cols: list[str], pk: list[str], n: int) -> str:
    one = "(" + ",".join("?" * len(cols)) + ")"
    sets = [c for c in cols if c not in pk]
    q = (f'INSERT INTO "{tbl}" (' + ",".join(f'"{c}"' for c in cols) + ") VALUES " + ",".join([one] * n)
         + " ON CONFLICT(" + ",".join(f'"{c}"' for c in pk) + ")")
    if sets:
        q += " DO UPDATE SET " + ",".join(f'"{c}"=excluded."{c}"' for c in sets)
    else:
        q += " DO NOTHING"
    return q


def apply_table(remote: RemoteD1, shadow: sqlite3.Connection, p: dict) -> int:
    tbl, cols, pk = p["table"], p["cols"], p["pk"]
    per = max(1, D1_MAX_PARAMS // len(cols))
    done = 0
    ups = p["upserts"]
    for i in range(0, len(ups), per):
        part = ups[i:i + per]
        params = [r[c] for _, _, r in part for c in cols]
        remote.execute(upsert_sql(tbl, cols, pk, len(part)), params)
        # 원격이 성공한 묶음만 shadow 에 남긴다 → 실패 지점부터 다음 실행이 이어 간다.
        shadow.executemany("INSERT OR REPLACE INTO shadow (tbl, pk, h) VALUES (?, ?, ?)",
                           [(tbl, key, h) for key, h, _ in part])
        shadow.commit()
        done += len(part)
    if p["deletes"]:
        per_del = max(1, D1_MAX_PARAMS // len(pk))
        for i in range(0, len(p["deletes"]), per_del):
            part = p["deletes"][i:i + per_del]
            keys = [json.loads(k) for k in part]
            if len(pk) == 1:
                remote.execute(f'DELETE FROM "{tbl}" WHERE "{pk[0]}" IN (' + ",".join("?" * len(keys)) + ")",
                               [k[0] for k in keys])
            else:
                cond = " OR ".join("(" + " AND ".join(f'"{c}"=?' for c in pk) + ")" for _ in keys)
                remote.execute(f'DELETE FROM "{tbl}" WHERE {cond}', [v for k in keys for v in k])
            shadow.executemany("DELETE FROM shadow WHERE tbl=? AND pk=?", [(tbl, k) for k in part])
            shadow.commit()
            done += len(part)
    return done


# ───────────────────────────── shadow 초기화 ─────────────────────────────
def init_from_local(local: sqlite3.Connection, shadow: sqlite3.Connection, tbl: str) -> int:
    cols, pk = table_shape(local, tbl)
    shadow.execute("DELETE FROM shadow WHERE tbl=?", (tbl,))
    rows = [(tbl, pk_of(r, pk), row_hash(r, cols)) for r in local_rows(local, tbl, cols)]
    shadow.executemany("INSERT OR REPLACE INTO shadow (tbl, pk, h) VALUES (?, ?, ?)", rows)
    shadow.execute("INSERT OR REPLACE INTO shadow_meta (tbl, cols, inited_at, inited_by) VALUES (?, ?, ?, 'local')",
                   (tbl, json.dumps(cols), datetime.now(KST).isoformat(timespec="seconds")))
    shadow.commit()
    return len(rows)


def init_from_remote(local: sqlite3.Connection, remote: RemoteD1, shadow: sqlite3.Connection, tbl: str,
                     read_cap: int, page: int = 2000) -> int:
    """원격을 rowid 이어 읽기로 한 번만 훑는다. OFFSET 은 건너뛴 행까지 읽기로 세므로 쓰지 않는다."""
    cols, pk = table_shape(local, tbl)
    remote_cols = [r["name"] for r in remote.execute(f'PRAGMA table_info("{tbl}")')]
    use = [c for c in cols if c in remote_cols]     # 원격에 없는 열은 해시에서 빼면 매번 '바뀜'이 되므로 정본 열 기준
    sel = ",".join(f'"{c}"' if c in remote_cols else f'NULL AS "{c}"' for c in cols)
    shadow.execute("DELETE FROM shadow WHERE tbl=?", (tbl,))
    last, n = -1, 0
    while True:
        if remote.rows_read > read_cap:
            raise BudgetBlocked(f"{tbl}: 원격 읽기 {remote.rows_read:,}행이 1회 상한 {read_cap:,}행을 넘었습니다")
        rows = remote.execute(f'SELECT rowid AS _rid_, {sel} FROM "{tbl}" WHERE rowid > ? ORDER BY rowid LIMIT ?',
                              [last, page])
        if not rows:
            break
        last = rows[-1]["_rid_"]
        shadow.executemany("INSERT OR REPLACE INTO shadow (tbl, pk, h) VALUES (?, ?, ?)",
                           [(tbl, pk_of(r, pk), row_hash(r, cols)) for r in rows])
        n += len(rows)
        if len(rows) < page:
            break
    shadow.execute("INSERT OR REPLACE INTO shadow_meta (tbl, cols, inited_at, inited_by) VALUES (?, ?, ?, 'remote')",
                   (tbl, json.dumps(cols), datetime.now(KST).isoformat(timespec="seconds")))
    shadow.commit()
    if len(use) != len(cols):
        print(f"  ! {tbl}: 원격에 없는 열 {sorted(set(cols) - set(use))} — 반영 시 원격 스키마를 먼저 맞춰 주세요")
    return n


# ───────────────────────────── 링크 v2 개정 feed ─────────────────────────────
def feed_changes(plans: list[dict]) -> dict[str, dict[str, str]]:
    """차이 계획 → `link_change` 에 남길 (kind → id → op).

    적재분이 라임리 `since=` 증분에 실리지 않던 문제(2026-12-01)를 막는다.
    계약 표가 하나도 안 바뀌면 빈 dict → revision 도 올리지 않는다.
    """
    out: dict[str, dict[str, str]] = {}
    for p in plans:
        if "error" in p:
            continue
        spec = LINK_KINDS.get(p["table"])
        if not spec:
            continue
        kind, col = spec
        if col not in p["cols"]:
            continue
        bucket = out.setdefault(kind, {})
        for _, _, row in p["upserts"]:
            v = row.get(col)
            if v is None or v == "":
                continue
            bucket[str(v)] = "upsert"
        if kind in LINK_TOMBSTONE_KINDS:
            for key in p["deletes"]:
                try:
                    vals = json.loads(key)
                except ValueError:
                    continue
                for c, v in zip(p["pk"], vals):
                    if c == col and v is not None and v != "":
                        bucket[str(v)] = "delete"
    return {k: v for k, v in out.items() if v}


def bump_link_state(remote: RemoteD1, changes: dict[str, dict[str, str]]) -> dict:
    """개정 행을 `link_change` 에 넣고 `link_state` 를 revision+1·실측 counts 로 올린다.

    앱의 `bumpRevision`(functions/_lib/watch-db.js)과 같은 규칙이다.
    base_rev 는 건드리지 않는다(그 아래 소비자는 여전히 전체 스냅샷을 받아야 한다).
    """
    row = remote.execute("SELECT revision FROM link_state WHERE id = 1")
    if not row:
        raise RuntimeError("link_state 가 없습니다(앱이 만들어 둔 뒤에 반영해야 합니다)")
    rev = int(row[0]["revision"]) + 1
    at = datetime.now(KST).isoformat(timespec="seconds")
    pairs = [(kind, cid, op) for kind, bucket in changes.items() for cid, op in bucket.items()]
    per = max(1, D1_MAX_PARAMS // 5)
    for i in range(0, len(pairs), per):
        part = pairs[i:i + per]
        sql = ("INSERT OR REPLACE INTO link_change (rev, kind, id, op, at) VALUES "
               + ",".join(["(?,?,?,?,?)"] * len(part)))
        params = [v for kind, cid, op in part for v in (rev, kind, cid, op, at)]
        remote.execute(sql, params)
    counts = {t: int(remote.execute(f'SELECT COUNT(*) AS n FROM "{t}"')[0]["n"]) for t in LINK_COUNT_TABLES}
    checksum = f"sha256:r{rev}"
    remote.execute("UPDATE link_state SET revision = ?, generated_at = ?, counts_json = ?, checksum = ? WHERE id = 1",
                   [rev, at, json.dumps(counts, ensure_ascii=False), checksum])
    return {"revision": rev, "generated_at": at, "checksum": checksum, "counts": counts,
            "change_rows": len(pairs), "kinds": {k: len(v) for k, v in changes.items()}}


# ───────────────────────────── 하루 누계 장부 ─────────────────────────────
def load_ledger(path: Path) -> dict:
    try:
        return json.loads(path.read_text(encoding="utf-8"))
    except (OSError, ValueError):
        return {}


def add_ledger(path: Path, read: int, written: int) -> dict:
    led = load_ledger(path)
    day = led.setdefault(quota_day(), {"rows_read": 0, "rows_written": 0, "runs": 0})
    day["rows_read"] += read
    day["rows_written"] += written
    day["runs"] += 1
    keep = sorted(led)[-30:]
    path.write_text(json.dumps({k: led[k] for k in keep}, ensure_ascii=False, indent=1), encoding="utf-8")
    return day


# ───────────────────────────── 실행 ─────────────────────────────
def run(args, remote_factory=None) -> dict:
    local = sqlite3.connect(args.local)
    shadow = open_shadow(Path(args.shadow))
    tables = args.only.split(",") if args.only else PRESETS.get(args.preset, TABLES) if args.preset else TABLES
    tables = [t.strip() for t in tables if t.strip()]
    have = {r[0] for r in local.execute("SELECT name FROM sqlite_master WHERE type='table'")}
    skipped = [t for t in tables if t not in have]
    tables = [t for t in tables if t in have]
    ledger_path = Path(args.ledger)
    today = load_ledger(ledger_path).get(quota_day(), {"rows_read": 0, "rows_written": 0})
    out = {"day": quota_day(), "tables": [], "mode": "plan" if args.plan else "apply"}
    if skipped:
        out["skipped_tables"] = skipped          # 정본에 없는 표는 건너뛴다(목록이 정본과 달라도 멈추지 않음)
    make_remote = remote_factory or (lambda: RemoteD1(token()))

    if args.init_from_local:
        out["mode"] = "init-local"
        for t in tables:
            out["tables"].append({"table": t, "shadow_rows": init_from_local(local, shadow, t)})
        out.update(remote_rows_read=0, remote_rows_written=0)
        return out

    if args.init_from_remote:
        out["mode"] = "init-remote"
        remote = make_remote()
        left = min(args.read_budget, args.read_cap - today["rows_read"])
        if left <= 0:
            raise BudgetBlocked(f"오늘 원격 읽기 누계 {today['rows_read']:,}행 — 하루 상한 {args.read_cap:,}행")
        try:
            for t in tables:
                out["tables"].append({"table": t, "shadow_rows": init_from_remote(local, remote, shadow, t, left)})
        finally:
            add_ledger(ledger_path, remote.rows_read, remote.rows_written)
        out.update(remote_rows_read=remote.rows_read, remote_rows_written=remote.rows_written)
        return out

    if args.verify:
        out["mode"] = "verify"
        remote = make_remote()
        for t in tables:
            n_remote = remote.execute(f'SELECT COUNT(*) AS n FROM "{t}"')[0]["n"]
            n_shadow = shadow.execute("SELECT COUNT(*) FROM shadow WHERE tbl=?", (t,)).fetchone()[0]
            out["tables"].append({"table": t, "remote": n_remote, "shadow": n_shadow, "ok": n_remote >= n_shadow})
        add_ledger(ledger_path, remote.rows_read, 0)
        out.update(remote_rows_read=remote.rows_read, remote_rows_written=0)
        return out

    plans = [plan_table(local, shadow, t, args.prune) for t in tables]
    missing = [p for p in plans if "error" in p]
    if missing and not args.plan and args.auto_init:
        # 처음 바꿔 끼운 날: shadow 가 없는 표만 원격을 rowid 이어 읽기로 한 번 훑어 만든다(이후로는 원격 읽기 0).
        remote = make_remote()
        left = min(args.read_budget, args.read_cap - today["rows_read"])
        if left <= 0:
            raise BudgetBlocked(f"오늘 원격 읽기 누계 {today['rows_read']:,}행 — 하루 상한 {args.read_cap:,}행")
        try:
            for p in missing:
                n = init_from_remote(local, remote, shadow, p["table"], left)
                out.setdefault("auto_init", []).append({"table": p["table"], "shadow_rows": n})
        finally:
            add_ledger(ledger_path, remote.rows_read, remote.rows_written)
            today = load_ledger(ledger_path).get(quota_day(), today)
        out["init_rows_read"] = remote.rows_read
        plans = [plan_table(local, shadow, t, args.prune) for t in tables]
        missing = [p for p in plans if "error" in p]
    est = sum(estimate_writes(local, p) for p in plans if "error" not in p)
    feed = {} if getattr(args, "no_bump", False) else feed_changes(plans)
    feed_rows = sum(len(b) for b in feed.values())
    if feed_rows:
        # 개정 feed 행 + link_state UPDATE 1행도 쓰기 예산에 넣는다.
        est += feed_rows + 1
    out["link_feed_rows"] = feed_rows
    for p in plans:
        out["tables"].append({k: p[k] for k in ("table", "error") if k in p} if "error" in p else
                             {"table": p["table"], "new": p["new"], "changed": p["changed"],
                              "delete": len(p["deletes"]), "gone_kept": p["gone"] - len(p["deletes"])})
    out["estimated_rows_written"] = est
    out["remote_rows_read"] = 0
    if args.plan or missing:
        if missing and args.plan:
            # 미리보기는 원격을 읽지 않는다. 첫 반영 때 원격에서 1회 초기화할 예상 읽기만 알려 준다.
            out["first_apply_init_rows_read_est"] = sum(
                local.execute(f'SELECT COUNT(*) FROM "{p["table"]}"').fetchone()[0] for p in missing)
        elif missing:
            out["error"] = "shadow 가 없는 표가 있어 반영하지 않습니다(--init-from-remote 또는 자동 초기화를 켜 주세요)"
        return out
    if est > args.budget and not args.force_budget:
        raise BudgetBlocked(f"예상 쓰기 {est:,}행 > 1회 상한 {args.budget:,}행")
    if today["rows_written"] + est > args.daily_cap and not args.force_budget:
        raise BudgetBlocked(f"오늘 누계 {today['rows_written']:,} + 예상 {est:,} > 하루 상한 {args.daily_cap:,}행")
    if est == 0:
        out["remote_rows_written"] = 0
        return out
    remote = make_remote()
    try:
        for p in plans:
            if p["upserts"] or p["deletes"]:
                apply_table(remote, shadow, p)
        if feed_rows:
            try:
                out["link"] = bump_link_state(remote, feed)
            except Exception as e:  # noqa: BLE001   데이터는 이미 들어갔으니 개정 실패를 따로 알린다
                out["link_error"] = f"{type(e).__name__}: {e}"[:300]
    finally:
        day = add_ledger(ledger_path, remote.rows_read, remote.rows_written)
        out.update(remote_rows_read=remote.rows_read, remote_rows_written=remote.rows_written,
                   today_rows_written=day["rows_written"], today_rows_read=day["rows_read"])
    return out


def main(argv=None) -> int:
    ap = argparse.ArgumentParser(description=__doc__, formatter_class=argparse.RawDescriptionHelpFormatter)
    ap.add_argument("--local", default=None, help="정본 sqlite 경로(기본: 아래 후보 중 처음 있는 것)")
    ap.add_argument("--shadow", default=None, help="shadow 경로(기본: 정본 옆 d1_shadow.db)")
    ap.add_argument("--ledger", default=None, help="하루 누계 장부(기본: 정본 옆 d1_io_ledger.json)")
    ap.add_argument("--plan", action="store_true", help="세기만 한다(원격 0행)")
    ap.add_argument("--preset", choices=sorted(PRESETS))
    ap.add_argument("--only", help="쉼표로 표 지정")
    ap.add_argument("--prune", action="store_true", help=f"정본에서 사라진 행 삭제(허용 표만: {sorted(PRUNE_TABLES)})")
    ap.add_argument("--budget", type=int, default=10_000, help="1회 쓰기 상한")
    ap.add_argument("--daily-cap", type=int, default=90_000, help="하루 쓰기 상한")
    ap.add_argument("--read-budget", type=int, default=READ_BUDGET_RUN, help="1회 원격 읽기 상한")
    ap.add_argument("--read-cap", type=int, default=READ_DAILY_CAP, help="하루 원격 읽기 상한")
    ap.add_argument("--force-budget", action="store_true", help="쓰기 상한 무시(사람 승인 필요)")
    ap.add_argument("--init-from-local", action="store_true", help="원격 = 정본이라 보고 shadow 생성(원격 0행)")
    ap.add_argument("--init-from-remote", action="store_true", help="원격을 한 번 훑어 shadow 생성")
    ap.add_argument("--verify", action="store_true", help="원격 COUNT ↔ shadow 행 수 대조")
    ap.add_argument("--no-auto-init", dest="auto_init", action="store_false",
                    help="shadow 가 없을 때 원격에서 자동으로 만들지 않는다")
    ap.add_argument("--full-reset", action="store_true", help="(예전 d1_diff 호환) 전체 재적재 — 이 엔진은 하지 않는다")
    ap.add_argument("--no-bump", action="store_true",
                    help="link_state revision·link_change 개정을 건너뛴다(기본: 바뀐 행을 개정 feed 에 남긴다)")
    ap.add_argument("--json", action="store_true")
    args, unknown = ap.parse_known_args(argv)
    if unknown:
        print(f"  ! 이 엔진이 모르는 옵션은 무시합니다: {' '.join(unknown)}", file=sys.stderr)
    if args.full_reset:
        msg = {"status": "BLOCKED_BUDGET", "reason": "전체 재적재는 하지 않습니다 — 차이만 반영합니다(사람 승인 후 d1_diff.legacy.py 사용)"}
        print(json.dumps(msg, ensure_ascii=False) if args.json else f"[{msg['status']}] {msg['reason']}")
        return 3
    if not args.local:
        args.local = next((str(c) for c in LOCAL_CANDIDATES if c.exists()), None)
        if not args.local:
            print("[ERROR] 정본 letscart.db 를 찾지 못했습니다 — --local 로 지정해 주세요", file=sys.stderr)
            return 2
    base = Path(args.local).resolve().parent
    args.shadow = args.shadow or str(base / "d1_shadow.db")
    args.ledger = args.ledger or str(base / "d1_io_ledger.json")
    code = 0
    try:
        out = run(args)
        if out.get("error"):
            code = 2
    except BudgetBlocked as e:
        out, code = {"status": "BLOCKED_BUDGET", "reason": str(e)}, 3
    except QuotaExceeded as e:
        out, code = {"status": "QUOTA_EXCEEDED", "reason": str(e)}, 4
    except RuntimeError as e:
        out, code = {"status": "ERROR", "reason": str(e)}, 2
    if args.json:
        print(json.dumps(out, ensure_ascii=False))
    else:
        if code:
            print(f"[{out['status']}] {out['reason']}")
        else:
            print(f"[{out['mode']}] 하루 {out['day']}(00:00 UTC 기준)")
            for t in out["tables"]:
                print("  " + " · ".join(f"{k}={v}" for k, v in t.items()))
            for k in ("first_apply_init_rows_read_est", "init_rows_read", "estimated_rows_written", "remote_rows_read", "remote_rows_written",
                      "today_rows_read", "today_rows_written", "link_feed_rows"):
                if k in out:
                    print(f"  {k}: {out[k]:,}")
            if out.get("link"):
                print(f"  link_state revision {out['link']['revision']} · feed {out['link']['change_rows']}행 "
                      f"{out['link']['kinds']}")
            if out.get("link_error"):
                print("  ! 개정 feed 실패: " + out["link_error"])
            if out.get("skipped_tables"):
                print("  정본에 없어 건너뛴 표: " + ", ".join(out["skipped_tables"]))
            if out.get("error"):
                print("  ! " + out["error"])
    return code


if __name__ == "__main__":
    sys.exit(main())
