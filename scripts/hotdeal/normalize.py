#!/usr/bin/env python3
"""핫딜 제목·가격·수량 정규화.

핫딜 게시판 제목은 `[마켓] 상품명 (딜가/배송)` 꼴이 대부분이다.
여기서 마켓 코드, 딜가·정가·배송비, 수량·구성 토큰, 모델 변형 토큰을 뽑아
중복 병합(dedupe)과 품목군 분류(classify)가 같은 기준을 쓰게 한다.

숫자를 지어내지 않는다 — 제목에 없는 가격·수량은 None 이다.
"""
from __future__ import annotations

import hashlib
import re
import unicodedata

# ---------------------------------------------------------------- 마켓 별칭
# (별칭, 코드, 표기)
MARKETS = [
    ("쿠팡", "coupang", "쿠팡"),
    ("네이버쇼핑", "naver", "네이버"),
    ("네이버", "naver", "네이버"),
    ("지마켓", "gmarket", "지마켓"),
    ("G마켓", "gmarket", "지마켓"),
    ("G9", "gmarket", "지마켓"),
    ("옥션", "auction", "옥션"),
    ("11번가", "11st", "11번가"),
    ("롯데온", "lotteon", "롯데온"),
    ("롯데마트", "lottemart", "롯데마트"),
    ("SSG", "ssg", "SSG"),
    ("이마트", "emart", "이마트"),
    ("홈플러스", "homeplus", "홈플러스"),
    ("알리익스프레스", "aliexpress", "알리"),
    ("알리", "aliexpress", "알리"),
    ("아마존", "amazon", "아마존"),
    ("테무", "temu", "테무"),
    ("쉬인", "shein", "쉬인"),
    ("카카오톡딜", "kakao", "카카오"),
    ("카카오 톡딜", "kakao", "카카오"),
    ("톡딜", "kakao", "카카오"),
    ("카카오", "kakao", "카카오"),
    ("토스쇼핑", "toss", "토스"),
    ("토스", "toss", "토스"),
    ("오늘의집", "ohou", "오늘의집"),
    ("무신사", "musinsa", "무신사"),
    ("컬리", "kurly", "컬리"),
    ("마켓컬리", "kurly", "컬리"),
    ("올리브영", "oliveyoung", "올리브영"),
    ("하이마트", "himart", "하이마트"),
    ("전자랜드", "etland", "전자랜드"),
    ("다나와", "danawa", "다나와"),
    ("에누리", "enuri", "에누리"),
    ("스팀", "steam", "스팀"),
    ("에픽", "epic", "에픽"),
    ("GOG", "gog", "GOG"),
    ("FANATICAL", "fanatical", "FANATICAL"),
    ("헬로마켓", "hellomarket", "헬로마켓"),
    ("번개장터", "bunjang", "번개장터"),
    ("중고나라", "joongna", "중고나라"),
    ("당근", "daangn", "당근"),
    ("NOL", "nol", "NOL"),
    ("트립닷컴", "trip", "트립닷컴"),
    ("아고다", "agoda", "아고다"),
    ("레노버", "lenovo", "레노버"),
    ("LG전자", "lg", "LG전자"),
    ("리퍼연구소", "refurb", "리퍼연구소"),
    ("뉴퍼마켓", "newper", "뉴퍼마켓"),
    ("이유몰", "eumall", "이유몰"),
    ("떠리몰", "ddarimall", "떠리몰"),
    ("대상웰라이프", "dw", "대상웰라이프"),
]
MARKET_BY_ALIAS = {a: (c, l) for a, c, l in MARKETS}

# 제목 앞머리에 붙는 [마켓] / [종료] / [품절] 표시
PREFIX_RE = re.compile(r"^\s*(?:\[([^\]]{1,20})\]|【([^】]{1,20})】)\s*")

