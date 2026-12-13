-- Liste de suivi (actions non détenues à analyser) et symbole Finnhub choisi pour chaque titre.
CREATE TABLE IF NOT EXISTS watchlist (
  id         BIGSERIAL PRIMARY KEY,
  user_id    BIGINT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  symbol     TEXT NOT NULL,          -- symbole Finnhub (ex. AAPL, MC.PA)
  name       TEXT,
  added_at   TIMESTAMPTZ NOT NULL DEFAULT now(),
  UNIQUE (user_id, symbol)
);
ALTER TABLE instruments ADD COLUMN IF NOT EXISTS analysis_symbol TEXT;  -- symbole Finnhub forcé à la main
