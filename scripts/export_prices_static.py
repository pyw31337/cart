#!/usr/bin/env python3
"""export_prices_static.py — 가격 시계열을 **정적 JSON** 으로 분리(2026-12-01, 2026-12-05 수정).

왜
  `/api/private/prices` 는 지금까지 요청마다 D1 `price_observation` 을 훑었다. 시계열은
  하루 수십 행씩 늘고 1년치를 그리려면 수천 행을 읽어야 해서, 읽기 비용과 쓰기(재적재) 부담이
  모두 D1 에 몰렸다. 이 스크립트가 그 시계열을 GitHub Pages 정적 JSON(`data/prices/series.json`)으로
  떼어 내고, `/api/private/prices` 는 정적 JSON 을 먼저 읽고 없거나 낡았을 때만 D1 로 물러난다.

2026-12-05 수정 — 왜 `series.json` 이 12-01 에 멈췄나
  처음판은 로컬 `letscart/letscart.db`(11-30 스냅샷)만 읽었다. 그런데 매일의 새 관측
  (09:00 수집 → 09:20 `eval_alerts.mjs --sync`)은 **원격 D1 에만** 쌓이고 로컬 DB 는
  더 이상 갱신되지 않는다. 그래서 내보내기는 매일 "성공"했지만 늘 같은 11-30 데이터를 다시
  썼고(내용 해시 불변 → 커밋 없음), 72시간 신선도 창이 지나 `/api/private/prices` 가 D1 로
  물러났다. 이제 내보내기는 **D1 `letscart`(원장 SSOT)** 를 읽는다. 읽기만 하며 D1 쓰기는 0행이다.
  · D1 을 못 읽으면(토큰 없음·네트워크) 로컬 DB 로 물러나고 출력 `source` 에 그 사실을 남긴다.
  · 공개 데이터가 3일 넘게 낡았으면(수집·동기화가 멈춘 신호) 파일은 쓰되 **exit 3** 으로
    알린다 — 조용히 낡은 파일을 다시 쓰고 끝나는 일을 막는다(스케줄 작업이 이 실패를 보고한다).

무엇을 내보내나
  · 대상: 공개 카탈로그 상품(`products.visibility='public'`)만. 개인 상품(구매 이력에서 만든
    `visibility='private'`)의 시계열은 공개 저장소에 올리지 않는다 — 그 경로는 D1 이 계속 맡는다.
  · 내용: 상품별 관측(오퍼·날짜·가격·재고·출처), 다나와 추이, 구매 마커.
    이미 `data/limery.json` 이 공개로 내보내는 정보(가격·구매일)와 같은 범위다.
  · 형식: 배열 압축형 — 파일 하나로 300여 상품. 화면은 상품 하나만 그리므로
    서버(Worker)가 이 파일에서 해당 상품만 골라 시계열을 만든다(같은 `buildSeries` 사용).

사용
  python3 scripts/export_prices_static.py                # 내보내기(D1 우선)
  python3 scripts/export_prices_static.py --dry-run      # 세기만
  python3 scripts/export_prices_static.py --source local # 로컬 DB 강제(비상용)
  python3 scripts/export_prices_static.py --out /tmp/x.json
"""
import argparse
import hashlib
import json
import os
import sqlite3
import sys
import time
import urllib.error
import urllib.request
from datetime import date, datetime, timedelta, timezone
from pathlib import Path

KST = timezone(timedelta(hours=9))
ROOT = Path(os.environ.get('LETSCART_ROOT', '/workspace'))
LOCAL_DB = Path(os.environ.get('LETSCART_LOCAL_DB', str(ROOT / 'letscart' / 'letscart.db')))
OUT = Path(os.environ.get('LETSCART_SERIES_OUT', str(ROOT / 'repos' / 'cart' / 'data' / 'prices' / 'series.json')))
SCHEMA = 'letscart.prices.v1'
STALE_DAYS = 3                       # /api/private/prices 의 신선도 창과 같은 값

ACCOUNT = os.environ.get('CLOUDFLARE_ACCOUNT_ID', '219da05ef86405073e2fa53d350a7716')
DB_ID = os.environ.get('D1_DATABASE_ID', 'f84b8de7-3592-48fd-9fe3-56b4b346370b')
BASE = f'https://api.cloudflare.com/client/v4/accounts/{ACCOUNT}/d1/database/{DB_ID}'
PAGE = 500


