-- Vue par compte : liquidités et positions telles que les courtiers les donnent par API (lecture seule).
CREATE TABLE IF NOT EXISTS account_snapshots (
  account_id        BIGINT PRIMARY KEY REFERENCES accounts(id) ON DELETE CASCADE,
  currency          TEXT NOT NULL,
  cash              NUMERIC,
  cash_detail       JSONB,
  investments_value NUMERIC,
  total_cost        NUMERIC,
  unrealized_pnl    NUMERIC,
  realized_pnl      NUMERIC,
  source            TEXT NOT NULL,
  as_of             TIMESTAMPTZ NOT NULL
);

CREATE TABLE IF NOT EXISTS account_positions (
  account_id    BIGINT NOT NULL REFERENCES accounts(id) ON DELETE CASCADE,
  instrument_id BIGINT NOT NULL REFERENCES instruments(id) ON DELETE CASCADE,
  quantity      NUMERIC,
  value         NUMERIC,
  cost          NUMERIC,
  currency      TEXT NOT NULL,
  as_of         TIMESTAMPTZ NOT NULL,
  PRIMARY KEY (account_id, instrument_id)
);
