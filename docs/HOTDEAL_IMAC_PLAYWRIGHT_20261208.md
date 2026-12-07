# iMac Playwright 수집·스케줄 정리 (2026-12-08)

퀘이사존(핫딜)·번개장터(중고 시세)를 **집 iMac 의 한국 IP 에서 Playwright 로 주기 수집**하고,
iMac 의 LaunchAgent 32개 스케줄을 실측해 겹침을 줄인 기록입니다. 다른 에이전트가 이어받을 때
그대로 재현할 수 있게 명령·실측값·되돌리기를 적었습니다.

## 1. 설치(1회)

```bash
# iMac 에서 (mac-worker 작업으로 실행)
bash mac-worker/probe/pw_install.sh
```

- venv: `~/Developer/.hotdeal-venv` (playwright 1.65.3 + chromium headless shell)
- **venv 를 수집 결과 디렉터리(`~/Developer/hotdeal-kr`) 안에 두면 안 된다** — playwright 드라이버
  `node`(140MB)가 `hotdeal-data` 브랜치로 올라가 GitHub 100MB 제한에 걸려 push 가 거부된다(2026-12-08 실측).

## 2. 수집기

| 파일 | 역할 |
|---|---|
| `scripts/hotdeal/browser_harvest.py` | Playwright 수집기. 퀘이사존 목록 1페이지 + 번개장터 검색어 N개 |
| `scripts/hotdeal/imac_run.py` | 한 사이클 실행기 — 저장소 동기화 → curl 소스 → 브라우저 소스 → `hotdeal-data` 업로드 |

```bash
# 수동 1회(브라우저 포함)
cd ~/Developer/cart-hotdeal && python3 scripts/hotdeal/imac_run.py --force-browser
# 퀘이사존만, 결과만 보기
~/Developer/.hotdeal-venv/bin/python scripts/hotdeal/browser_harvest.py --sources quasarzone --print
```

메모리 안전장치(코드에 고정):
- headless, 컨텍스트 1개·페이지 1개, **이미지·미디어·폰트만 차단**
- 전체 예산 `--budget-s`(기본 180초) 초과 시 SIGALRM 종료, `finally` 에서 `browser.close()`
- `fcntl` 잠금 `~/lets_ingest_logs/hotdeal.lock` — curl 수집기·LaunchAgent·사람이 동시에 돌려도 하나만 실행
- 실행 1회당 페이지: 퀘이사존 1 + 번개장터 3(3시간마다, 검색어 순환)

## 3. 실측값 (2026-12-08 07:0x, iMac `bag-yeong-uui-iMac.local`)

| 항목 | 결과 |
|---|---|
| 퀘이사존 `/bbs/qb_saleinfo` | curl 403(Cloudflare 확인) → **Playwright 200, 30행, 1.5~2.9초** |
| 번개장터 `/keywords/<q>` | **검색어당 53건, 3.1~3.5초** (가격·게시시각 포함) |
| Playwright 프로세스 최대 RSS | 38~56MB (`maxrss`) |
| 사이클 전체 | curl 5.8초 + 브라우저 26.5초 + push 3.7초 ≈ 37초 |
| 클라우드 반영 | `run.py --sources quasarzone` → 신규 19딜, 피드 164딜 중 퀘이사존 41 |

**번개장터 함정 두 개**(둘 다 실패 원인이었다):
1. 검색어를 URL 인코딩하지 않으면 0건 — 공백이 있는 검색어(`아이폰 13`)에서 발생.
2. **CSS 를 차단하면 목록이 비어 버린다**(`일시적으로 정보를 가져오지 못했습니다`). 실측:
   mobile+css 53 / mobile-nocss 0 / desktop+css 53 / desktop-nocss 0. → 스타일시트는 허용한다.

## 4. robots 정책(2026-12-08 확인)

- 퀘이사존: 목록(`/bbs/게시판`)·게시물(`/bbs/*/views/`) 허용, 검색(`keyword=`)·정렬(`sort=`)·
  `/ajax/`·`/api/` 금지. 우리는 목록 1페이지/30분만 읽는다 → 허용 범위.