def now_iso() -> str:
    return datetime.now(KST).strftime('%Y-%m-%dT%H:%M:%S+09:00')


def today_kst() -> date:
    return datetime.now(KST).date()


# ---------------------------------------------------------------- D1 (읽기만)
def token() -> str:
    env = os.environ.get('CF_D1_TOKEN')
    if env:
        return env.strip()
    for p in (ROOT / '.cf_d1_token', Path.home() / '.cf_d1_token'):
        try:
            t = p.read_text(encoding='utf-8').strip()
            if t:
                return t
        except OSError:
            continue
    return ''


def d1(sql: str, params: list | None = None, attempts: int = 3) -> list[dict]:
    """D1 REST 로 한 문장을 읽는다(쓰기 문장은 보내지 않는다). 실패하면 RuntimeError."""
    tok = token()
    if not tok:
        raise RuntimeError('D1 토큰이 없습니다(CF_D1_TOKEN 또는 /workspace/.cf_d1_token)')
    body = {'sql': sql}
    if params:
        body['params'] = params
    last = None
    for i in range(attempts):
        req = urllib.request.Request(
            BASE + '/query', data=json.dumps(body).encode(), method='POST',
            headers={'Authorization': 'Bearer ' + tok, 'Content-Type': 'application/json'})
        try:
            with urllib.request.urlopen(req, timeout=120) as r:
                j = json.loads(r.read())
            if j.get('success'):
                res = j.get('result') or [{}]
                return (res[0] or {}).get('results') or []
            last = json.dumps(j.get('errors') or [], ensure_ascii=False)[:400]
            break                      # SQL 오류는 재시도해도 같다
        except urllib.error.HTTPError as e:
            txt = e.read().decode('utf-8', 'ignore')[:400]
            last = f'HTTP {e.code}: {txt}'
            if e.code in (400, 401, 403, 404) and 'SQLITE' not in txt:
                break
        except Exception as e:         # noqa: BLE001
            last = str(e)[:300]
        time.sleep(1.2 * (i + 1))
    raise RuntimeError(f'D1 읽기 실패: {last}')


def d1_all(sql: str, tail: str = '') -> list[dict]:
    """LIMIT/OFFSET 페이지로 전체를 읽는다. `tail` 은 ORDER BY 뒤에 붙는 결정적 정렬 키."""
    out: list[dict] = []
    offset = 0
    while True:
        rows = d1(f'{sql} ORDER BY {tail} LIMIT {PAGE} OFFSET {offset}')
        out.extend(rows)
        if len(rows) < PAGE:
            return out
        offset += PAGE


def build_from_d1() -> dict:
    public = {r['product_id'] for r in d1_all(
        "SELECT product_id FROM products WHERE visibility = 'public'", 'product_id')}

    products: dict[str, dict] = {}
    obs_n = 0
    obs_rows = d1_all(
        """SELECT o.product_id, o.offer_id, o.price_krw, o.in_stock, o.observed_at, o.source
             FROM price_observation o JOIN products p ON p.product_id = o.product_id
            WHERE p.visibility = 'public'""",
        'o.product_id, o.observed_at, o.source, o.price_krw, o.offer_id')
    for r in obs_rows:
        pid = r['product_id']
        if not pid or not r['price_krw']:
            continue
        slot = products.setdefault(pid, {'o': [], 'd': [], 'b': []})
        slot['o'].append([str(r['observed_at'])[:10], int(r['price_krw']),
                          None if r['in_stock'] is None else int(r['in_stock']),
                          r['source'], r['offer_id']])
        obs_n += 1

    return {'public': public, 'products': products, 'obs': obs_n,
            'source': 'd1'}


