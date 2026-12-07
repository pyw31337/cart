#!/usr/bin/env bash
# 렛츠카트 핫딜 수집 한 바퀴 — 클라우드 예약작업/수동 실행용.
#
#   1) iMac 이 올린 한국 IP 수집분 가져오기 (없으면 건너뜀)
#   2) 클라우드 소스(뽐뿌 RSS·클리앙·딜바다) + 퀘이사존 하베스트 수집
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
python3 scripts/hotdeal/run.py --sources ppomppu,ppomppu2,clien,dealbada --limit 30 --export
python3 scripts/hotdeal/run.py --sources quasarzone --export || true
python3 scripts/hotdeal/enrich.py --pending 20 || true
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
print('exported', len(latest['deals']), 'deals, coverage', latest['stats']['coverage'])
PY
node scripts/hotdeal/d1_sync.mjs --write || true
node scripts/hotdeal/alerts.mjs --write || true
python3 scripts/hotdeal/watchdog.py --write || true

git add data/hotdeals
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
