#!/usr/bin/env python3
"""scripts/d1_shadow.py 검증 — 원격 D1 대신 sqlite 를 쓰는 가짜 원격으로 돌린다.

  python3 tests/test_d1_shadow.py
"""
import json
import sqlite3
import sys
import tempfile
from pathlib import Path
from types import SimpleNamespace

sys.path.insert(0, str(Path(__file__).resolve().parents[1] / "scripts"))
import d1_shadow as S  # noqa: E402

SCHEMA = """
CREATE TABLE products (product_id TEXT PRIMARY KEY, canonical_name TEXT NOT NULL, brand TEXT);
CREATE INDEX idx_p_brand ON products(brand);
CREATE TABLE purchase_line (purchase_id TEXT NOT NULL, line_no INTEGER NOT NULL, qty INTEGER, PRIMARY KEY (purchase_id, line_no));
CREATE TABLE collect_run (run_id TEXT PRIMARY KEY, n INTEGER);
"""
TABLES = "products,purchase_line,collect_run"


class FakeRemote:
    """sqlite 를 원격처럼 쓴다. 호출 수·실패 주입만 흉내 낸다."""

    def __init__(self, path, fail_after=None):
        self.con = sqlite3.connect(path)
        self.con.row_factory = sqlite3.Row
        self.rows_read = self.rows_written = self.calls = 0
        self.fail_after = fail_after

    def execute(self, sql, params=None):
        if self.fail_after is not None and self.calls >= self.fail_after:
            raise RuntimeError("주입한 실패")
        self.calls += 1
        cur = self.con.execute(sql, params or [])
        rows = [dict(r) for r in cur.fetchall()]
        self.rows_read += len(rows)
        self.rows_written += max(cur.rowcount, 0)
        self.con.commit()
        return rows


def args(tmp, **kw):
    base = dict(local=str(tmp / "local.db"), shadow=str(tmp / "shadow.db"), ledger=str(tmp / "ledger.json"),
                plan=False, preset=None, only=TABLES, prune=False, budget=10_000, daily_cap=90_000,
                read_budget=200_000, read_cap=2_000_000, force_budget=False, init_from_local=False,
                init_from_remote=False, verify=False, json=False, auto_init=False, no_bump=True)
    base.update(kw)
    return SimpleNamespace(**base)


fails = 0


def check(cond, msg):
    global fails
    print(("  ok  " if cond else "  FAIL ") + msg)
    fails += not cond


def rows(path, sql):
    return sqlite3.connect(path).execute(sql).fetchall()


