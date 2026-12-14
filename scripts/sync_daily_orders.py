#!/usr/bin/env python3
"""렛츠카트 — 매일 쇼핑 주문 메일 수집 → 로컬 정본(letscart.db) → 원격 D1(orders/order_items) 반영.

왜 이 경로인가
  쿠팡·지마켓·컬리·네이버스토어 주문은 결제/주문 확인 메일이 반드시 남는다. 브라우저 로그인(2FA·세션
  만료)에 기대지 않고 메일만으로 매일 증분을 만들 수 있어, 무인 스케줄에서 가장 안정적이다.
  단가·할인·배송비가 메일 본문에 그대로 적혀 있어 주문 단위 총액(line sum)까지 복원된다.

무엇을 하나
  1) naver-mail(pyw213@naver.com) '이커머스'·'청구·결제' 폴더 + Gmail(shopping 주소)에서 최근 N일 메일을 훑는다.
  2) 발신/제목으로 주문 메일(쿠팡·지마켓·컬리·네이버페이)과 결제통보(PG: KICC·NICE·KCP·SmilePay)를 가른다.
  3) 주문 메일 본문을 파싱해 주문번호·주문일·품목 라인·총 결제금액을 만든다.
  4) 같은 금액·시각의 PG 결제통보를 증거로 붙이고, 취소통보가 있으면 상태를 '취소완료'로 바꾼다.
  5) (--ingest) 이벤트 키가 같은 행은 갱신, 새 행만 추가 — 멱등. orders/order_items/market_collection_status.
  6) (--push) repos/cart/scripts/d1_shadow.py 로 원격 D1 에 바뀐 행만 올린다(차이만, 예산 가드 통과 시).

사용
  python3 scripts/sync_daily_orders.py --days 3 --json                     # 수집만(적재 없음)
  python3 scripts/sync_daily_orders.py --days 3 --ingest                   # 로컬 정본에 반영
  python3 scripts/sync_daily_orders.py --days 3 --ingest --push            # D1 반영까지(무인 스케줄용)
  python3 scripts/sync_daily_orders.py --from 2026-11-28 --to 2026-12-08 --ingest   # 구간 지정(밀린 구간)

종료 코드: 0 정상 · 2 수집 실패 · 3 D1 예산 초과로 반영 중단 · 4 D1 한도 초과
"""
from __future__ import annotations

import argparse
import datetime as dt
import email.utils
import json
import re
import sqlite3
import subprocess
import sys
from pathlib import Path

CART = Path(__file__).resolve().parents[1]
ROOT = CART.parents[1] if (CART.parents[1] / "letscart").exists() else CART.parent
DB_DEFAULT = ROOT / "letscart" / "letscart.db"
OUT_DIR = ROOT / "analysis" / "history"
D1_SHADOW = CART / "scripts" / "d1_shadow.py"
KST = dt.timezone(dt.timedelta(hours=9))

NAVER_FOLDERS = ["이커머스", "청구·결제"]
NAVER_ACCOUNT = "pyw213@naver.com"
GMAIL_ACCOUNTS = ["pyw31337@gmail.com"]
# Gmail은 알리·테무 같은 해외몰 주문 확인 메일만 본다(국내몰은 네이버 메일로 온다).
GMAIL_QUERY = "after:{after} (주문 OR order OR 결제 OR payment)"

WON = r"([\d,]+)\s*원"
PRICE_ONLY = re.compile(r"^([\d,]+)\s*원$")
SKIP_LINE = {
    "구매 상세내역", "쿠팡가", "수량", "구매금액", "판매자", "로켓배송 상품", "판매자배송 상품",
    "구매 상세정보 확인 >", "결제 정보", "상품 가격", "배송비", "총 결제금액", "받으시는 분",
}


# ------------------------------------------------------------------ shell helpers
def _json_tail(text: str) -> dict:
    """CLI 출력(외부 콘텐츠 마커 포함 가능)에서 JSON 본문만 뽑는다."""
    s = re.sub(r"<<<.*?>>>", "", text, flags=re.S)
    i = s.find("{")
    if i < 0:
        raise ValueError("no json in output")
    return json.loads(s[i:s.rfind("}") + 1])


def run_cli(args: list[str]) -> dict:
    p = subprocess.run(args, capture_output=True, text=True, timeout=180)
    out = p.stdout + ("\n" + p.stderr if p.stderr else "")
    try:
        return _json_tail(out)
    except Exception:
        return {"ok": False, "_raw": out[:800]}


