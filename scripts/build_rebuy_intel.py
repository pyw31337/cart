#!/usr/bin/env python3
"""렛츠카트 전면 리뉴얼 — 반복구매 상품 × 동종 타사 매칭·평균가 알림·절감액 계산 (2026-12-20)

무엇을 하는가
  1) `data/catalog.json` 의 반복구매 상품(2회 이상 구매한 생필품)마다 **품종이 같고**
     (`lib/product_kind.py`: 식빵↔식빵, 감귤↔감귤) 단위가 같은(100g/100ml/1개/1롤/100매) 타사 상품을
     `data/trending.json`(에누리 인기)에서 찾아 `catalog.json` 의 `rivals` 를 채운다.
  2) 동종 타사 상품의 평균가(`data/trending_series.json` 가격 시계열 평균)보다 지금 가격이
     낮아졌으면 `belowAvg` 알림으로 표시하고 `data/renewal_alerts.json` 에 모은다.
  3) 내 구매 평균 단위가격(구매 라인 실측, `rebuy.unitAvg`)보다 동종 타사가 싸면
     "갈아타면 아끼는 돈"을 계산한다. 월·연 합계에는 지금도 사고 있는 상품만 넣는다.
  4) 홈 화면이 가볍게 읽을 `data/renewal.json`(반복구매 상품 252개 요약 + 동종 타사 + 알림)을 만든다.
     상세 후기·스펙은 `data/trending_details.json` 에서 상세 시트가 열 때만 읽는다.

정직성 규칙
  · 값이 없으면 비운다 — 품종이나 용량을 알 수 없으면 비교하지 않는다(억지 추정 금지).
    같은 품목군이어도 품종이 다르면(식빵↔시리얼, 포도↔사과) 후보에도 올리지 않는다.
  · 동종 타사 평균가는 실제 수집 시계열(보통 4~60일) 평균이다. 관측이 1일뿐이면 평균=현재가라
    belowAvg 는 false 가 된다.
  · '내 평균가 이하'는 최근 PRICE_FRESH_DAYS 일 안에 확인한 가격만, 묶음 크기를 맞춰 단위가격으로 견준다.
    기준일이 없거나 오래된 가격, 묶음이 2배 넘게 다른 가격은 알림에서 뺀다.
  · 절약액은 "내가 실제로 낸 평균 단위가격 − 타사 단위가격"에 "한 번 살 때 사는 양(중앙값)"을 곱한 값이다.
    평소 사는 양의 5배가 넘는 대용량은 비교하지 않는다. 주기 2~400일 · 3회 이상 구매 · 예정일을 LAPSED_DAYS 일 넘기지 않은 상품만 월·연으로 환산한다.
  · 구매일·결제가는 공개 파일에 쓰지 않는다. history 는 시세 관측(data/prices/series.json)만 담는다.
  · D1 쓰기 0 — 정적 JSON 만 쓴다.

사용: python3 scripts/build_rebuy_intel.py [--dry]
"""
from __future__ import annotations

import datetime as dt
import json
import math
import re
import sys
from pathlib import Path

ROOT = Path(__file__).resolve().parents[1]
DATA = ROOT / "data"
CATALOG = DATA / "catalog.json"
TRENDING = DATA / "trending.json"
DETAILS = DATA / "trending_details.json"
SERIES = DATA / "trending_series.json"
PRICES = DATA / "prices" / "series.json"
GROUPS = DATA / "groups.json"
OUT_RENEWAL = DATA / "renewal.json"
OUT_ALERTS = DATA / "renewal_alerts.json"

sys.path.insert(0, str(ROOT / "scripts" / "lib"))
from item_groups import classify, GROUP_BY_SLUG, norm  # noqa: E402
from product_kind import kind_of  # noqa: E402