with tempfile.TemporaryDirectory() as d:
    tmp = Path(d)
    for name in ("local.db", "remote.db"):
        sqlite3.connect(tmp / name).executescript(SCHEMA)
    loc = sqlite3.connect(tmp / "local.db")
    loc.executemany("INSERT INTO products VALUES (?,?,?)", [(f"p{i}", f"상품{i}", "b") for i in range(30)])
    loc.executemany("INSERT INTO purchase_line VALUES (?,?,?)", [("o1", i, i) for i in range(5)])
    loc.executemany("INSERT INTO collect_run VALUES (?,?)", [("r1", 1), ("r2", 2)])
    loc.commit()

    calls = {"n": 0}

    def no_remote():
        calls["n"] += 1
        raise AssertionError("원격을 부르면 안 됩니다")

    print("1) shadow 없이 반영하면 멈춘다")
    out = S.run(args(tmp), remote_factory=no_remote)
    check("error" in out and calls["n"] == 0, "shadow 없음 → 반영 안 함, 원격 호출 0")

    print("2) 빈 원격에서 shadow 초기화(init-from-remote) → rowid 이어 읽기")
    r = FakeRemote(tmp / "remote.db")
    out = S.run(args(tmp, init_from_remote=True), remote_factory=lambda: r)
    check(all(t["shadow_rows"] == 0 for t in out["tables"]), "빈 원격 → shadow 0행")
    check("OFFSET" not in Path(S.__file__).read_text(encoding="utf-8").split("def init_from_remote")[1].split("def ")[0].replace("OFFSET 은", ""), "init-from-remote 는 OFFSET 을 쓰지 않는다")

    print("3) --plan 은 원격을 부르지 않는다")
    out = S.run(args(tmp, plan=True), remote_factory=no_remote)
    t = {x["table"]: x for x in out["tables"]}
    check(calls["n"] == 0 and out["remote_rows_read"] == 0, "원격 호출 0 · 원격 읽기 0")
    check(t["products"]["new"] == 30 and t["purchase_line"]["new"] == 5, "신규 30·5 를 센다")
    check(out["estimated_rows_written"] == 30 * 3 + 5 * 2 + 2 * 2, f"예상 쓰기 = 행×(1+색인·기본키 색인) ({out['estimated_rows_written']})")

    print("4) 예산을 넘으면 한 행도 쓰지 않는다")
    try:
        S.run(args(tmp, budget=10), remote_factory=no_remote)
        check(False, "BudgetBlocked 가 나야 합니다")
    except S.BudgetBlocked:
        check(calls["n"] == 0 and rows(tmp / "remote.db", "SELECT COUNT(*) FROM products")[0][0] == 0,
              "BLOCKED_BUDGET · 원격 0행")

    print("5) 중간 실패 → 성공한 묶음만 shadow 에 남고, 다음 실행이 나머지만 올린다")
    S.D1_MAX_PARAMS = 30                                    # 묶음 10행(열 3개) → products 3묶음
    r = FakeRemote(tmp / "remote.db", fail_after=1)        # 첫 묶음만 성공
    try:
        S.run(args(tmp), remote_factory=lambda: r)
        check(False, "실패가 전파돼야 합니다")
    except RuntimeError:
        pass
    sent = rows(tmp / "remote.db", "SELECT COUNT(*) FROM products")[0][0]
    in_shadow = rows(tmp / "shadow.db", "SELECT COUNT(*) FROM shadow WHERE tbl='products'")[0][0]
    check(sent == in_shadow == 10, f"원격 {sent}행 = shadow {in_shadow}행")
    r = FakeRemote(tmp / "remote.db")
    out = S.run(args(tmp), remote_factory=lambda: r)
    t = {x["table"]: x for x in out["tables"]}
    check(t["products"]["new"] == 30 - sent, f"남은 {30 - sent}행만 다시 올린다")
    check(rows(tmp / "remote.db", "SELECT COUNT(*) FROM products")[0][0] == 30, "원격 products 30행")
    check(rows(tmp / "remote.db", "SELECT COUNT(*) FROM purchase_line")[0][0] == 5, "복합키 표 5행")

    print("6) 바뀐 것이 없으면 두 번째 실행은 원격을 부르지 않는다(멱등)")
    out = S.run(args(tmp), remote_factory=no_remote)
    check(out["estimated_rows_written"] == 0 and calls["n"] == 0, "쓰기 0 · 원격 호출 0")

    print("7) 한 행만 고치면 그 행만 UPSERT")
    loc.execute("UPDATE products SET canonical_name='바뀐 이름' WHERE product_id='p7'")
    loc.commit()
    r = FakeRemote(tmp / "remote.db")
    out = S.run(args(tmp), remote_factory=lambda: r)
    t = {x["table"]: x for x in out["tables"]}
    check(t["products"]["changed"] == 1 and r.calls == 1, "변경 1행 · 원격 호출 1번")
    check(rows(tmp / "remote.db", "SELECT canonical_name FROM products WHERE product_id='p7'")[0][0] == "바뀐 이름",
          "원격 값 갱신")

    print("8) 삭제는 --prune + 허용 표에서만")
    loc.execute("DELETE FROM collect_run WHERE run_id='r1'")
    loc.execute("DELETE FROM products WHERE product_id='p0'")
    loc.commit()
    out = S.run(args(tmp, plan=True), remote_factory=no_remote)
    t = {x["table"]: x for x in out["tables"]}
    check(t["collect_run"]["delete"] == 0 and t["products"]["gone_kept"] == 1, "--prune 없으면 지우지 않음")
    r = FakeRemote(tmp / "remote.db")
    S.run(args(tmp, prune=True), remote_factory=lambda: r)
    check(rows(tmp / "remote.db", "SELECT COUNT(*) FROM collect_run")[0][0] == 1, "collect_run(허용 표) 삭제")
    check(rows(tmp / "remote.db", "SELECT COUNT(*) FROM products")[0][0] == 30, "products(관계 표)는 남긴다")

    print("9) init-from-remote 로 다시 만든 shadow 는 init-from-local 과 같다")
    S.run(args(tmp, init_from_local=True, only="purchase_line"), remote_factory=no_remote)
    a = rows(tmp / "shadow.db", "SELECT pk, h FROM shadow WHERE tbl='purchase_line' ORDER BY pk")
    r = FakeRemote(tmp / "remote.db")
    S.run(args(tmp, init_from_remote=True, only="purchase_line"), remote_factory=lambda: r)
    b = rows(tmp / "shadow.db", "SELECT pk, h FROM shadow WHERE tbl='purchase_line' ORDER BY pk")
    check(a == b and len(a) == 5, "해시 동일(5행)")
    check(r.rows_read == 5 + 3, f"원격 읽기 = 표 크기 + 열 정보만 ({r.rows_read})")

    print("10) 하루 장부에 실제 원격 읽기·쓰기가 쌓인다")
    led = json.loads((tmp / "ledger.json").read_text())
    day = led[S.quota_day()]
    check(day["rows_written"] > 0 and day["rows_read"] > 0 and day["runs"] >= 4, f"장부 {day}")

    print("11) 하루 읽기 상한을 넘으면 init-from-remote 도 멈춘다")
    try:
        S.run(args(tmp, init_from_remote=True, read_cap=1), remote_factory=lambda: FakeRemote(tmp / "remote.db"))
        check(False, "BudgetBlocked 가 나야 합니다")
    except S.BudgetBlocked:
        check(True, "BLOCKED_BUDGET")

