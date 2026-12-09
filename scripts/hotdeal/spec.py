#!/usr/bin/env python3
"""핫딜 제목의 수량·중량·용량 → 단위가격(개당·100g당·100ml당).

핫딜 제목은 `500g 3팩`, `70매 20팩`, `1.5kg`, `18+18 총 36팩`처럼 수량을 붙여 온다.
딜 가격만 보면 1kg이 9,900원인지 100g이 9,900원인지 알 수 없어서, 제목이 말한
수량을 그대로 읽어 단가를 계산한다. **없는 수량은 지어내지 않는다** — 수량 표기가
없거나 해석이 애매하면 unitPrice 를 비운다.

계산 규칙
- 중량·용량이 있으면 그 축으로: g → `100g당`, ml → `100ml당`
  (`총 1.5kg`처럼 합계가 적혀 있으면 그 값을 그대로 쓴다)
- 중량 뒤에 묶음 수(`3팩`, `80매`)가 붙으면 곱한다 — `500g 3팩` = 1.5kg.
- 중량·용량이 없고 개수만 있으면: 개/봉/팩 → `개당`, 매/장 → `100매당`
- `1+1`, `18+18`은 개수 합으로만 쓰고 단가는 내지 않는다(무엇의 개수인지 모른다).
- 가전·가구처럼 용량이 내용물이 아닌 상품은 단가를 내지 않는다(`NON_CONSUMABLE`).
"""
from __future__ import annotations

import re

NUM = r"(\d+(?:[.,]\d+)?)"
WEIGHT_UNITS = {"kg": 1000.0, "g": 1.0}
VOLUME_UNITS = {"l": 1000.0, "리터": 1000.0, "ml": 1.0, "밀리리터": 1.0}
PACK_UNITS = ("팩", "봉", "병", "캔", "포", "박스", "묶음", "세트", "개", "입", "롤", "매", "장")

# 길이가 긴 단위부터 — '개입'이 '개'로 잘리지 않게.
TOKEN_RE = re.compile(
    NUM + r"\s*(kg|ml|g|l|리터|밀리리터|개입|개|팩|봉|병|캔|포|장|롤|매|입|박스|묶음|세트)(?![가-힣A-Za-z])",
    re.I,
)

# `1+1`, `18+18` — 개수 합만.
PLUS_RE = re.compile(r"(?<![\d.])" + NUM + r"\s*\+\s*" + NUM + r"(?![\d.])")

# `총 1.5kg`, `총36팩` — 합계가 명시된 경우.
TOTAL_RE = re.compile(r"총\s*" + NUM + r"\s*(kg|g|ml|l|리터|팩|봉|개|입|매|장|롤|병|캔|포)", re.I)

LABEL_UNIT = {
    "개": "개", "개입": "개", "팩": "팩", "봉": "봉", "병": "병", "캔": "캔", "포": "포",
    "장": "장", "롤": "롤", "매": "매", "입": "입", "박스": "박스", "묶음": "묶음", "세트": "세트",
    "g": "g", "kg": "kg", "ml": "ml", "l": "L", "리터": "L", "밀리리터": "ml",
}

# 제목에서 수량이 아닌 숫자 문맥 — 모델명·세대·해상도 등.
NOISE_BEFORE = re.compile(r"(?:^|[\s(])(?:no\.?|모델|model|v|버전|세대)\s*$", re.I)

# 수량 사이를 잇는 말 — 이 정도만 묶음 수로 인정한다.
GAP_OK = re.compile(r"^[\s,·()\[\]/~x×*+-]*(?:대형|중형|소형|특대|왕|미니|각|총|정품|개별포장)?[\s,·()\[\]/~]*$", re.I)

# 내용량이 상품 성격이 아닌 품목군 — 단가를 내지 않는다.
NON_CONSUMABLE = {
    "digital", "kitchen-appliance", "kimchi-fridge", "bedding", "fashion", "sports", "books",
    "hobby", "game-sw", "gift-card", "kitchenware", "home-goods", "etc", "furniture", "car",
    "pet-supplies", "toy", "appliance",
}


def _num(s: str) -> float:
    return float(s.replace(",", ""))


def _fmt(n: float) -> str:
    n = round(n, 2)
    if abs(n - round(n)) < 1e-9:
        return f"{int(round(n)):,}"
    return f"{n:,.2f}".rstrip("0").rstrip(".")


def _tokens(title: str) -> list[dict]:
    """(값, 단위, 시작, 끝) 목록 — 숫자 바로 뒤 단위만 수량으로 본다."""
    out = []
    for m in TOKEN_RE.finditer(title or ""):
        before = title[: m.start()]
        if NOISE_BEFORE.search(before):
            continue
        out.append({"v": _num(m.group(1)), "u": m.group(2).lower(), "start": m.start(), "end": m.end()})
    return out