def naver_search(folder: str, since: str) -> list[dict]:
    d = run_cli(["naver-mail", "search", "--folder", folder, "--since", since, "--limit", "50"])
    return ((d.get("data") or {}).get("messages") or []) if d.get("ok") else []


def naver_read(mid: str) -> dict:
    d = run_cli(["naver-mail", "read", mid])
    return d.get("data") or {}


def gmail_search(account: str, query: str) -> list[dict]:
    d = run_cli(["gog", "--readonly", "gmail", "messages", "search", query, "--max", "30", "--account", account])
    data = d.get("data") or {}
    rows = data.get("messages") or data.get("result") or []
    return rows if isinstance(rows, list) else []


def gmail_get(account: str, mid: str) -> dict:
    d = run_cli(["gog", "--readonly", "gmail", "get", mid, "--select", "message.id,headers,body",
                 "--account", account])
    return (d.get("data") or {}).get("message") or {}


# ------------------------------------------------------------------ parsing helpers
def lines_of(body: str | dict | None) -> list[str]:
    if isinstance(body, dict):
        body = body.get("text") or body.get("plain") or body.get("html") or body.get("body") or ""
    out = []
    for raw in re.split(r"\r?\n", str(body or "")):
        s = re.sub(r"[\u200b\xa0]", " ", raw).strip()
        s = re.sub(r"\s{2,}", " ", s)
        if s:
            out.append(s)
    return out


def won(s: str) -> int | None:
    m = re.search(WON, s or "")
    return int(m.group(1).replace(",", "")) if m else None


def won_signed(s: str) -> int | None:
    v = won(s)
    if v is None:
        return None
    return -v if "-" in (s or "") else v


def mail_kst(date_str: str | None) -> tuple[str | None, str | None]:
    """RFC822 머리 날짜 → (YYYY-MM-DD, YYYY-MM-DDTHH:MM) KST."""
    if not date_str:
        return None, None
    try:
        d = email.utils.parsedate_to_datetime(date_str)
        if d.tzinfo is None:
            d = d.replace(tzinfo=dt.timezone.utc)
        k = d.astimezone(KST)
        return k.date().isoformat(), k.strftime("%Y-%m-%dT%H:%M")
    except Exception:
        return None, None


def take_value_containing(L: list[str], needle: str) -> str | None:
    """'· 결제일시' 처럼 접두 기호가 붙은 라벨도 찾아 다음 값을 돌려준다."""
    for i, s in enumerate(L):
        if needle in s:
            rest = s.split(needle, 1)[1].strip(" :|·")
            if rest:
                return rest
            if i + 1 < len(L):
                return L[i + 1].strip()
    return None


def take_after(L: list[str], label: str) -> str | None:
    for i, s in enumerate(L):
        if s.startswith(label):
            rest = s[len(label):].strip(" :|")
            if rest:
                return rest
            if i + 1 < len(L):
                return L[i + 1].strip()
    return None


def is_eta_line(s: str) -> bool:
    return bool(re.search(r"도착|출발 예정|배송", s)) and ("(" in s or "전 " in s or "도착" in s)


# ------------------------------------------------------------------ market parsers
def parse_coupang(body: str) -> dict | None:
    L = lines_of(body)
    try:
        i = L.index("구매 상세내역")
    except ValueError:
        return None
    j = L.index("결제 정보", i) if "결제 정보" in L[i:] else len(L)
    block = L[i + 1:j]
    items = []
    k = 0
    while k < len(block):
        if PRICE_ONLY.match(block[k]) and k + 2 < len(block) and re.fullmatch(r"\d+", block[k + 1]) \
                and PRICE_ONLY.match(block[k + 2]):
            name = None
            for back in range(k - 1, max(k - 4, -1), -1):
                cand = block[back]
                if cand in SKIP_LINE or is_eta_line(cand) or PRICE_ONLY.match(cand):
                    continue
                name = cand
                break
            unit = won(block[k]); qty = int(block[k + 1]); amount = won(block[k + 2])
            seller = block[k + 3] if k + 3 < len(block) and not PRICE_ONLY.match(block[k + 3]) else None
            if name:
                items.append({"name": name, "unit_krw": unit, "qty": qty, "paid_krw": amount,
                              "seller": seller})
            k += 3
            continue
        k += 1
    goods = take_after(L, "상품 가격")
    ship = take_after(L, "배송비")
    total = take_after(L, "총 결제금액")
    pay = None
    for s in L:
        if re.search(r"쿠페이|신용카드|체크카드|카카오페이|토스페이|네이버페이|휴대폰", s):
            pay = s
            break
    if not items:
        return None
    return {"items": items, "goods_krw": won(goods) if goods else None,
            "shipping_krw": won(ship) if ship else None, "total_krw": won(total) if total else None,
            "pay_method": pay, "order_no": None, "order_datetime": None}