def build_danawa_and_buys(src: dict) -> dict:
    """다나와 추이(d)와 구매 마커(b)를 채운다. src 는 build_from_d1 결과."""
    products = src['products']
    danawa_n = 0
    for r in d1_all(
            """SELECT o.product_id, o.price_krw, o.observed_at
                 FROM price_observation o JOIN products p ON p.product_id = o.product_id
                WHERE p.visibility = 'public' AND o.source IN ('danawa', 'danawa_trend')""",
            'o.product_id, o.observed_at, o.price_krw'):
        if not r['product_id'] or not r['price_krw']:
            continue
        products.setdefault(r['product_id'], {'o': [], 'd': [], 'b': []})['d'].append(
            [str(r['observed_at'])[:10], int(r['price_krw'])])
        danawa_n += 1

    buy_n = 0
    for r in d1_all(
            """SELECT l.product_id, p.ordered_at, l.paid_krw, l.qty
                 FROM purchase_line l JOIN purchase p ON p.purchase_id = l.purchase_id
                 JOIN products pr ON pr.product_id = l.product_id
                WHERE pr.visibility = 'public' AND l.paid_krw > 0""",
            'l.product_id, p.ordered_at, l.paid_krw'):
        if not r['product_id'] or r['product_id'] not in src['public']:
            continue
        products.setdefault(r['product_id'], {'o': [], 'd': [], 'b': []})['b'].append(
            [str(r['ordered_at'])[:10], int(r['paid_krw']), int(r['qty'] or 1)])
        buy_n += 1

    src['danawa'] = danawa_n
    src['buys'] = buy_n
    return src


# ---------------------------------------------------------------- 로컬 DB (비상용)
def build_from_local() -> dict:
    conn = sqlite3.connect(f'file:{LOCAL_DB}?mode=ro', uri=True)
    try:
        conn.row_factory = sqlite3.Row
        public = {r['product_id'] for r in conn.execute(
            "SELECT product_id FROM products WHERE visibility = 'public'")}
        products: dict[str, dict] = {}
        obs_n = 0
        for r in conn.execute(
                """SELECT o.product_id, o.offer_id, o.price_krw, o.in_stock, o.observed_at, o.source
                     FROM price_observation o JOIN products p ON p.product_id = o.product_id
                    WHERE p.visibility = 'public'
                    ORDER BY o.observed_at ASC, o.rowid ASC"""):
            pid = r['product_id']
            if not pid or not r['price_krw']:
                continue
            slot = products.setdefault(pid, {'o': [], 'd': [], 'b': []})
            slot['o'].append([str(r['observed_at'])[:10], int(r['price_krw']),
                              None if r['in_stock'] is None else int(r['in_stock']),
                              r['source'], r['offer_id']])
            obs_n += 1
        danawa_n = 0
        for r in conn.execute(
                """SELECT o.product_id, o.price_krw, o.observed_at
                     FROM price_observation o JOIN products p ON p.product_id = o.product_id
                    WHERE p.visibility = 'public' AND o.source IN ('danawa', 'danawa_trend')
                    ORDER BY o.observed_at ASC"""):
            if not r['product_id'] or not r['price_krw']:
                continue
            products.setdefault(r['product_id'], {'o': [], 'd': [], 'b': []})['d'].append(
                [str(r['observed_at'])[:10], int(r['price_krw'])])
            danawa_n += 1
        buy_n = 0
        for r in conn.execute(
                """SELECT l.product_id, p.ordered_at, l.paid_krw, l.qty
                     FROM purchase_line l JOIN purchase p ON p.purchase_id = l.purchase_id
                     JOIN products pr ON pr.product_id = l.product_id
                    WHERE pr.visibility = 'public' AND l.paid_krw > 0
                    ORDER BY p.ordered_at ASC"""):
            if not r['product_id'] or r['product_id'] not in public:
                continue
            products.setdefault(r['product_id'], {'o': [], 'd': [], 'b': []})['b'].append(
                [str(r['ordered_at'])[:10], int(r['paid_krw']), int(r['qty'] or 1)])
            buy_n += 1
    finally:
        conn.close()
    return {'public': public, 'products': products, 'obs': obs_n,
            'danawa': danawa_n, 'buys': buy_n, 'source': 'local-db'}