def _multiplier(text: str, toks: list[dict], i: int) -> int:
    """i번째 수량 뒤에 붙은 묶음 수(`×5봉`, ` 20팩`, ` 대형 80매`)."""
    if i + 1 >= len(toks):
        return 1
    nxt = toks[i + 1]
    if nxt["u"] not in PACK_UNITS:
        return 1
    gap = text[toks[i]["end"]: nxt["start"]]
    if not GAP_OK.match(gap):
        return 1
    if nxt["v"] != int(nxt["v"]) or not (1 < nxt["v"] <= 500):
        return 1
    return int(nxt["v"])


def _total_text(dim: str, total: float) -> str:
    if dim == "g":
        return f"{_fmt(total / 1000)}kg" if total >= 1000 else f"{_fmt(total)}g"
    if dim == "ml":
        return f"{_fmt(total / 1000)}L" if total >= 1000 else f"{_fmt(total)}ml"
    return f"{_fmt(total)}{LABEL_UNIT.get(dim, '')}"


def parse(title: str, price: int | None, group: str | None = None) -> dict | None:
    """제목·딜가 → {total, dim, totalText, unitPrice?, unitText?} (해석 불가면 None)."""
    t = title or ""
    toks = _tokens(t)
    if not toks:
        return None

    dim = total_qty = None
    per = None

    # 1) 총량 표기가 있으면 그대로 믿는다.
    total_hit = TOTAL_RE.search(t)
    if total_hit:
        unit = total_hit.group(2).lower()
        val = _num(total_hit.group(1))
        if unit in WEIGHT_UNITS:
            dim, per, total_qty = "g", 100, val * WEIGHT_UNITS[unit]
        elif unit in VOLUME_UNITS:
            dim, per, total_qty = "ml", 100, val * VOLUME_UNITS[unit]
        else:
            dim, per, total_qty = unit, (100 if unit in ("매", "장") else 1), val

    # 2) 중량·용량 축 (뒤에 묶음 수가 있으면 곱한다)
    if total_qty is None:
        for d, table, p in (("g", WEIGHT_UNITS, 100), ("ml", VOLUME_UNITS, 100)):
            idx = next((i for i, tk in enumerate(toks) if tk["u"] in table), None)
            if idx is None:
                continue
            base = toks[idx]
            dim, per = d, p
            total_qty = base["v"] * table[base["u"]] * _multiplier(t, toks, idx)
            break

    # 3) 개수 축 — 매·장(장수)을 먼저, 그다음 개·봉·팩
    if total_qty is None:
        for i, tk in enumerate(toks):
            if tk["u"] in ("매", "장"):
                dim = tk["u"]
                total_qty = tk["v"] * _multiplier(t, toks, i)
                per = 100 if total_qty >= 100 else 1
                break
    if total_qty is None:
        counts = []
        used = set()
        for i, tk in enumerate(toks):
            if i in used or tk["u"] not in PACK_UNITS:
                continue
            mult = _multiplier(t, toks, i)
            if mult > 1:
                used.add(i + 1)
            counts.append({"dim": "개" if tk["u"] in ("개", "개입") else tk["u"], "n": tk["v"] * mult})
        if counts:
            # 서로 다른 낱개(10입+5입+5입)는 합친다.
            dim = counts[0]["dim"]
            per = 1
            total_qty = sum(c["n"] for c in counts if c["dim"] == dim)

    plus = PLUS_RE.search(t)
    if total_qty is None and plus:
        dim, per = "세트", 1
        total_qty = _num(plus.group(1)) + _num(plus.group(2))

    if not total_qty or total_qty <= 0:
        return None

    res = {"total": round(total_qty, 2), "dim": dim, "totalText": _total_text(dim, total_qty)}
    if not per:
        return res
    if group and group in NON_CONSUMABLE:
        return res
    if price:
        unit_price = price / total_qty * per
        if 1 <= unit_price <= price:
            res["unitPrice"] = int(round(unit_price))
            res["per"] = per
            res["unitLabel"] = LABEL_UNIT.get(dim, dim)
            res["unitText"] = (f"{res['unitLabel']}당 {res['unitPrice']:,}원" if per == 1
                               else f"{per}{res['unitLabel']}당 {res['unitPrice']:,}원")
    return res


def spec_of(deal: dict) -> dict | None:
    """딜 레코드에 붙일 spec dict (제목 기준)."""
    group = (deal.get("group") or {}).get("slug") if isinstance(deal.get("group"), dict) else deal.get("group")
    return parse(deal.get("title") or deal.get("titleRaw") or "", deal.get("price"), group)


if __name__ == "__main__":
    import json
    import sys
    from pathlib import Path

    p = Path(__file__).resolve().parents[2] / "data" / "hotdeals" / "latest.json"
    data = json.loads(p.read_text(encoding="utf-8"))
    for d in data.get("deals", [])[: int(sys.argv[1]) if len(sys.argv) > 1 else 40]:
        print(f"{d.get('price') or '-':>8} | {d.get('title')[:52]:52} | {json.dumps(spec_of(d), ensure_ascii=False)}")
