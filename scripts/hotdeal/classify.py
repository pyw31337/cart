#!/usr/bin/env python3
"""핫딜 품목군 자동 분류 — 기존 렛츠카트 55품목군에 1:1로 매핑한다.

기존 `scripts/lib/item_groups.py` 의 사전·점수식을 그대로 쓰고, 핫딜에만 나오는
두 갈래(상품권, 게임 S/W)를 보조 품목군으로 더한다. 게시판이 알려 주는 분류
(딜바다 '식품/건강', 퀘이사존 'PC/하드웨어', 루리웹 '게임S/W')는 카테고리 증거로
쓰고, 제목 키워드가 더 세다(기존 규칙과 같다).

분류는 점수가 약하면 억지로 넣지 않는다 — `확인 필요`(etc)로 두고 미분류 큐에 남긴다.
"""
from __future__ import annotations

import sys
from pathlib import Path

sys.path.insert(0, str(Path(__file__).resolve().parent.parent / "lib"))
import item_groups as IG  # noqa: E402

# 게시판 분류 → 기존 분류 경로에 맞는 말로 바꿔 준다.
BOARD_CATEGORY_MAP = {
    "식품/건강": "식품",
    "생활/식품": "식품",
    "생활/주방": "주방용품",
    "생활용품": "생활잡화",
    "PC/하드웨어": "컴퓨터",
    "컴퓨터/디지털": "컴퓨터",
    "노트북/모바일": "노트북/모바일",
    "가전/TV": "가전",
    "가전제품": "가전",
    "패션/의류": "패션의류",
    "패션잡화": "패션잡화",
    "뷰티/미용": "뷰티",
    "스포츠/레저": "스포츠",
    "취미/게임": "취미",
    "반려동물/취미": "반려동물",
    "도서/음반": "도서",
    "도서/음반/문구": "도서",
    "상품권/쿠폰": "상품권",
    "게임/SW": "게임",
    "게임S/W": "게임",
    "게임H/W": "게임기",
    "문화/공연": "공연",
    "기타": "",
}

# 핫딜 전용 보조 품목군 — 기존 55개와 겹치지 않는 두 갈래만.
EXTRA_GROUPS = [
    {
        "slug": "gift-card", "label": "상품권·쿠폰", "emoji": "🎟️", "category": "service",
        "keywords": ["상품권", "문화상품권", "컬쳐랜드", "해피머니", "북앤라이프", "모바일상품권",
                     "기프트카드", "기프티콘", "쿠폰", "포인트", "네이버페이", "페이백", "캐시백"],
    },
    {
        "slug": "game-sw", "label": "게임 S/W", "emoji": "🎮", "category": "hobby",
        "keywords": ["스팀", "steam", "에픽게임즈", "epic", "dlc", "게임패스", "플레이스테이션 스토어",
                     "psn", "닌텐도 e샵", "e숍", "패키지 게임", "얼리액세스", "시즌패스"],
    },
]
EXTRA_BY_SLUG = {g["slug"]: g for g in EXTRA_GROUPS}

GROUP_META = {g[0]: {"slug": g[0], "label": g[1], "emoji": g[2]} for g in IG.GROUPS}
for g in EXTRA_GROUPS:
    GROUP_META[g["slug"]] = {"slug": g["slug"], "label": g["label"], "emoji": g["emoji"]}


def _extra_hits(text: str):
    t = " " + (text or "").lower() + " "
    best = None
    for g in EXTRA_GROUPS:
        hits = [k for k in g["keywords"] if k in t]
        if hits:
            score = sum(2 + len(k) for k in hits)
            if not best or score > best[1]:
                best = (g, score)
    return best