STOPWORDS = {
    "무료", "무배", "무료배송", "배송", "배송비", "최대혜택", "특가", "핫딜", "세일", "할인",
    "쿠폰", "적립", "카드", "즉시", "오늘만", "한정", "역대가", "최저가", "공구", "공동구매",
    "마감", "종료", "품절", "재입고", "예약", "예판", "선착순", "이벤트", "증정", "사은품",
    "원", "개", "팩", "봉", "박스", "세트", "입", "매", "캔", "병", "포", "장", "롤",
}

# 수량·구성 — 이 토큰이 다르면 같은 상품이라도 다른 딜이다(1개 vs 3개, 1+1 vs 2개).
QTY_RE = re.compile(
    r"(\d{1,3}\s*\+\s*\d{1,3}|\d{1,3}\s*(?:개입|개|팩|봉|병|캔|포|장|롤|입|매|박스|묶음|세트|kg|g|ml|l|리터|매입))",
    re.I,
)

# 모델 변형 — 브랜드 문맥에서만 의미가 있다(에어프라이어의 '에어' 같은 오인 방지).
VARIANT_TOKENS = [
    "미니", "mini", "프로", "pro", "맥스", "max", "울트라", "ultra", "플러스", "plus",
    "에어", "air", "카본", "carbon", "골드", "실버", "블랙", "화이트", "그린", "핑크",
    "1세대", "2세대", "3세대", "4세대", "5세대", "se", "fe", "lite", "라이트",
]
# 변형 토큰이 앞 단어와 붙어 있을 때만 변형으로 본다(예: '아이폰 13 미니', 'V8 카본').
VARIANT_CONTEXT = re.compile(
    r"(?:아이폰|iphone|갤럭시|galaxy|아이패드|ipad|맥북|macbook|에어팟|airpods|버즈|buds|"
    r"다이슨|dyson|v\d{1,2}|스위치|switch|플스|ps\d|엑박|xbox|픽셀|pixel)\s*"
    r"(?:\d{1,2}\s*)?(미니|mini|프로|pro|맥스|max|울트라|ultra|플러스|plus|에어|air|카본|carbon|se|fe|lite|라이트)",
    re.I,
)

URL_RE = re.compile(r"https?://[^\s\)\]<>\"']+")
TRACK_PARAM_RE = re.compile(r"^(utm_[a-z]+|aff|affiliate|ref|referrer|source|utm|scid|srsltid|gclid|fbclid)$", re.I)

PRICE_RE = re.compile(r"([0-9][0-9,\.]{1,9})\s*원")
# 만·천원 표기: "6만", "8.7만", "25.2만원", "6천원", "16만" (2026-12-12 추가).
# 룩어헤드: 뒤에 원·공백·쉼표·마침표·괄호·끝이 와야 한다. "1만개" 같은 수량은 안 잡힌다.
MAN_RE = re.compile(r"(\d+(?:\.\d+)?)\s*만\s*(?:원)?(?=[\s,./)~원]|$)")
CHUN_RE = re.compile(r"(\d+(?:\.\d+)?)\s*천\s*원")
# 만·천원 금액 바로 뒤에 오면 그 금액은 딜가가 아니라 증정·할인·쿠폰액이다.
# 예: "5만원증정" → 버림 (구조화 가격 419,000원이 산다), "8천원 할인 쿠폰" → 버림.
# 단, "6천원+추가 할인"은 + 뒤에 할인이 와서 가드에 안 걸리고 살린다 (6,000원이 맞다).
NOT_PRICE_AFTER_RE = re.compile(r"^\s{0,2}(증정|할인|쿠폰|적립|캐시백)")


