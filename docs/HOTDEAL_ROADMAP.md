# HOTDEAL_ROADMAP — 렛츠카트 핫딜·중고시세·가격알림

> 정본 문서입니다(2026-12-08 커밋). 다른 에이전트가 구조를 이어받을 수 있게 수집 범위·알고리즘·파일·비용·한계를 모두 적었습니다.
> 근거 실측 원자료: `reports/letscart-hotdeal-plan-2026-12-08.md`.

## 원칙 (기존 렛츠카트 원칙 그대로)
1. **수집은 쓰기 0행**, 원격 D1 반영은 **차이만**, 시계열·피드는 **정적 JSON**.
2. **없는 값을 지어내지 않는다** — 매칭·시세 표본이 부족하면 "찾지 못함/표본 부족"으로 표기.
3. **robots·저작권 준수** — 아래 허용 범위 밖은 코드에서도 열지 않는다. 제목·가격·원문 링크·2줄 요약만.
4. **멈춤은 바로 알린다** — 소스별 마지막 성공 시각 기준 2회 연속 실패 또는 3시간 무성공이면 알림.

## 지금 도는 구조 (2026-12-08 기준)

| 단계 | 실행 위치 | 무엇 |
|---|---|---|
| 클라우드 수집 | 이 워크스페이스(미국 IP) | 뽐뿌 RSS(핫딜 15 · 휴대폰 15) · 클리앙 알뜰구매 · 딜바다 |
| 한국 IP 수집 | 집 iMac (`mac-worker` → `hotdeal-data` 브랜치) | 루리웹 핫딜/예판 · 알구몬 · 어미새 |
| 브라우저 하베스트 | 브라우저 세션(한국 exit) | 퀘이사존 핫딜 · 번개장터 중고 검색 |
| 처리 | 클라우드 | 정규화 → 중복 병합 → 55품목군 분류 → 에누리 매칭 → 중고 시세 → 정적 JSON (2026-12-08 06:40 기준 151딜 · 출처 겹침 12 · 분류 97.4%) |
| 서빙 | GitHub Pages(정본) · Cloudflare Pages(허브) | `/hotdeal/` 피드, 카탈로그 섹션, 허브 7번째 탭 |
| 찜·알림 | D1 `letscart` | `hotdeal_like` · `hotdeal_alarm` + `alert_event` |

## 수집 허용 범위 (2026-12-08 실측)

| 소스 | URL | 위치 | 주기 | 허용/제약 | 실측 |
|---|---|---|---|---|---|
| 뽐뿌 RSS | `rss.php?id=ppomppu`·`ppomppu2` | 클라우드 | 10~30분 | RSS 만. HTML `/zboard/` 는 403 | 200, 15건 |
| 클리앙 | `/service/board/jirum` | 클라우드 | 30분 | 1페이지, **쿼리 금지**(`Disallow: /*?`) | 200, 12건 |
| 딜바다 | `board.php?bo_table=deal_domestic` | 클라우드 | 30분 | 1~2페이지 | 200, 14건 |
| 루리웹 | `/market/board/1020` | iMac | 30분 | `/search`·`*cate=`·`*view=` 금지 | 200(한국 IP) |
| 알구몬 | `/` | iMac | 30분 | `/api`·`/session`·`/l/d/` 금지 | 200, JSON-LD 20건 |
| 어미새 | `/` | iMac | 60분·5초 간격 | 검색·카테고리 파라미터 금지, `Crawl-delay: 5` | 200 |
| 퀘이사존 | `/bbs/qb_saleinfo` | 브라우저 | 하베스트 시 | 서버 HTML 은 Cloudflare 확인(403) | 브라우저 200, 33행 |
| 중고나라 | `web.joongna.com/search/<q>` | 클라우드 | 4시간 | RSC 페이로드 파싱 | 200, 50건 |
| 헬로마켓 | `/search?q=` | 클라우드 | 4시간 | `__NEXT_DATA__` | 200, 30건 |
| 번개장터 | `m.bunjang.co.kr/keywords/<q>` | 브라우저 | 하베스트 시 | SPA, 내부 API `policyKey` 필요 | 브라우저 렌더 |
| 에누리(매칭) | `price.enuri.com/search?keyword=` | 클라우드 | 신규 딜당 1회 | JSON-LD ItemList | 200, 25~40건 |
| 에누리(상품 상세) | `price.enuri.com/catalog/<sku>` | 클라우드 | 회당 15건·24시간 캐시 | 서버 렌더 RSC 페이로드의 `specs`(스펙 표)·`reviewList`(후기 10건). `/api/*` 는 `Disallow` → 열지 않음. `Crawl-delay: 1` → 1.2초 간격 | 200, 스펙 3~14행·후기 0~10건 |

