"""렛츠카트 디자인시스템 이행 변환 (2026-12-12).

저장소 루트에서 실행하면 변환한다.
순서: 진입 HTML 토큰 링크·캐시버스터 → lc.css 루트 매핑 →
CSS 리터럴 치환 → tracker 토큰 매핑 → 404 인라인 style 블록.
각 치환은 횟수를 assert로 검증하고, 마지막에 치환 횟수를 출력한다.
"""
import collections
import pathlib
import re

E = pathlib.Path('.')
counts = collections.Counter()

TOKENS_LINK = '<link rel="stylesheet" href="https://pyw31337.github.io/lets/sdk/lds-tokens.css?v=1.0.0">'
BASE_LINK = '<link rel="stylesheet" href="https://pyw31337.github.io/lets/sdk/lds-base.css?v=1.0.0">'


def exact(path, pairs, label):
    s = path.read_text()
    for old, new, want in pairs:
        got = s.count(old)
        assert got == want, f'{path}: {old!r} count {got} != {want}'
        s = s.replace(old, new)
        counts[label] += got
    path.write_text(s)


HTML_PAGES = {
    'index.html': ('assets/lc.css?v=3.4.1', 'assets/cart.css?v=20261211c'),
    'catalog/index.html': ('../assets/lc.css?v=3.4.1', '../assets/cart.css?v=20261211c'),
    'hotdeal/index.html': ('../assets/lc.css?v=3.4.1', '../assets/cart.css?v=20261211a'),
    'hotdeal/product.html': ('../assets/lc.css?v=3.4.1', '../assets/cart.css?v=20261211a'),
    'me/index.html': ('../assets/lc.css?v=3.4.1', '../assets/cart.css?v=20261211a'),
    'used/index.html': ('../assets/lc.css?v=3.4.1', '../assets/cart.css?v=20261211a'),
    'taste.html': ('assets/lc.css?v=3.4.1', 'assets/taste.css?v=20261210b'),
}
for name, (lc_href, page_href) in HTML_PAGES.items():
    p = E / name
    s = p.read_text()
    old = f'<link rel="stylesheet" href="{lc_href}" />'
    assert s.count(old) == 1, name
    new_lc = lc_href.replace('?v=3.4.1', '?v=20261212a')
    s = s.replace(old, TOKENS_LINK + '\n' + BASE_LINK + '\n'
                  f'<link rel="stylesheet" href="{new_lc}" />')
    counts['html token links'] += 1
    assert s.count(page_href) == 1, (name, page_href)
    s = s.replace(page_href, re.sub(r'\?v=[^"]+$', '?v=20261212a', page_href))
    counts['html cachebuster'] += 1
    if 'hotdeal.css?v=2.0.1' in s:
        assert s.count('hotdeal.css?v=2.0.1') == 1, name
        s = s.replace('hotdeal.css?v=2.0.1', 'hotdeal.css?v=20261212a')
        counts['html cachebuster'] += 1
    p.write_text(s)
exact(E / 'tracker/index.html', [
    ('<link rel="stylesheet" href="styles/tokens.css?v=1.2" />',
     TOKENS_LINK + '\n' + BASE_LINK + '\n'
     '<link rel="stylesheet" href="styles/tokens.css?v=20261212a" />', 1),
    ('styles/app.css?v=1.2', 'styles/app.css?v=20261212a', 1),
], 'html token links/cachebuster')

FS = {'12': 'fs-caption, 12', '12.5': 'fs-caption, 12',
      '13': 'fs-sm, 13', '13.5': 'fs-sm, 13',
      '14': 'fs-body, 15', '14.5': 'fs-body, 15', '15': 'fs-body, 15',
      '15.5': 'fs-body, 15',
      '16': 'fs-lg, 17', '16.5': 'fs-lg, 17', '17': 'fs-lg, 17',
      '17.5': 'fs-lg, 17', '18': 'fs-lg, 17',
      '19': 'fs-h3, 20', '20': 'fs-h3, 20', '21': 'fs-h3, 20',
      '22': 'fs-h2, 24', '23': 'fs-h2, 24', '24': 'fs-h2, 24',
      '26': 'fs-h2, 24', '27': 'fs-h2, 24',
      '28': 'fs-h1, 32', '29': 'fs-h1, 32', '30': 'fs-h1, 32',
      '31': 'fs-h1, 32', '32': 'fs-h1, 32',
      '38': 'fs-display, 48', '42': 'fs-display, 48'}