DRY = "--dry" in sys.argv
KST = dt.timezone(dt.timedelta(hours=9))
PRICE_FRESH_DAYS = 14     # 이보다 오래된 가격은 '지금 가격'이라 부르지 않는다
LAPSED_DAYS = 60          # 다음 구매 예정일을 이만큼 넘겼으면 더는 안 사는 상품으로 본다
MIN_BUYS = 3              # 2회 구매로 구한 주기는 우연일 수 있어 월 환산에 쓰지 않는다
MIN_BELOW_PCT = 1.0       # 반올림 차이(10원)는 '싸졌다'고 하지 않는다
AVG_OUTLIER = 1.8         # 내 평균 단위가가 지금 시세의 이 배를 넘으면 수량이 빠진 기록(2개 값이 1개로)으로 본다
BULK_MAX = 5              # 한 번 사는 양의 5배까지만 — 무 600g 대신 10kg 은 대안이 아니다
PACK_RATIO = 2.0          # 묶음 크기가 이보다 다르면 같은 물건 가격으로 견주지 않는다


# ------------------------------------------------------------------ 단위 파서
# assets/rivals.js 의 unitOf() 와 같은 규칙 — 화면·데이터가 같은 단위를 쓴다.
SIZE = re.compile(r"(\d+(?:\.\d+)?)\s*(kg|g|mg|ml|l)(?![a-z])", re.I)
INNER = re.compile(r"\(\s*(\d+(?:\.\d+)?)\s*(g|ml)\s*[x×]\s*(\d+)\s*(?:p|개|입)\s*\)", re.I)


def unit_of(name: str | None) -> dict | None:
    n = re.sub(r"<[^>]+>", "", str(name or "")).replace(",", " ")
    n = re.sub(r"[xX×]", " x ", n)
    if not n.strip():
        return None
    if "롤" in n:
        rolls = re.search(r"(\d{1,3})\s*롤", n)
        packs = re.search(r"\((\d{1,2})\s*팩\)", n)
        cnt = int(rolls.group(1)) if rolls else 1
        if not rolls:
            ip = re.search(r"(\d{1,3})\s*개입", n)
            if ip:
                cnt = int(ip.group(1))
        if packs:
            cnt *= int(packs.group(1))
        return {"kind": "roll", "qty": cnt, "per": 1, "label": "1롤당", "text": f"{cnt}롤"}
    if "물티슈" in n and "매" in n:
        sh = re.search(r"(\d{1,4})\s*매", n)
        pk = re.search(r"\((\d{1,3})\s*팩\)", n)
        c2 = (int(sh.group(1)) if sh else 1) * (int(pk.group(1)) if pk else 1)
        return {"kind": "sheet", "qty": c2, "per": 100, "label": "100매당", "text": f"{c2}매"}
    m = SIZE.search(n)
    if m:
        amt = float(m.group(1))
        u = m.group(2).lower()
        kind = "g"
        if u == "kg":
            amt *= 1000
        elif u == "mg":
            amt /= 1000
        elif u == "l":
            amt *= 1000
            kind = "ml"
        elif u == "ml":
            kind = "ml"
        packs2 = 1
        inn = INNER.search(n)
        if inn:
            tot = float(inn.group(1)) * int(inn.group(3))
            if abs(tot - amt) / max(amt, 1) > 0.12:
                packs2 = int(inn.group(3))
        else:
            tail = n[m.end():m.end() + 30]
            pm = (re.search(r"\(\s*(\d{1,3})\s*(?:개|팩|봉|병|캔|입)\s*\)", tail)
                  or re.search(r"x\s*(\d{1,3})\s*(?:개|팩|봉|병|캔|입|p)\b", tail, re.I)
                  or re.search(r"(\d{1,3})\s*(?:개입|개|입|팩|봉|병|캔)(?![가-힣])", tail))
            if pm:
                packs2 = int(pm.group(1))
        total = amt * packs2
        txt = f"{round(total)}{kind}" if total >= 10 else f"{round(total * 10) / 10}{kind}"
        return {"kind": kind, "qty": total, "per": 100, "label": "100" + kind + "당", "text": txt}
    pc = (re.findall(r"(\d{1,3})\s*(?:개입|개|입|정|캡슐)(?![가-힣])", n)
          or re.findall(r"(\d{1,3})\s*P(?![A-Za-z])", n, re.I))
    if pc:
        c3 = 1
        for x in pc[:3]:
            c3 *= int(x)
        return {"kind": "ea", "qty": c3, "per": 1, "label": "1개당", "text": f"{c3}개"}
    return None