**금지(코드 상수)**: 에펨코리아·쿨엔조이(robots `Disallow: /`), 다나와(차단), 당근 검색 경로(`/kr/buy-sell/s/`).

## 알고리즘

- **정규화** `scripts/hotdeal/normalize.py`: `[마켓]` 별칭 50여 개 → 코드, 가격(딜가/정가/배송), 수량 토큰, 브랜드 문맥의 변형 토큰, 상품 URL 정규화(제휴 파라미터 제거), 딜 서명.
- **중복** `dedupe.py`: ①서명 일치 ②토큰 Jaccard ≥0.62 + 가격 ≤max(300원,5%) ③가드(수량 집합·변형 토큰이 다르면 분리). 대표는 최저가→최초 게시→출처 신뢰도 순, 출처는 배지로 모두 표시.
- **분류** `classify.py`: 기존 `scripts/lib/item_groups.py` 55품목군 그대로 + 핫딜 전용 보조 2개(상품권·쿠폰, 게임 S/W) + 게시판 분류 증거 + 핫딜 힌트 사전. 목표 커버리지 ≥97% (실측 98.5%).
- **보강** `enrich.py`: 에누리 검색을 긴 제목→짧은 제목 순으로 재질의, 토큰 유사도 ≥0.4·가격 ±40% 일 때만 매칭. 가격 기준선은 **실제 관측 기간**(관측 N일/30일/90일)만 말한다. `--pending N` 은 "아직 매칭을 시도하지 않은 딜 N건"이고, 매칭 결과는 `state.json` 에도 남겨 같은 딜이 다음 날 다시 올라와도 재검색하지 않는다.
- **상품 상세(후기·스펙)** `enuri_detail.py`: 매칭 성공한 sku 의 에누리 상품 페이지에서 **스펙 표·후기 본문**을 받아 `data/hotdeals/enuri_products.json` 에 캐시. 24시간 재사용·실패는 6시간 뒤 재시도, 회당 `--max-fetch 15`·`--budget 35초`, robots `Crawl-delay: 1` → 요청 간 1.2초. `detail.py` 는 이 캐시만 읽어(네트워크 없음) `detail.json` 의 `reviews`·`specs` 를 채운다.
- **중고** `used.py`: 모델키+용량/변형 분리, 부품·액자·업자·매입 제외 사전, 1.5×IQR 트림 중앙값, **n<8 은 '표본 부족'**, 플랫폼별 값과 통합값을 따로.

## 파일

```
scripts/hotdeal/
  common.py normalize.py dedupe.py classify.py enrich.py enuri_detail.py used.py run.py
  kr_collect.py kr_import.py harvest_from_tsv.py watchdog.py collect_cycle.sh
  alerts.mjs watchdog_record.mjs browser_harvest.js
  sources/{ppomppu_rss,clien_board,dealbada,ruliweb,algumon,eomisae,quasarzone,joongna,hellomarket,bunjang_used}.py
data/hotdeals/
  latest.json feed/YYYY-MM-DD.json state.json sources.json used/ kr/ harvest/
  enuri_cache.json          # 에누리 검색 결과(키워드→후보)
  enuri_products.json       # 에누리 상품 페이지 수집분(sku→스펙 표·후기) — 24시간 캐시
functions/api/private/hotdeal.js   # 찜·알림 (Access 필수)
docs/hotdeal-schema.sql            # D1 추가 표
assets/hotdeal.css assets/hotdeal.js  hotdeal/index.html
```