SP = {'4': 'sp-1, 4', '5': 'sp-1, 4',
      '6': 'sp-2, 8', '7': 'sp-2, 8', '8': 'sp-2, 8', '9': 'sp-2, 8',
      '10': 'sp-3, 12', '11': 'sp-3, 12', '12': 'sp-3, 12', '13': 'sp-3, 12',
      '14': 'sp-4, 16', '15': 'sp-4, 16', '16': 'sp-4, 16', '17': 'sp-4, 16',
      '18': 'sp-5, 20', '20': 'sp-5, 20',
      '22': 'sp-6, 24', '24': 'sp-6, 24', '26': 'sp-6, 24', '28': 'sp-6, 24',
      '30': 'sp-8, 32', '32': 'sp-8, 32', '34': 'sp-8, 32', '36': 'sp-8, 32',
      '38': 'sp-10, 40', '40': 'sp-10, 40', '42': 'sp-10, 40',
      '44': 'sp-12, 48', '46': 'sp-12, 48', '48': 'sp-12, 48', '50': 'sp-12, 48',
      '56': 'sp-16, 64', '60': 'sp-16, 64', '64': 'sp-16, 64',
      '68': 'sp-16, 64', '72': 'sp-16, 64', '80': 'sp-16, 64'}
RADIUS = {'4': 'r-sm, 6', '5': 'r-sm, 6', '6': 'r-sm, 6',
          '7': 'r-md, 10', '8': 'r-md, 10', '9': 'r-md, 10', '10': 'r-md, 10',
          '11': 'r-lg, 16', '12': 'r-lg, 16', '13': 'r-lg, 16',
          '14': 'r-lg, 16', '16': 'r-lg, 16',
          '18': 'r-xl, 24', '20': 'r-xl, 24',
          '99': 'r-full, 999', '999': 'r-full, 999'}
FW = {'550': '500', '650': '600', '750': '800', '850': '800', '900': '800'}


def tok(spec):
    name, val = spec.split(', ')
    if name == 'fs-display':
        return 'var(--lds-fs-display, clamp(32px, 5vw, 48px))'
    return f'var(--lds-{name}, {val}px)'


def decl_sub(s, props, mapping, label):
    def repl(m):
        if 'clamp(' in m.group(2) or 'var(' in m.group(2) or 'calc(' in m.group(2):
            return m.group(0)

        def one(mm):
            v = mm.group(1)
            if v in mapping:
                counts[f'{label} {v}'] += 1
                return tok(mapping[v])
            return mm.group(0)
        return m.group(1) + re.sub(r'(?<![0-9.\-])([0-9]+(?:\.[0-9]+)?)px\b', one, m.group(2))
    return re.sub(r'((?:' + props + r')\s*:\s*)([^;}]+)', repl, s)


def literal_rules(s):
    s = decl_sub(s, r'font-size', FS, 'font-size')
    s = decl_sub(s, r'(?:margin|padding)(?:-[a-z]+)?|gap|row-gap|column-gap', SP, 'spacing')
    s = decl_sub(s, r'border-radius', RADIUS, 'radius')

    def fw(m):
        if m.group(2) in FW:
            counts[f'font-weight {m.group(2)}'] += 1
            return m.group(1) + FW[m.group(2)]
        return m.group(0)
    s = re.sub(r'(font-weight\s*:\s*)([0-9]+)\b', fw, s)
    s, n = re.subn(r'(min-height\s*:\s*)44px\b', r'\g<1>var(--lds-hit, 44px)', s)
    counts['min-height 44'] += n
    return s


CLAMPS = [
    ('font-size: clamp(26px, 6.4vw, 40px)', 'font-size: clamp(24px, 6.4vw, 48px)', 1),
    ('font-size: clamp(21px, 4.6vw, 27px)', 'font-size: clamp(20px, 4.6vw, 32px)', 1),
    ('font-size: clamp(28px, 5vw, 46px)',
     'font-size: var(--lds-fs-display, clamp(32px, 5vw, 48px))', 1),
    ('font-size: clamp(21px, 4.6vw, 30px)', 'font-size: clamp(20px, 4.6vw, 32px)', 1),
    ('font-size: clamp(26px, 7vw, 36px)', 'font-size: clamp(24px, 7vw, 32px)', 1),
    ('font-size: clamp(19px, 2.4vw, 25px)', 'font-size: clamp(20px, 2.4vw, 24px)', 2),
    ('font-size: clamp(30px, 5vw, 48px)',
     'font-size: var(--lds-fs-display, clamp(32px, 5vw, 48px))', 1),
]


def apply_clamps(s, where):
    for old, new, want in CLAMPS:
        if old in s:
            assert s.count(old) == want, (where, old)
            s = s.replace(old, new)
            counts['clamp bounds'] += want
    return s


