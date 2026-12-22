# 렛츠카트 (LetsCart) Ver 5.0 — 한 사이트

자주 사는 생필품을 100g·1개 단가로 비교하고, 에누리 인기 품목·오늘의 핫딜·중고 시세를 한 곳에서 봅니다.
내 주문·목표가·구매 주기·지출은 **렛츠 통합 로그인(lets-account)** 뒤에서만 보입니다.

## 2026-12-20 전면 리뉴얼 — 반복구매 평균가 알림 · 동종 타사 비교 · 쇼핑 지출

`index.html` 만 덮어썼던 PR #40·#41 이후 백지 수준으로 다시 세웠습니다. LDS v5.9.0·5메뉴 탭바·PWA·OG·`#topGrid` 를 되살리고, 데이터를 실제 원장과 연결했습니다.

| 요구 | 데이터·구현 |
|---|---|
| 2회 이상 구매 생필품 전수 | `scripts/export_rebuy_catalog.mjs` — D1 `rebuy_alerts`⋈`products`⋈`danawa_specs`⋈`purchase_line` 를 읽어(쓰기 0) `functions/_lib/rebuy-filter.js` 판정으로 생필품 252종을 `data/catalog.json` 에 편입(비생필품 24종 제외). `rebuy.unitAvg·unitKind·unitLabel·unitsPerBuy` 는 구매 라인의 `unit_json` 실측 |
| 평균가 이하 알림 | `rebuy.avg`(내 구매 평균) > 지금 최저가 → `belowAvg`(29종). 홈 `#alerts`, 상세 시트, `/api/private/rebuy`·`summary` |
| 동종 타사 비교·절약액 | `scripts/build_rebuy_intel.py` — 같은 품목군(`data/groups.json`)·같은 단위의 에누리 인기 상품(1,665개)을 매칭해 `catalog.rivals`(200종에 5개씩)·`data/renewal.json` 생성. 타사 시계열 평균가(`trending_series.json`) 대비 낮아지면 `belowAvg`(81건) → `data/renewal_alerts.json`·홈 `#rivalAlerts`·`scripts/eval_alerts.mjs`(kind `rival`, 10일 쿨다운) |
| 갈아타기 절약액 | `(내 평균 단위가격 − 타사 단위가격) × 한 번 사는 양(중앙값)` = 1회 절약, 구매 주기(2~400일)로 월·연 환산 → `rivalBest.perBuy/monthly/yearly` |
| 후기·스펙·추이 | 상세 시트 「동종 비교」 탭 + 리뷰 탭이 `trending_details.json` 실후기·스펙, `trending_series.json` 가격 추이를 직접 읽음 |
| 전체 쇼핑 지출 | `functions/api/private/spend.js` (`/tracker/api/me/spend`) — `orders`·`order_items`·`ledger_shopping`·`purchase_line` 로 월별(18개월)·마켓별·카테고리별 지출, 반복구매 비중, 누적 절약액·현재 절약 잔여액. 홈 비로그인은 **데모(예시)** 만 표시 |

데이터 갱신 순서(읽기 전용, D1 쓰기 0): `node scripts/export_rebuy_catalog.mjs` → `python3 scripts/collect_trending.py --groups-only` → `python3 scripts/build_rebuy_intel.py` → `python3 scripts/hotdeal/totals.py`. 검증은 `node tests/renewal.js` · `npm test`.


## 정본은 한 곳이다 (2026-12-11 통합)

| 역할 | 주소 | 내용 | 보호 |
|---|---|---|---|
| **화면(정본)** | https://pyw31337.github.io/cart/ | 홈 · 카탈로그 · 핫딜 · 중고시세 · 내 것 — **5개 메뉴, 5개 화면** | 공개(개인 화면은 로그인 뒤) |
| 데이터·수집·API | https://letscart.pages.dev | D1·R2·수집기·Functions. 화면 주소는 전부 정본으로 302 | Cloudflare Access + 자체 토큰 |

* 2026-11-30 의 "개인 허브"(`/`)와 "공개 카탈로그"(`pyw31337.github.io/cart/`)가 **하나로 합쳐졌습니다.**
  허브의 7탭은 5메뉴의 `내 것`(요약·목표가·재구매·주문·원장)으로 옮겼습니다.
* 옛 주소는 정본으로 302/리다이렉트됩니다 — `/hub*`·`/my*` → `/me/`, `/catalog` → `/catalog/`, `/hotdeal/*` → 같은 경로.
* 개인 데이터의 신원 확인이 **Cloudflare Access → lets-account** 로 바뀌었습니다. 정본이 정적 GitHub Pages 라
  Access 로그인 화면을 띄울 수 없기 때문입니다. 화면은 `LetsAuth` 토큰을 Bearer 로 보내고, 서버는
  `functions/_lib/auth.js` 가 `lets-account.pages.dev/auth/me` 로 검증한 뒤 **허용 계정(3개)** 만 통과시킵니다.
  엣지의 Access 앱은 그대로 두었습니다(이중 잠금). `/api/private/*` 는 여전히 Access JWT 를 받습니다.

## 구조

