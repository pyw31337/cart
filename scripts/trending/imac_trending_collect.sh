#!/usr/bin/env bash
# iMac(한국 IP) 에서 에누리 트렌딩을 온전히 수집해 cart 저장소 main 에 올린다.
# GitHub 러너에서는 price.enuri.com · mobile.enuri.com 이 403 이라 카테고리 인기순·카탈로그 상세를 못 받는다.
# 한국 IP 에서는 두 호스트 모두 열린다(2026-12-31 박스 실측).
#
#   bash scripts/trending/imac_trending_collect.sh            # 수집 → 검증 → commit → push
#   bash scripts/trending/imac_trending_collect.sh --dry-run  # 수집 요약만, 파일·git 변경 없음
#
# 작업 폴더는 기본 ~/Developer/cart-trending (없으면 새로 clone). 사용자의 다른 작업 폴더는 건드리지 않는다.
# push 는 워크플로와 같은 파일 목록만 올린다. 원격이 앞서 있으면 rebase 후 다시 push 한다.
set -euo pipefail
export PATH="/opt/homebrew/bin:/usr/local/bin:/usr/bin:/bin:$PATH"
export PYTHONIOENCODING=utf-8

REPO_DIR="${CART_TRENDING_DIR:-$HOME/Developer/cart-trending}"
DRY=""
[ "${1:-}" = "--dry-run" ] && DRY="--dry-run"

if [ ! -d "$REPO_DIR/.git" ]; then
  git clone -q https://github.com/pyw31337/cart.git "$REPO_DIR"
fi
cd "$REPO_DIR"
git checkout -q main
git fetch -q origin main
git reset -q --hard origin/main

python3 -c "import PIL" 2>/dev/null || echo "! Pillow 가 없으면 새 상품 사진(WebP)을 만들지 못합니다: python3 -m pip install --user pillow"

python3 scripts/collect_trending.py --new-limit 120 --json $DRY
[ -n "$DRY" ] && exit 0

python3 scripts/hotdeal/totals.py >/dev/null
if command -v node >/dev/null 2>&1; then
  node tests/trending.js >/tmp/cart-trending-test.log 2>&1 || { echo "! 트렌딩 계약 검증 실패 — push 하지 않습니다"; tail -5 /tmp/cart-trending-test.log; exit 1; }
else
  python3 scripts/collect_trending.py --verify
fi

# 품목군 재생성 때 되살아나는 개인 집계(purchases 등)를 공개 파일에서 제거한다.
node scripts/strip_public_purchase_history.mjs >/dev/null
node scripts/strip_public_purchase_history.mjs --check >/dev/null || { echo "! 공개 산출물 검사 실패 — push 하지 않습니다"; exit 1; }

OUTCOME=$(python3 -c "import json;print(json.load(open('data/trending_collect_status.json')).get('status','unknown'))" 2>/dev/null || echo unknown)
echo "수집 결과: $OUTCOME"

git add data/trending.json data/trending_details.json data/trending_series.json data/groups.json data/totals.json data/trending_collect_status.json assets/trending-media
if git diff --cached --quiet; then echo "변경 없음"; exit 0; fi
git -c user.name="lets-cart-imac" -c user.email="lets-cart-imac@users.noreply.github.com" commit -q -m "chore(data): 에누리 트렌딩 일일 수집 (iMac)"
for i in 1 2 3; do
  if git push -q origin HEAD:main; then echo "push 완료"; exit 0; fi
  echo "push 재시도 $i — 원격 변경분 위로 rebase"
  git pull -q --rebase origin main || { echo "! rebase 충돌 — 수동 확인 필요"; exit 1; }
done
echo "! push 실패"
exit 1
