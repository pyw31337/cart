# 인기 상품(트렌딩) iMac 수집 경로

## 왜 필요한가

`trending-collect` 워크플로(GitHub 러너)는 에누리의 `price.enuri.com`(카테고리 인기순)과
`mobile.enuri.com/catalog/…`(카탈로그 상세·가격 직접 갱신)에서 HTTP 403 을 받는다.
`m.enuri.com` 마켓 순위는 러너에서도 받아진다.

2026-12-31 한국 IP(서울 KT)에서 같은 User-Agent 로 확인한 결과:

| 주소 | 결과 |
|---|---|
| `mobile.enuri.com/catalog/148364479` | 200 |
| `price.enuri.com/list?category=1644` | 307 → `mobile.enuri.com/search/result?category=1644` → 200, 상품 40개 정상 파싱 |
| `m.enuri.com/m/ajax/main/getBestGoods_v4.jsp?spm_cd=0` | 200 |

즉 요청 형식 문제가 아니라 클라우드 IP 차단으로 보이고, 한국 IP 의 iMac 에서 돌리면 카테고리·상세까지 모을 수 있다.

## 준비 (iMac 에서 한 번)

1. 저장소를 받는다.

   ```bash
   git clone https://github.com/pyw31337/cart.git ~/Developer/cart-trending
   ```

2. 사진 저장용 Pillow 와, push 권한을 확인한다. push 는 이 Mac 에 이미 설정된 git 인증을 그대로 쓴다.

   ```bash
   python3 -m pip install --user pillow
   git -C ~/Developer/cart-trending push --dry-run origin HEAD:main
   ```

3. 한 번 시험 실행한다(파일·git 변경 없음).

   ```bash
   bash ~/Developer/cart-trending/scripts/trending/imac_trending_collect.sh --dry-run
   ```

## 매일 자동 실행 (선택)

```bash
mkdir -p ~/Library/LaunchAgents ~/lets_ingest_logs
sed "s#__HOME__#$HOME#g" ~/Developer/cart-trending/scripts/trending/com.pyw31337.cart-trending.plist.template \
  > ~/Library/LaunchAgents/com.pyw31337.cart-trending.plist
launchctl bootstrap gui/$(id -u) ~/Library/LaunchAgents/com.pyw31337.cart-trending.plist
```

- 매일 11:10(KST)에 실행한다. GitHub 예약 실행(10:30 KST)과 겹치지 않게 뒤로 두었다.
- 로그: `~/lets_ingest_logs/cart-trending.log`
- 해제: `launchctl bootout gui/$(id -u) ~/Library/LaunchAgents/com.pyw31337.cart-trending.plist`
- Mac 이 잠들어 있으면 실행되지 않는다.

## 동작

1. `~/Developer/cart-trending` 을 `origin/main` 으로 맞춘다(이 폴더만 사용).
2. `scripts/collect_trending.py --new-limit 120 --json` 실행.
3. `scripts/hotdeal/totals.py` 로 합계 재생성, `node tests/trending.js`(없으면 `--verify`)로 검증.
4. 워크플로와 같은 파일만 커밋하고 `main` 에 push 한다. 원격이 앞서 있으면 rebase 후 다시 시도한다.
5. 검증에 실패하면 push 하지 않는다.

수집 결과는 `data/trending_collect_status.json` 에 남는다(`ok` · `partial` · `kept_previous`).
모든 원천이 실패하면 직전 정상 데이터는 바뀌지 않는다.

## 다른 가격 원천

- 다나와는 GitHub 러너에서 403 이라 대체 원천이 되지 못한다.
- 네이버 쇼핑 검색 API 는 저장소 시크릿에 `NAVER_CLIENT_ID`/`NAVER_CLIENT_SECRET` 이 없어(2026-12-31 확인) 쓰지 않았다.
