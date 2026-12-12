import re
from pathlib import Path

ROOT = Path.cwd()
counts = {}


def check(name, n, expected):
    counts[name] = n
    assert n >= 1, f"{name}: 0건"
    assert abs(n - expected) <= 5, f"{name}: {n}건 (기대 {expected} ±5)"


def sub(path, name, old, new, expected=1):
    p = ROOT / path
    s = p.read_text(encoding="utf-8")
    n = s.count(old)
    check(name, n, expected)
    p.write_text(s.replace(old, new), encoding="utf-8")
    return n


def sub_re(path, name, pattern, repl, expected=1):
    p = ROOT / path
    s = p.read_text(encoding="utf-8")
    s2, n = re.subn(pattern, repl, s)
    check(name, n, expected)
    p.write_text(s2, encoding="utf-8")
    return n


sub("index.html", "index infoTotals",
    'id="infoTotals" data-info="불러오는 중…">i</button>',
    'id="infoTotals" data-info="불러오는 중…"></button>')
sub("index.html", "index infoDeals",
    'id="infoDeals" data-info="뽐뿌·루리웹·클리앙·퀘이사존·딜바다·알구몬·어미새에서 모은 딜입니다.">i</button>',
    'id="infoDeals" data-info="뽐뿌·루리웹·클리앙·퀘이사존·딜바다·알구몬·어미새에서 모은 딜입니다."></button>')
sub("index.html", "index infoTop",
    'id="infoTop" data-info="에누리 판매 인기 순위에서 모은 품목입니다.">i</button>',
    'id="infoTop" data-info="에누리 판매 인기 순위에서 모은 품목입니다."></button>')
sub("catalog/index.html", "catalog catInfo",
    'id="catInfo" data-info="상품을 품목군으로 묶어 순위를 매깁니다.">i</button>',
    'id="catInfo" data-info="상품을 품목군으로 묶어 순위를 매깁니다."></button>')
sub("used/index.html", "used usedInfo",
    'id="usedInfo" data-info="중고나라·헬로마켓·번개장터 표본의 중앙값입니다.">i</button>',
    'id="usedInfo" data-info="중고나라·헬로마켓·번개장터 표본의 중앙값입니다."></button>')
sub("me/index.html", "me ledgerInfo",
    'id="ledgerInfo" data-info="카드·계좌 명세 기반 온라인 쇼핑 지출입니다. 주문과 금액·날짜가 맞으면 대조됨으로 표시합니다.">i</button>',
    'id="ledgerInfo" data-info="카드·계좌 명세 기반 온라인 쇼핑 지출입니다. 주문과 금액·날짜가 맞으면 대조됨으로 표시합니다."></button>')
sub("me/index.html", "me collectInfo",
    'id="collectInfo" data-info="수집 상태">i</button>',
    'id="collectInfo" data-info="오늘 챙길 것(구매 주기·목표가)의 수집 상태입니다. '
    '목표가를 넘거나 구매 주기가 되면 알려 줍니다."></button>')
sub_re("hotdeal/index.html", "hotdeal hero info",
       r'(class="lds-info" data-info="뽐뿌[^"]*">)i(</button>)', r"\1\2")
sub("hotdeal/index.html", "hotdeal statAt 제거",
    '        <div><dt>마지막 수집</dt><dd id="statAt">—</dd></div>\n', "")
sub("assets/hotdeal.js", "hotdeal.js statAt -> data-info",
    "    if ($('#statAt')) $('#statAt').textContent = hm(S.data.generatedAt);",
    "    var hdInfo = document.querySelector('.hd-hero-desc .lds-info');\n"
    "    if (hdInfo && S.data.generatedAt) { if (!hdInfo.dataset.baseInfo) "
    "hdInfo.dataset.baseInfo = hdInfo.getAttribute('data-info') || ''; "
    "hdInfo.setAttribute('data-info', hdInfo.dataset.baseInfo + ' · 마지막 수집 ' + hm(S.data.generatedAt)); }")
sub("hotdeal/index.html", "hotdeal.js 캐시 버스트",
    "../assets/hotdeal.js?v=2.0.1", "../assets/hotdeal.js?v=2.0.2")

p = ROOT / "tracker/index.html"
s = p.read_text(encoding="utf-8")
m = re.search(r'\n    <div style="margin:0 0 16px">(<button type="button" class="info"[^>]*>ⓘ</button>)</div>\n', s)
assert m, "tracker lone (i) div를 찾지 못했습니다"
button = m.group(1)
s = s.replace(m.group(0), "\n", 1)
check("tracker lone (i) 제거", 1, 1)
old_h1 = '<h1 class="app-title">통합 가격 트래커</h1>'
assert s.count(old_h1) == 1, "tracker h1을 찾지 못했습니다"
s = s.replace(old_h1, f'<h1 class="app-title">통합 가격 트래커 {button}</h1>', 1)
check("tracker h1 인라인 이동", 1, 1)
p.write_text(s, encoding="utf-8")
sub("tracker/index.html", "tracker app.css 캐시 버스트",
    "styles/app.css?v=20261212a", "styles/app.css?v=20261213a")
sub_re("tracker/styles/app.css", "tracker .info width",
       r"(\.info \{\n  position: relative;\n  width: )20px;", r"\g<1>16px;")
sub_re("tracker/styles/app.css", "tracker .info height",
       r"(\.info \{\n  position: relative;\n  width: 16px;\n  height: )20px;", r"\g<1>16px;")

html_files = ["index.html", "catalog/index.html", "hotdeal/index.html",
              "used/index.html", "me/index.html", "tracker/index.html"]
for f in html_files:
    t = (ROOT / f).read_text(encoding="utf-8")
    assert not re.search(r'class="lds-info"[^>]*>i</button>', t), f"{f}: 텍스트 i 잔존"
assert "statAt" not in (ROOT / "hotdeal/index.html").read_text(encoding="utf-8")
assert "statAt" not in (ROOT / "assets/hotdeal.js").read_text(encoding="utf-8")
t = (ROOT / "tracker/index.html").read_text(encoding="utf-8")
assert '통합 가격 트래커 <button type="button" class="info"' in t
css = (ROOT / "tracker/styles/app.css").read_text(encoding="utf-8")
assert re.search(r"\.info \{\n  position: relative;\n  width: 16px;\n  height: 16px;", css)

total = sum(counts.values())
assert abs(total - 16) <= 5, f"총 변경 {total}건 (기대 16 ±5)"
for k, v in counts.items():
    print(f"  {v}  {k}")
print(f"OK: 총 {total}건")
