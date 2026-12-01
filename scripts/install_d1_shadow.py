#!/usr/bin/env python3
"""맥미니(또는 아이맥)에서 1회 실행: 예전 d1_diff.py 를 로컬 shadow 엔진(d1_shadow.py)으로 바꿔 끼운다.

  python3 ~/Developer/cart/scripts/install_d1_shadow.py            # 바꿔 끼우기 + 미리보기 검증(원격 읽기 0)
  python3 ~/Developer/cart/scripts/install_d1_shadow.py --undo     # 예전 d1_diff.py 로 되돌리기

하는 일
  1) 정본 letscart.db 와 d1_diff.py 위치를 찾는다(LETSCART_DB · LETSCART_SRC 환경변수로 지정 가능).
  2) d1_diff.py → d1_diff.legacy.py 로 보관하고, 같은 이름의 얇은 연결 파일(shim)을 둔다.
     → 예약 작업·스크립트가 부르는 `python3 d1_diff.py …` 명령은 그대로 두어도 새 엔진이 돈다.
  3) 정본에 원격과 같은 정렬 색인 2개를 만든다(재적재해도 원격 색인이 빠지지 않게).
  4) `--plan` 으로 검증한다 — 원격을 부르지 않는다.
원격 쓰기·읽기는 하지 않는다. 첫 실제 반영(09:05 예약 또는 수동) 때 shadow 가 원격에서 1회 자동으로 만들어진다.
"""
from __future__ import annotations

import os
import shutil
import sqlite3
import subprocess
import sys
from pathlib import Path

HERE = Path(__file__).resolve()
ENGINE = HERE.parent / "d1_shadow.py"
MARK = "# d1_shadow shim"
SRC_CANDIDATES = [Path(p).expanduser() for p in filter(None, [
    os.environ.get("LETSCART_SRC"), "/workspace/letscart/src", "/workspace/letscart",
    "~/Developer/letscart/src", "~/workspace/letscart/src"])]
INDEXES = [
    "CREATE INDEX IF NOT EXISTS idx_obs_observed ON price_observation(observed_at, obs_id)",
    "CREATE INDEX IF NOT EXISTS idx_purchase_ordered ON purchase(ordered_at, purchase_id)",
]

SHIM = '''#!/usr/bin/env python3
{mark} — 2026-12-01 원격 전체 읽기(계정 D1 읽기 한도 93%) 문제로 로컬 shadow 엔진으로 교체됐습니다.
# 예전 파일: d1_diff.legacy.py · 되돌리기: python3 {installer} --undo · 설명: cart/docs/d1-write-budget.md §8
import os, sys
os.environ.setdefault("LETSCART_DB", {db!r})
sys.argv[0] = {engine!r}
exec(compile(open({engine!r}, encoding="utf-8").read(), {engine!r}, "exec"))
'''


def say(msg: str) -> None:
    print(msg, flush=True)


SEARCH_ROOTS = [Path(p).expanduser() for p in (
    "~/Developer", "~/workspace", "/workspace", "/Volumes/My Passport for Mac/LETS_DATA_VAULT", "~/Documents", "~")]
SKIP = {"newsboard-local", "LETS_DATA_VAULT_cache", "Library", "node_modules", ".git", ".Trash", "Pictures", "Movies", "Music", ".venv", "venv", "__pycache__"}


def search(name: str, max_depth: int = 4, limit_sec: float = 45) -> list[Path]:
    """알려진 위치에 없으면 홈·작업 폴더를 얕게 뒤진다(숨김·Library·node_modules 제외)."""
    import time
    found, seen, t0 = [], set(), time.time()
    for root in SEARCH_ROOTS:
        if not root.is_dir():
            continue
        base = len(root.parts)
        for dirpath, dirnames, filenames in os.walk(root):
            real = os.path.realpath(dirpath)
            if real in seen:
                dirnames[:] = []
                continue
            seen.add(real)
            if time.time() - t0 > limit_sec:
                say(f"  찾기 {int(limit_sec)}초 제한에 걸려 멈춥니다(마지막: {dirpath})")
                return found
            depth = len(Path(dirpath).parts) - base
            dirnames[:] = [] if depth >= max_depth else [d for d in dirnames if d not in SKIP and not d.startswith(".")]
            if name in filenames:
                found.append(Path(dirpath) / name)
        if found:
            break
    return found


def pick(paths: list[Path], what: str) -> Path | None:
    if not paths:
        return None
    if len(paths) > 1:
        say(f"{what} 후보가 여러 개입니다(가장 최근에 바뀐 것을 씁니다):")
        for p in paths:
            say(f"  - {p}")
    return max(paths, key=lambda p: p.stat().st_mtime)


