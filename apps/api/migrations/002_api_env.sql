-- Environnement de la clé API (Trading 212 : compte réel « live » ou démo « demo »).
ALTER TABLE accounts ADD COLUMN IF NOT EXISTS api_env TEXT;