def unit_price(price, unit):
    if not price or not unit or not unit.get("qty"):
        return None
    return round(price / unit["qty"] * unit["per"])


# ------------------------------------------------------------------ 텍스트 유사도
STOP = {"무료", "정품", "국내", "당일", "발송", "배송", "세트", "기획", "한정", "특가", "할인", "쿠팡", "곰곰", "탐사"}
GEN = {"오리지널", "클래식", "프리미엄", "스탠다드", "라이트", "대용량", "리필", "본품", "증정", "사은품",
       "기획", "세트", "특가", "무료", "정품", "국내산", "수입산", "당일", "발송", "배송", "신선", "신선한",
       "간편", "간편한", "고소한", "부드러운", "쫄깃한", "바삭한", "매콤한", "순한맛", "매운맛", "순한", "매운",
       "한정", "최신", "정통", "옛날", "고급", "특대", "특대형", "대형", "소형", "미니", "중형", "점보",
       "패밀리", "가정용", "업소용", "1등급", "1++등급", "100%", "외", "포함", "구성"}
SIZE_TOK = re.compile(r"\d+(?:\.\d+)?\s*(?:kg|g|mg|ml|l|개|입|팩|봉|병|캔|정|매|롤|p|x|cm|mm|m)(?![a-z])", re.I)
def tokens(text: str, brand: str = "") -> set[str]:
    t = SIZE_TOK.sub(" ", norm(text or ""))
    b = norm(brand or "")
    out = set()
    for w in re.split(r"[^0-9a-z가-힣]+", t):
        if len(w) < 2 or w in STOP or w in GEN or w.isdigit():
            continue
        if b and w in b:
            continue
        out.add(w)
    return out


def shared_count(a: set[str], b: set[str]) -> int:
    """이름에 겹치는 단어 수 — 합성어(신라면↔삼양라면의 '라면')도 부분 일치로 센다."""
    n = 0
    for x in a:
        for y in b:
            if x == y or (len(x) >= 2 and len(y) >= 2 and (x in y or y in x)):
                n += 1
                break
    return n


def _mean(a):
    return sum(a) / len(a) if a else None


def _median(a):
    if not a:
        return None
    s = sorted(a)
    m = len(s) // 2
    return s[m] if len(s) % 2 else (s[m - 1] + s[m]) / 2


def days_since(day, as_of: dt.date):
    try:
        return (as_of - dt.date.fromisoformat(str(day)[:10])).days
    except ValueError:
        return None


def is_current(rb: dict, as_of: dt.date) -> bool:
    """지금도 사고 있는 상품인가 — 월·연 절약액 합계에 넣을 자격."""
    cycle = rb.get("cycle")
    late = days_since(rb.get("next"), as_of) if rb.get("next") else None
    return bool(cycle and 2 <= cycle <= 400 and (rb.get("count") or 0) >= MIN_BUYS
                and late is not None and late <= LAPSED_DAYS)


