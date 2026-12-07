#!/usr/bin/env bash
# 집 iMac 에 한국 IP 핫딜 수집 LaunchAgent 를 설치한다 (mac-worker 작업으로 실행).
#
#   bash scripts/hotdeal/mac_install_launchd.sh            # 설치 + 즉시 1회
#   bash scripts/hotdeal/mac_install_launchd.sh --remove   # 해제
#
# 하는 일
#   1) ~/Developer/cart-hotdeal 을 최신으로 맞춘다(공개 저장소, 인증 불필요)
#   2) 30분마다 scripts/hotdeal/kr_collect.py → ~/Developer/hotdeal-kr/*.json
#   3) 결과를 비공개 저장소의 `hotdeal-data` 브랜치로 올린다(작업 트리는 /tmp 별도 클론 — 워커 체크아웃을 건드리지 않는다)
#   4) 로그: ~/lets_ingest_logs/hotdeal-kr.log
#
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
set -uo pipefail
export PATH="/opt/homebrew/bin:/usr/local/bin:/usr/bin:/bin"
cd "$HOME/Developer"
[ -d cart-hotdeal ] || git clone -q --depth 1 https://github.com/pyw31337/cart.git cart-hotdeal
cd "$HOME/Developer/cart-hotdeal"
git fetch -q --depth 1 origin main && git reset -q --hard origin/main
mkdir -p "$HOME/Developer/hotdeal-kr"
nice -n 10 python3 scripts/hotdeal/kr_collect.py --out "$HOME/Developer/hotdeal-kr" || exit 1
cd /tmp && rm -rf mwh-data && git clone -q https://github.com/pyw31337/macmini-workflow-handoff.git mwh-data
cd /tmp/mwh-data
git fetch -q origin hotdeal-data || true
git checkout -q -B hotdeal-data origin/hotdeal-data 2>/dev/null || git checkout -q -B hotdeal-data origin/main
rm -rf mac-worker/hotdeal/latest && mkdir -p mac-worker/hotdeal
cp -r "$HOME/Developer/hotdeal-kr" mac-worker/hotdeal/latest
git add -A mac-worker/hotdeal
git -c user.name="mac-worker" -c user.email="mac-worker@local" commit -q -m "hotdeal(kr): $(date +%Y-%m-%dT%H:%M:%S%z)" || exit 0
git push -q origin hotdeal-data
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
  <key>StartInterval</key><integer>1800</integer>
  <key>RunAtLoad</key><true/>
  <key>StandardOutPath</key><string>$LOG</string>
  <key>StandardErrorPath</key><string>$LOG</string>
</dict>
</plist>
PLIST

launchctl bootout "gui/$(id -u)" "$PLIST" 2>/dev/null || true
launchctl bootstrap "gui/$(id -u)" "$PLIST"
launchctl kickstart -k "gui/$(id -u)/$LABEL" || true
echo "installed $LABEL — 30분 주기, 로그 $LOG"