```
index.html            홈 — 핵심 수치 · 내 것 한 줄 · 오늘의 핫딜 4 · 잘 팔리는 품목 8
catalog/index.html    카탈로그 — 1차 대분류 7개 → 2차 소분류(한 줄 가로 스크롤) · 검색 · 정렬 · 상품 드로어
hotdeal/index.html    핫딜 — 피드·정렬·출처/품목군 필터(각 한 줄) · 상세(가격 추이·중고 시세)
used/index.html       중고시세 — 모델 8종 중앙값 · 날짜별 추이 · 플랫폼별 표본
me/index.html         내 것 — 요약 / 목표가 / 재구매 / 주문 / 원장 (하위 탭 5개)
assets/cart.css       공통 셸(앱바·탭바·구분선 목록·계층 칩·타일·드로어) — lc.css 토큰 위에 얹는다
assets/cart.js        공통 부품 — lets-account 호출(C.me) · 스파크라인 · 드로어 · 1차 대분류 표
assets/home.js        홈 렌더
assets/catalog-page.js 카탈로그 렌더(계층 칩·필터·정렬·더 보기)
assets/used-page.js   중고시세 렌더
assets/me-page.js     내 것 렌더(로그인 게이트·5개 하위 탭)
assets/lc.css|js      디자인 토큰·컴포넌트(칩·버튼·드롭다운·툴팁) — 다크는 html[data-lets-theme="dark"]
assets/hotdeal.*      핫딜 모듈(공개 /hotdeal/ 화면)
assets/brand.js       플랫폼 심볼 배지(공용 풀 → 로컬 logos/ 폴백)
data/groups.json      품목군 56개 · 상품 1,497개(에누리 인기 + 카탈로그 + 내 구매) — 카탈로그·홈의 원천
data/hotdeals/        핫딜 피드·중고 시세 정적 JSON (latest·feed·used·state·sources)
data/totals.json      홈 수치
hub/ my/              옛 개인 화면 — index.html 은 내 것 으로 리다이렉트하는 안내 한 장
local/                로컬 모드(브라우저 저장) · tracker/ 기존 가격 트래커 — 두 도구는 그대로
functions/            Cloudflare Pages Functions
  _middleware.js      화면 경로 → 정본 302 · /api/private Access 검증 · /tracker/api/me 통과
  index.js            `/` → 정본 302
  _lib/auth.js        requireUser(Access JWT 또는 lets-account Bearer) + CORS
  tracker/api/me/[[path]].js  개인 조회 게이트 — summary·watch·rebuy·orders·ledger (GET, no-store, CORS)
  api/private/*.js    D1 조회(위 5개는 requireUser, 나머지는 requireAccess 유지)
  api/link/v2/*.js    라임리 단일 계약 — state·changes·snapshot
  media/[[path]].js   R2 letscart-media 서빙 (공개, 추측 불가한 해시 키)
  thumbs/[[path]].js  R2 사진 서빙 — PUT 은 Access JWT 또는 X-Thumb-Key
tests/                `npm test` — tests/hub.js 가 통합 라우팅·CORS·게이트를 실제로 실행한다
```

## 화면 규칙 (LDS · 2026-12-11)

| 규칙 | 적용 |
|---|---|
| §21 상시 문구 없음 | 기준일·출처·사용법은 `lds-info` ⓘ 툴팁(`lets/css/lds-info.css` + `js/lds-info.js`, fixed·z-9999·flip-up)만 |
| §22 덩어리·핵심 먼저 | 목록은 `구분선 + 14px 여백` 덩어리, 제목 2줄·가격 우측. 설명은 `details` 로 접음(핫딜 "어떻게 모으나") |
| §23 필터 계층 | 대분류 7 → 소분류(한 줄 스크롤) · 핫딜 품목군 34개·출처 8개도 각 한 줄 |
| §23 화면 분리 | 한 페이지에 목적이 다른 섹션을 쌓지 않는다 — 메뉴 5개 = 화면 5개, 모바일 하단 탭바 5개 |
| 다크 | SDK 이름공간 `html[data-lets-theme="dark"]` 만 읽는다(`data-theme` 사용 금지) |
| 플로팅 버튼 | 만들지 않는다(2026-12-11 SDK 기준) |

## 영수증(사진 OCR) — 모듈만 보존

`functions/api/private/receipts.js` 와 `hub/receipt.js`(오프라인 OCR 파이프라인)는 그대로 남아 있지만,
통합 내 것 화면에는 **넣지 않았습니다**(메뉴 5개·하위 탭 5개 유지). 영수증을 다시 화면에 붙이려면
`me/index.html` 에 패널을 두고 게이트웨이에 `receipts` 를 추가하면 됩니다.

## 핫딜·중고시세 (2026-12-08)

뽐뿌·루리웹·클리앙·퀘이사존·딜바다·알구몬을 모아 같은 딜은 하나로 묶고 출처를 배지로 답니다.
가격은 에누리 최저가와, 중고는 중고나라·헬로마켓·번개장터의 플랫폼별 중앙값(표본 n·IQR 트림)과 비교합니다.

