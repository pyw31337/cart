import pathlib

E = pathlib.Path('.')
TARGET = E / 'assets/trending.css'
assert TARGET.exists(), 'target missing'
size = TARGET.stat().st_size

refs = []
for p in E.rglob('*'):
    if not p.is_file() or p == TARGET or '.git' in p.parts:
        continue
    if str(p) == 'tests/trending.js':
        continue
    if str(p) in {'scripts/_ds_transform.py', '.github/workflows/_ds-transform.yml'}:
        continue
    if p.suffix.lower() not in {'.html', '.js', '.css', '.json', '.md', '.py', '.yml', '.yaml', '.txt'}:
        continue
    try:
        if 'trending.css' in p.read_text(errors='ignore'):
            refs.append(str(p))
    except OSError:
        pass
assert not refs, f'still referenced: {refs}'

test = E / 'tests/trending.js'
s = test.read_text()
lines = [
    "const css = fs.readFileSync(path.join(ROOT, 'assets/trending.css'), 'utf8');\n",
    "ok(/\\.tr-group\\s*\\{/.test(css) && /\\.tr-origin\\s*\\{/.test(css), '품목군 스타일');\n",
    "ok(/\\.tr-seg-btn/.test(css) && /\\.tr-jump/.test(css), '보기 전환·바로가기 스타일');\n",
]
for line in lines:
    assert s.count(line) == 1, line
    s = s.replace(line, '')
test.write_text(s)
TARGET.unlink()
print('deleted assets/trending.css', size, 'bytes; removed 3 test lines')
