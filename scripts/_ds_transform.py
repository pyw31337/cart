"""One-off transform: 중고 매물 제목 감사 표본 저장."""
import py_compile
from pathlib import Path

TARGET = Path("scripts/hotdeal/used.py")

AUDIT_SAMPLE = '''def audit_sample(rows: list, limit: int = 60) -> list:
    """제목 감사 표본: 변형별 가격순 정렬, 전체 limit 이하면 전수, 아니면 변형 비례(최소 4건) 등간격 추출."""
    groups: dict[str, list] = {}
    for r in rows:
        groups.setdefault(r.get("variant") or "기본", []).append(r)
    for group in groups.values():
        group.sort(key=lambda r: r.get("price") or 0)
    if len(rows) <= limit:
        selected = [r for variant in sorted(groups) for r in groups[variant]]
    else:
        alloc = {
            variant: min(len(group), max(4, round(limit * len(group) / len(rows))))
            for variant, group in groups.items()
        }
        while sum(alloc.values()) > limit:
            candidates = [v for v in alloc if alloc[v] > 1]
            if not candidates:
                break
            variant = max(candidates, key=lambda v: (alloc[v], len(groups[v])))
            alloc[variant] -= 1
        while sum(alloc.values()) < limit:
            candidates = [v for v in alloc if alloc[v] < len(groups[v])]
            if not candidates:
                break
            variant = max(
                candidates,
                key=lambda v: (limit * len(groups[v]) / len(rows) - alloc[v], len(groups[v])),
            )
            alloc[variant] += 1
        selected = []
        for variant in sorted(groups):
            group = groups[variant]
            count = alloc[variant]
            if count >= len(group):
                selected.extend(group)
            elif count == 1:
                selected.append(group[len(group) // 2])
            else:
                selected.extend(
                    group[round(i * (len(group) - 1) / (count - 1))] for i in range(count)
                )
    sample = [
        {
            "platform": r.get("platform"),
            "id": r.get("id"),
            "title": (r.get("title") or "")[:120],
            "price": r.get("price"),
            "variant": r.get("variant") or "기본",
            "url": r.get("url"),
        }
        for r in selected
    ]
    sample.sort(key=lambda r: (r["variant"], r["price"] or 0))
    return sample


'''

REPLACEMENTS = [
    (
        '                "title": r.get("title")[:120],',
        '                "title": (r.get("title") or "")[:120],',
    ),
    (
        "def aggregate(model: dict, by_platform: dict) -> dict:",
        AUDIT_SAMPLE + "def aggregate(model: dict, by_platform: dict) -> dict:",
    ),
    (
        '''        "listings": sorted(rows, key=lambda r: r["price"])[:40],''',
        '''        "listings": sorted(rows, key=lambda r: r["price"])[:40],
        "auditSample": audit_sample(rows),
        "auditSampleMeta": {"kept": len(rows), "saved": min(len(rows), 60), "method": "전체 60건 이하 전수" if len(rows) <= 60 else "변형 비례 배분(최소 4건) 후 가격순 등간격 추출, 최대 60건"},''',
    ),
    (
        '''        "representative": snap.get("representative") or [],''',
        '''        "representative": snap.get("representative") or [],
        "auditSample": snap.get("auditSample") or [],
        "auditSampleMeta": snap.get("auditSampleMeta") or {},''',
    ),
]


def main() -> None:
    text = TARGET.read_text(encoding="utf-8")
    for index, (old, new) in enumerate(REPLACEMENTS, 1):
        count = text.count(old)
        assert count == 1, f"replacement {index}: expected exactly 1, got {count}: {old!r}"
        text = text.replace(old, new, 1)
    TARGET.write_text(text, encoding="utf-8")
    py_compile.compile(str(TARGET), doraise=True)
    print(f"transformed {TARGET}: {len(REPLACEMENTS)} replacements, py_compile ok")


if __name__ == "__main__":
    main()