print("12) 처음 바꿔 끼운 날: shadow 가 없으면 반영 때 원격에서 자동으로 한 번 만든다")
with tempfile.TemporaryDirectory() as d:
    tmp = Path(d)
    for name in ("local.db", "remote.db"):
        c = sqlite3.connect(tmp / name)
        c.executescript(SCHEMA)
        c.executemany("INSERT INTO products VALUES (?,?,?)", [(f"p{i}", f"상품{i}", "b") for i in range(20)])
        c.commit()
    sqlite3.connect(tmp / "local.db").execute("UPDATE products SET brand='x' WHERE product_id='p3'").connection.commit()
    out = S.run(args(tmp, plan=True, only="products,없는표"), remote_factory=lambda: (_ for _ in ()).throw(AssertionError()))
    check(out.get("first_apply_init_rows_read_est") == 20 and out.get("skipped_tables") == ["없는표"],
          "미리보기: 원격 0 · 첫 초기화 예상 20행 · 없는 표는 건너뜀")
    r = FakeRemote(tmp / "remote.db")
    out = S.run(args(tmp, only="products", auto_init=True), remote_factory=lambda: r)
    t = {x["table"]: x for x in out["tables"]}
    check(out["auto_init"][0]["shadow_rows"] == 20 and t["products"]["changed"] == 1 and t["products"]["new"] == 0,
          "자동 초기화 20행 → 실제 바뀐 1행만 반영")
    check(rows(tmp / "remote.db", "SELECT brand FROM products WHERE product_id='p3'")[0][0] == "x", "원격 값 갱신")

print("13) 예전 d1_diff 옵션 호환: --full-reset 은 거부, 모르는 옵션은 무시")
check(S.main(["--full-reset", "--json"]) == 3, "--full-reset → 종료 코드 3")