def parse_gmarket(body: str) -> dict | None:
    L = lines_of(body)
    if not any(s.startswith("주문완료") for s in L[:6]) and "주문일:" not in " ".join(L[:20]):
        return None
    m = re.search(r"주문일:\s*(\d{4})년\s*(\d{2})월\s*(\d{2})일", body or "")
    order_date = f"{m.group(1)}-{m.group(2)}-{m.group(3)}" if m else None
    cart_no = take_after(L, "장바구니 번호")
    items = []
    pat = re.compile(r"^([\d,]+)원\s*/\s*(\d+)개$")
    for idx, s in enumerate(L):
        mm = pat.match(s)
        if not mm:
            continue
        name = None
        for back in range(idx - 1, max(idx - 5, -1), -1):
            cand = L[back]
            if cand.startswith("선택") or cand.startswith("옵션") or not cand:
                continue
            # 옵션·속성 행(예: '색상:공통 + 사이즈:공통|스타일:공통')을 상품명으로 잡지 않는다
            if re.match(r"^(색상|사이즈|스타일|구성|맛|옵션|선택)\s*[:|]", cand) or cand.count("|") >= 2:
                continue
            name = cand
            break
        amount = int(mm.group(1).replace(",", "")); qty = int(mm.group(2))
        seller = L[idx + 1] if idx + 1 < len(L) and "대표자" not in L[idx + 1] else None
        if name:
            items.append({"name": name, "unit_krw": amount // max(qty, 1), "qty": qty,
                          "paid_krw": amount, "seller": seller})
    total = take_after(L, "총 결제금액")
    order_amt = take_after(L, "주문금액")
    disc = take_after(L, "할인금액")
    paid_line = take_after(L, "결제금액")
    pay = take_after(L, "결제수단") or ("Smile Pay" if "Smile Pay" in body else None)
    paid_when = None
    mm = re.search(r"(\d{4})년\s*(\d{1,2})월\s*(\d{1,2})일\([^)]*\)\s*(\d{1,2})시\s*(\d{1,2})분\s*결제완료", body or "")
    if mm:
        paid_when = "%s-%02d-%02dT%02d:%02d" % (mm.group(1), int(mm.group(2)), int(mm.group(3)),
                                                 int(mm.group(4)), int(mm.group(5)))
    if not items:
        return None
    return {"items": items, "goods_krw": won(order_amt) if order_amt else None,
            "discount_krw": won_signed(disc) if disc else None,
            "total_krw": won(total) if total else (won(paid_line) if paid_line else None),
            "pay_method": pay, "order_no": None, "cart_no": cart_no, "order_date": order_date,
            "order_datetime": paid_when}


def parse_kurly(body: str) -> dict | None:
    L = lines_of(body)
    if "주문번호" not in body:
        return None
    no = take_value_containing(L, "주문번호")
    when = take_value_containing(L, "결제일시")
    pay = take_value_containing(L, "결제방법")
    total = take_value_containing(L, "결제금액")
    items = []
    pair = re.compile(r"^([\d,]+)원\s+([\d,]+)원$")
    for idx, s in enumerate(L):
        mm = pair.match(s)
        if not mm or idx + 2 >= len(L):
            continue
        q = re.fullmatch(r"(\d+)개", L[idx + 1])
        tot = PRICE_ONLY.match(L[idx + 2])
        if not (q and tot):
            continue
        name = L[idx - 1] if idx else None
        items.append({"name": name, "unit_krw": int(mm.group(1).replace(",", "")),
                      "qty": int(q.group(1)), "paid_krw": int(tot.group(1).replace(",", "")),
                      "seller": None})
    m = re.search(r"= 총결제금액 " + WON, body or "")
    if m:
        total = m.group(1) + "원"
    if not (no and items):
        return None
    return {"items": items, "total_krw": won(total) if total else None, "pay_method": pay,
            "order_no": no, "order_datetime": when, "order_date": (when or "")[:10] or None}