p = E / 'assets/lc.css'
exact(p, [
    ('  --s1: 4px; --s1h: 6px; --s2: 8px; --s3: 12px; --s4: 16px; --s5: 20px; --s6: 24px; --s8: 32px; --s10: 40px;\n'
     '  --r-sm: 10px; --r-md: 14px; --r-lg: 20px; --r-xl: 26px; --r-pill: 9999px;',
     '  /* 디자인시스템 이행: 간격·반경은 토큰 스케일로, 액센트 배리에이션\n'
     '     (딥블랙·라임)만 토큰으로 덮어쓴다. 종이색·잉크·선 색은 밝은\n'
     '     바탕 전용이라 리터럴로 유지한다(다크에서 뒤집히는 토큰과 충돌). */\n'
     '  --lds-accent: var(--c-ink-surface); --lds-accent-deep: var(--c-ink);\n'
     '  --lds-accent-soft: var(--c-lime-weak); --lds-focus: var(--c-border-focus);\n'
     '  --s1: var(--lds-sp-1, 4px); --s1h: var(--lds-sp-2, 8px);\n'
     '  --s2: var(--lds-sp-2, 8px); --s3: var(--lds-sp-3, 12px);\n'
     '  --s4: var(--lds-sp-4, 16px); --s5: var(--lds-sp-5, 20px);\n'
     '  --s6: var(--lds-sp-6, 24px); --s8: var(--lds-sp-8, 32px);\n'
     '  --s10: var(--lds-sp-10, 40px);\n'
     '  --r-sm: var(--lds-r-md, 10px); --r-md: var(--lds-r-lg, 16px);\n'
     '  --r-lg: var(--lds-r-xl, 24px); --r-xl: var(--lds-r-xl, 24px);\n'
     '  --r-pill: var(--lds-r-full, 999px);', 1),
    ('  font-family: "Pretendard Variable", Pretendard, -apple-system, "Noto Sans KR", "Malgun Gothic", sans-serif;\n'
     '  background: var(--c-canvas);\n'
     '  color: var(--c-text);\n'
     '  font-size: 14px;',
     '  font-family: var(--lds-font-sans, "Pretendard Variable", Pretendard, sans-serif);\n'
     '  background: var(--c-canvas);\n'
     '  color: var(--c-text);\n'
     '  font-size: var(--lds-fs-body, 15px);', 1),
    ('/* 컨테이너 — 모든 해상도에서 양끝 여백을 LDS v2.5.0 기준(모바일 18~22px, 태블릿 36px,\n'
     '   데스크톱 44~80px)으로 확보한다. 배경이 꽉 차야 하는 .topbar · .filterbar는 100% 폭을 유지하고\n'
     '   내부에서 이 .shell로 정렬을 맞춘다. */',
     '/* 컨테이너 — 디자인시스템 토큰(--lds-page-max 1320px, --lds-gutter\n'
     '   clamp 16-32px)으로 수렴. 배경이 꽉 차야 하는 .topbar · .filterbar는\n'
     '   100% 폭을 유지하고 내부에서 이 .shell로 정렬을 맞춘다. */', 1),
    ('.shell { width: 100%; max-width: 1380px; margin: 0 auto; padding: 0 var(--pad); --pad: 18px; }\n'
     '@media (min-width: 360px) { .shell { --pad: 22px; } }\n'
     '@media (min-width: 768px) { .shell { --pad: 36px; } }\n'
     '@media (min-width: 1024px) { .shell { --pad: clamp(44px, 5vw, 80px); } }',
     '.shell { width: 100%; max-width: var(--lds-page-max, 1320px); margin: 0 auto;\n'
     '  padding: 0 var(--pad); --pad: var(--lds-gutter, clamp(16px, 4vw, 32px)); }', 1),
    ('@media (min-width: 760px) { .search input { font-size: 13.5px; } }',
     '@media (min-width: 760px) { .search input { font-size: var(--lds-input-fs, 16px); } }', 1),
    ('@media (min-width: 760px) { .input, .textarea { font-size: 13.5px; } }',
     '@media (min-width: 760px) { .input, .textarea { font-size: var(--lds-input-fs, 16px); } }', 1),
], 'lc root mapping')
p.write_text(literal_rules(apply_clamps(p.read_text(), 'lc.css')))

