#!/usr/bin/env bash
# 렛츠카트 핫딜 수집 한 바퀴 — 클라우드 예약작업/수동 실행용.
#
#   1) iMac 이 올린 한국 IP 수집분 가져오기 (없으면 건너뜀)
#   2) 클라우드 소스(클리앙·딜바다·아카라이브) + 퀘이사존 하베스트 수집
#   3) 가격 기준선·중고 시세 붙여 정적 JSON 내보내기
#   4) 목표가·키워드 알림 판정(alert_event 기록)
#   5) 멈춤 감시(2회 연속 실패·2시간 무성공)
#   6) 공개 저장소에 커밋·푸시 (GitHub Pages 가 정본)
#
# 쓰지 않는 것: D1 쓰기(반영은 별도), Cloudflare Pages 배포(허브는 공개 JSON 을 직접 읽는다).
set -euo pipefail
cd "$(dirname "$0")/../.."
export PATH="/workspace/.local/node/bin:$PATH"
STAMP="$(date -u +'%Y-%m-%d %H:%M UTC')"

python3 scripts/hotdeal/kr_import.py --repo /workspace/repos/macmini-workflow-handoff || true
python3 scripts/prices/merge_offers.py || true
python3 scripts/hotdeal/run.py --sources clien,dealbada,arca --limit 30 --export
# 한국 IP 수집분이 3시간 안에 들어왔을 때만 합친다(아이맥이 꺼져 있으면 마지막 수집분을 그대로 둔다).
if python3 - <<'PY'
import json, sys, datetime
sys.path.insert(0, 'scripts')
from hotdeal import common as C
ok = False
for src in ('ppomppu', 'ruliweb', 'eomisae'):
    d = C.read_json(f'data/hotdeals/kr/{src}.json', None)
    if not d or not d.get('collectedAt'):
        continue
    try:
        t = datetime.datetime.fromisoformat(d['collectedAt'])
        ok = ok or (C.now_kst() - t) < datetime.timedelta(hours=3)
    except Exception:
        pass
sys.exit(0 if ok else 1)
PY
then
  python3 scripts/hotdeal/run.py --sources ppomppu,ppomppu2,ruliweb,eomisae --limit 40 --export
fi
python3 scripts/hotdeal/run.py --sources quasarzone --export || true
python3 scripts/hotdeal/enrich.py --pending 20 --budget 70 || true
# 매칭된 딜의 에누리 상품 페이지에서 후기 본문·스펙 표를 직접 받아 캐시(24시간 재사용)에 채운다.
# robots Crawl-delay 1 → 요청 간 1.2초 · 회당 20건 · 50초 예산(수집 한 바퀴 180초 안).
python3 scripts/hotdeal/enuri_detail.py --max-fetch 15 --budget 35 || true
python3 - <<'PY'
import sys; sys.path.insert(0, 'scripts')
from hotdeal import run as R, common as C, enrich
st = R.load_state()
latest = R.export(st)
idx = enrich.used_index()
for d in latest['deals']:
    d['baseline'] = enrich.baseline_label(d)
    u = enrich.attach_used(d, idx)
    if u: d['used'] = u
C.write_json('data/hotdeals/latest.json', latest)
C.write_json('data/hotdeals/feed/%s.json' % C.kst_today(),
             {'date': C.kst_today(), 'generatedAt': latest['generatedAt'], 'deals': latest['deals']})
C.write_json('data/hotdeals/state.json', st)
try:
    from hotdeal import detail as DT
    C.write_json('data/hotdeals/detail.json', DT.build(latest['deals']))
except Exception as e:
    print('detail.json skipped:', e)
print('exported', len(latest['deals']), 'deals, coverage', latest['stats']['coverage'])
PY
# 상세 화면용 사진·보강 — 새 딜의 사진을 우리 저장소로 복사하고 큰 사본을 만들며,
# 그 결과로 상세 JSON(큰 사진·스펙·후기·추이)을 다시 만든다.
python3 scripts/hotdeal/images.py --audit-media --write || true
python3 scripts/hotdeal/images.py --cache-media 240 --write || true
python3 scripts/hotdeal/detail.py --build || true
# 홈 규모 수치(data/totals.json)도 같은 수집분으로 맞춘다 — 안 맞추면 홈 '오늘 핫딜'
# 건수가 핫딜 페이지와 어긋난다(2026-12-13 실측: 홈 142 vs 페이지 136, totals는 12-12자).
python3 scripts/hotdeal/totals.py > /dev/null || true
node scripts/hotdeal/d1_sync.mjs --write || true
node scripts/hotdeal/alerts.mjs --write || true
python3 scripts/hotdeal/watchdog.py --write || true

git add data/hotdeals assets/hotdeal-media data/totals.json data/offers
if git diff --cached --quiet; then
  echo "변경 없음"
  exit 0
fi
git -c user.name="letscart-bot" -c user.email="letscart-bot@users.noreply.github.com" \
  commit -q -m "chore(hotdeal): 피드 갱신 ${STAMP}"
for attempt in 1 2 3; do
  git pull --rebase -q --autostash origin main && git push -q origin HEAD:main && break
  sleep $((attempt * 5))
  [ "$attempt" = 3 ] && exit 1
done
echo "pushed"
