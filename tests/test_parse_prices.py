"""parse_prices 회귀 테스트 — 만/천원 표기 포함 (2026-12-12).

실행: repo 루트에서 `python3 -m pytest tests/test_parse_prices.py`
       또는 `python3 tests/test_parse_prices.py`
normalize.py는 표준 라이브러리만 쓰므로 파일 경로로 직접 로드한다.
"""
import importlib.util
import os
import sys

HERE = os.path.dirname(os.path.abspath(__file__))
NORM_PATH = os.path.join(HERE, "..", "scripts", "hotdeal", "normalize.py")

_spec = importlib.util.spec_from_file_location("cart_normalize", NORM_PATH)
_mod = importlib.util.module_from_spec(_spec)
_spec.loader.exec_module(_mod)
parse_prices = _mod.parse_prices


CASES = [
    # (제목, 기대 (deal, listp, ship)) — parse_prices는 3-튜플을 돌려준다.
    # --- 기존 원 표기 회귀 (docstring 예시 포함) ---
    ("[마켓] 상품명 34,280원 (38,800원/무료)", (34280, 38800, 0)),
    ("(11,900원/무배)", (11900, None, 0)),
    ("쿠팡) 살로몬 XT-6 169,000원", (169000, None, None)),
    ("네이버페이로 12000원 결제시 4800원 할인", (4800, None, None)),  # 알려진 함정: 할인액이 딜가로 들어감 (별도 과제)
    ("[지마켓] 버켄스탁 114,500원", (114500, None, None)),
    ("소니 WH-1000XM6 419,000원 (정가 499,000원)", (419000, 499000, None)),
    # --- 만/천원 표기 (2026-12-12 추가, 괄호 밖만) ---
    ("프릭스스토어 리버서블 블루종 6만, 플리스 ...", (60000, None, None)),
    ("뉴발란스 1906L 블랙 앙고라 8.7만", (87000, None, None)),
    ("(신한sol가입) BHC 6천원+추가 할인+배달비 쿠폰", (6000, None, None)),
    ("[무신사] 아디다스 삼바 16만", (160000, None, None)),
    ("[쿠팡] 조말론 핸드크림 1.6만", (16000, None, None)),
    ("[SSG] 다이슨 헤어드라이어 15.3만", (153000, None, None)),
    ("[11번가] 래쉬 안경 2.2만", (22000, None, None)),
    ("[G마켓] 나이키 에어맥스 25.2만원", (252000, None, None)),
    # --- 쿠폰·증정 가드 (만/천원 금액이 딜가가 아닌 경우) ---
    ("맘스터치 8천원 할인 쿠폰", (None, None, None)),
    ("CGV 2D 8천원 쿠폰", (None, None, None)),
    # "5만원증정"은 가드로 버리고, "(체감가 34만원대)"는 괄호 안이라 안 뽑는다.
    # → 제목 파싱은 전부 None, dedupe에서 구조화 가격(419,000원)이 산다.
    ("소니 WH-1000XM6 5만원증정(체감가 34만원대)", (None, None, None)),
    # --- 살리지 않는 경우 ---
    ("세이코 SBTH007 시계 18.8", (None, None, None)),  # 단위 없는 소수 — 18.8만원인지 18,800원인지 모름
    ("리버서블 블루종, 플리스", (None, None, None)),  # 제목에 가격 없음
    ("[무신사] 아우터 1만개 한정", (None, None, None)),  # 1만개는 수량
]


def test_parse_prices():
    for title, expected in CASES:
        got = parse_prices(title)
        assert got == expected, f"{title!r}: got {got}, expected {expected}"


if __name__ == "__main__":
    try:
        test_parse_prices()
    except AssertionError as e:
        print("FAIL:", e)
        sys.exit(1)
    print(f"OK: {len(CASES)} cases")