# 핫딜 제목에서만 자주 보이는 말 — 기존 사전에 없어 ‘확인 필요’로 빠지는 것을 잡는다.
# (슬러그, 키워드) — 기존 55품목군의 슬로그만 쓴다.
HOTDEAL_HINTS = [
    ("game-sw", ["스타듀밸리", "디아블로", "무료 게임", "게임 코드", "스팀키", "아바타 무료", "얼리액세스"]),
    ("digital", ["에어팟", "에어팟프로", "파워뱅크", "보조배터리", "무선이어폰", "스마트워치", "watch", "워치페이스", "일시 무료"]),
    ("sports", ["kettlebell", "케틀벨", "운동 앱", "홈트"]),
    ("fashion", ["후디", "후드", "맨투맨", "자켓", "셔츠", "팬츠", "쇼츠", "가방", "보스턴백", "스니커즈", "니트", "드로즈", "속옷", "양말"]),
    ("frozen-meal", ["핫윙", "치킨", "닭강정"]),
    ("digital", ["완본체", "7800x3d", "5060", "rtx", "조립pc", "조립 pc"]),
    ("service", ["m모바일", "요금제", "알뜰폰", "통신요금"]),
    ("instant-rice", ["오뚜기밥", "즉석밥", "햇반"]),
    ("hobby", ["메탈빌드", "피규어", "프라모델", "가챠"]),
    ("game-sw", ["ps5", "플레이스테이션", "파이널판타지", "타이토", "닌텐도", "게임 타이틀"]),
    ("digital", ["g304", "로지텍", "커세어", "msi", "ips", "모니터", "키보드", "마우스", "ssd"]),
    ("snack", ["칙촉", "오레오", "빼빼로"]),
    ("home-goods", ["샤워타월", "타월", "수건", "욕실용품", "수납", "행거", "매트"]),
    ("frozen-meal", ["닭똥집", "볶음", "만두", "떡볶이", "간편식", "밀키트"]),
    ("gift-card", ["문화상품권", "상품권", "기프티콘", "포인트 적립"]),
    ("ticket", ["관람권", "예매", "티켓", "입장권"]),
    ("service", ["요기패스", "구독", "멤버십", "쿠폰팩", "요금제"]),
    ("rice", ["쌀", "현미", "잡곡", "새청무", "오대미"]),
    ("meat", ["소시지", "프랑크", "햄", "베이컨", "목우촌", "닭가슴살"]),
    ("snack", ["홈런볼", "과자", "스낵", "초코파이", "쿠키", "젤리"]),
    ("digital", ["스마트 글래스", "AI 글래스", "스마트 안경", "태블릿", "UMPC"]),
    ("dessert", ["아이스크림", "빙수", "쿼터", "젤라토", "초콜릿", "디저트"]),
    ("sauce", ["크림", "소스", "파스타", "드레싱"]),
    ("seafood", ["고등어", "오징어", "반건조", "건어", "새우", "참치"]),
    ("kitchenware", ["샐러드접시", "접시", "냄비", "프라이팬", "보관용기", "밀폐용기"]),
    ("fashion", ["노스페이스", "나이키", "아디다스", "뉴발란스", "퓨마", "헬무트랭", "아페쎄", "칼하트", "스톤아일랜드", "씨피컴퍼니",
                 "패딩", "다운", "로퍼", "구두", "부츠", "데님", "재킷", "가디건", "플리스", "베스트", "캡", "모자", "신발", "운동화", "후리스",
                 "티셔츠", "원피스", "코트", "점퍼", "슬랙스", "스웨터", "잠옷", "레깅스", "비니", "머플러", "장갑"]),
    ("snack", ["죠리퐁", "새우깡", "포카칩", "프링글스", "꼬북칩", "허니버터", "초코송이"]),
    ("nuts", ["맛밤", "아몬드", "호두", "땅콩", "캐슈", "피스타치오", "건과일", "견과"]),
    ("dessert", ["투게더", "월드콘", "설레임", "하겐다즈", "젤라또"]),
    ("seafood", ["장어", "연어", "전복", "굴비", "꽃게", "오징어", "낙지", "문어", "멸치"]),
    ("noodle", ["짜슐랭", "짜파게티", "너구리", "신라면", "열라면", "진라면", "불닭", "라볶이", "쫄면", "우동", "냉면"]),
    ("instant-rice", ["흰밥", "컵반"]),
    ("hobby", ["피규아트", "넨도로이드", "레고", "건담", "보드게임", "퍼즐"]),
    ("digital", ["샥즈", "shokz", "골전도", "이어폰", "헤드폰", "충전기", "공유기", "웹캠", "스피커", "블루투스", "갤럭시", "아이폰", "아이패드"]),
    ("sports", ["핫팩", "캠핑", "텐트", "등산", "골프", "자전거", "요가"]),
    ("service", ["월 1천원", "유심", "데이터"]),
    ("game-sw", ["리마스터", "컬렉션", "무료 배포", "(무료)", "무료/무료", "얼티밋", "deluxe"]),
    ("kitchenware", ["머그", "텀블러", "보온병", "도마", "식기", "수저", "그릇"]),
    ("beauty", ["헤어 픽서", "립밤", "선크림", "클렌징", "토너", "에센스", "앰플", "마스크팩"]),
    ("supplement", ["비타민", "유산균", "오메가", "루테인", "콜라겐", "프로바이오틱"]),
    ("sauce", ["올리브오일", "참기름", "들기름", "맵짤이", "간장", "고추장", "된장", "식초"]),
    ("game-sw", ["에픽 스토어", "에픽스토어", "리딤", "dlc"]),
    ("auto", ["세차", "블랙박스", "타이어", "엔진오일", "와이퍼"]),
]


