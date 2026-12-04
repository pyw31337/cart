# 렛츠카트 D1 쓰기 예산·수집 타이밍 규칙

2026-11-30 09:38 KST, 렛츠카트 개인 원장(Cloudflare D1 `letscart`)이 **무료 일일 쓰기 한도(10만 행)** 를
소진해 Phase 1·2·3 반영이 하루 밀렸다. 원인은 스크립트가 매 실행마다 `DELETE` → 전체 재적재로 **같은 행을
계속 다시 쓰는 구조**였고, 수집과 반영이 같은 시간대에 겹쳐 있었다. 이 문서는 그 재발을 막는 규칙이다.

## 1. 한도와 시계

| 항목 | 값 | 비고 |
|---|---|---|
| 무료 일일 쓰기 | **100,000행** | 우리 상한은 **90,000행**(90%) — 여유 10% |
| 리셋 시각 | **00:00 UTC = 09:00 KST** | KST 09:00 에 '쓰기 하루'가 바뀐다. `d1_diff.quota_day()` 가 이 기준 |
| 무료 일일 읽기 | 5,000,000행 | 읽기는 여유. **읽기(수집)는 언제 해도 된다** |

## 2. 두 가지를 분리한다

| 단계 | 하는 일 | D1 쓰기 | 언제 |
|---|---|---|---|
| **수집** | 마켓·메일·가격·영수증 원문을 긁어 로컬 정본(`letscart.db`)에 반영 | 0행 | 하루 몇 번이든 |
| **반영(sync)** | 로컬 정본과 원격 D1의 **차이만** 올린다 | 바뀐 행 수 | **하루 한 번, 09:05 이후** |
| **정적 분리** | 시계열·카탈로그를 `data/*.json` 으로 내보내 Pages/R2가 서빙 | 0행 | 수집 직후(반영과 무관) |

원칙: **원격 D1 은 '최근에 바뀐 것'만 들고, 통째로 읽히는 대량 데이터는 정적 파일이 맡는다.**
그래서 반영은 항상 "차이 계산 → 예산 확인 → 차이만 쓰기" 순서다.

## 3. 예산 가드 (코드에 있음)

`letscart/src/d1_diff.py` 가 모든 원격 쓰기의 관문이다.

```bash
cd /workspace/letscart/src
python3 d1_diff.py --plan                    # 무엇을 쓸지 세기만(원격 읽기만, 쓰기 0)
python3 d1_diff.py --preset live             # 매일 바뀌는 것만 반영
python3 d1_diff.py                           # 전체 표 차이 반영
python3 d1_diff.py --json                    # 예약 작업용 기계 판독
```

- `estimated_rows_written` 을 **쓰기 전에** 계산해 출력한다.
- 1회 상한 **10,000행**(`--budget`), 하루 누계 상한 **90,000행**(`--daily-cap`)을 넘으면
  **한 행도 쓰지 않고 중단**한다(exit 3 `BLOCKED_BUDGET`).
- 실제 쓴 행 수는 `letscart/d1_write_ledger.json` 에 날짜(KST 09:00 기준)별로 남는다.
- D1 이 한도 초과를 돌려주면 **재시도하지 않고** 즉시 멈춘다(exit 4 `QUOTA_EXCEEDED`).
- 삭제는 `--prune` + 허용 표(`PRUNE_TABLES`)에서만. `offer`·`watch`·`products`·`purchase`·
  `purchase_line`·`price_observation` 은 관계가 걸려 있어 기본 삭제 대상이 아니다.
- 전체 재적재(`DELETE` 후 전부 INSERT)는 `--full-reset` + `--force-budget` 을 **둘 다** 준 경우에만.

### 작업별 기본 상한