def _find_prices(text):
    """텍스트에서 가격 후보를 위치 순 리스트로 뽑는다.

    - "34,280원" 같은 원 표기 + "6만/8.7만/25.2만원/6천원" 같은 만·천원 표기.
    - 만/천원 패턴 뒤에 증정·할인·쿠폰 등이 바로 오면 그 값은 딜가가 아니라서 버린다.
    - "18.8"처럼 단위가 없는 소수는 살리지 않는다 (18.8만원인지 18,800원인지 알 수 없다).
    """
    cands = []
    for m in PRICE_RE.finditer(text):
        v = to_int(m.group(1))
        if v:
            cands.append((m.start(), v))
    for m in MAN_RE.finditer(text):
        # 가드: 매치 직후(남은 "원"이 있으면 떼고 본다)에 증정·할인·쿠폰 등이 오면
        # 그 값은 딜가가 아니라 증정·할인·쿠폰액이다. ("5만원증정"의 만 매치는
        # "원"을 안 먹고 끝나서 뒤가 "원증정"으로 보이므로 원부터 뗀다.)
        after = text[m.end():]
        if after.startswith("원"):
            after = after[1:]
        if NOT_PRICE_AFTER_RE.match(after):
            continue
        try:
            v = int(round(float(m.group(1)) * 10000))
        except Exception:
            continue
        if v:
            cands.append((m.start(), v))
    for m in CHUN_RE.finditer(text):
        if NOT_PRICE_AFTER_RE.match(text[m.end():]):
            continue
        try:
            v = int(round(float(m.group(1)) * 1000))
        except Exception:
            continue
        if v:
            cands.append((m.start(), v))
    cands.sort(key=lambda c: c[0])
    return [v for _, v in cands]
DOLLAR_RE = re.compile(r"([$¥€])\s*([0-9][0-9,\.]{0,8})")


def nfkc(text: str) -> str:
    """NFC + 전각→반각 + 공백 정리."""
    if not text:
        return ""
    text = unicodedata.normalize("NFKC", text)
    text = re.sub(r"[\u200b-\u200d\ufeff]", "", text)
    return re.sub(r"\s+", " ", text).strip()


def to_int(s: str):
    try:
        return int(re.sub(r"[^0-9]", "", s))
    except Exception:
        return None


def split_market(title: str):
    """`[카카오] …` → ("kakao", "카카오", "…"). 마켓 표시가 없으면 (None, None, title)."""
    t = nfkc(title)
    m = PREFIX_RE.match(t)
    if not m:
        return None, None, t
    token = (m.group(1) or m.group(2) or "").strip()
    code, label = MARKET_BY_ALIAS.get(token, (None, None))
    if not code:
        # [종료] 처럼 마켓이 아닌 표시는 떼고 다시 한 번 본다
        rest = t[m.end():].strip()
        m2 = PREFIX_RE.match(rest)
        if m2:
            tok2 = (m2.group(1) or m2.group(2) or "").strip()
            c2, l2 = MARKET_BY_ALIAS.get(tok2, (None, None))
            if c2:
                return c2, l2, rest[m2.end():].strip()
        return None, None, rest
    return code, label, t[m.end():].strip()


def parse_prices(title: str):
    """제목에서 (딜가, 정가, 배송비) 를 뽑는다.

    `[마켓] 상품명 34,280원 (38,800원/무료)` → 34280, 38800, 0
    `(11,900원/무배)` → 11900, None, 0
    제목에 가격이 하나뿐이면 그것이 딜가다.
    만·천원 표기도 딜가로 뽑는다 ("6만" → 60000). 단, 괄호 안의 만·천원은 안 뽑는다 —
    체감가·정가 근사값이라 딜가로 쓰면 안 된다 ("(체감가 34만원대)"는 딜가가 아니다).
    """
    t = nfkc(title)
    paren = re.findall(r"\(([^()]{0,40})\)", t)
    deal = listp = ship = None
    for p in paren:
        prices = [to_int(x) for x in PRICE_RE.findall(p)]
        prices = [x for x in prices if x]
        if prices:
            # 괄호 안 가격은 대개 정가(예: `(38,800원/무료)`).
            if listp is None:
                listp = prices[0]
        if re.search(r"무료|무배", p):
            ship = 0
        else:
            sm = re.search(r"배송비?\s*([0-9,]{3,7})\s*원", p)
            if sm:
                ship = to_int(sm.group(1))
    # 괄호 밖 가격 — 마지막 것이 이 딜의 가격이다(예: `최대혜택 34,280원`).
    # 만·천원 표기도 여기서만 뽑는다 (_find_prices; 괄호 안은 위 루프가 원 표기만 본다).
    outside = _find_prices(re.sub(r"\([^()]*\)", " ", t))
    if outside:
        deal = outside[-1]
    elif listp is not None:
        deal, listp = listp, None
    if deal and listp and deal > listp:
        deal, listp = listp, deal
    return deal, listp, ship


