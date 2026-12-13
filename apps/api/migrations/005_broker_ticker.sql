-- Ticker brut du courtier (ex. Trading 212 « MCp_EQ »), utile pour retrouver la place de cotation.
ALTER TABLE instruments ADD COLUMN IF NOT EXISTS broker_ticker TEXT;