| 작업 | 스크립트 | 예상 규모 | 상한 |
|---|---|---|---|
| 정상 증분(차이 0~수백 행) | `d1_diff.py`, `d1_phase1.py` | 0~500행 | 10,000 |
| Phase 3 반영(1회성 밀린 분) | `d1_phase3.py` | 1,495행(2026-12-01 실측) | 10,000 |
| 11번가 보강 | `d1_push_11st.py` | 0~수십 행 | 10,000 |
| 트래커 이관 | `d1_phase2.py` | 78행(실측, 멱등) | 누적 검사 |
| 전체 재적재 | `--full-reset` | 1.4만 행 이상 | **사람 승인 필요** |

## 4. 정적 분리 (D1 밖으로 뺀 것)

| 자료 | 위치 | 갱신 |
|---|---|---|
| 공개 카탈로그(상품·스펙·가격) | `data/catalog.json` → `/catalog`(GitHub Pages) | 수집 직후 |
| 가격 시계열(공개 상품) | `data/prices/series.json` (약 155KB) | `python3 scripts/export_prices_static.py` (D1 읽기 전용) |
| 라임리 연동 공개 피드 | `data/limery.json` | 수집 직후 |
| 개인 상품 시계열 | D1(비공개) | 차이만 |

`/api/private/prices` 는 **정적 JSON 우선 → 없거나 3일 지났으면 D1** 로 물러난다(무중단).
응답의 `sources.origin` 이 `static-json` 인지 `d1` 인지 알려 준다. 계약 필드(`ok`·`today`·`days`·
`meta`·`target`·`series`·`sources`)는 예전과 같다.

내보내기는 **원격 D1 을 읽기만** 한다(2026-12-05 수정). 매일의 새 관측은 09:00 수집 → 09:20
`eval_alerts.mjs --sync` 가 D1 에 쌓으므로, 내보내기만 D1 을 읽으면 항상 최신이다. 처음판은 로컬
`letscart.db`(11-30 스냅샷)만 읽어 12-01 이후 같은 데이터를 다시 썼고, 정적 파일이 3일 낡아
D1 fallback 으로 떨어졌다. 공개 관측이 3일 넘게 낡으면 exit 3(STALE)으로 알린다.

R2 로 완전히 옮기려면 R2 쓰기 권한이 있는 토큰과 Pages R2 바인딩이 필요하다.
현재 작업 토큰(`.cf_d1_token`)은 D1 전용이라 R2 API 가 403 이다(2026-12-01 확인). 그때까지는
공개 카탈로그 상품만 GitHub Pages 정적 JSON 으로 내보낸다(이미 `limery.json` 이 공개하는 범위와 같다).

## 5. 권장 스케줄

| 시각(KST) | 작업 | D1 쓰기 |
|---|---|---|
| 수시(하루 1~4회) | 마켓·메일·가격 수집 → 로컬 정본 + `export_prices_static.py` | 0 |
| **09:05** | 리셋 직후 증분 반영(`d1_phase3.py` 또는 `d1_diff.py --preset live`) | 차이만 |
| 09:20 | 드리프트 감시(`check_d1_drift.py`) — 읽기 | 0 |
| 21:00 | 추적·알림 판정(`eval_alerts.mjs`) — 읽기 + `alert_event` 기록 | 소량(수십 행) |
- **한 시간 안에 두 개의 쓰기 작업을 넣지 않는다**(예산 누계가 겹친다).
- 새 정기 작업을 만들 때는 위 표의 쓰기 칸에 무엇을 넣을지 먼저 정한다.
- 쓰기 작업이 `BLOCKED_BUDGET` 으로 멈추면 표를 나눠(`--only`, `--preset`) 다시 실행한다.
- `QUOTA_EXCEEDED` 면 **그날은 그만두고** 다음 09:00 이후 1회만 실행한다(재시도 금지).

## 6. 실측 (2026-12-01 06:00 KST, 한도 리셋 전 · 쓰기 0행)