NOTICE_RE = re.compile(
    r"(최저가\s*시세표|시세표|이용안내|이용규칙|게시판\s*규정|공지사항|^\[?공지\]?|운영자|이벤트\s*공유용|뽐뿌\s*1위|정보\s*안내|분\s*뒤\s*전체\s*공개|미달\s*조건)", re.I)


def is_notice(title: str) -> bool:
    """딜이 아닌 공지·시세표 글을 걸러 낸다."""
    return bool(NOTICE_RE.search(nfkc(title or "")))


def is_noise(title: str) -> bool:
    """업자·대리점 광고 글(전화번호·카톡 아이디·대괄호 도배)을 걸러 낸다."""
    t = nfkc(title or "")
    if re.search(r"\b0\d{1,2}-\d{3,4}-\d{4}\b", t):
        return True
    if re.search(r"(카카오톡|카톡)\s*@", t):
        return True
    if t.count("[") >= 3 and len(t) > 90:
        return True
    return False


def clean_title(title: str) -> str:
    """가격·배송 괄호, 댓글 수, 종료 표시를 걷어낸 제목."""
    t = nfkc(title)
    t = PREFIX_RE.sub("", t)
    t = re.sub(r"\(\s*[0-9][0-9,\.]*\s*원?[^()]{0,20}\)", " ", t)
    t = re.sub(r"\[\s*(종료|품절|마감)\s*\]", " ", t)
    t = re.sub(r"\(\s*\d{1,3}\s*\)\s*$", " ", t)
    t = re.sub(r"#\S+", " ", t)
    # 제목 안에 섞인 가격·배송 문구(최대혜택 34,280원, 43,610원/무배 …)를 떼낸다.
    t = re.sub(r"(?:최대\s*)?혜택\s*[0-9][0-9,\.]*\s*원", " ", t)
    t = re.sub(r"[0-9][0-9,\.]*\s*원\s*/\s*(?:무배|무료|배송비?\s*[0-9,]+원?)", " ", t)
    t = re.sub(r"[0-9][0-9,\.]*\s*원\s*$", " ", t)
    t = re.sub(r"\s*/\s*(?:무배|무료)\s*$", " ", t)
    return re.sub(r"\s+", " ", t).strip(" -·|")


def tokens(text: str):
    """비교용 토큰 — 한글·영숫자 2자 이상, 가격·수량·불용어 제외."""
    t = nfkc(text).lower()
    t = re.sub(r"[^\w가-힣+]+", " ", t)
    out = []
    for w in t.split():
        if w.isdigit() and len(w) <= 4:
            # 수량 맥락이 없는 맨 숫자는 모델명일 수 있어 남긴다(13, 8 등).
            out.append(w)
            continue
        if w in STOPWORDS or len(w) < 2:
            continue
        out.append(w)
    return out


def qty_tokens(title: str):
    """수량·구성 토큰 집합. 예: {'18+18개'}, {'3개'}, {'1+1'}."""
    t = nfkc(title).lower().replace(" ", "")
    return {re.sub(r"\s+", "", m.group(1)) for m in QTY_RE.finditer(t)}


def variant_tokens(title: str):
    """브랜드 문맥의 모델 변형 토큰 집합. 예: {'미니'}, {'카본'}."""
    t = nfkc(title)
    return {m.group(1).lower() for m in VARIANT_CONTEXT.finditer(t)}


def normalize_url(url: str):
    """제휴·추적 파라미터를 떼고 상품을 가리키는 최소 URL 로 만든다."""
    if not url:
        return None
    from urllib.parse import urlsplit, urlunsplit, parse_qsl, urlencode

    try:
        p = urlsplit(url.strip())
    except Exception:
        return None
    q = [(k, v) for k, v in parse_qsl(p.query, keep_blank_values=True) if not TRACK_PARAM_RE.match(k)]
    q.sort()
    path = re.sub(r"/+", "/", p.path).rstrip("/") or "/"
    return urlunsplit((p.scheme.lower(), p.netloc.lower(), path, urlencode(q), ""))