| 요소 | 내용 |
|---|---|
| 화면 | 공개 `/hotdeal/` · 카탈로그 상단 섹션 · 개인 허브 7번째 탭(찜·알림) |
| 수집 | 클라우드(뽐뿌 RSS·클리앙·딜바다) + 집 iMac 한국 IP(루리웹·알구몬·어미새) + 브라우저 하베스트(퀘이사존·번개장터) |
| 처리 | 정규화 → 3단 중복 병합(서명·Jaccard·수량/변형 가드) → 기존 55품목군 분류(실측 98.5%) → 에누리 매칭 → 중고 시세 |
| 저장 | `data/hotdeals/*.json` 정적 JSON(피드 정본) · D1 `deal`·`used_price`·`hotdeal_like`·`hotdeal_alarm`(`docs/hotdeal-schema.sql`) |
| 알림 | `scripts/hotdeal/alerts.mjs`(목표가 24h·키워드 30분 묶음) → `alert_event` → 기존 푸시·메일 스크립트 |
| 실행 | `bash scripts/hotdeal/collect_cycle.sh` (수집→내보내기→알림→감시→커밋), 한국 IP 는 iMac `kr_collect.py` |

구조·한계·허용 범위는 `docs/HOTDEAL_ROADMAP.md` 가 정본입니다.

## 라임리 연동 피드 (`data/limery.json` · `letscart.limery.v1`)

라임리(가족 플랫폼)는 렛츠카트를 구매 기록의 정본으로 삼고, 이 피드만 읽어 상품 사진·스펙·가격 추이·판매처를 보여 줍니다.
`scripts/build_limery_feed.mjs` 가 `data/catalog.json`·`data.json`(트래커)을 합쳐 만들고, `.github/workflows/limery-feed.yml` 이 카탈로그가 바뀔 때와 매일 09:40 KST 에 다시 만듭니다.

| 필드 | 뜻 |
|---|---|
| `ids` | 카탈로그 ID + 트래커 ID(예: `농심-신라면`, `shin-ramyun`) — 두 체계를 한 상품으로 잇는다 |
| `img`, `img_source` | 다나와 사진(`danawa`) → 없으면 공유 썸네일(`thumbs`) |
| `platforms`, `main_platform` | 판매처 코드·이름·상품 링크·지금 가격 (`markets[].logo` 에 마켓 로고) |
| `purchases`, `price_history` | 내가 산 날짜·가격 / 다나와·트래커 가격 관측 |
| `spec_table`, `rating`, `reviews`, `price_url` | 제품 스펙·평점·가격 비교 링크 |
| `rebuy` | 재구매 주기·다음 날짜·목표가·최저/최고/평균가·단위 |

주소·결제수단·주문번호 같은 개인 주문 상세는 넣지 않습니다.
남은 과제: 사진이 없는 상품(약 1/3)은 맥의 `letscart/src` 수집기가 다나와 사진을 채워야 합니다.

## 분석 엔진 (렛츠바이 v0.18.3 이식)

`assets/engine/core.js`(메일 파싱·재구매 주기), `insights.js`(17개 카테고리 사전·단위가격·슈링크플레이션·월별 지출),
`action.js`(할인 주기 `nextDip` 예측 + 4단 행동 판정) 세 모듈로 나눴습니다. 기존 `LetsBuy`/`LetsBuyInsights`
이름도 함께 노출해 확장·백업(`letsbuy.v1`)과 호환됩니다.

| 판정 | 뜻 |
|---|---|
| 지금 사세요 | 지금 값이 내 지난 구매가·최근 평균보다 확실히 낮음 |
| 곧 떨어져요 D-n | 가격 기록에 반복되는 할인 주기가 있어 n일 뒤 내려갈 것으로 보임 |
| 기다리세요 | 지금 값이 최근 평균보다 높음 |
| 살 때 됐어요 | 구매 주기가 도래했고 값은 평소 수준 |

## 폴센트형 추적·알림 (Phase 2 · 2026-11-30)

`/my` 에 **추적** 탭을 추가했습니다. 39종(트래커 이관) + 화면에서 직접 추가한 상품을 같은 목록에서 관리합니다.

| 요소 | 내용 |
|---|---|
| 화면 | `/my#watch` — 추적 카드(사진·현재가·목표가·스파크·주기 D-day), 필터(목표가 이하/품절/주기 도래/일시정지) |
| 추가 | `+ 추가` → **URL 붙여넣기** 또는 **내 상품 검색** → 목표가 확인 → 저장 (모바일 3탭) |
| 수정 | 카드의 `목표가`·`일시정지`·`삭제`. 삭제는 `status='deleted'` 소프트 삭제(관측·알림 이력 보존) |
| 그래프 | 상세 시트에서 30/90/365일. 일별 관측(실선) + 다나와 주간(점선) + 실제 구매 마커(세로선·점) + 목표가 선 |
| 알림 | `alert_event`(판정 스크립트) → 피클 다이제스트·웹 푸시·메일. 목표가 진입·재입고 전이·급등락·주기 도래 |

### API (`/api/private/*`, Cloudflare Access 필수)

| 경로 | 하는 일 |
|---|---|
| `GET /api/private/watch` | 추적 카드 전체(현재가·목표가·스파크·주기·오늘 종류) + 최근 알림 |
| `POST /api/private/watch` | `{url}` 또는 `{offerId}` + `{targetKrw, restockOnly, notify}`. URL 이 D1 에 없으면 서버가 한 번 읽어 보고(`probe`), 막히면 `409 needs_product` 로 화면이 이름을 묻는다 |
| `PATCH /api/private/watch` | 목표가·재입고 전용·알림 채널·상태(active/paused) |
| `DELETE /api/private/watch?watchId=` | 소프트 삭제 |
| `GET /api/private/prices?watchId=&days=` | 관측·다나와 주간·구매 마커·통계 |
| `GET /api/private/search?q=` · `?url=` | 추가 후보(내 구매 횟수·최저 구매가 제안) / URL 해석(쓰지 않음) |
| `GET /api/private/alerts` | 알림 이력(오늘·종류별·미발송) |
| `GET·POST·DELETE /api/private/push` | 웹 푸시 구독(공개키는 `app_setting.vapid_public_key` 또는 `VAPID_PUBLIC_KEY`) |