| 명령 | 예상 쓰기 | 내용 |
|---|---|---|
| `d1_diff.py --plan` | **1,527행** | purchase 416 · purchase_line 416 · price_observation 116 · external_ref 270 신규+270 갱신 · market_collection_status 7 · (삭제 후보 715는 보류) |
| `d1_phase3.py --plan` | **1,495행** | Phase 3 밀린 분 |
| `d1_diff.py --preset live --plan` | **1,527행** | 매일 바뀌는 표만 봐도 같은 결과 |
| 변경 0건 재실행(단위 테스트) | **0행** | 멱등 — 두 번째 실행은 아무것도 쓰지 않는다 |

단위 테스트: `python3 letscart/src/test_d1_diff.py` (16개), 화면 계약: `npm test` 의 `tests/staticseries.js`.

## 7. 알려진 한계 (다음 단계 후보)

- 적재(d1_diff·d1_phase1~3)는 이제 **바뀐 행을 `link_change` 에 남기고 `link_state.revision` 을 올린다**
  (2026-12-02). 표→kind 매핑은 `letscart/src/d1_diff.py` 의 `LINK_KINDS`:
  purchase·purchase_line → `purchase`(구매 id) · price_observation → `observation` · products → `product` ·
  watch → `watch` · rebuy_cycle → `cycle`. 계약에 없는 표(offer·external_ref·orders·ledger_*)는 feed 에 넣지 않는다
  (소비자가 받을 자리가 없다). 개정 행 + `link_state` UPDATE 1행도 쓰기 예산에 포함되고, 쓰기 0건 재실행은
  revision 도 0 이다. `--no-bump` 로 끌 수 있다.
  · 2026-12-01 Phase 3 적재분(구매 416·에누리 관측 116)은 `letscart/src/link_backfill.py` 로 되메웠다 → revision 13,
    `purchase 4,128 · purchase_line 4,591 · price_observation 3,738`. `changes?since=12` 가 그 532행을 돌려준다.
  · 남은 한계: `full:true` 응답과 증분 응답 모두 한 회 최대 2,000행·변경 4,000행이라, 한 번에 그보다 많이 바뀌면
    `truncated:true` 가 될 수 있다(대량 재적재 뒤에는 소비자가 스냅샷으로 재동기화하는 편이 안전).
- `price_observation` 은 아직 원격에 전체 이력이 남아 있다. 정적 JSON 이 1년치를 들고 있으므로
  `d1_diff.py` 의 `prune_old_observations()` 로 오래된 관측을 정리할 수 있지만,
  이는 삭제라 **사용자 승인 후** 별도로 실행한다(기본은 dry-run).
- R2 분리는 R2 쓰기 권한 토큰이 없어(403) GitHub Pages 정적 JSON 으로 대신하고 있다.

## 8. 읽기 예산 — 2026-12-01 실측으로 밝혀진 진짜 원인

계정 D1 읽기 한도(하루 **5,000,000행**, 계정 전체 공유)의 **93%를 `letscart` 혼자** 썼다(24시간 4.67M행 ·
쿼리 5.49k). 라임리 88k·뉴스보드 266k 는 원인이 아니었다. "읽기는 여유"(§1)는 틀렸다.

대시보드(D1 → letscart → Queries) 상위 쿼리는 모두 **반영 스크립트가 원격 표를 통째로 읽는 SELECT** 였다.
쿼리 하나하나는 효율적(읽은/돌려준 행 1~5배)이지만 같은 표를 반복해서 다 읽는다.

| 쿼리(앞부분) | 횟수 | 읽은 행 |
|---|---|---|
| `SELECT "line_id","purchase_id",… FROM purchase_line` | 157 | 332.8k |
| `SELECT "obs_id","offer_id",… FROM price_observation` | 125 | 255.5k |
| `SELECT "item_id","order_id",… FROM order_items` | 72 | 162.0k |
| `SELECT product_id, canonical_name FROM products` | 84 | 154.5k |
| `SELECT l.product_id, p.ordered_at … purchase_line JOIN purchase … IN (…)` | 181 | 135.9k |