def product_key(title: str, body: str = "", links=None):
    """딜 서명의 상품 축 — 본문/제목의 쇼핑몰 상품 URL → 없으면 정규화 제목 해시."""
    urls = []
    for u in (links or []):
        urls.append(u)
    for blob in (title, body or ""):
        urls.extend(URL_RE.findall(blob or ""))
    shop_hosts = ("coupang.com", "smartstore.naver.com", "naver.me", "gmarket.co.kr", "auction.co.kr",
                  "11st.co.kr", "lotteon.com", "ssg.com", "aliexpress.com", "amazon.", "kakao.com",
                  "toss.im", "ohou.se", "musinsa.com", "kurly.com", "oliveyoung.co.kr", "temu.com",
                  "himart.com", "etland.com", "steampowered.com", "epicgames.com", "gog.com")
    for u in urls:
        nu = normalize_url(u)
        if nu and any(h in nu for h in shop_hosts):
            return "url:" + hashlib.sha1(nu.encode()).hexdigest()[:16]
    base = " ".join(sorted(set(tokens(clean_title(title)))))
    if not base:
        base = nfkc(title)
    return "txt:" + hashlib.sha1(base.encode()).hexdigest()[:16]


def price_bucket(price, size=500):
    if not price:
        return 0
    return int(price) // size


def time_bucket(iso_ts: str, hours=12):
    """ISO 시각 → 시간 버킷(같은 딜이 12시간 안에 다시 올라와도 같은 서명)."""
    if not iso_ts:
        return "0"
    m = re.match(r"(\d{4})-(\d{2})-(\d{2})[T ](\d{2})", iso_ts)
    if not m:
        return "0"
    y, mo, d, h = m.groups()
    return f"{y}{mo}{d}{(int(h) // hours) * hours:02d}"


def signature(market: str, pkey: str, price, posted_at: str) -> str:
    raw = "|".join([market or "", pkey or "", str(price_bucket(price)), time_bucket(posted_at)])
    return hashlib.sha1(raw.encode()).hexdigest()[:20]


def deal_id(sig: str) -> str:
    return "d" + sig[:12]


# ---------------------------------------------------------------- 마켓 찾기
# 제목 앞 `[마켓]` 말고도 본문·링크에 쇼핑몰 이름이 있다. 표기 이름을 문장 어디서든
# 찾되, 두 글자 이하 이름(토스·컬리·알리…)은 낱말 경계를 요구해 '토스트' 같은
# 오탐을 막는다.
MARKET_TEXT = [
    ("스마트스토어", "naver", "네이버"), ("네이버쇼핑", "naver", "네이버"), ("네이버페이", "naver", "네이버"),
    ("네이버", "naver", "네이버"), ("지마켓", "gmarket", "지마켓"), ("G마켓", "gmarket", "지마켓"),
    ("G9", "gmarket", "지마켓"), ("옥션", "auction", "옥션"), ("쿠팡", "coupang", "쿠팡"),
    ("11번가", "11st", "11번가"), ("롯데온", "lotteon", "롯데온"), ("SSG닷컴", "ssg", "SSG"),
    ("SSG", "ssg", "SSG"), ("쓱닷컴", "ssg", "SSG"), ("컬리", "kurly", "컬리"), ("마켓컬리", "kurly", "컬리"),
    ("카카오톡딜", "kakao", "카카오"), ("톡딜", "kakao", "카카오"), ("카카오쇼핑", "kakao", "카카오"),
    ("카카오", "kakao", "카카오"), ("토스쇼핑", "toss", "토스"), ("토스", "toss", "토스"),
    ("오늘의집", "ohou", "오늘의집"), ("무신사", "musinsa", "무신사"), ("올리브영", "oliveyoung", "올리브영"),
    ("하이마트", "himart", "하이마트"), ("전자랜드", "etland", "전자랜드"), ("이마트", "emart", "이마트"),
    ("롯데마트", "lottemart", "롯데마트"), ("홈플러스", "homeplus", "홈플러스"),
    ("알리익스프레스", "aliexpress", "알리"), ("알리", "aliexpress", "알리"), ("아마존", "amazon", "아마존"),
    ("테무", "temu", "테무"), ("쉬인", "shein", "쉬인"), ("스팀", "steam", "스팀"), ("에픽게임즈", "epic", "에픽"),
]