print("14) 적재 후 link_state revision·link_change 개정 feed (2026-12-02)")
BUMP_SCHEMA = """
CREATE TABLE products (product_id TEXT PRIMARY KEY, canonical_name TEXT);
CREATE TABLE purchase (purchase_id TEXT PRIMARY KEY, paid_total_krw INTEGER);
CREATE TABLE purchase_line (purchase_id TEXT NOT NULL, line_no INTEGER NOT NULL, PRIMARY KEY (purchase_id, line_no));
CREATE TABLE price_observation (obs_id TEXT PRIMARY KEY, price_krw INTEGER);
CREATE TABLE watch (watch_id TEXT PRIMARY KEY, target_krw INTEGER);
CREATE TABLE offer (offer_id TEXT PRIMARY KEY);
CREATE TABLE rebuy_cycle (product_id TEXT PRIMARY KEY);
CREATE TABLE alert_event (alert_id TEXT PRIMARY KEY);
CREATE TABLE link_state (id INTEGER PRIMARY KEY, revision INTEGER, base_rev INTEGER, generated_at TEXT,
  checksum TEXT, counts_json TEXT);
CREATE TABLE link_change (rev INTEGER NOT NULL, kind TEXT NOT NULL, id TEXT NOT NULL,
  op TEXT NOT NULL DEFAULT 'upsert', at TEXT, PRIMARY KEY (rev, kind, id));
"""
with tempfile.TemporaryDirectory() as d:
    tmp = Path(d)
    for name in ("local.db", "remote.db"):
        c = sqlite3.connect(tmp / name)
        c.executescript(BUMP_SCHEMA)
        c.commit()
    sqlite3.connect(tmp / "remote.db").execute(
        "INSERT INTO link_state VALUES (1,7,3,'2026-12-01T09:00:00+09:00','sha256:r7','{}')").connection.commit()
    only = "purchase,purchase_line,price_observation,products,watch"
    S.run(args(tmp, only=only, init_from_local=True), remote_factory=lambda: (_ for _ in ()).throw(AssertionError()))
    loc = sqlite3.connect(tmp / "local.db")
    loc.executemany("INSERT INTO purchase VALUES (?,?)", [("pu1", 1000), ("pu2", 2000)])
    loc.executemany("INSERT INTO purchase_line VALUES (?,?)", [("pu1", 1), ("pu1", 2), ("pu2", 1)])
    loc.execute("INSERT INTO price_observation VALUES ('ob1', 500)")
    loc.execute("INSERT INTO watch VALUES ('w1', 9000)")
    loc.commit()

    out = S.run(args(tmp, only=only, no_bump=False), remote_factory=lambda: FakeRemote(tmp / "remote.db"))
    rev = rows(tmp / "remote.db", "SELECT revision, base_rev, counts_json FROM link_state WHERE id=1")[0]
    feed = sorted(rows(tmp / "remote.db", "SELECT rev, kind, id, op FROM link_change"))
    check(rev[0] == 8 and rev[1] == 3, f"revision 7→8 · base_rev 유지 ({rev[0]}, {rev[1]})")
    check(feed == [(8, "observation", "ob1", "upsert"), (8, "purchase", "pu1", "upsert"),
                   (8, "purchase", "pu2", "upsert"), (8, "watch", "w1", "upsert")], f"feed {feed}")
    check(json.loads(rev[2])["purchase"] == 2, "counts 는 원격 실측 행 수(purchase 2)")
    check(out["link"]["change_rows"] == 4 and out["link_feed_rows"] == 4, "응답에 feed 4행 기록")

    print("15) 변경 0건 재실행과 --no-bump 는 revision 을 건드리지 않는다")
    out = S.run(args(tmp, only=only, no_bump=False), remote_factory=lambda: (_ for _ in ()).throw(AssertionError()))
    check(rows(tmp / "remote.db", "SELECT revision FROM link_state")[0][0] == 8 and out["estimated_rows_written"] == 0,
          "변경 0건 → 원격 호출 0 · revision 8 유지")
    loc.execute("INSERT INTO purchase VALUES ('pu3', 3000)")
    loc.commit()
    out = S.run(args(tmp, only=only), remote_factory=lambda: FakeRemote(tmp / "remote.db"))
    check(rows(tmp / "remote.db", "SELECT revision FROM link_state")[0][0] == 8, "--no-bump → revision 유지")
    check(rows(tmp / "remote.db", "SELECT COUNT(*) FROM link_change WHERE id='pu3'")[0][0] == 0, "feed 에 남기지 않음")

print("\n실패", fails, "건")
sys.exit(1 if fails else 0)