읽기는 세 번의 덩어리로 몰렸다 — 11-30 11시(재적재 + 쓰기 12.7만행 → **쓰기 한도도 초과**), 11-30 15시, 12-01 07~08시
(§6 `--plan` 실측). 덩어리 하나가 100만~190만 행이다. 즉 **`d1_diff.py` 를 한 번 돌릴 때마다(‑‑plan 포함) 원격 DB 를
여러 번 통째로 읽는다.** 하루 3번이면 한도가 끝난다.

### 규칙

1. **차이 계산은 원격을 읽지 않는다.** 마지막으로 올린 상태를 로컬에 둔다(`letscart/d1_shadow.db` 또는
   표별 `{키: 행 해시}` JSON). `d1_diff.py` 는 `정본 letscart.db` ↔ `shadow` 를 비교해 차이만 올리고,
   올리기에 성공한 행만 shadow 에 반영한다. → `--plan` 의 원격 읽기 **0행**.
2. 원격 확인은 **행 수 대조만** 한다(`check_d1_drift.py`, 하루 1회). 표 전체 SELECT 로 검증하지 않는다.
3. shadow 를 새로 만들 때(처음 1회·재적재 직후)만 원격을 전부 읽는다. 이때도 `WHERE rowid > ? ORDER BY rowid
   LIMIT 2000` 이어 읽기로 한 번만 훑는다(OFFSET 금지 — 건너뛴 행도 읽기로 센다).
4. 테스트·반복 실행은 로컬 D1(`wrangler d1 execute --local`) 또는 sqlite 사본으로 한다. 원격에는 하루 1번.
5. 한 번 실행의 예상 **읽기**도 쓰기처럼 출력하고, 1회 20만 행·하루 200만 행을 넘으면 중단한다
   (계정을 라임리·뉴스보드와 나눠 쓴다).

### 구현: `scripts/d1_shadow.py` (2026-12-01) — `d1_diff.py` 교체본

§8 규칙을 코드로 옮긴 반영 엔진이다. `d1_diff.py` 와 같은 사용법(`--plan`·`--preset live`·`--only`·`--budget`·
`--daily-cap`·`--json`·`--prune`, 종료 코드 3 `BLOCKED_BUDGET`·4 `QUOTA_EXCEEDED`)이라 그대로 바꿔 끼운다.
인계 문서: [`docs/HANDOFF_D1_SHADOW.md`](HANDOFF_D1_SHADOW.md).

```bash
python3 ~/Developer/cart/scripts/install_d1_shadow.py      # 맥미니·아이맥에서 1회: 보관 → 연결 → 정본 색인 → 미리보기(원격 0행)
python3 /workspace/letscart/src/d1_diff.py --plan          # 이후 명령은 예전과 같다(속은 새 엔진)
python3 /workspace/letscart/src/d1_diff.py --preset live   # 첫 실행만 shadow 를 원격에서 1회 생성, 그 뒤로 원격 읽기 ≈ 0
python3 ~/Developer/cart/scripts/install_d1_shadow.py --undo   # 되돌리기
```

- shadow: `letscart.db` 옆 `d1_shadow.db`(표·기본키·행 해시). 장부: `d1_io_ledger.json`(원격 응답 meta 의 실제 읽기·쓰기).
- 읽기 상한: 1회 20만·하루 200만 행(`--read-budget`·`--read-cap`). 쓰기 상한은 기존과 같다(1회 1만·하루 9만).
- `--full-reset` 은 거부한다(종료 코드 3). 전체 재적재가 꼭 필요하면 사람 승인 후 `d1_diff.legacy.py` 로.
- 앱이 원격에서 직접 쓰는 표(`watch`·`link_state`·`link_change`·`alert_event`·`app_setting` 등)는 덮어쓰지 않는다.
- 검증: `python3 tests/test_d1_shadow.py` (13개 시나리오).