# ---------------------------------------------------------------- 문서
def assemble(src: dict) -> dict:
    products = {k: v for k, v in src['products'].items() if v['o'] or v['d'] or v['b']}
    for v in products.values():                 # 입력 순서에 기대지 않는 결정적 배열
        v['o'].sort(key=lambda r: (r[0], r[1], str(r[4]), str(r[3])))
        v['d'].sort(key=lambda r: (r[0], r[1]))
        v['b'].sort(key=lambda r: (r[0], r[1]))
    max_obs = max((r[0] for v in products.values() for r in v['o']), default=None)
    payload = json.dumps(products, ensure_ascii=False, separators=(',', ':'), sort_keys=True)
    content_hash = hashlib.sha1(payload.encode('utf-8')).hexdigest()[:16]
    return {'schema': SCHEMA, 'generatedAt': now_iso(), 'contentHash': content_hash,
            'source': src['source'],
            'note': '공개 카탈로그 상품의 가격 시계열. 개인 상품(private)은 담지 않는다.',
            'counts': {'products': len(products), 'observations': src.get('obs', 0),
                       'danawa': src.get('danawa', 0), 'purchases': src.get('buys', 0)},
            'maxObserved': max_obs,
            'products': products}


def staleness(doc: dict) -> tuple[bool, int | None]:
    max_obs = doc.get('maxObserved')
    if not max_obs:
        return True, None
    age = (today_kst() - date.fromisoformat(max_obs)).days
    return age > STALE_DAYS, age


def main(argv=None) -> int:
    global STALE_DAYS
    ap = argparse.ArgumentParser(description='가격 시계열 정적 JSON 내보내기')
    ap.add_argument('--dry-run', action='store_true')
    ap.add_argument('--out', default=str(OUT))
    ap.add_argument('--source', choices=['auto', 'd1', 'local'], default='auto',
                    help='auto=D1 우선(실패 시 로컬), d1=원격 정본만, local=로컬 DB 만')
    ap.add_argument('--stale-days', type=int, default=STALE_DAYS)
    args = ap.parse_args(argv)
    STALE_DAYS = args.stale_days

    src = None
    error = None
    if args.source in ('auto', 'd1'):
        try:
            src = build_danawa_and_buys(build_from_d1())
        except Exception as e:                  # noqa: BLE001
            error = str(e)
            if args.source == 'd1':
                print(json.dumps({'error': error, 'source': 'd1'}, ensure_ascii=False))
                return 1
    if src is None:
        try:
            src = build_from_local()
        except Exception as e:                  # noqa: BLE001
            print(json.dumps({'error': f'로컬 DB 읽기 실패: {e}', 'd1Error': error},
                             ensure_ascii=False))
            return 1
        if error:
            src['d1Error'] = error

    doc = assemble(src)
    text = json.dumps(doc, ensure_ascii=False, separators=(',', ':'))
    out = Path(args.out)
    stale, age = staleness(doc)
    summary = {'source': doc['source'], 'planned': doc['counts'],
               'maxObserved': doc['maxObserved'], 'stale': stale, 'staleDays': age,
               'bytes': len(text.encode()), 'contentHash': doc['contentHash'],
               'out': str(out), 'dryRun': args.dry_run}
    if doc.get('d1Error'):
        summary['d1Error'] = src['d1Error']
    if stale:
        summary['warning'] = (f'공개 관측이 {age if age is not None else "?"}일 전에서 멈췄습니다'
                              f' — 수집(09:00)·동기화(09:20) 상태를 확인하세요')
    print(json.dumps(summary, ensure_ascii=False))
    if args.dry_run:
        return 3 if stale else 0
    # 퇴보 방지: D1 을 못 읽어 로컬 스냅샷으로 물러났는데, 이미 커밋된 파일이 더 최신이면
    # 덮어쓰지 않는다(좋은 파일을 옛 데이터로 되돌리는 일 방지).
    if out.exists():
        try:
            prev = json.loads(out.read_text(encoding='utf-8'))
        except (OSError, ValueError):
            prev = None
        if prev and str(prev.get('maxObserved') or '') > str(doc.get('maxObserved') or ''):
            print(json.dumps({'keptExisting': True, 'reason': '기존 파일이 더 최신',
                              'existingMaxObserved': prev.get('maxObserved'),
                              'newMaxObserved': doc.get('maxObserved')}, ensure_ascii=False))
            return 1
    out.parent.mkdir(parents=True, exist_ok=True)
    out.write_text(text, encoding='utf-8')
    print('written', out, len(text.encode()), 'bytes')
    return 3 if stale else 0


if __name__ == '__main__':
    sys.exit(main())