def _hint_hits(text: str):
    t = " " + (text or "").lower() + " "
    best = None
    for slug, kws in HOTDEAL_HINTS:
        hits = [k for k in kws if k.lower() in t]
        if hits:
            score = sum(2 + len(k) for k in hits)
            if not best or score > best[1]:
                best = (slug, score)
    return best


def classify_deal(deal: dict) -> dict:
    """deal → {slug,label,emoji,score,extra} (모두 기존 체계의 slug)."""
    title = deal.get("title") or deal.get("titleRaw") or ""
    # 스팀·에픽·GOG 같은 게임 스토어 딜은 제목이 게임 이름뿐이라 사전으로 못 잡는다 — 판매처가 근거다.
    if deal.get("market") in ("steam", "epic", "gog", "fanatical"):
        g = EXTRA_BY_SLUG["game-sw"]
        return {"slug": g["slug"], "label": g["label"], "emoji": g["emoji"], "score": 5.0, "extra": True}
    board_cat = deal.get("categoryHint") or ""
    mapped = BOARD_CATEGORY_MAP.get(board_cat, board_cat)
    base = IG.classify(name=title, category=mapped or "")
    extra = _extra_hits(title + " " + board_cat)
    # 상품권 게시판/키워드는 기존 'ticket(공연·체험·이용권)'보다 상품권이 맞다.
    if extra and (base["slug"] == "etc" or base["score"] < 6 or extra[0]["slug"] == "gift-card"):
        g, score = extra
        return {"slug": g["slug"], "label": g["label"], "emoji": g["emoji"], "score": round(score, 2), "extra": True}

    # 게임 S/W 게시판인데 제목 키워드가 약하면 게임 S/W로 둔다(분류 근거: 게시판).
    if board_cat in ("게임/SW", "게임S/W") and base["slug"] in ("etc", "digital", "hobby"):
        g = EXTRA_BY_SLUG["game-sw"]
        return {"slug": g["slug"], "label": g["label"], "emoji": g["emoji"], "score": 4.0, "extra": True}

    if base["slug"] == "etc" or base["score"] < 3:
        hint = _hint_hits(title + " " + board_cat)
        if hint:
            g = GROUP_META[hint[0]]
            return {"slug": g["slug"], "label": g["label"], "emoji": g["emoji"], "score": round(hint[1], 2), "extra": hint[0] in EXTRA_BY_SLUG}

    if base["slug"] == "etc" and mapped:
        # 제목만으로 못 잡았지만 게시판 분류가 있으면 그 분류로 한 번 더 시도한다.
        base2 = IG.classify(name="", category=mapped)
        if base2["slug"] != "etc" and base2["score"] >= 1.2:
            base = base2
    return {**base, "extra": False}


def classify_all(deals: list[dict]) -> dict:
    counts = {}
    unclassified = []
    for d in deals:
        c = classify_deal(d)
        d["group"] = {"slug": c["slug"], "label": c["label"], "emoji": c["emoji"], "score": c["score"]}
        counts[c["slug"]] = counts.get(c["slug"], 0) + 1
        if c["slug"] == "etc":
            unclassified.append({"id": d["id"], "title": d["title"]})
    total = len(deals) or 1
    return {
        "classified": len(deals) - len(unclassified),
        "coverage": round((len(deals) - len(unclassified)) / total, 4),
        "groups": dict(sorted(counts.items(), key=lambda kv: -kv[1])),
        "unclassified": unclassified[:50],
    }