def current_price(p: dict, obs: dict) -> dict:
    """지금 가격 — 직접 확인한 판매가(tracker)와 다나와 최저가 중 더 최근 것. 날짜를 함께 돌려준다."""
    out = []
    live = sorted((r for r in obs.get("o") or [] if r[3] == "tracker"), key=lambda r: r[0])
    if live and live[-1][2] != 0:                       # 마지막 확인 때 품절이면 쓰지 않는다
        out.append({"price": live[-1][1], "date": live[-1][0], "source": "tracker",
                    "unit": unit_of(p.get("name")), "history": live})
    price = p.get("price")
    if isinstance(price, (int, float)) and price > 0:
        day = next((h.get("date") for h in reversed(p.get("history") or []) if h.get("source") == "danawa"), None)
        out.append({"price": price, "date": day, "source": "danawa",
                    "unit": unit_of(p.get("danawaName")) or unit_of(p.get("name")), "history": obs.get("d") or []})
    if not out:
        return {"price": None, "date": None, "source": None, "unit": unit_of(p.get("name")),
                "history": obs.get("d") or []}
    return max(out, key=lambda x: x["date"] or "")


def read_json(path: Path, default):
    try:
        return json.loads(path.read_text("utf-8"))
    except (OSError, json.JSONDecodeError):
        return default