def parse_naverpay(body: str) -> dict | None:
    L = lines_of(body)
    no = take_after(L, "주문번호")
    odate = take_after(L, "주문일자")
    if not no:
        return None
    skip_names = {"상품금액", "배송비", "쿠폰할인", "주문금액", "결제상세", "배송정보", "수량",
                  "추가상품", "발송상품", "주문상품", "배송메모"}
    items = []
    for idx, s in enumerate(L):
        # 품목 행만: '주문금액' '금액' '수량' 'N' — 끝의 합계표(주문금액만 있고 수량 없음)는 건너린다
        if s != "주문금액" or idx + 3 >= len(L):
            continue
        if not PRICE_ONLY.match(L[idx + 1]) or L[idx + 2] != "수량" or not re.fullmatch(r"\d+", L[idx + 3]):
            continue
        name, opt = None, None
        j = idx - 1
        while j >= 0 and j > idx - 8:
            cand = L[j]
            if cand.startswith("옵션"):
                opt = cand
                j -= 1
                continue
            if cand in skip_names or cand.startswith("수량") or PRICE_ONLY.match(cand):
                j -= 1
                continue
            name = cand
            break
        if not name or name.startswith("-") or name in skip_names:
            continue
        pay = int(PRICE_ONLY.match(L[idx + 1]).group(1).replace(",", ""))
        qty = int(L[idx + 3])
        items.append({"name": name, "option": opt, "unit_krw": pay // max(qty, 1), "qty": qty,
                      "paid_krw": pay, "seller": None})
    total = None
    for i, s in enumerate(L):
        if s == "주문금액" and i + 1 < len(L) and PRICE_ONLY.match(L[i + 1]) and i > 6:
            total = won(L[i + 1])
    points = take_after(L, "네이버페이 포인트 사용")
    if not items:
        return None
    d = (odate or "").replace(".", "-")
    return {"items": items, "total_krw": total, "pay_method": "네이버페이 포인트" if points else "네이버페이",
            "order_no": no, "order_date": d or None,
            "note": f"네이버페이 포인트 사용 {points}" if points else None}


def parse_pg(body: str, frm: str, subject: str = "") -> dict | None:
    """PG 결제/취소 통보 — 주문으로 적재하지 않고 증거로만 쓴다. 취소 판정은 제목으로만."""
    L = lines_of(body)
    text = " ".join(L)
    cancel = "취소" in (subject or "")
    amount = None
    for pat in (r"총 결제 취소 금액\s*\|?\s*-?\s*" + WON, r"결제금액\s*[:|]?\s*" + WON,
                r"상품금액\s*[:|]?\s*" + WON, r"총 결제금액\s*[:|]?\s*" + WON):
        m = re.search(pat, text)
        if m:
            amount = int(m.group(1).replace(",", ""))
            break
    when = None
    cancel_when = None
    mm = re.search(r"취소일시\s*[:|]?\s*(\d{4}[-./]\d{2}[-./]\d{2}[ T]?[\d:]*)", text)
    if mm:
        cancel_when = mm.group(1)
    for pat in (r"결제일시\s*[:|]?\s*(\d{4}[-./]\d{2}[-./]\d{2}[ T]?[\d:]*)",
                r"주문일시\s*[:|]?\s*(\d{4}-\d{2}-\d{2} [\d:]+)"):
        mm = re.search(pat, text)
        if mm:
            when = mm.group(1)
            break
    approval = None
    mm = re.search(r"승인번호\s*[:|]?\s*(\d+)", text)
    if mm:
        approval = mm.group(1)
    product = None
    mm = re.search(r"상품명(?:\(.*?\))?\s*[:|]?\s*([^|]{2,80})", text)
    if mm:
        product = mm.group(1).strip()
    if amount is None:
        return None
    return {"amount_krw": amount, "when": when, "cancel_when": cancel_when, "approval": approval,
            "product": product, "cancel": cancel, "from": frm}