### 판정 규칙 (`functions/_lib/watch-core.mjs` — API·스크립트·테스트가 같은 코드)

- **목표가**: 현재가 ≤ 목표가이면서 판매중일 때, **직전 관측이 목표가 위였거나 2% 이상 추가 하락**했을 때만. 목표가 아래에 머무는 동안 매일 알리지 않는다.
- **재입고**: 직전 품절(0) → 이번 판매중(1) 전이만. 재입고 전용(`restock_only`)이면 가격 알림은 끈다.
- **급등락**: 같은 판매처의 트래커 일별 관측 3회 이상일 때 직전 7회 중앙값 대비 ±20%. 구매 기록은 묶음·용량이 섞여 있어 쓰지 않는다.
- **주기**: `rebuy_cycle.next_expected` 가 지났고 근거가 신선(마지막 구매 400일 이내·45일 이내 도래·중앙값 2~400일)할 때만. 오래된 주기(예: 2022년 분유)는 알리지 않는다.
- **중복**: `dedupe_key = watch|kind|가격구간(500원)|YYYY-MM-DD`, 주기는 예상일 기준. 쿨다운은 가격·급등락 24시간, 재입고·주기 7일.

### 실행

```bash
cd repos/cart
node scripts/eval_alerts.mjs                  # 드라이런(판정만)
node scripts/eval_alerts.mjs --sync --write   # 트래커 data.json 반영 + alert_event 기록 + 다이제스트
node scripts/check_watch_parity.mjs           # 39종 data.json ↔ D1 watch 대조(MATCH/DIFF)
node scripts/send_alerts.mjs                  # 미발송 알림 드라이런
node scripts/send_alerts.mjs --send --push-only   # 웹 푸시(목표가·재입고·동종 타사)
```

- 웹 푸시·메일 기본 발송 종류(`KINDS`)는 `price,restock,rival` — 목표가·재입고·동종 타사 평균가 이하(`rival`, 10일 쿨다운). 주기·급등락은 피클 다이제스트에만 남긴다. 동종 타사 알림은 단건이면 그 상품의 판매 링크로, 여러 건이면 추적 화면(`/my#watch`)으로 묶어 보낸다.
- 다이제스트는 `reports/letscart-alerts/YYYY-MM-DD.md`(워크스페이스, 저장소 아님 — 개인 알림).
- 스케줄 `🛒-렛츠카트-추적-알림`(매일 09:20)이 판정·대조·푸시를 돌리고, 새 알림이 있을 때만 피클 다이제스트로 보고합니다.
- `data.json` 은 09:00 수집기가 쓰는 파일이므로 이 경로들은 **읽기만** 합니다.

### 웹 푸시 키

- 공개키: D1 `app_setting.vapid_public_key`(87자 base64url). 브라우저 구독에 쓴다.
- 개인키: D1 `app_setting.vapid_private_key`(43자) 또는 Pages 환경변수 `VAPID_PRIVATE_KEY`. **저장소·로그에 넣지 않는다**. 발송은 `scripts/send_alerts.mjs` 만 읽는다.
- 구독은 `/my` 의 `알림 켜기` 로 등록한다(`sw.js` 가 `push`·`notificationclick` 처리). 구독 0대면 푸시는 건너뛴다.

### 링크 v2 증분 (`/api/link/v2/changes`)

- `link_change(rev, kind, id, op)` 가 행별 개정의 근거다. 쓰기 경로(watch API·판정 스크립트·**적재 스크립트**)가 바뀐 행을 남긴다.
- 적재(`letscart/src/d1_diff.py`·`d1_phase1~3.py`)도 행을 실제로 쓴 뒤 `link_state.revision` 을 +1 하고 바뀐 행을 feed 에 남긴다(2026-12-02) — 매핑은 `LINK_KINDS`(purchase/purchase_line→purchase · price_observation→observation · products→product · watch→watch · rebuy_cycle→cycle). 개정 행은 쓰기 예산에 포함되고, 쓰기 0건이면 revision 도 0.
- `since = 현재 revision` → 빈 응답, `since < base_rev` → 전체(full), `since ≥ base_rev` → 증분(rev > since 행만) + `tombstones`(op=delete).
- `state` 에 `base_rev` 를 추가했다. `alerts` 섹션은 additive(기존 소비자는 무시 가능).

## 보안 경계

- 공개 저장소에는 **개인 지출·주문·가계부 행을 절대 넣지 않습니다.** `letscart.db`, `ledger_*`, `orders`, `order_items`, `rebuy_alerts`는 Git에 없습니다.
- 개인 데이터는 Cloudflare D1 `letscart`에만 있고, `/api/private/*`는 `functions/_lib/access.js`가 Access JWT의 서명·aud·exp·iss를 Workers 안에서 직접 검증한 뒤에만 응답합니다.
- 공개 경로(`/`, `/assets/*`, `/data/*`, `/tracker/*`, `/media/*`, `/local/*`)는 인증 없이 열립니다. `/thumbs` 는 읽기만 공개이고 업로드(PUT)는 Access JWT 또는 `X-Thumb-Key` 가 있어야 합니다.
- `/local/`은 서버를 쓰지 않습니다. 확장이 수집한 주문·메일은 `chrome.storage.local`에만 남고, 페이지는 `localStorage`만 씁니다. 공개 카탈로그(`data/catalog.json`) 조회는 공개 상품 정보만 읽습니다.