## 주기 실행

| 이름 | 주기 | 명령 |
|---|---|---|
| 핫딜 수집 사이클 | 30분 | `bash scripts/hotdeal/collect_cycle.sh` (한국 IP 가져오기 → 수집 → 내보내기 → 매칭 → 에누리 상세 수집 → 알림 판정 → 감시 → 커밋) |
| 중고 시세 | 4시간 | `python3 scripts/hotdeal/used.py` 상당(`used.run`) — 별도 예약작업 |
| iMac 한국 IP 수집 | 20~30분 | iMac launchd → `kr_collect.py` → `hotdeal-data` 브랜치 |
| 퀘이사존·번개장터 하베스트 | 하루 수 회 | 브라우저 세션에서 `browser_harvest.js` 실행 |

GitHub Actions 10분 워크플로는 **초안만** 둔다(`docs/hotdeal-collect.yml.draft`). Pickle GitHub App 에 `workflows` 권한이 없어 푸시가 거부된다(2026-12-08 실측). 사용자가 저장소에 직접 넣으면 동작한다.

## 비용·한도
- D1: 하루 수백 행 수준(월 5만 행 이내) — Workers Paid 5,000만 행/월의 0.1% 미만.
- R2: 쓰지 않는다(이미지는 원문 URL 직링크).
- iMac: 20~30분 주기, 회 20~40초, `nice -n 10`. **잠들면 멈춘다** — 절전 해제(`pmset`)는 사용자 승인 항목.

## 지금의 한계 (정직하게)
1. **에누리 매칭률 20~35%** — 무명 식품·묶음 상품은 에누리 색인에 없다. 실패는 실패로 남기고 값을 만들지 않는다.
2. **교차 출처 중복 12건**(151딜) — 알구몬이 뽐뿌·클리앙·퀘이사존 글을 집계해 오면서 겹침이 생겼다. 앞으로 15~30%까지 늘어날 것으로 본다.
3. **퀘이사존·번개장터는 아직 하베스트 파일 경유** — 2026-12-08 iMac 에 Playwright 를 설치해
   주기 수집이 실제로 돌기 시작했다(`scripts/hotdeal/browser_harvest.py`, `imac_run.py`). 다만 클라우드는
   여전히 하베스트 JSON 을 읽으므로, iMac 이 꺼지면 마지막 하베스트가 그대로 남는다(신선도는 watchdog 몫).
4. **퀘이사존 robots.txt 확인 완료(2026-12-08)** — 브라우저로 읽어낸 결과 목록(`/bbs/qb_saleinfo`)과
   게시물(`/bbs/*/views/`)은 허용, 검색(`keyword=`)·정렬(`sort=`)·ajax·api 는 금지다. 우리 수집기는
   목록 1페이지만 30분 주기로 읽으므로 허용 범위 안이다(`robots_allowed()` 가 매 실행 재확인).
   번개장터(`m.bunjang.co.kr`)는 `Disallow: /login, /apps, /talk2` 외 전체 허용이다.
5. **가격 기준선 90일 배지** — 관측이 쌓여야 켜진다(지금은 '관측 1일').

## 검증 명령
```bash
cd repos/cart
python3 scripts/hotdeal/run.py --sources ppomppu,clien,dealbada --dry-run --stats
python3 scripts/hotdeal/kr_import.py && python3 scripts/hotdeal/run.py --sources ruliweb,algumon,eomisae --export
python3 - <<'PY'
import sys; sys.path.insert(0,'scripts')
from hotdeal import enrich, enuri_detail
print(enuri_detail.collect(max_fetch=3, budget=10))   # 매칭 딜 3건만 실제 수집
PY
python3 - <<'PY'
import sys; sys.path.insert(0,'scripts')
from hotdeal import used
print(used.run(models=used.MODELS[:2], export=False)['index'])
PY
python3 scripts/hotdeal/detail.py --build
node scripts/hotdeal/alerts.mjs
npm test
```
