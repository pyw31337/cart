# 인계 — 렛츠카트 D1 반영을 로컬 shadow 방식으로 교체 (2026-12-01)

모든 에이전트(Claude·Codex·Pickle·Gemini)가 렛츠카트 D1 반영을 건드리기 전에 읽는다.

## 무슨 일이 있었나
- 2026-11-30 Cloudflare 계정(Pyw213@naver) D1 무료 한도 경보: **읽기 5.03M/5M · 쓰기 126.7k/100k**.
- 대시보드 실측(24h): `letscart` 4.67M 읽기(93%) · 126.69k 쓰기 · 쿼리 5.49k / newsboard-archive 266k / limery 88k / newsboard-sync 292.
- 원인: 맥미니 `/workspace/letscart/src/d1_diff.py` 가 차이를 계산하려고 **원격 표를 통째로 SELECT**(실행 1번 = 100만~190만 행, `--plan` 포함).
  상위 쿼리: `purchase_line` 157회 333k · `price_observation` 125회 256k · `order_items` 72회 162k · `products` 84회 154k.

## 무엇을 바꿨나
| 항목 | 위치 | 상태 |
|---|---|---|
| 로컬 shadow 반영 엔진 | `scripts/d1_shadow.py` | 완료 · 테스트 13개 통과 |
| 맥미니 바꿔 끼우기 스크립트 | `scripts/install_d1_shadow.py` | 완료 · 임시 폴더로 설치·되돌리기 검증 |
| 원격 정렬 색인 2개 | D1 `letscart`: `idx_obs_observed`·`idx_purchase_ordered` | 생성 완료(12-01 09:06 KST), 링크 v2 prices 쿼리 7,244 → 2,031행 |
| 정본 정렬 색인 2개 | 맥미니 `letscart.db` | 설치 스크립트가 만든다 |
| 라임리 스냅샷 페이지 500→2000 | `pyw31337/limery` `scripts/fetch_letscart_link_v2.py` | 머지(#404) |
| 뉴스보드 인물 이름 조회 색인화 | `pyw31337/news` `worker/src/index.js` | 머지·배포(#54) 3,296 → 47행 |
| 규칙 문서 | `docs/d1-write-budget.md` §8 | 머지(#3) |

## 남은 일 (맥미니에서 1번)
```bash
cd ~/Developer/cart && git pull && python3 scripts/install_d1_shadow.py
```
`cart` 저장소가 다른 곳에 있으면 그 경로로. 정본·소스 위치가 다르면 `LETSCART_DB=…/letscart.db LETSCART_SRC=…/src` 를 앞에 붙인다.
이 명령은 원격을 읽거나 쓰지 않는다. 다음 09:05 반영(또는 수동 `d1_diff.py --preset live`) 때 shadow 가 원격에서 1회(약 7만 행) 만들어진다.

## 지켜야 할 것
1. 원격 D1 은 **차이만**, **하루 1번**. 반복 테스트는 로컬로.
2. 원격 확인은 `d1_diff.py --verify`(행 수 대조) 하루 1번이면 충분.
3. 계정 한도는 라임리·뉴스보드와 공유한다 — 렛츠카트 몫은 읽기 하루 200만·쓰기 9만.
4. 표 목록(`TABLES`·`PRESETS`·`PRUNE_TABLES`)은 정본 스키마와 다를 수 있다. 정본에 없는 표는 건너뛰고 출력에 `정본에 없어 건너뛴 표` 로 알려 준다 — 맞춰서 고친다.
5. 확인: Cloudflare 대시보드(Pyw213@naver) → D1 → letscart → Queries 를 "Rows read" 순으로. 맥미니 wrangler 는 gmail 계정이라 `d1 insights` 가 권한 오류다.
6. **개정 feed(2026-12-02 추가)**: 행을 쓴 뒤 `link_state.revision`+1 과 `link_change`(kind·id) 를 엔진이 남긴다 — 적재분이 라임리 `since=` 증분에 실린다. 매핑은 `LINK_KINDS`, 쓰기 0건이면 개정 0, `--no-bump` 로 끌 수 있다. `link_state`·`link_change` 를 데이터로 동기화하는 표에 다시 넣으면 안 된다(위 `TABLES` 주석).