## 라이벌 데이터 (`data/rivals.json`)

`letscart/src/rivals.py`가 다나와에서 실제로 수집합니다(가상 상품·가짜 가격 없음).

- 품목: 챠오 츄르, 두부모래, 우유, 신라면, 생수, 캔커피, 녹차, 식빵, 김치, 만두, 식용유, 참기름, 재래김, 식기세척기세제, 물티슈, 샴푸, 요구르트, 화장지, 치약, 섬유유연제 — **20품목**
- 상품: 품목마다 내 상품(기준) 1 + 같은 카테고리 인기 라이벌 2 = **60상품**
- 수치: 다나와 최저가·평점·리뷰·판매처 수·스펙(description 파싱)·단위가격(100g/100ml/1개/1롤/100매)·주간 최저가 추이(`price/history/tendency/graph.json`)
- 이미지: 480px WebP, SHA-256 앞 16자리 이름, `assets/media/rivals/` (참조된 60장만 유지)
- 정직성: 관측이 1회뿐이면 화면에 `관측 시작`으로 표기하고 선을 그리지 않음. 모든 값에 수집일(`observedAt`)을 기록.

```bash
cd letscart/src && python3 rivals.py            # 전체 수집(검색·상세·추이·이미지)
python3 rivals.py --only ramen,milk             # 일부만
python3 rivals.py --assemble                    # groups.json 으로 rivals.json 재조립(이미지 보정)
```

## 인기 상품 카탈로그 500+ (`data/trending.json` · `scripts/collect_trending.py`)

"잘 팔리는 상품"을 에누리 마켓 랭킹과 카테고리 인기순에서 모아 **누적 카탈로그**로 키웁니다
(2026-12-07 첫 대량 수집 790개). 사진·실제 후기·스펙·판매가·가격추이를 보여 주며,
오늘 순위에서 빠진 상품도 지우지 않고 마지막 관측일과 함께 남깁니다.
공개 카탈로그(`index.html` 의 `#trending`)와 개인 허브(`/` 의 **인기** 탭)가 같은 모듈(`assets/trending.js`)을 씁니다.

| 단계 | 원본 | 결과 |
|---|---|---|
| 마켓 순위 | 에누리 쇼핑베스트 `/m/ajax/main/getBestGoods_v4.jsp?spm_cd=<마켓>` (HOT + G마켓·옥션·11번가·GS SHOP·롯데ON·현대Hmall·동원mall·이랜드몰·LG전자) | 마켓별 판매 순위 1..N |
| 카테고리 순위 | `https://price.enuri.com/list?category=<코드>` 의 JSON-LD ItemList (카테고리별 판매 인기순 1..40) · 중분류 172개 중 대분류가 고루 섞인 58개를 매일 돌아가며 | 카테고리 인기 순위·최저가·평점·리뷰수 |
| 상세 | `https://mobile.enuri.com/catalog/<model_no>` 의 JSON-LD Product | 판매가·판매처 최저/최고가·판매처 수·평점·리뷰수·실제 후기 4건·스펙 요약·브랜드·분류 |
| 사진 | 원본 이미지 → 400px WebP(q75) | `assets/trending-media/<id>.webp` (원본 링크 깨짐 대비) |
| 시계열 | 매일 같은 시간의 그 상품 가격(마켓 판매가 또는 카탈로그 최저가) | `data/trending_series.json` (상품별 `[[날짜, 가격]]`, 180일) |
| 후기·스펙 | 위 상세의 후기·스펙만 따로 | `data/trending_details.json` (카탈로그 목록을 가볍게 두려고 상세 창에서만 읽음) |

- **다나와(prod.danawa.com)는 이 네트워크에서 Access Denied** 로 막혀 있어 프로빙에서 제외했습니다. 대신 에누리(다나와 가격비교와 같은 카탈로그)의 마켓·카테고리 랭킹을 씁니다.

- **D1 쓰기 0행**: 전부 정적 JSON 이라 Pages/GitHub Pages 가 서빙합니다([`docs/d1-write-budget.md`](docs/d1-write-budget.md) §4).
- 값이 없는 항목(정가·할인율)은 `null` 로 두고 화면에서도 숨깁니다. 원본에 낱개 단위로 잘못 올라온 최저가(판매가의 40% 미만)는 비웁니다.
- **누적 보존**: 오늘 목록에 없어도 상품을 지우지 않습니다(`lastSeen` 이 마지막 관측일).
  매일 마켓 랭킹 + 카테고리 16곳(58개 중 날짜별 로테이션)을 돌며 가격·순위·평점을 갱신하고 `--new-limit` 만큼 새 상품을 더합니다.
