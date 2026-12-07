"""렛츠카트 핫딜·중고시세 수집 파이프라인.

수집(쓰기 0행) → 정규화 → 중복 병합 → 품목군 분류 → 정적 JSON.
원칙은 저장소 README·docs/HOTDEAL_ROADMAP.md 와 같다:
- 없는 값을 지어내지 않는다(표본 부족은 표본 부족으로 표기).
- robots·저작권 범위 밖은 코드로도 열지 않는다(sources/__init__.py 의 ALLOWED 참고).
- 값은 정적 JSON 으로만 내보내고 D1 쓰기는 diff 단계에서만 한다.
"""
