-- Invest Intelligence : schéma initial (phase 1)

CREATE TABLE IF NOT EXISTS users (
  id            BIGSERIAL PRIMARY KEY,
  email         TEXT NOT NULL UNIQUE,
  password_hash TEXT NOT NULL,
  created_at    TIMESTAMPTZ NOT NULL DEFAULT now()
);

CREATE TABLE IF NOT EXISTS sessions (
  id          TEXT PRIMARY KEY,           -- hash SHA-256 du jeton de session
  user_id     BIGINT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  created_at  TIMESTAMPTZ NOT NULL DEFAULT now(),
  expires_at  TIMESTAMPTZ NOT NULL
);

-- Comptes courtier. Les clés API sont chiffrées (AES-256-GCM) ; aucun mot de passe n'est stocké.
CREATE TABLE IF NOT EXISTS accounts (
  id               BIGSERIAL PRIMARY KEY,
  user_id          BIGINT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  platform         TEXT NOT NULL CHECK (platform IN ('trading212','bitpanda')),
  name             TEXT NOT NULL,
  currency         TEXT NOT NULL DEFAULT 'EUR',
  api_key_enc      TEXT,
  api_secret_enc   TEXT,
  last_sync_at     TIMESTAMPTZ,
  last_sync_status TEXT,
  created_at       TIMESTAMPTZ NOT NULL DEFAULT now(),
  UNIQUE (user_id, platform, name)
);

CREATE TABLE IF NOT EXISTS instruments (
  id              BIGSERIAL PRIMARY KEY,
  key             TEXT NOT NULL UNIQUE,     -- ISIN, ou "crypto:BTC", "T212:XXX"
  isin            TEXT,
  symbol          TEXT,
  name            TEXT,
  asset_class     TEXT NOT NULL,
  currency        TEXT,
  sector          TEXT,
  sector_source   TEXT,
  country         TEXT,
  country_source  TEXT,
  price_provider  TEXT,                     -- 'twelvedata' | 'fmp' | 'coingecko' | 'manual' | NULL
  price_symbol    TEXT,                     -- symbole chez le fournisseur (ex. "AIR:Euronext", "bitcoin")
  price_status    TEXT,                     -- message lisible sur l'état de la récupération des cours
  created_at      TIMESTAMPTZ NOT NULL DEFAULT now()
);

CREATE TABLE IF NOT EXISTS transactions (
  id             BIGSERIAL PRIMARY KEY,
  account_id     BIGINT NOT NULL REFERENCES accounts(id) ON DELETE CASCADE,
  external_id    TEXT NOT NULL,
  type           TEXT NOT NULL,
  executed_at    TIMESTAMPTZ NOT NULL,
  instrument_id  BIGINT REFERENCES instruments(id),
  quantity       NUMERIC,
  price          NUMERIC,
  price_currency TEXT,
  amount         NUMERIC NOT NULL,
  amount_currency TEXT NOT NULL,
  fees           NUMERIC NOT NULL DEFAULT 0,
  withholding_tax NUMERIC NOT NULL DEFAULT 0,
  note           TEXT,
  source         TEXT NOT NULL,             -- 'csv' | 'api'
  import_id      BIGINT,
  created_at     TIMESTAMPTZ NOT NULL DEFAULT now(),
  UNIQUE (account_id, external_id)
);
CREATE INDEX IF NOT EXISTS transactions_account_date ON transactions(account_id, executed_at);

CREATE TABLE IF NOT EXISTS imports (
  id           BIGSERIAL PRIMARY KEY,
  account_id   BIGINT NOT NULL REFERENCES accounts(id) ON DELETE CASCADE,
  filename     TEXT,
  source       TEXT NOT NULL,
  inserted     INT NOT NULL DEFAULT 0,
  duplicates   INT NOT NULL DEFAULT 0,
  skipped      INT NOT NULL DEFAULT 0,
  issues       JSONB NOT NULL DEFAULT '[]',
  created_at   TIMESTAMPTZ NOT NULL DEFAULT now()
);

-- Cours de clôture quotidiens (devise de l'instrument), avec provenance.
CREATE TABLE IF NOT EXISTS prices (
  instrument_id BIGINT NOT NULL REFERENCES instruments(id) ON DELETE CASCADE,
  day           DATE NOT NULL,
  close         NUMERIC NOT NULL,
  currency      TEXT NOT NULL,
  provider      TEXT NOT NULL,
  fetched_at    TIMESTAMPTZ NOT NULL DEFAULT now(),
  PRIMARY KEY (instrument_id, day)
);

-- Derniers cours fournis par les courtiers (positions en direct).
CREATE TABLE IF NOT EXISTS live_quotes (
  instrument_id BIGINT PRIMARY KEY REFERENCES instruments(id) ON DELETE CASCADE,
  price         NUMERIC NOT NULL,
  currency      TEXT NOT NULL,
  value_eur     NUMERIC,
  quantity      NUMERIC,
  provider      TEXT NOT NULL,
  as_of         TIMESTAMPTZ NOT NULL
);

-- Taux de change de référence BCE : 1 EUR = rate unités de la devise.
CREATE TABLE IF NOT EXISTS fx_rates (
  day      DATE NOT NULL,
  currency TEXT NOT NULL,
  rate     NUMERIC NOT NULL,
  provider TEXT NOT NULL DEFAULT 'ecb',
  PRIMARY KEY (day, currency)
);

-- Réglages (profil investisseur, clés de fournisseurs chiffrées…).
CREATE TABLE IF NOT EXISTS settings (
  user_id    BIGINT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  key        TEXT NOT NULL,
  value      JSONB NOT NULL,
  updated_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  PRIMARY KEY (user_id, key)
);

-- Journal des tâches automatiques (fraîcheur des données, erreurs, quotas).
CREATE TABLE IF NOT EXISTS job_runs (
  id          BIGSERIAL PRIMARY KEY,
  job         TEXT NOT NULL,
  started_at  TIMESTAMPTZ NOT NULL DEFAULT now(),
  finished_at TIMESTAMPTZ,
  status      TEXT NOT NULL DEFAULT 'running',
  message     TEXT
);
CREATE INDEX IF NOT EXISTS job_runs_job ON job_runs(job, started_at DESC);
