-- Cache des données de marché publiques (CoinGecko…) : évite de dépasser les quotas gratuits.
CREATE TABLE IF NOT EXISTS market_cache (
  key        TEXT PRIMARY KEY,
  data       JSONB NOT NULL,
  source     TEXT NOT NULL,
  fetched_at TIMESTAMPTZ NOT NULL DEFAULT now()
);

-- Alertes déclenchées (historique + anti-doublon via dedupe_key).
CREATE TABLE IF NOT EXISTS alert_events (
  id          BIGSERIAL PRIMARY KEY,
  user_id     BIGINT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  rule        TEXT NOT NULL,
  dedupe_key  TEXT NOT NULL,
  title       TEXT NOT NULL,
  message     TEXT NOT NULL,
  sent_via    TEXT,          -- 'telegram' ou NULL (affichée seulement dans l'application)
  send_error  TEXT,
  created_at  TIMESTAMPTZ NOT NULL DEFAULT now(),
  UNIQUE (user_id, dedupe_key)
);
CREATE INDEX IF NOT EXISTS alert_events_user_created ON alert_events (user_id, created_at DESC);