def main() -> int:
    catalog = read_json(CATALOG, {})
    trending = read_json(TRENDING, {})
    details = read_json(DETAILS, {}).get("items") or {}
    series = (read_json(SERIES, {}) or {}).get("series") or {}
    prices_doc = (read_json(PRICES, {}) or {}).get("products") or {}
    groups_doc = read_json(GROUPS, {})
    products = catalog.get("products") or []
    tr_items = trending.get("items") or []
    date = trending.get("date") or dt.date.today().isoformat()
    as_of = dt.datetime.now(KST).date()
    now = dt.datetime.now(KST).isoformat(timespec="seconds")

    # 품목군 slug — groups.json(오늘 재생성)이 정본. 없으면 분류기로 계산한다.
    slug_by_cat: dict[str, str] = {}
    for g in groups_doc.get("groups") or []:
        for it in g.get("items") or []:
            if it.get("src") == "catalog":
                slug_by_cat[it.get("id")] = g.get("slug")
    # 에누리 인기 상품을 단위별 후보로 준비
    cands_by_kind: dict[str, list[dict]] = {}
    for it in tr_items:
        kind = kind_of(it.get("title"))
        if not kind:
            continue
        seen_ago = days_since(it.get("lastSeen") or date, as_of)
        if seen_ago is None or seen_ago > PRICE_FRESH_DAYS:
            continue
        u = unit_of(it.get("title"))
        if not u:
            continue
        price = it.get("price")
        if not isinstance(price, (int, float)) or price <= 0:
            continue
        rec = (series.get(it["id"]) or {}).get("points") or []
        prices = [p[1] for p in rec if isinstance(p, list) and len(p) == 2 and isinstance(p[1], (int, float)) and p[1] > 0]
        avg = round(_mean(prices)) if prices else int(price)
        low = min(prices) if prices else int(price)
        high = max(prices) if prices else int(price)
        up = unit_price(price, u)
        if not up:
            continue
        cands_by_kind.setdefault(kind, []).append({
            "kind": kind, "id": it["id"], "name": it.get("title") or "", "brand": it.get("brand") or "",
            "price": int(price), "unit": u, "unitPrice": up,
            "avg": int(avg), "low": int(low), "high": int(high), "avgN": len(prices),
            "rating": it.get("rating"), "reviews": it.get("reviewCount") or 0,
            "image": it.get("image") or "", "url": it.get("url") or "",
            "catalogUrl": it.get("catalogUrl") or "", "shop": it.get("shopName") or "",
            "lastSeen": it.get("lastSeen") or date,
            "tok": tokens(it.get("title") or "", it.get("brand") or "") | tokens(it.get("leaf") or ""),
        })

    def classify_slug(p):
        if p.get("id") in slug_by_cat:
            return slug_by_cat[p.get("id")]
        g = classify(name=p.get("name") or "",
                     category=" ".join([p.get("category") or "", p.get("group") or ""]),
                     spec=p.get("spec") or "", brand=p.get("brand") or "")
        return g["slug"]

    stats_before = catalog.get("stats") or {}
    media_base = str(catalog.get("mediaBase") or "")
    if media_base and not media_base.endswith("/"):
        media_base += "/"
    renewal_products = []
    rival_alerts = []
    my_alerts = []
    with_rivals = 0
    with_unit = 0
    below_avg_n = 0

    for p in products:
        rb = p.get("rebuy")
        if not rb:
            p["rivals"] = None
            p["unit"] = None
            p["unitPrice"] = None
            p["rivalBest"] = None
            p["belowAvg"] = None
            continue
        slug = classify_slug(p)
        meta = GROUP_BY_SLUG.get(slug) or {"slug": "etc", "label": "확인 필요", "emoji": "❓"}
        # 지금 가격이 어떤 묶음의 값인지 — unit 은 그 묶음의 용량이어야 한다
        cur = current_price(p, prices_doc.get(p["id"]) or {})
        cur_unit = cur["unit"]
        # 내 구매 실측 단위가격이 최우선
        my_kind = rb.get("unitKind") or (cur_unit or {}).get("kind")
        my_unit_avg = rb.get("unitAvg")
        my_per = (100 if my_kind in ("g", "ml", "sheet") else 1) if my_unit_avg else (cur_unit or {}).get("per")
        price = cur["price"]
        price_age = days_since(cur["date"], as_of) if cur["date"] else None
        price_fresh = price_age is not None and price_age <= PRICE_FRESH_DAYS
        cur_up = unit_price(price, cur_unit) if price and cur_unit else None
        flagged = bool(my_unit_avg and cur_up and cur_unit["kind"] == my_kind and my_unit_avg > AVG_OUTLIER * cur_up)
        baseline = my_unit_avg if my_unit_avg and not flagged else cur_up
        unit_label = rb.get("unitLabel") or (cur_unit or {}).get("label")

        # ---- 내 평균가 알림 — 최근 확인한 가격을, 같은 용량으로 맞춰서 견준다
        avg_ref = None                                   # 지금 묶음과 같은 양을 내 평균 단위가격으로 샀을 때 값
        if my_unit_avg and cur_up and cur_unit["kind"] == my_kind and rb.get("unitsPerBuy"):
            pack = cur_unit["qty"] / rb["unitsPerBuy"]
            if 1 / PACK_RATIO <= pack <= PACK_RATIO:
                avg_ref = round(my_unit_avg * cur_unit["qty"] / my_per)
        below = bool(price_fresh and avg_ref and not flagged
                     and (avg_ref - price) / avg_ref * 100 >= MIN_BELOW_PCT)
        saving = int(avg_ref - price) if below else 0
        save_pct = round(saving / avg_ref * 1000) / 10 if below else 0
        p["belowAvg"] = {"saving": saving, "pct": save_pct} if below else None
        p["priceNow"] = price
        p["priceDate"] = cur["date"]

        # ---- 동종 타사 매칭
        rivals = []
        if my_kind and baseline:
            tok_mine = tokens(p.get("name") or "", p.get("brand") or "")
            scored = []
            for c in cands_by_kind.get(kind_of(p.get("name")) or "", []):
                if c["unit"]["kind"] != my_kind:
                    continue
                ratio = c["unitPrice"] / baseline
                if ratio < 0.25 or ratio > 4.0:          # 같은 품종인데 4배 차이면 용량 표기 오류로 본다
                    continue
                if rb.get("unitsPerBuy") and c["unit"]["qty"] > BULK_MAX * rb["unitsPerBuy"]:
                    continue
                scored.append((c, shared_count(tok_mine, c["tok"])))
            # 싼 순으로 5개 — 품종이 같으니 단위가격이 곧 비교 기준이다
            scored.sort(key=lambda x: (x[0]["unitPrice"], -(x[0].get("reviews") or 0)))
            picked = scored[:5]
            for c, sh in picked:
                # 평균가 대비: 시계열 평균이 현재가보다 높으면(가격 내림) 알림
                avg = c["avg"]
                below_r = bool(c["avgN"] >= 2 and c["price"] < avg)
                vs_pct = round((c["price"] - avg) / avg * 1000) / 10 if avg else 0
                rivals.append({
                    "id": c["id"], "name": c["name"], "brand": c["brand"],
                    "price": c["price"], "unitPrice": c["unitPrice"],
                    "unitLabel": c["unit"]["label"], "unitText": c["unit"]["text"],
                    "unitQty": c["unit"]["qty"],
                    "avg": avg, "low": c["low"], "high": c["high"], "avgN": c["avgN"],
                    "belowAvg": below_r, "vsAvgPct": vs_pct,
                    "rating": c["rating"], "reviews": c["reviews"],
                    "image": c["image"], "url": c["url"], "catalogUrl": c["catalogUrl"],
                    "shop": c["shop"], "lastSeen": c["lastSeen"],
                    "match": sh, "kind": c["kind"],
                })
        p["rivals"] = rivals if rivals else None
        p["unit"] = cur_unit
        p["unitPrice"] = cur_up
        if rivals:
            with_rivals += 1
        if my_unit_avg:
            with_unit += 1

        # ---- 갈아타기 절약액 (내 평균 단위가격 vs 가장 싼 동종 타사)
        rival_best = None
        if rivals and my_unit_avg and not flagged and rb.get("unitsPerBuy"):
            best = min(rivals, key=lambda r: (r["unitPrice"], -(r.get("reviews") or 0)))
            unit_gap = my_unit_avg - best["unitPrice"]
            if unit_gap > 0:
                ref_qty = rb["unitsPerBuy"] or (cur_unit or {}).get("qty") or 0
                per_buy = round(unit_gap * ref_qty / (my_per or 1))
                cycle = rb.get("cycle")
                cycle_ok = is_current(rb, as_of)
                monthly = round(per_buy * 30.44 / cycle) if cycle_ok else None
                yearly = round(per_buy * 365.25 / cycle) if cycle_ok else None
                rival_best = {
                    "id": best["id"], "name": best["name"], "brand": best["brand"],
                    "price": best["price"], "unitPrice": best["unitPrice"],
                    "unitLabel": best["unitLabel"], "unitText": best["unitText"],
                    "rating": best["rating"], "reviews": best["reviews"],
                    "image": best["image"], "url": best["url"], "catalogUrl": best["catalogUrl"],
                    "belowAvg": best["belowAvg"], "vsAvgPct": best["vsAvgPct"],
                    "refQty": ref_qty, "refLabel": (rb.get("unitLabel") or "").replace("당", ""),
                    "perBuy": per_buy, "monthly": monthly, "yearly": yearly,
                    "savePct": round(unit_gap / my_unit_avg * 1000) / 10,
                    "cycle": cycle if cycle_ok else None,
                }
        p["rivalBest"] = rival_best
        p["rivalAlertCount"] = sum(1 for r in rivals if r.get("belowAvg"))

        alert_count = sum(1 for r in rivals if r.get("belowAvg"))
        entry = {
            "id": p["id"], "name": p["name"], "brand": p.get("brand") or "",
            "image": (media_base + p["media"]) if p.get("media") and not str(p.get("media")).startswith("http") else (p.get("media") or None),
            "group": meta.get("label"), "groupSlug": meta.get("slug"), "groupEmoji": meta.get("emoji"),
            "price": price, "priceDate": cur["date"], "priceSource": cur["source"], "priceFresh": price_fresh, "avgRef": avg_ref,
            "kind": kind_of(p.get("name")), "current": is_current(rb, as_of), "currencyPrice": cur_up,
            "unit": cur_unit,
            "unitKind": my_kind, "unitLabel": unit_label, "unitAvg": my_unit_avg,
            "unitsPerBuy": rb.get("unitsPerBuy"),
            "rating": p.get("rating"), "reviews": p.get("reviews"),
            "spec": (p.get("spec") or "")[:220] or None,
            "rebuy": {k: rb.get(k) for k in ("avg", "min", "max", "count", "cycle", "next", "target", "state", "market", "days")},
            "belowAvg": below, "saving": saving, "savePct": save_pct, "priceFlagged": flagged,
            "history": [[r[0], r[1]] for r in cur["history"]][-30:],
            "rivals": [
                {k: r[k] for k in ("id", "name", "brand", "price", "unitPrice", "unitLabel", "unitText", "belowAvg", "rating", "reviews")}
                for r in rivals[:3]
            ],
            "rivalBest": rival_best,
            "rivalAlertCount": alert_count,
            "danawaUrl": p.get("danawaUrl"),
            "offers": p.get("offers"),
        }
        renewal_products.append(entry)
        if below:
            below_avg_n += 1
            my_alerts.append({
                "id": p["id"], "name": p["name"],
                "image": (media_base + p["media"]) if p.get("media") and not str(p.get("media")).startswith("http") else (p.get("media") or None),
                "price": price, "priceDate": cur["date"], "avg": avg_ref, "saving": saving, "pct": save_pct,
                "count": rb.get("count"), "cycle": rb.get("cycle"), "next": rb.get("next"),
                "unitPrice": cur_up, "unitLabel": unit_label,
                "rating": p.get("rating"), "reviews": p.get("reviews"),
                "url": p.get("danawaUrl"), "market": rb.get("market"),
                "group": meta.get("label"), "groupSlug": meta.get("slug"),
            })
        for r in rivals:
            if r.get("belowAvg"):
                rival_alerts.append({
                    "productId": p["id"], "productName": p["name"], "productGroup": meta.get("label"),
                    "rivalId": r["id"], "rivalName": r["name"], "rivalBrand": r["brand"],
                    "price": r["price"], "avg": r["avg"], "belowPct": round(-r["vsAvgPct"], 1),
                    "unitPrice": r["unitPrice"], "unitLabel": r["unitLabel"], "unitText": r["unitText"],
                    "rating": r["rating"], "reviews": r["reviews"],
                    "image": r["image"], "url": r["url"], "catalogUrl": r["catalogUrl"],
                    "shop": r["shop"], "lastSeen": r["lastSeen"],
                    "match": r.get("match", 0),
                    "myUnitAvg": my_unit_avg, "myUnitLabel": unit_label,
                })

    # ---- 알림 정렬·상한
    my_alerts.sort(key=lambda x: -x["saving"])
    rival_alerts.sort(key=lambda x: (-x["belowPct"], -(x.get("reviews") or 0)))
    rival_alerts_top = rival_alerts[:60]

    # ---- 통계·파일 쓰기
    catalog["generatedAt"] = catalog.get("generatedAt") or now
    catalog["stats"] = {**(catalog.get("stats") or {}), "withRivals": with_rivals, "rebuyWithUnit": with_unit,
                        "rebuyBelowAvg": below_avg_n, "rivalAlerts": len(rival_alerts)}
    stats = catalog["stats"]

    total_reviews = 0
    for e in renewal_products:
        total_reviews += int(e.get("reviews") or 0)
    # 반복구매 상품의 동종 타사 후기 규모도 함께 센다(중복 id 제거) — 잘라 쓰기 전 catalog.rivals 기준
    seen_rivals = set()
    for p in products:
        for r in p.get("rivals") or []:
            if r["id"] in seen_rivals:
                continue
            seen_rivals.add(r["id"])
            total_reviews += int(r.get("reviews") or 0)

    monthly_sum = sum((e.get("rivalBest") or {}).get("monthly") or 0 for e in renewal_products)
    yearly_sum = sum((e.get("rivalBest") or {}).get("yearly") or 0 for e in renewal_products)
    # 지금도 사고 있는 상품만 — 더는 안 사는 상품의 차액까지 더하면 있지도 않은 절약이 된다
    saving_now = [e for e in renewal_products if e["current"] and e.get("rivalBest")]
    per_buy_sum = sum(e["rivalBest"]["perBuy"] for e in saving_now)

    payload = {
        "ok": True,
        "generatedAt": now,
        "date": date,
        "asOf": as_of.isoformat(),
        "priceFreshDays": PRICE_FRESH_DAYS,
        "snapshot": trending.get("snapshot") or "",
        "source": {
            "rebuy": "data/catalog.json (D1 letscart orders·rebuy_alerts — 2회 이상 구매 생필품)",
            "rivals": "data/trending.json · data/groups.json (에누리 쇼핑베스트·카테고리 인기)",
            "series": "data/trending_series.json (일별 가격)",
            "prices": "data/prices/series.json (시세 관측 — 구매 이력 없음)",
            "details": "data/trending_details.json (후기·스펙 — 상세 시트에서 지연 로드)",
        },
        "stats": {
            "catalogProducts": len(products),
            "rebuyProducts": len(renewal_products),
            "withRivals": with_rivals,
            "withUnit": with_unit,
            "myBelowAvg": below_avg_n,
            "rivalAlerts": len(rival_alerts),
            "rivalMatched": len(seen_rivals),
            "totalReviews": total_reviews,
            "rebuyValue": per_buy_sum,
            "monthlySavePotential": monthly_sum,
            "yearlySavePotential": yearly_sum,
            "savingProducts": len(saving_now),
            "currentProducts": sum(1 for e in renewal_products if e["current"]),
            "belowAvgSaving": sum(x["saving"] for x in my_alerts),
        },
        "groups": [
            {"slug": g.get("slug"), "label": g.get("label"), "emoji": g.get("emoji"),
             "count": sum(1 for e in renewal_products if e["groupSlug"] == g.get("slug")),
             "withRivals": sum(1 for e in renewal_products if e["groupSlug"] == g.get("slug") and e.get("rivals")),
             "rivalAlerts": sum(1 for a in rival_alerts if a.get("productGroup") == g.get("label"))}
            for g in sorted(groups_doc.get("groups") or [], key=lambda x: -sum(1 for e in renewal_products if e["groupSlug"] == x.get("slug")))
            if any(e["groupSlug"] == g.get("slug") for e in renewal_products)
        ],
        "products": renewal_products,
        "rivalAlerts": rival_alerts_top,
    }
    out_alerts = {
        "ok": True, "generatedAt": now, "date": date, "asOf": as_of.isoformat(),
        "stats": payload["stats"],
        "myAlerts": my_alerts[:60],
        "rivalAlerts": rival_alerts_top,
    }

    if not DRY:
        CATALOG.write_text(json.dumps(catalog, ensure_ascii=False, separators=(",", ":")), "utf-8")
        OUT_RENEWAL.write_text(json.dumps(payload, ensure_ascii=False, separators=(",", ":")), "utf-8")
        OUT_ALERTS.write_text(json.dumps(out_alerts, ensure_ascii=False, separators=(",", ":")), "utf-8")
    print(json.dumps({
        "dry": DRY, "date": date, "catalog": len(products), "rebuy": len(renewal_products),
        "withRivals": with_rivals, "withUnit": with_unit, "myBelowAvg": below_avg_n,
        "rivalAlerts": len(rival_alerts), "rivalMatched": len(seen_rivals),
        "monthlySavePotential": monthly_sum, "yearlySavePotential": yearly_sum,
        "renewalBytes": len(json.dumps(payload, ensure_ascii=False, separators=(",", ":")).encode()),
        "alertBytes": len(json.dumps(out_alerts, ensure_ascii=False, separators=(",", ":")).encode()),
    }, ensure_ascii=False, indent=1))
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