- **누적 상한**: `--limit`(기본 `2000`)까지 쌓습니다. 상한을 올려도 한 번에 늘어나는 양은 `--new-limit`(기본 120)뿐이라
  매일 증분으로 채워지고, 파일·사진 용량과 수집 시간이 급히 커지지 않습니다. 상한에 걸리면 실행 로그에
  `누적 상한 N개에 걸려 후보 M개를 건너뛰었습니다` 라고 남습니다.
- 중간에 끊겨도 이어서 모읍니다(남은 후보 목록을 `data/trending.partial.json` 에 남겨 카테고리를 다시 받지 않음).

```bash
python3 scripts/collect_trending.py --categories 16          # 오늘 증분(카테고리 16곳·새 상품 120개)
python3 scripts/collect_trending.py --limit 2000              # 누적 상한(기본 2000)까지 모으기
python3 scripts/collect_trending.py --categories 58 --new-limit 700   # 첫 대량 수집(하루 1회)
python3 scripts/collect_trending.py --new-limit 0 --json      # 새 상품 없이 오늘 값만 갱신
python3 scripts/collect_trending.py --price-refresh 150          # 순위에 안 나온 상품의 가격을 카탈로그 페이지에서 직접 읽어 오늘 점을 찍는다(기본 150, 0=끔)
python3 scripts/collect_trending.py --verify                  # 저장된 정적 데이터 자체 검사
python3 scripts/collect_trending.py --reindex                 # 분류 코드만 다시 계산(네트워크 없음)
python3 scripts/collect_trending.py --groups-only             # 품목군 랭킹(data/groups.json)만 다시 생성
python3 scripts/collect_trending.py --commit --push           # 수집 → JSON 갱신 → 커밋·푸시(자동화용)
node tests/trending.js                                        # 데이터·화면 계약 검증 (`npm test` 에 포함)
```

### 품목군별 랭킹 (`data/groups.json` · `scripts/lib/item_groups.py`)

인기 상품과 내 구매 카탈로그를 **같은 품목군**(생수·청소기·김치냉장고·라면·면·과일·패션·의류…)으로
묶고, 그 안에서 잘 팔리는 순위로 늘어놓습니다. 화면(`assets/trending.js`)의 기본 보기가 이 랭킹입니다.

- 분류: `scripts/lib/item_groups.py` — 상품명 → 분류 경로 → 스펙 순으로 키워드를 보고 54개 품목군에 넣습니다.
  이름만으로 알 수 없는 구매행(숫자·옵션 텍스트 등)은 억지로 추정하지 않고 `확인 필요`로 따로 표시합니다.
- 순위(`groupRank`): 리뷰 규모 45% + 에누리 HOT 순위 25% + 마켓·카테고리 판매순위 20% + 평점 10%.
  내 구매 상품은 HOT·판매순위가 없어 리뷰·평점만으로 계산합니다. 값이 없으면 0.
- 산출: `scripts/lib/groups_build.py` → `data/groups.json`(품목군·순위·가격대·가격추이 점)과
  `data/trending.json` 의 각 상품 `group`·`groupSlug`·`groupRank`·`heat`. 2026-12-07 기준
  누적 인기 790개 + 내 구매 297개 = **1,087개 상품 · 54개 품목군**(분류 불가 5개는 `확인 필요`).
- 수집기(`collect_trending.py`)가 하루 수집을 마치면 같은 실행에서 랭킹을 다시 만들어 커밋합니다.

## 데이터 갱신

```bash
python3 letscart/src/export_web.py            # catalog.json + d1/*.json 재생성
python3 scripts/export_prices_static.py    # 가격 시계열 → data/prices/series.json (D1 읽기 전용, 저장소 정본)
python3 letscart/src/d1_diff.py --plan        # 원격과 무엇이 다른지 세기만(쓰기 0)
python3 letscart/src/d1_diff.py --preset live # 바뀐 행만 반영(쓰기 예산 가드)
python3 letscart/src/d1_backup.py             # (재적재 전) 원격 D1 전체 행 백업
```

원격 D1 쓰기는 2026-12-01부터 전부 증분(Diff)이다. 전체 `DELETE` → 재적재는 `--full-reset --force-budget`
뒤로 격리했고, 실행 전 예상 쓰기 행 수를 계산해 1회 10,000행 · 하루 90,000행(무료 한도의 90%)을 넘으면
한 행도 쓰지 않고 멈춘다. 규칙·스케줄·실측 표는 [`docs/d1-write-budget.md`](docs/d1-write-budget.md).

가격 시계열은 `/api/private/prices` 가 `data/prices/series.json`(공개 상품)을 먼저 읽고,
개인 상품이거나 파일이 3일 넘게 낡았을 때만 D1로 물러난다(`sources.origin` 으로 확인).
내보내기(`scripts/export_prices_static.py`)는 D1 을 읽기만 하며, 공개 관측이 3일 넘게 낡으면
exit 3(STALE)으로 알린다 — 멈춘 것을 조용히 넘기지 않는다.

### 원격 D1 정합과 드리프트 감시 (Phase 0 · 2026-11-30)

- 정본 `letscart.db` 기준으로 원격 D1을 다시 적재했습니다: orders 3,183 · order_items 4,148 · products 305 ·
  danawa_specs 270 · media_assets 321 · product_media 296 · rebuy_signals 128 · markets 29 · market_collection_status 22(스키마 PK 로 24→22) ·
  ledger_shopping/ledger_matches 2,470 · rebuy_alerts 128. 13개 테이블 전부 정본과 일치합니다(합계 13,883행).