- 번개장터(`m.bunjang.co.kr`): `/login`·`/apps`·`/talk2` 만 금지, 그 외 허용.
- 두 사이트 모두 `browser_harvest.py` 가 실행할 때마다 robots 를 다시 읽고(24시간 캐시) 금지면 열지 않는다.

## 5. 주기 실행

`com.pyw31337.hotdeal-kr` — 매시 **:08·:38**(매시 :25 백업·:50 뉴스보드와 겹치지 않게).

```bash
bash scripts/hotdeal/mac_install_launchd.sh            # 설치·재설치
bash scripts/hotdeal/mac_install_launchd.sh --remove   # 해제
tail -f ~/lets_ingest_logs/hotdeal-kr.log
```

브라우저 수집은 조건부다: 퀘이사존 30분마다, 번개장터 3시간마다(검색어 3개 순환 → 8개 모델이 하루에 한 번 이상 갱신).

## 6. 클라우드 쪽

```bash
python3 scripts/hotdeal/kr_import.py     # hotdeal-data 브랜치 → data/hotdeals/kr/ + data/hotdeals/harvest/
python3 scripts/hotdeal/run.py --sources ruliweb,algumon,eomisae,quasarzone --export
```
- `kr_import.py` 는 `git ls-tree` 에서 `-c core.quotepath=false` 로 한글 파일명을 그대로 받는다
  (기본값은 8진 이스케이프라 `bunjang-*.json` 이 걸러졌다).
- 하베스트는 검색어·소스별 최신 2개만 남긴다.

## 7. iMac LaunchAgent 스케줄 변경(되돌리기 포함)

적용 스크립트: `mac-worker/probe/stagger_launchagents.py` (비공개 저장소 `macmini-workflow-handoff`)

```bash
python3 mac-worker/probe/stagger_launchagents.py --dry-run   # 무엇이 바뀔지
python3 mac-worker/probe/stagger_launchagents.py --apply     # 백업 → 수정 → 재적재
~/lets_ingest_logs/launchagents-backup-<시각>/rollback.sh    # 되돌리기
```

바꾼 것(실행 시각만, 삭제·비활성화 없음):

| label | 이전 | 이후 | 이유 |
|---|---|---|---|
| com.letsart.voice | 2시간마다(같은 위상) | 홀수 시 :23 | node 와 같은 분에 겹치던 것 분리(음성은 115분 실행) |
| com.letsart.node | 2시간마다(같은 위상) | 짝수 시 :22 | 음성 실행이 끝난 뒤 시작 |
| com.lets.imac-parallel-pipelines | 4시간마다(위상 불규칙) | 0·4·8·12·16·20시 :52 | art 주기와 분리 |
| com.pyw31337.hotdeal-kr | 30분마다(위상 불규칙) | 매시 :08·:38 | 매시 :25 백업·:50 저널리스트와 분리 |
| news-image-vault | 03:23 | 03:05 | 새벽 몰림 해소 |
| camp imac-vision-preview | 03:30 | 03:41 | 〃 |
| news-ledger-vault | 04:21 | 04:13 | 〃 |
| newsboard-ai | 04:30 | 04:47 | 〃 |
| moyeora culture-intelligence | 05:35 | 05:21 | 〃 |
| law-official-mirror | 05:45·11:45·17:45 | 05:52·11:52·17:52·23:52 | 〃 |

주의: 이 네 작업은 plist 에 `RunAtLoad` 가 있어 **재적재(bootstrap) 순간 한 번씩 즉시 실행**된다.
07:19 적용 때 art 두 작업과 병렬 파이프라인이 같이 떠 일시적으로 wired 6.9GB·스왑 6.7GB 까지 올랐다
(10분 내 회복). 다음부터는 재적재 사이에 `sleep` 을 넣거나 `RunAtLoad` 를 먼저 끄고 적용한다.
