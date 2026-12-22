# 판매처별 가격(오퍼) 수집 구조 — 2026-12-22

## 흐름
1. **iMac**(한국 IP) `imac_run.py`(30분마다) → `scripts/prices/imac_prices.py` 가 에누리 카탈로그 페이지를 예산 80초 안에서 읽는다.
   '오늘 아직 안 읽은 것 중 마지막 가격 점이 가장 오래된 상품'부터라 모든 에누리 상품이 하루 한 번 갱신된다.
2. 결과 `prices/YYYY-MM-DD.json` → 비공개 저장소 `hotdeal-data` 브랜치 → 클라우드 `kr_import.py` → `merge_offers.py`
3. 공개 정적 데이터 `data/offers/<xx>.json`(상품 id 해시 조각) → 카탈로그 상품 상세 '판매처별 가격' 탭과 가격 추이 그래프

## 오퍼 한 줄(정규화)
`shop, shopCode, price, shipping(0=무료), total, card{name,price}, member{name,price}, bestPrice, points, quick, naverPlus, origin(domestic|overseas|unknown), limit(항상 null)`

## 못 얻는 것 (지어내지 않는다)
- **구매 수량 제한**: 에누리 페이지에 없다. 판매처(G마켓·쿠팡) 상품 페이지에서만 알 수 있다.
- **직구/국내**: 명시 필드가 없어 판매처 이름·배송 문구로 추정한다. 모르면 `unknown`.
- **G마켓 개별 셀러·쿠팡 카드/타깃쿠폰 가격**: 에누리는 판매처 단위로 묶어 보여 준다. 셀러·쿠폰 단위는 G마켓·쿠팡을 직접 읽어야 하는데
  G마켓은 자동 접근에 403(한국 IP 포함), 쿠팡은 수집 중지 상태다. 사용자 브라우저 확장(extension) 경로만 남아 있다.
- **알구몬**: '접근 차단됨' 안내 페이지를 돌려줘 수집에서 뺐다(우회하지 않는다).