- 기준선은 `data/d1_baseline.json` 입니다. 재적재 직후에만 `python3 scripts/check_d1_drift.py --write-baseline` 로 재고정합니다.
- 감시: `python3 scripts/check_d1_drift.py` — 기준선 대비 행이 줄면(데이터 소실) 또는 5% 넘게 늘면 `exit 1`(drift),
  같으면 `0`, 관측 실패면 `2`. 표·JSON(`--json`) 두 형태로 보고합니다.
- D1 운영용 테이블 `app_setting`(비밀값·상한), `thumb_upload_day`(업로드 카운터)는 드리프트 감시 대상이 아닙니다.

- 카탈로그: 다나와 매칭 80종 + 반복구매 54개 상품군 + 기존 추적 39종 (총 259개 상품)
- 이미지: 168장 WebP(2.86MB) → R2 `letscart-media`, 키 `products/{sha[:2]}/{sha16}.webp`

## 썸네일 캐시 및 미디어 통합 (`letscart-media`)

렛츠바이가 렛츠카트로 통합됨에 따라, Cloudflare의 기존 `letsbuy-thumbs` 버킷 및 Worker 의존성을 제거하고 `letscart-media` R2 버킷과 `letscart.pages.dev/thumbs`로 단일화했습니다.

- 1순위는 언제나 다나와 `letscart-media` 사진(`products/{sha[:2]}/{sha16}.webp`)이고, 썸네일 캐시는 **빈 자리만** 채웁니다.
- `/my/` 재구매 카드·주문 상세, `/local/` 품목, 공개 카탈로그가 `assets/thumbs.js`를 사용합니다.
- Pages 엔드포인트를 통해 통일 서빙됩니다: `/thumbs/t/<32hex>.webp`, `/thumbs/has?h=a,b,c`, `PUT /thumbs/t/<32hex>.webp`.
- Pages 프로젝트의 `MEDIA_BUCKET` 바인딩(`letscart-media`)을 통해 R2 `thumbs/` 경로에서 직접 읽고 씁니다.
- **업로드(PUT)는 잠금 상태입니다(2026-11-30 Phase 0).** 자격 증명이 없으면 `403`:
  - `Cf-Access-Jwt-Assertion` 헤더의 Access JWT(`/my`와 같은 서명 검증) 또는
  - `X-Thumb-Key: <키>` 헤더 — 서버 비밀값과 일치해야 함. 비밀값은 Pages 환경변수 `THUMBS_PUT_KEY`,
    없으면 D1 `app_setting`의 `thumbs_put_key`에서 읽습니다(공개 저장소에 두지 않음).
  - 하루 업로드 상한: D1 `app_setting.thumbs_put_daily_cap`(기본 200) — 넘으면 `429`. 카운터는 `thumb_upload_day`.
  - 키를 하나도 설정하지 않으면 업로드는 닫힌 상태(`403 lock_unconfigured`)로 남습니다.
  - 확장에서 공유 썸네일 업로드를 쓰려면 `chrome.storage.local` 설정에 `thumbKey`를 넣습니다:
    `{ settings: { shareThumbs: true, thumbKey: '<키>' } }` (`extension/background.js`가 `X-Thumb-Key`로 보냄).


## 링크 v2 — 라임리 단일 계약 (2026-11-30, Phase 1)

라임리가 렛츠카트의 카탈로그·원장·재구매를 **한 계약**으로 읽는다. 예전에는 `cart_catalog`(11-29)·
`cart_rebuy`(11-23)·`money_extra`(11-20) 세 번들이 서로 다른 시점의 숫자를 보여 줬다.

| 엔드포인트 | 하는 일 |
|---|---|
| `GET /api/link/v2/state` | `revision`·`generated_at`·`counts`·`ETag` — 이 1회로 "바뀌었나" 판단 |
| `GET /api/link/v2/changes?since=N` | `since` 가 현재 revision 과 같으면 빈 응답, 다르면 전체 섹션 upserts(`full:true`) — products·purchases·watches·observations·cycles |
| `GET /api/link/v2/snapshot?section=products\|purchases\|prices\|watches\|cycles&offset=&limit=` | 섹션 전체 페이지(`next` 가 다음 offset) |

**인증(둘 중 하나, 없으면 401)**

1. Cloudflare Access **서비스 토큰** — Access 앱에 서비스 토큰 정책을 걸면 Access 가 `Cf-Access-Jwt-Assertion` 을 붙여 주고, 이 Worker 가 `_lib/access.js` 로 서명·aud·exp·iss 를 직접 검증합니다.
2. `Authorization: Bearer <LINK_V2_TOKEN>` — Pages 환경변수 `LINK_V2_TOKEN`, 없으면 D1 `app_setting` 의 `link_v2_token`(Phase 0 의 `/thumbs` 잠금과 같은 방식). 값이 어디에도 없으면 **항상 401**(fail-closed).

**리댁션(코드로 강제)** — 주소·수령인·전화·카드·계좌·**주문번호 원문**은 응답에 없습니다. 주문 식별은
`purchase_uid = sha256(purchase_id + salt)[:12]` 뿐이고, 결제수단은 `method_kind`(card/point/pay/bank/other)만 나갑니다.
`tests/linkv2.js` 가 응답 JSON 에 주문번호 문자열이 없는지 검사합니다.