# ------------------------------------------------------------------ classification
def classify(frm: str, subject: str, body: str) -> tuple[str, str] | None:
    f = (frm or "").lower()
    s = subject or ""
    if "e.coupang.com" in f and "주문하신 내역" in s:
        return ("coupang", "order")
    if "gmarket" in f and "결제가 완료" in s:
        return ("gmarket", "order")
    if "kurly.com" in f and ("주문이 정상적으로 접수" in s or "주문" in s):
        return ("kurly", "order")
    if "naverpay" in f or "네이버페이" in frm:
        if "결제하신 내역" in s:
            return ("naver", "order")
        return None
    if any(k in f for k in ("kicc", "nice_customer", "kcp.co.kr", "smilepay", "easypay", "tosspayments")):
        return ("pg", "payment")
    return None


MARKET_NAME = {"coupang": "쿠팡", "gmarket": "지마켓", "kurly": "컬리", "naver": "네이버스토어"}

# 주문번호가 메일 본문에 없는 마켓(지마켓: 장바구니 번호만 온다)은 사이트 실화면에서 확인한 값을
# message_id → 주문번호 로 적어 둔다. 파일이 없으면 메일 키로 적재한다(멱등은 유지된다).
# 실제 주문번호·메일 ID 는 개인정보라 공개 저장소에 두지 않는다. 로컬 정본(letscart.db) 옆
# letscart/order-no-map.json 을 먼저 읽고, 옛 위치(data/, .gitignore 대상)는 하위 호환으로만 읽는다.
ORDER_MAP_CANDIDATES = [ROOT / "letscart" / "order-no-map.json", CART / "data" / "order-no-map.json"]
ORDER_NO_MAP: dict = {}
for _p in ORDER_MAP_CANDIDATES:
    try:
        if _p.exists():
            ORDER_NO_MAP = {k: v for k, v in json.loads(_p.read_text()).items() if not k.startswith("_")}
            break
    except Exception:
        continue


def norm_when(s: str | None) -> str | None:
    if not s:
        return None
    t = s.replace(".", "-").replace("/", "-").strip()
    m = re.match(r"(\d{4}-\d{2}-\d{2})(?:[ T](\d{2}):?(\d{2}))?", t)
    if not m:
        return None
    d = m.group(1)
    if m.group(2):
        return f"{d}T{m.group(2)}:{m.group(3)}"
    return f"{d}T00:00"


def build_orders(mails: list[dict]) -> list[dict]:
    orders, pgs = [], []
    for m in mails:
        kind = classify(m.get("from", ""), m.get("subject", ""), m.get("body", ""))
        if not kind:
            continue
        market, typ = kind
        body = m.get("body") or ""
        if typ == "payment":
            pg = parse_pg(body, m.get("from", ""), m.get("subject", ""))
            if pg:
                pg["message_id"] = m.get("message_id")
                pg["date"] = m.get("date")
                pgs.append(pg)
            continue
        parser = {"coupang": parse_coupang, "gmarket": parse_gmarket,
                  "kurly": parse_kurly, "naver": parse_naverpay}[market]
        o = parser(body)
        if not o:
            continue
        md, mdt = mail_kst(m.get("date"))
        when = norm_when(o.get("order_datetime")) or norm_when(o.get("order_date")) or mdt
        odate = o.get("order_date") or (when or "")[:10] or md
        key_no = o.get("order_no") or ORDER_NO_MAP.get(m.get("message_id") or "")
        key = f"{market}:{key_no}" if key_no else f"{market}:mail:{m.get('message_id')}"
        orders.append({
            "order_id": key, "market_code": market, "market": MARKET_NAME[market],            "order_no": key_no, "order_date": odate, "order_datetime": when,
            "status": "paid", "paid_total_krw": o.get("total_krw"),
            "goods_krw": o.get("goods_krw"), "shipping_krw": o.get("shipping_krw"),
            "discount_krw": o.get("discount_krw"), "pay_method": o.get("pay_method"),
            "items": o["items"], "note": o.get("note"),
            "message_id": m.get("message_id"), "mail_from": m.get("from"),
            "mail_subject": m.get("subject"), "mail_date": m.get("date"),
            "mailbox": m.get("mailbox"), "account": m.get("account"),
        })
    # 같은 주문이 여러 메일로 오면(결제안내·구매확정) 하나로 — 금액 있는 쪽 우선
    uniq: dict[str, dict] = {}
    for o in orders:
        cur = uniq.get(o["order_id"])
        if not cur or (cur.get("paid_total_krw") is None and o.get("paid_total_krw") is not None):
            uniq[o["order_id"]] = o
    orders = sorted(uniq.values(), key=lambda x: (x["order_date"] or "", x["order_id"]))

    # 라인 합계와 주문 결제액이 다르면(지마켓처럼 할인을 주문 단위로 주는 경우) 라인에 비율 배분한다.
    # 그래야 펼쳤을 때 “라인 금액 = 결제한 돈”이 된다.
    for o in orders:
        total = o.get("paid_total_krw")
        lines = o["items"]
        ssum = sum(i.get("paid_krw") or 0 for i in lines)
        if not total or not ssum or ssum == total or len(lines) == 0:
            continue
        acc = 0
        for i, it in enumerate(lines):
            if i == len(lines) - 1:
                it["paid_krw"] = total - acc
            else:
                v = round((it.get("paid_krw") or 0) * total / ssum)
                it["paid_krw"] = v
                acc += v
            if (it.get("qty") or 1) == 1:
                it["unit_krw"] = it["paid_krw"]

    # PG 증거 붙이기 + 취소 반영
    for o in orders:
        ev = []
        for pg in pgs:
            if pg.get("cancel"):
                continue
            if o.get("paid_total_krw") and pg.get("amount_krw") == o["paid_total_krw"]:
                ev.append({"pg": pg.get("from", "")[:40], "amount": pg["amount_krw"],
                           "when": pg.get("when"), "approval": pg.get("approval")})
        o["payments"] = ev
        for pg in pgs:
            if not pg.get("cancel"):
                continue
            if o.get("paid_total_krw") and pg.get("amount_krw") == o["paid_total_krw"] \
                    and (pg.get("when") or "")[:10] >= (o.get("order_date") or ""):
                o["status"] = "취소완료"
                o["cancel_evidence"] = {"when": pg.get("cancel_when") or pg.get("when"),
                                        "from": pg.get("from", "")[:40],
                                        "amount": pg["amount_krw"]}
    return orders