HOST_MARKET = [
    ("smartstore.naver.com", "naver", "네이버"), ("search.shopping.naver.com", "naver", "네이버"),
    ("shopping.naver.com", "naver", "네이버"), ("naver.me", "naver", "네이버"), ("me2.do", "naver", "네이버"),
    ("coupang.com", "coupang", "쿠팡"), ("gmarket.co.kr", "gmarket", "지마켓"), ("auction.co.kr", "auction", "옥션"),
    ("11st.co.kr", "11st", "11번가"), ("lotteon.com", "lotteon", "롯데온"), ("ssg.com", "ssg", "SSG"),
    ("kurly.com", "kurly", "컬리"), ("kakaoshopping.com", "kakao", "카카오"), ("kakao.com", "kakao", "카카오"),
    ("toss.im", "toss", "토스"), ("ohou.se", "ohou", "오늘의집"), ("musinsa.com", "musinsa", "무신사"),
    ("oliveyoung.co.kr", "oliveyoung", "올리브영"), ("himart.com", "himart", "하이마트"),
    ("etland.com", "etland", "전자랜드"), ("emart.com", "emart", "이마트"), ("lottemart.com", "lottemart", "롯데마트"),
    ("homeplus.co.kr", "homeplus", "홈플러스"), ("aliexpress.com", "aliexpress", "알리"), ("temu.com", "temu", "테무"),
    ("shein.com", "shein", "쉬인"), ("amazon.", "amazon", "아마존"), ("steampowered.com", "steam", "스팀"),
]


def _alias_regex(alias: str) -> re.Pattern:
    a = re.escape(alias)
    if len(alias) <= 2:
        return re.compile(r"(?<![가-힣A-Za-z])" + a + r"(?![가-힣A-Za-z])", re.I)
    return re.compile(a, re.I)


_TEXT_RE = [(a, c, l, _alias_regex(a)) for a, c, l in MARKET_TEXT]


def markets_in_text(text: str) -> list[dict]:
    """문장 안의 쇼핑몰 이름 → [{code,label,match,pos}] (앞에서부터)."""
    if not text:
        return []
    hits = []
    for alias, code, label, rx in _TEXT_RE:
        for m in rx.finditer(text):
            hits.append({"code": code, "label": label, "match": m.group(0), "pos": m.start(),
                         "end": m.end(), "len": len(m.group(0))})
    # 같은 자리에서 겹치면 긴 이름이 이긴다('카카오톡딜' > '카카오').
    hits.sort(key=lambda h: (h["pos"], -h["len"]))
    out, last_end = [], -1
    for h in hits:
        if h["pos"] < last_end:
            continue
        out.append(h)
        last_end = h["end"]
    return out


def market_from_text(text: str):
    hits = markets_in_text(text)
    return (hits[0]["code"], hits[0]["label"], hits[0]["match"]) if hits else (None, None, None)


def market_from_url(url: str):
    if not url:
        return None, None
    low = url.lower()
    for host, code, label in HOST_MARKET:
        if host in low:
            return code, label
    return None, None


def body_market(body: str):
    """본문에 쇼핑몰 이름이 하나만 나올 때만 인정한다(여러 곳이면 판단 보류)."""
    hits = markets_in_text(body or "")
    codes = {h["code"] for h in hits}
    if len(codes) == 1:
        h = hits[0]
        return h["code"], h["label"], "body"
    return None, None, None
