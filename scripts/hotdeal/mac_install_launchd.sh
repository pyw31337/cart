#!/usr/bin/env bash
# 집 iMac 에 한국 IP 핫딜 수집 LaunchAgent 를 설치한다 (mac-worker 작업으로 실행).
#
#   bash scripts/hotdeal/mac_install_launchd.sh            # 설치 + 즉시 1회
#   bash scripts/hotdeal/mac_install_launchd.sh --remove   # 해제
#
# 하는 일
#   1) ~/Developer/cart-hotdeal 을 최신으로 맞춘다(공개 저장소, 인증 불필요)
#   2) 매시 :08 · :38 에 `scripts/hotdeal/imac_run.py` 한 번 —
#      curl 소스(루리웹·알구몬·어미새) → 브라우저 소스(퀘이사존 30분·번개장터 3시간 조건부)
#      → 비공개 저장소 `hotdeal-data` 브랜치 업로드. 락은 스크립트가 직접 잡는다(fcntl).
#   3) 로그: ~/lets_ingest_logs/hotdeal-kr.log
#
# 왜 :08/:38 인가 — 매시 :25 백업(com.lets.ingest.backup)·:50 뉴스보드 저널리스트와 겹치지 않게.
# 잠들면 실행되지 않는다. 절전 해제(pmset)는 사용자 승인 사항이라 여기서 하지 않는다.
set -euo pipefail
LABEL="com.pyw31337.hotdeal-kr"
PLIST="$HOME/Library/LaunchAgents/$LABEL.plist"
RUNNER="$HOME/Developer/hotdeal-kr/run_kr.sh"
LOG="$HOME/lets_ingest_logs/hotdeal-kr.log"

if [ "${1:-}" = "--remove" ]; then
  launchctl bootout "gui/$(id -u)" "$PLIST" 2>/dev/null || true
  rm -f "$PLIST" "$RUNNER"
  echo "removed $LABEL"
  exit 0
fi

mkdir -p "$HOME/Developer/hotdeal-kr" "$HOME/lets_ingest_logs" "$HOME/Library/LaunchAgents"

cat > "$RUNNER" <<'RUN'
#!/usr/bin/env bash
# com.pyw31337.hotdeal-kr 이 부르는 얇은 껍데기 — 실제 순서·잠금은 imac_run.py 가 맡는다.
set -uo pipefail
export PATH="/opt/homebrew/bin:/usr/local/bin:/usr/bin:/bin"
cd "$HOME/Developer" || exit 1
[ -d cart-hotdeal ] || git clone -q --depth 1 https://github.com/pyw31337/cart.git cart-hotdeal
cd "$HOME/Developer/cart-hotdeal" || exit 1
git fetch -q --depth 1 origin main && git reset -q --hard origin/main
exec nice -n 10 python3 scripts/hotdeal/imac_run.py
RUN
chmod +x "$RUNNER"

cat > "$PLIST" <<PLIST
<?xml version="1.0" encoding="UTF-8"?>
<!DOCTYPE plist PUBLIC "-//Apple//DTD PLIST 1.0//EN" "http://www.apple.com/DTDs/PropertyList-1.0.dtd">
<plist version="1.0">
<dict>
  <key>Label</key><string>$LABEL</string>
  <key>ProgramArguments</key>
  <array><string>/bin/bash</string><string>$RUNNER</string></array>
  <key>StartCalendarInterval</key>
  <array>
    <dict><key>Minute</key><integer>8</integer></dict>
    <dict><key>Minute</key><integer>38</integer></dict>
  </array>
  <key>RunAtLoad</key><true/>
  <key>StandardOutPath</key><string>$LOG</string>
  <key>StandardErrorPath</key><string>$LOG</string>
  <key>ProcessType</key><string>Background</string>
  <key>LowPriorityIO</key><true/>
</dict>
</plist>
PLIST

plutil -lint "$PLIST" >/dev/null
launchctl bootout "gui/$(id -u)" "$PLIST" 2>/dev/null || true
launchctl bootstrap "gui/$(id -u)" "$PLIST"
launchctl kickstart -k "gui/$(id -u)/$LABEL" || true
echo "installed $LABEL — 매시 :08/:38 (imac_run.py), 로그 $LOG"
