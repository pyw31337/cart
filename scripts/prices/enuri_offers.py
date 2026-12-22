#!/usr/bin/env python3
"""에누리 카탈로그 페이지의 판매처별 가격(오퍼) 파서.

`https://mobile.enuri.com/catalog/<모델번호>` 의 서버 렌더 데이터(`initCatalogLowestPrice.priceList`)에는
판매처마다 한 줄씩 들어 있다 — 판매가, 배송비 문구, 카드 할인가, 멤버십 혜택가, 적립 포인트, 빠른배송 여부,
상품 코드(plno·goodsCode). 에누리·다나와 화면의 '옵션 구분'(카드할인·배송비)이 이 값들이다.

여기서 하는 일은 값을 **있는 그대로 정규화**하는 것까지다. 없는 값은 None 으로 두고 지어내지 않는다.
  · 구매 수량 제한 — 이 페이지에는 없다(limit 는 항상 None). 판매처 페이지에서만 알 수 있다.
  · 직구/국내 — 페이지에 명시 필드가 없어 판매처 이름·배송 문구로 추정한다(origin: overseas|domestic|unknown).
    확실한 해외 판매처 목록(OVERSEAS_SHOPS)에 있거나 배송 문구에 '해외'가 있을 때만 overseas,
    알려진 국내 판매처면 domestic, 나머지는 unknown 이다.
"""
from __future__ import annotations

import json
import re

OVERSEAS_SHOPS = (
    "알리익스프레스", "알리", "테무", "아마존", "이베이", "쉬인", "타오바오", "큐텐", "아이허브", "iherb",
    "직구", "라쿠텐", "아이디어스글로벌", "쿠팡로켓직구", "로켓직구", "11번가 아마존", "11번가아마존", "글로벌",
)
DOMESTIC_SHOPS = (
    "쿠팡", "G마켓", "지마켓", "옥션", "11번가", "롯데ON", "롯데온", "SSG", "이마트", "홈플러스", "네이버", "컬리", "마켓컬리",
    "GS", "현대", "롯데", "CJ", "신세계", "올리브영", "무신사", "오늘의집", "하이마트", "카카오", "토스", "티몬", "위메프", "인터파크",
)

_PRICELIST_KEY = '\\"priceList\\":'


def extract_pricelist(html: str) -> list[dict]:
    """페이지(Next.js flight 문자열)에서 priceList 배열을 꺼낸다. 없으면 빈 목록."""
    i = html.find("initCatalogLowestPrice")
    if i < 0:
        return []
    seg = html[i:i + 300000]
    j = seg.find(_PRICELIST_KEY)
    if j < 0:
        return []
    txt = seg[j + len(_PRICELIST_KEY):].replace('\\"', '"').replace("\\\\", "\\")
    try:
        arr, _ = json.JSONDecoder().raw_decode(txt)
    except Exception:  # noqa: BLE001
        return []
    return [a for a in arr if isinstance(a, dict)] if isinstance(arr, list) else []


def _int(v):
    try:
        return int(v)
    except (TypeError, ValueError):
        return None


def shipping_of(text: str | None):
    """배송비 문구 → (원, 문구). '무료배송'=0, '3,000원'=3000, 알 수 없으면 None."""
    t = (text or "").strip()
    if not t:
        return None
    if "무료" in t:
        return 0
    m = re.search(r"([\d,]+)\s*원", t)
    return int(m.group(1).replace(",", "")) if m else None


def origin_of(shop: str, delivery: str | None) -> str:
    s = (shop or "").lower()
    if any(k.lower() in s for k in OVERSEAS_SHOPS) or "해외" in (delivery or ""):
        return "overseas"
    if any(k.lower() in s for k in DOMESTIC_SHOPS):
        return "domestic"
    return "unknown"


def normalize_offer(raw: dict) -> dict:
    card = raw.get("cardInfo") or None
    ben = raw.get("benefitPriceInfo") or None
    points = sum(_int(r.get("rewardPoint")) or 0 for r in (raw.get("reward") or []))
    price = _int(raw.get("price"))
    ship = shipping_of(raw.get("deliveryText"))
    card_price = _int((card or {}).get("cardPrice"))
    ben_price = _int((ben or {}).get("benefitPrice"))
    # 사용자가 실제로 낼 수 있는 가장 낮은 값 — 카드·멤버십 조건이 붙은 값도 따로 표시한다.
    cands = [p for p in (price, card_price, ben_price) if p]
    return {
        "shop": str(raw.get("shopName") or ""),
        "shopCode": str(raw.get("shopCode") or ""),
        "plno": str(raw.get("plno") or ""),
        "goodsCode": str(raw.get("goodsCode") or ""),
        "price": price,
        "shipping": ship,
        "shippingText": raw.get("deliveryText") or None,
        "total": (price + ship) if (price is not None and ship is not None) else None,
        "card": {"name": card.get("cardNameText"), "price": card_price} if card and card_price else None,
        "member": {"name": ben.get("benefitNameText"), "price": ben_price} if ben and ben_price else None,
        "bestPrice": min(cands) if cands else None,
        "points": points or None,
        "quick": bool((raw.get("quickDeliveryInfo") or {}).get("isQuickDelivery")),
        "naverPlus": bool(raw.get("isNaverPayPlus")),
        "origin": origin_of(str(raw.get("shopName") or ""), raw.get("deliveryText")),
        "limit": None,
    }


def parse_offers(html: str) -> list[dict]:
    return [o for o in (normalize_offer(r) for r in extract_pricelist(html)) if o["price"]]