def collect_mails(days: int, date_from: str | None, date_to: str | None) -> tuple[list[dict], list[str]]:
    today = dt.datetime.now(KST).date()
    end = dt.date.fromisoformat(date_to) if date_to else today
    start = dt.date.fromisoformat(date_from) if date_from else end - dt.timedelta(days=days)
    since = start.isoformat()
    notes, mails = [], []
    seen = set()
    for folder in NAVER_FOLDERS:
        rows = naver_search(folder, since)
        if not rows:
            notes.append(f"naver-mail '{folder}' 검색 0건 또는 실패")
        for r in rows:
            mid = r.get("message_id")
            if mid in seen:
                continue
            kind = classify(r.get("from", ""), r.get("subject", ""), "")
            if not kind:
                continue
            body = naver_read(r["id"])
            if not body:
                notes.append(f"본문 읽기 실패: {r.get('subject','')[:40]}")
                continue
            seen.add(mid)
            mails.append({"message_id": mid, "from": r.get("from"), "subject": r.get("subject"),
                          "date": r.get("date"), "date_iso": r.get("date"),
                          "mailbox": folder, "account": NAVER_ACCOUNT, "body": body.get("body", "")})
    after = start.strftime("%Y/%m/%d")
    for acc in GMAIL_ACCOUNTS:
        for r in gmail_search(acc, GMAIL_QUERY.format(after=after)):
            subj = r.get("subject") or ""
            frm = r.get("from") or ""
            if not re.search(r"주문|order|결제|배송", subj, re.I):
                continue
            notes.append(f"Gmail {acc} 확인 필요(파서 없음): {r.get('date','')} {subj[:60]}")
    return mails, notes


