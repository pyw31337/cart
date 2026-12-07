-- 렛츠카트 핫딜 — D1 `letscart` 추가 표 (2026-12-08)
-- 기존 표(products·offer·watch·alert_event …)는 그대로 두고 아래만 더한다.
-- 쓰기 원칙은 변하지 않는다: 수집은 쓰기 0행, 반영은 차이만, 피드는 정적 JSON.

CREATE TABLE IF NOT EXISTS deal (
  id           TEXT PRIMARY KEY,          -- signature 앞 12자 (d…)
  signature    TEXT NOT NULL UNIQUE,
  market       TEXT,
  title        TEXT NOT NULL,
  price        INTEGER,
  list_price   INTEGER,
  shipping     INTEGER,
  url          TEXT,
  source       TEXT,
  posted_at    TEXT,
  first_seen   TEXT NOT NULL,
  last_seen    TEXT NOT NULL,
  status       TEXT DEFAULT 'open',       -- open | closed | soldout
  group_slug   TEXT,
  group_label  TEXT,
  enuri_sku    TEXT,
  image        TEXT,
  payload      TEXT                       -- 피드에 쓰는 나머지(출처 배열·기준선 등) JSON
);
CREATE INDEX IF NOT EXISTS idx_deal_posted ON deal(posted_at DESC);
CREATE INDEX IF NOT EXISTS idx_deal_group  ON deal(group_slug, posted_at DESC);

CREATE TABLE IF NOT EXISTS deal_source (
  deal_id   TEXT NOT NULL,
  source    TEXT NOT NULL,
  url       TEXT NOT NULL,
  posted_at TEXT,
  PRIMARY KEY (deal_id, source, url)
);

CREATE TABLE IF NOT EXISTS used_price (
  stat_date TEXT NOT NULL,
  model_key TEXT NOT NULL,
  variant   TEXT NOT NULL,
  platform  TEXT NOT NULL,
  n         INTEGER,
  p25       INTEGER,
  median    INTEGER,
  p75       INTEGER,
  PRIMARY KEY (stat_date, model_key, variant, platform)
);

CREATE TABLE IF NOT EXISTS hotdeal_like (
  user_id    TEXT NOT NULL DEFAULT 'owner',
  deal_id    TEXT NOT NULL,
  created_at TEXT NOT NULL,
  PRIMARY KEY (user_id, deal_id)
);

CREATE TABLE IF NOT EXISTS hotdeal_alarm (
  alarm_id   TEXT PRIMARY KEY,
  user_id    TEXT NOT NULL DEFAULT 'owner',
  kind       TEXT NOT NULL,               -- price | keyword | used
  deal_id    TEXT,
  title      TEXT,
  target     INTEGER,
  url        TEXT,
  active     INTEGER DEFAULT 1,
  created_at TEXT NOT NULL,
  last_fired_at TEXT
);
CREATE INDEX IF NOT EXISTS idx_hotdeal_alarm_user ON hotdeal_alarm(user_id, active);
