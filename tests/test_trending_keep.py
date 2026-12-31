"""collect_trending.py — 원천 실패 시 직전 데이터 유지 · 부분 성공 저장 · 상태 기록 테스트.

네트워크는 쓰지 않는다(get_json/get_html 을 가짜로 바꾼다). 저장소 data/ 를 임시 폴더로 복사해 돌린다.

  python3 -m unittest tests/test_trending_keep.py -v
"""
from __future__ import annotations

import hashlib
import json
import shutil
import sys
import tempfile
import unittest
import urllib.error
from pathlib import Path

ROOT = Path(__file__).resolve().parents[1]
sys.path.insert(0, str(ROOT / "scripts"))
import collect_trending as C  # noqa: E402
import groups_build as GB  # noqa: E402  (scripts/lib/groups_build.py — 자체 ROOT 를 쓴다)

GUARDED = ["trending.json", "trending_details.json", "trending_series.json", "groups.json"]


def digest(p: Path) -> str:
    return hashlib.md5(p.read_bytes()).hexdigest()


def http_error(url: str, code: int) -> urllib.error.HTTPError:
    return urllib.error.HTTPError(url, code, "Forbidden" if code == 403 else "Error", {}, None)


class KeepPreviousTest(unittest.TestCase):
    def setUp(self):
        self.tmp = Path(tempfile.mkdtemp(prefix="trending-keep-"))
        shutil.copytree(ROOT / "data", self.tmp / "data")
        (self.tmp / "assets").mkdir()
        if (ROOT / "assets" / "trending-media").exists():
            shutil.copytree(ROOT / "assets" / "trending-media", self.tmp / "assets" / "trending-media")
        self.saved = {k: getattr(C, k) for k in (
            "ROOT", "DATA", "MEDIA", "TRENDING", "DETAILS", "SERIES", "GROUPS", "PARTIAL", "STATUS",
            "get_json", "get_html")}
        self.saved_sleep = C.time.sleep
        C.ROOT = self.tmp
        C.DATA = self.tmp / "data"
        C.MEDIA = self.tmp / "assets" / "trending-media"
        C.TRENDING = C.DATA / "trending.json"
        C.DETAILS = C.DATA / "trending_details.json"
        C.SERIES = C.DATA / "trending_series.json"
        C.GROUPS = C.DATA / "groups.json"
        C.PARTIAL = C.DATA / "trending.partial.json"
        C.STATUS = C.DATA / "trending_collect_status.json"
        C.time.sleep = lambda s: None
        self.saved_gb = {k: getattr(GB, k) for k in ("ROOT", "DATA", "TRENDING", "DETAILS", "CATALOG", "SERIES", "GROUPS") if hasattr(GB, k)}
        for k in self.saved_gb:
            v = self.saved_gb[k]
            setattr(GB, k, self.tmp / v.relative_to(ROOT))
        if C.STATUS.exists():
            C.STATUS.unlink()
        self.trending = json.loads(C.TRENDING.read_text("utf-8"))
        self.calls: list[str] = []
        self.market_mode = "ok"
        self.market_items = 150

    def tearDown(self):
        for k, v in self.saved.items():
            setattr(C, k, v)
        C.time.sleep = self.saved_sleep
        for k, v in self.saved_gb.items():
            setattr(GB, k, v)
        shutil.rmtree(self.tmp, ignore_errors=True)

    # --- 가짜 네트워크 -------------------------------------------------
    def install_network(self):
        def fake_get_json(url, attempts=3):
            self.calls.append(url)
            if self.market_mode == "403":
                raise C.FetchError(f"{url} → HTTP Error 403: Forbidden") from http_error(url, 403)
            if self.market_mode == "malformed":
                raise C.FetchError(f"{url} → Expecting value: line 1 column 1 (char 0)")
            items = self.trending["items"][: self.market_items]
            return {"success": True, "timeText": "12월31일 10:00 기준", "tablist": [],
                    "list": [{"model_no": it["id"].split("enuri-", 1)[1], "gd_prc": str(it["price"]),
                              "gd_nm": it["title"]} for it in items]}

        def fake_get_html(url, attempts=3, referer=None):
            self.calls.append(url)
            raise http_error(url, 403)

        C.get_json = fake_get_json
        C.get_html = fake_get_html

    def hashes(self):
        return {n: digest(C.DATA / n) for n in GUARDED}

    def status(self):
        return json.loads(C.STATUS.read_text("utf-8"))

    # --- 테스트 -------------------------------------------------------
    def test_all_sources_blocked_keeps_previous_files(self):
        self.install_network()
        self.market_mode = "403"
        before = self.hashes()
        rc = C.main(["--new-limit", "120", "--no-media"])
        self.assertEqual(rc, 0, "실패해도 워크플로가 상태·경고를 남길 수 있게 0 으로 끝난다")
        self.assertEqual(self.hashes(), before, "직전 정상 파일은 바이트 그대로 유지")
        st = self.status()
        self.assertEqual(st["outcome"], "kept_previous")
        self.assertTrue(st["keptPrevious"])
        self.assertEqual(st["sources"]["market"]["httpStatus"], 403)
        self.assertEqual(st["sources"]["category"]["httpStatus"], 403)
        self.assertTrue(st["checkedAt"].endswith("+09:00"))
        self.assertEqual(st["lastSuccessAt"], C.to_kst(self.trending.get("generatedAt")))
        self.assertTrue(st["lastSuccessAt"].endswith("+09:00"))
        self.assertFalse(C.PARTIAL.exists())

    def test_malformed_market_response_keeps_previous_files(self):
        self.install_network()
        self.market_mode = "malformed"
        before = self.hashes()
        C.main(["--new-limit", "120", "--no-media"])
        self.assertEqual(self.hashes(), before)
        self.assertEqual(self.status()["outcome"], "kept_previous")

    def test_partial_success_is_saved_and_recorded(self):
        self.install_network()
        before = self.hashes()
        rc = C.main(["--new-limit", "120", "--no-media"])
        self.assertEqual(rc, 0)
        after = json.loads(C.TRENDING.read_text("utf-8"))
        self.assertNotEqual(digest(C.TRENDING), before["trending.json"], "마켓 순위 결과는 저장")
        self.assertEqual(len(after["items"]), len(self.trending["items"]), "누적 상품 수는 줄지 않음")
        self.assertEqual(after["collectOutcome"], "partial")
        self.assertEqual(after["categoriesFetched"], self.trending["categoriesFetched"],
                         "카테고리 실패 시 직전 categoriesFetched 유지")
        st = self.status()
        self.assertEqual(st["outcome"], "partial")
        self.assertTrue(st["savedPartial"])
        self.assertEqual(st["sources"]["market"]["state"], "ok")
        self.assertEqual(st["sources"]["category"]["state"], "failed")
        self.assertEqual(st["sources"]["priceRefresh"]["httpStatus"], 403)

    def test_blocked_source_stops_after_three_and_does_not_retry(self):
        self.install_network()
        C.main(["--new-limit", "120", "--no-media"])
        cat_calls = [u for u in self.calls if "category=" in u]
        catalog_calls = [u for u in self.calls if "/catalog/" in u]
        self.assertEqual(len(cat_calls), 3, "카테고리 403 3회 뒤 남은 카테고리는 요청하지 않음")
        self.assertEqual(len(catalog_calls), 3, "카탈로그 403 3회 뒤 가격 직접 갱신 요청 중단")

    def test_shrunk_result_is_rejected(self):
        """직전 파일에 같은 상품이 한 번 더 들어 있다고 치면(누적 수 부풀림) 결과가 줄어든 것으로 보고 되돌린다."""
        self.install_network()
        inflated = dict(self.trending)
        inflated["items"] = list(self.trending["items"]) + [dict(self.trending["items"][0])]
        C.TRENDING.write_text(json.dumps(inflated, ensure_ascii=False, separators=(",", ":")), "utf-8")
        before = self.hashes()
        C.main(["--new-limit", "120", "--no-media"])
        self.assertEqual(self.hashes(), before, "누적 상품 수가 줄면 직전 파일로 되돌림")
        st = self.status()
        self.assertEqual(st["outcome"], "kept_previous")
        self.assertIn("비정상", st["message"])

    def test_restore_files_restores_bytes_and_removes_new_files(self):
        a = C.DATA / "trending.json"
        snap = C.snapshot_files([a, C.STATUS])
        a.write_text("{}", "utf-8")
        C.STATUS.write_text("{}", "utf-8")
        restored = C.restore_files(snap)
        self.assertIn("trending.json", restored)
        self.assertEqual(json.loads(a.read_text("utf-8"))["count"], self.trending["count"])
        self.assertFalse(C.STATUS.exists(), "원래 없던 파일은 되돌릴 때 지운다")


if __name__ == "__main__":
    unittest.main()