# ------------------------------------------------------------------ db
def ingest(db_path: Path, orders: list[dict], src: str, period: tuple[str, str]) -> dict:
    now = dt.datetime.now(KST).isoformat(timespec="seconds")
    conn = sqlite3.connect(db_path)
    stats = {"orders_new": 0, "orders_updated": 0, "lines_new": 0}
    existing = {r[0] for r in conn.execute("select order_id from orders")}
    try:
        for o in orders:
            ym = (o["order_date"] or "")[:7] or None
            raw = json.dumps({k: o.get(k) for k in ("goods_krw", "shipping_krw", "discount_krw",
                                                    "pay_method", "payments", "cancel_evidence",
                                                    "note", "mail_subject", "message_id", "market")},
                             ensure_ascii=False)
            total = o.get("paid_total_krw")
            if total is None:
                total = sum(i.get("paid_krw") or 0 for i in o["items"])
            prev = conn.execute("SELECT paid_total_krw, status, line_count, raw_json, order_date "
                                "FROM orders WHERE order_id=?", (o["order_id"],)).fetchone()
            same = bool(prev) and (prev[0], prev[1], prev[2], prev[3], prev[4]) == (
                total, o.get("status") or "paid", len(o["items"]), raw, o.get("order_date"))
            if same:
                stats["orders_unchanged"] = stats.get("orders_unchanged", 0) + 1
            else:
                conn.execute("""INSERT OR REPLACE INTO orders
                (order_id, market_code, order_no, order_date, order_datetime, year_month, status,
                 status_detail, paid_total_krw, line_count, source, source_file, collected_at, raw_json)
                VALUES (?,?,?,?,?,?,?,?,?,?,?,?,?,?)""",
                             (o["order_id"], o["market_code"], o.get("order_no"), o.get("order_date"),
                              o.get("order_datetime"), ym, o.get("status") or "paid",
                              o.get("pay_method"), total, len(o["items"]), "email", src, now, raw))
                if o["order_id"] in existing:
                    stats["orders_updated"] += 1
                else:
                    stats["orders_new"] += 1
            have = {r[0] for r in conn.execute("select item_id from order_items where order_id=?",
                                               (o["order_id"],))}
            for i, it in enumerate(o["items"]):
                iid = f"{o['order_id']}:{i}"
                conn.execute("""INSERT OR REPLACE INTO order_items
                    (item_id, order_id, market_code, line_no, product_raw, option_name, qty,
                     unit_price_krw, paid_krw, original_price_krw, item_status, seller, product_url,
                     image_url, product_id, valid, raw_json)
                    VALUES (?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?)""",
                             (iid, o["order_id"], o["market_code"], i, it.get("name"), it.get("option"),
                              it.get("qty") or 1, it.get("unit_krw"), it.get("paid_krw"), None,
                              o.get("status") or "paid", it.get("seller"), None, None, None, 1, None))
                if iid not in have:
                    stats["lines_new"] += 1
            # 메일 파싱이 바뀌면서 줄어든 잔여 라인은 지운다(이 주문의 라인은 우리가 만든 것뿐)
            conn.execute("DELETE FROM order_items WHERE order_id=? AND item_id NOT IN (%s)"
                         % ",".join("?" * len(o["items"])),
                         (o["order_id"],) + tuple(f"{o['order_id']}:{i}" for i in range(len(o["items"]))))
        # 수집 상태
        by_market: dict[str, list[dict]] = {}
        for o in orders:
            by_market.setdefault(o["market_code"], []).append(o)
        for mk in ("coupang", "gmarket", "kurly", "naver"):
            rows = by_market.get(mk, [])
            # 같은 날 재실행은 한 줄로 덮어쓴다(하루에 한 마켓 한 줄). id 를 이어받아 D1 에도 같은 행으로 간다.
            prev = conn.execute("SELECT id FROM market_collection_status WHERE market_code=? "
                                "AND substr(attempted_at,1,10)=? ORDER BY id DESC LIMIT 1",
                                (mk, now[:10])).fetchone()
            conn.execute("DELETE FROM market_collection_status WHERE market_code=? AND substr(attempted_at,1,10)=?",
                         (mk, now[:10]))
            conn.execute("""INSERT OR REPLACE INTO market_collection_status
                (id, market_code, attempted_at, result, orders_found, lines_found, period_from, period_to,
                 limit_note, evidence) VALUES (?,?,?,?,?,?,?,?,?,?)""",
                         (prev[0] if prev else None, mk, now, "collected" if rows else "empty", len(rows),
                          sum(len(r["items"]) for r in rows), period[0], period[1],
                          f"메일 기반 증분 수집({src}) · 신규 {sum(1 for r in rows if r['order_id'] not in existing)}건",
                          "naver-mail 이커머스·청구·결제 폴더 + 주문/PG 메일 본문 대조"))
        conn.commit()
    finally:
        conn.close()
    return stats