exact(E / 'assets/cart.css', [
    ('.search2 input { border: 0; background: none; outline: 0; font: inherit; font-size: 13.5px;',
     '.search2 input { border: 0; background: none; outline: 0; font: inherit;'
     ' font-size: var(--lds-input-fs, 16px);', 1),
], 'cart input')
exact(E / 'assets/hotdeal.css', [
    ('.hd-search input { flex: 1; border: 0; outline: 0; background: transparent; font: inherit; font-size: 14px;',
     '.hd-search input { flex: 1; border: 0; outline: 0; background: transparent; font: inherit;'
     ' font-size: var(--lds-input-fs, 16px);', 1),
    ('max-width: 1200px;', 'max-width: var(--lds-page-max, 1320px);', 4),
    ('max-width: 1340px;', 'max-width: var(--lds-page-max, 1320px);', 1),
], 'hotdeal input/container')
exact(E / 'assets/taste.css', [
    ('.twrap { max-width: 1120px;', '.twrap { max-width: var(--lds-page-max, 1320px);', 1),
], 'taste container')
for name in ['cart.css', 'hotdeal.css', 'taste.css']:
    p = E / 'assets' / name
    p.write_text(literal_rules(apply_clamps(p.read_text(), name)))

p = E / 'tracker/styles/tokens.css'
exact(p, [
    ("  --font-sans: 'Pretendard Variable', 'Pretendard', 'Noto Sans KR', sans-serif;",
     "  --font-sans: var(--lds-font-sans, 'Pretendard Variable', Pretendard, sans-serif);\n"
     '  /* 디자인시스템 이행: 액센트 배리에이션(브랜드 블루)만 토큰으로 덮는다. */\n'
     '  --lds-accent: var(--color-brand); --lds-accent-deep: var(--color-brand-hover);\n'
     '  --lds-accent-soft: var(--color-brand-weak); --lds-focus: var(--color-brand);', 1),
    ('  --space-1: 4px;\n  --space-1_5: 6px;\n  --space-2: 8px;\n'
     '  --space-3: 12px;\n  --space-4: 16px;\n  --space-5: 20px;\n'
     '  --space-6: 24px;\n  --space-8: 32px;',
     '  --space-1: var(--lds-sp-1, 4px);\n  --space-1_5: var(--lds-sp-2, 8px);\n'
     '  --space-2: var(--lds-sp-2, 8px);\n  --space-3: var(--lds-sp-3, 12px);\n'
     '  --space-4: var(--lds-sp-4, 16px);\n  --space-5: var(--lds-sp-5, 20px);\n'
     '  --space-6: var(--lds-sp-6, 24px);\n  --space-8: var(--lds-sp-8, 32px);', 1),
    ('  --radius-sm: 8px;\n  --radius-md: 12px;\n  --radius-lg: 16px;\n'
     '  --radius-xl: 22px;\n  --radius-pill: 9999px;',
     '  --radius-sm: var(--lds-r-md, 10px);\n  --radius-md: var(--lds-r-lg, 16px);\n'
     '  --radius-lg: var(--lds-r-lg, 16px);\n  --radius-xl: var(--lds-r-xl, 24px);\n'
     '  --radius-pill: var(--lds-r-full, 999px);', 1),
    ('  --container-max: 1200px;\n  --gutter: 12px;',
     '  --container-max: var(--lds-page-max, 1320px);\n'
     '  --gutter: var(--lds-gutter, clamp(16px, 4vw, 32px));', 1),
    ('@media (min-width: 375px) {\n  :root {\n    --gutter: 16px;\n  }\n}\n\n'
     '@media (min-width: 768px) {\n  :root {\n    --gutter: 24px;\n  }\n}',
     '/* 거터는 --lds-gutter clamp 하나로 수렴했다(단계별 덮어쓰기 제거). */', 1),
], 'tracker token mapping')
exact(E / 'tracker/styles/app.css', [
    ('  .search-input { font-size: 14px; }',
     '  .search-input { font-size: var(--lds-input-fs, 16px); }', 1),
    ('  .form-input { font-size: 14px; }',
     '  .form-input { font-size: var(--lds-input-fs, 16px); }', 1),
], 'tracker input')
p = E / 'tracker/styles/app.css'
p.write_text(literal_rules(apply_clamps(p.read_text(), 'tracker app.css')))

p = E / '404.html'
s = p.read_text()


def style_repl(m):
    counts['inline style blocks'] += 1
    return m.group(1) + literal_rules(m.group(2)) + m.group(3)


s2 = re.sub(r'(<style[^>]*>)(.*?)(</style>)', style_repl, s, flags=re.S)
assert s2 != s, '404.html'
p.write_text(s2)

for k in sorted(counts):
    print(k, counts[k])
print('total', sum(counts.values()))