def find_db() -> Path | None:
    sys.path.insert(0, str(ENGINE.parent))
    import d1_shadow  # noqa: E402
    hit = next((c for c in d1_shadow.LOCAL_CANDIDATES if c.exists() and c.name.endswith(".db")), None)
    if hit:
        return hit
    say("정본 letscart.db 를 알려진 위치에서 찾지 못해 폴더를 찾아봅니다…")
    return pick([p for p in search("letscart.db") if p.stat().st_size > 0], "정본")


def find_diff(db: Path | None = None) -> Path | None:
    hit = next((d / "d1_diff.py" for d in SRC_CANDIDATES if (d / "d1_diff.py").exists()), None)
    if hit:
        return hit
    if db:   # 정본 근처(같은 폴더·src·상위)를 먼저 본다
        for d in (db.parent, db.parent / "src", db.parent.parent, db.parent.parent / "src"):
            if (d / "d1_diff.py").exists():
                return d / "d1_diff.py"
    return pick(search("d1_diff.py"), "d1_diff.py")


def undo() -> int:
    diff = find_diff()
    if not diff:
        say("d1_diff.py 를 찾지 못했습니다(LETSCART_SRC 로 폴더를 지정해 주세요)")
        return 2
    legacy = diff.with_name("d1_diff.legacy.py")
    if MARK not in diff.read_text(encoding="utf-8", errors="replace") or not legacy.exists():
        say("되돌릴 것이 없습니다(이미 예전 d1_diff.py 입니다)")
        return 0
    shutil.move(str(legacy), str(diff))
    say(f"되돌렸습니다: {diff}")
    return 0


def main() -> int:
    if "--undo" in sys.argv:
        return undo()
    if not ENGINE.exists():
        say(f"엔진이 없습니다: {ENGINE}")
        return 2
    # 0) cart 저장소 최신으로
    repo = HERE.parents[1]
    if (repo / ".git").exists():
        r = subprocess.run(["git", "-C", str(repo), "pull", "--ff-only", "-q"], capture_output=True, text=True)
        say("cart 저장소: " + ("최신으로 받았습니다" if r.returncode == 0 else "pull 건너뜀 — " + (r.stderr.strip()[:120] or "?")))

    # 1) 위치 찾기
    db = find_db()
    if not db:
        say("정본 letscart.db 를 찾지 못했습니다. 아래 명령으로 위치를 찾아 LETSCART_DB=/경로/letscart.db 를 붙여 다시 실행해 주세요"
            "\n  mdfind -name letscart.db ; mdfind -name d1_diff.py")
        return 2
    say(f"정본: {db}")
    diff = find_diff(db)
    say(f"d1_diff.py: {diff or '없음'}")

    # 2) 바꿔 끼우기
    if diff:
        text = diff.read_text(encoding="utf-8", errors="replace")
        legacy = diff.with_name("d1_diff.legacy.py")
        if MARK in text:
            say(f"이미 바꿔 끼워져 있습니다: {diff} (연결 파일만 새로 씁니다)")
        else:
            if legacy.exists():
                say(f"보관본이 이미 있어 덮어쓰지 않습니다: {legacy}")
                return 2
            shutil.copy2(diff, legacy)
            say(f"보관: {legacy}")
        diff.write_text(SHIM.format(mark=MARK, installer=str(HERE), db=str(db), engine=str(ENGINE)), encoding="utf-8")
        diff.chmod(0o755)
        say(f"연결: {diff} → {ENGINE}")
    else:
        say("d1_diff.py 를 찾지 못했습니다 — 바꿔 끼우기는 건너뛰고 엔진을 직접 쓰면 됩니다"
            f"\n  python3 {ENGINE} --local {db} --preset live")

    # 3) 정본 색인
    con = sqlite3.connect(db)
    have = {r[0] for r in con.execute("SELECT name FROM sqlite_master WHERE type='table'")}
    for sql in INDEXES:
        tbl = sql.split(" ON ")[1].split("(")[0]
        if tbl in have:
            con.execute(sql)
    con.commit()
    con.close()
    say("정본 정렬 색인 2개: 확인했습니다")

    # 4) 검증(원격 0행)
    cmd = [sys.executable, str(diff or ENGINE), "--plan"] + ([] if diff else ["--local", str(db)])
    r = subprocess.run(cmd, capture_output=True, text=True, env={**os.environ, "LETSCART_DB": str(db)})
    say("\n미리보기(원격 읽기 0행):\n" + (r.stdout or r.stderr).strip())
    if r.returncode not in (0,):
        say(f"\n! 미리보기 종료 코드 {r.returncode} — 위 메시지를 확인해 주세요")
        return r.returncode
    say("\n완료. 다음 실제 반영(09:05 예약 또는 `python3 d1_diff.py --preset live`) 때 shadow 가 원격에서 1회 만들어지고,"
        "\n그 뒤로는 바뀐 행만 올라갑니다. 되돌리기: python3 " + str(HERE) + " --undo")
    return 0


if __name__ == "__main__":
    sys.exit(main())