def market_counts(orders: list[dict]) -> dict:
    out = {}
    for o in orders:
        d = out.setdefault(o["market_code"], {"orders": 0, "lines": 0, "krw": 0, "취소": 0})
        d["orders"] += 1
        d["lines"] += len(o["items"])
        d["krw"] += o.get("paid_total_krw") or 0
        if "취소" in (o.get("status") or ""):
            d["취소"] += 1
    return out


def main(argv=None) -> int:
    ap = argparse.ArgumentParser(description=__doc__, formatter_class=argparse.RawDescriptionHelpFormatter)
    ap.add_argument("--days", type=int, default=3, help="오늘 포함 최근 N일(기본 3)")
    ap.add_argument("--from", dest="date_from", help="시작일 YYYY-MM-DD")
    ap.add_argument("--to", dest="date_to", help="끝일 YYYY-MM-DD")
    ap.add_argument("--local", default=str(DB_DEFAULT), help="정본 sqlite(기본 letscart/letscart.db)")
    ap.add_argument("--ingest", action="store_true", help="로컬 정본에 반영")
    ap.add_argument("--push", action="store_true", help="d1_shadow.py 로 원격 D1 반영(--ingest 필요)")
    ap.add_argument("--dry-run", action="store_true", help="적재·푸시 없이 수집 결과만(기본과 같음)")
    ap.add_argument("--json", action="store_true", help="결과 JSON 만 출력")
    args = ap.parse_args(argv)

    mails, notes = collect_mails(args.days, args.date_from, args.date_to)
    orders = build_orders(mails)
    if args.date_from:
        orders = [o for o in orders if (o["order_date"] or "") >= args.date_from]
    if args.date_to:
        orders = [o for o in orders if (o["order_date"] or "") <= args.date_to]

    today = dt.datetime.now(KST).date().isoformat()
    OUT_DIR.mkdir(parents=True, exist_ok=True)
    out_path = OUT_DIR / f"daily-orders-{today}.json"
    payload = {"generated_at": dt.datetime.now(KST).isoformat(timespec="seconds"),
               "window": {"from": args.date_from or f"-{args.days}d", "to": args.date_to or today},
               "mails_seen": len(mails), "orders": orders, "by_market": market_counts(orders),
               "notes": notes}
    out_path.write_text(json.dumps(payload, ensure_ascii=False, indent=1))

    result = {"ok": True, "json": str(out_path), "orders": len(orders),
              "by_market": market_counts(orders), "notes": notes}
    if args.ingest:
        if not Path(args.local).exists():
            print(f"[ERROR] 정본 없음: {args.local}", file=sys.stderr)
            return 2
        stats = ingest(Path(args.local), orders, str(out_path), (args.date_from or f"-{args.days}d", args.date_to or today))
        result["ingest"] = stats
    if args.push and args.ingest:
        p = subprocess.run([sys.executable, str(D1_SHADOW), "--local", args.local,
                            "--only", "orders,order_items,market_collection_status", "--json"],
                           capture_output=True, text=True, timeout=600)
        try:
            result["d1"] = json.loads(p.stdout.strip().splitlines()[-1])
        except Exception:
            result["d1"] = {"exit": p.returncode, "raw": (p.stdout + p.stderr)[-800:]}
        result["d1_exit"] = p.returncode
        if p.returncode == 3:
            result["ok"] = False
        elif p.returncode == 4:
            result["ok"] = False

    if args.json:
        print(json.dumps(result, ensure_ascii=False))
    else:
        print(f"수집 메일 {len(mails)}통 · 주문 {len(orders)}건 → {out_path}")
        for mk, v in sorted(result["by_market"].items()):
            print(f"  {mk:10s} 주문 {v['orders']:2d} · 라인 {v['lines']:2d} · {v['krw']:>9,}원"
                  + (f" (취소 {v['취소']})" if v["취소"] else ""))
        if result.get("ingest"):
            s = result["ingest"]
            print(f"  적재: 신규 주문 {s['orders_new']} · 갱신 {s['orders_updated']} · 신규 라인 {s['lines_new']}")
        if result.get("d1"):
            print(f"  D1: {json.dumps(result['d1'], ensure_ascii=False)[:300]}")
        for n in notes[:10]:
            print(f"  · {n}")
    return 0 if result.get("ok", True) else (result.get("d1_exit") or 2)


if __name__ == "__main__":
    sys.exit(main())