**경계(2026-11-30 적용)** — `/api/link/v2/*` 는 Cloudflare Access 앱 `letscart — link v2 (Access 서비스 토큰)`
(`letscart.pages.dev` · path `api/link/v2`) 뒤에 있습니다. 정책은 **Service Auth 하나뿐**이라 서비스 토큰이 없는 요청은
Access 가 302/403 으로 먼저 막고, 토큰을 통과해도 이 Worker 가 Bearer 를 다시 확인합니다. 호출자는 두 헤더를 모두 보냅니다.

  `CF-Access-Client-Id: <id>.access` · `CF-Access-Client-Secret: cfast_…` · `Authorization: Bearer <LINK_V2_TOKEN>`

토큰은 Cloudflare Zero Trust → Access → Service credentials(`limery-link-v2-20261130`, 2027-11-30 만료)에 있고,
로컬 사본은 `/workspace/letscart/.cf_access_service_token.json`(600, git 제외), GitHub Actions 는
`LETSCART_CF_ACCESS_CLIENT_ID`·`LETSCART_CF_ACCESS_CLIENT_SECRET`·`LETSCART_LINK_TOKEN` 시크릿을 씁니다.
Pages 환경변수 `LINK_V2_TOKEN`·`LINK_UID_SALT` 도 설정했습니다(2026-11-30) — `LINK_UID_SALT` 가 고정이라
토큰을 바꿔도 `purchase_uid` 가 흔들리지 않습니다(적용 시점에 한 번 새 염으로 재계산됨).

**캐싱** — `ETag`(= link_state.checksum) + `Cache-Control: private, max-age=300, stale-while-revalidate=86400`.
`/api/link/*` 는 미들웨어의 `no-store` 예외입니다(ETag 재사용이 계약의 일부).

**증분에 대해** — v1 은 "어긋나면 전체"입니다. 행별 개정 번호 없이 증분을 흉내내면 조용히 빠지는 행이 생기기 때문입니다.
`revision` 은 적재 배치마다 +1 이고, 소비자는 `purchase_uid`·`product_id` 로 멱등 upsert 하면 됩니다.



## 개인 허브 (`/`, Phase 4 · 2026-11-30)

매일 쓰는 첫 화면을 공개 카탈로그에서 개인 허브로 바꿨습니다. 5탭 + 전역 검색(⌘K) + 상품 드로어.

| 탭 | 첫 3초에 보이는 것 | 하는 일 |
|---|---|---|
| **오늘** | `목표가 이하 N개` · 주기 도래 · 배송 중 | 할 일 카드 → 드로어 → 추적/주문 |
| **추적** | 추적 카드(사진·현재가·목표가·스파크·D-day) | 목표가 수정 · 일시정지 · 삭제 · 추가 · 웹 푸시(Phase 2 그대로) |
| **찾기** | 검색창 + 최근 본 상품 | 이름/판매처 주소로 찾기 → 판매처별 가격 → 추적에 추가 |
| **원장** | 주문·가계부·재구매·영수증 하위 탭 | 주문 펼침(라인·사진) · 가계부 대조 · 재구매 주기 · 오프라인 영수증(Phase 3 그대로) |
| **인사이트** | `지금 바꾸면 아끼는 금액` | 갈아타기 TOP · 단위가격 · 마켓 지출 · 슁크 주의 · 20품목 라이벌 |

- **라우팅**: `/` = 허브 · `/my`(·`/my/*`) → 301 `/` · `/catalog` → 302 GitHub Pages · `/local`·`/tracker`·`/thumbs`·`/media`·`/data`·`/assets`·`/sw.js`·`/manifest.webmanifest` 는 공개.
- **보안 경계**: Access 앱 `letscart - 내 지출·재구매 허브` 가 `letscart.pages.dev/` + `/api/private` 를 덮고, 공개 자산 앱이 `/thumbs`·`/media`·`/data`·`/local`·`/tracker`·`/assets`·`/catalog`·`/sw.js`·`/manifest.webmanifest` 만 Bypass 합니다.
  `/api/link/v2` 는 더 구체적인 경로의 서비스 토큰 앱이 이깁니다. 허브 함수(`functions/index.js`)가 JWT 를 한 번 더 검증합니다(이중 방어).
- **PWA**: `manifest.webmanifest` + `sw.js`(설치·오프라인). 셸(허브 HTML·CSS·JS·아이콘)과 **개인 API GET 응답을 7일** 캐시하고, 쓰기 요청은 캐시하지 않습니다.
  첫 방문에는 서비스워커가 붙은 직후 한 번만 자동 새로고침해 자산·API 까지 캐시합니다(`sessionStorage lc-sw-reloaded`).
  오프라인에는 상단에 `오프라인 · 최근 저장한 화면` 배너가 뜨고, `?v=` 쿼리가 붙은 자산 요청도 셸 프리캐시로 폴백합니다. 웹 푸시 핸들러는 Phase 2 그대로입니다.
- **반응형**: 320px 1열 / 768px 2열 / 1280px 3열+사이드, 모바일 하단 탭바·데스크톱 상단 탭, 누름 영역 44px 하한.
- **테스트**: `node tests/hub.js` — 5탭·요소 이식·OS 기본 UI 금지·manifest/SW·미들웨어 라우팅(무인증 401, `/my` 301, `/catalog` 302, link v2·thumbs 통과)·허브 함수.
