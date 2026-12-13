import { decryptSecret, encryptSecret, maskSecret } from "../crypto.js";
import { sql } from "../db.js";

export interface InvestorProfile {
  horizon: "court" | "moyen" | "long";
  risk: "prudent" | "equilibre" | "dynamique";
  capital: number | null;
  maxLinePct: number;
  maxSectorPct: number;
  maxCryptoPct: number;
  maxSpeculativePct: number;
}

/** Réglages de départ prudents, modifiables dans Paramètres. Ce n'est pas un conseil personnalisé. */
export const DEFAULT_PROFILE: InvestorProfile = {
  horizon: "long",
  risk: "equilibre",
  capital: null,
  maxLinePct: 10,
  maxSectorPct: 30,
  maxCryptoPct: 10,
  maxSpeculativePct: 10,
};

export const PROVIDERS = ["twelvedata", "coingecko", "finnhub", "groq", "anthropic"] as const;
export type ProviderName = (typeof PROVIDERS)[number];

export async function getSetting<T>(userId: number, key: string, fallback: T): Promise<T> {
  const [row] = await sql<{ value: T }[]>`SELECT value FROM settings WHERE user_id = ${userId} AND key = ${key}`;
  return row ? row.value : fallback;
}

export async function setSetting(userId: number, key: string, value: unknown): Promise<void> {
  await sql`
    INSERT INTO settings (user_id, key, value) VALUES (${userId}, ${key}, ${sql.json(value as never)})
    ON CONFLICT (user_id, key) DO UPDATE SET value = EXCLUDED.value, updated_at = now()`;
}

export async function getProviderKey(userId: number, provider: ProviderName): Promise<string | null> {
  const keys = await getSetting<Record<string, string>>(userId, "provider_keys", {});
  const enc = keys[provider];
  return enc ? decryptSecret(enc) : null;
}

export async function setProviderKey(userId: number, provider: ProviderName, key: string | null): Promise<void> {
  const keys = await getSetting<Record<string, string>>(userId, "provider_keys", {});
  if (key) keys[provider] = encryptSecret(key.trim());
  else delete keys[provider];
  await setSetting(userId, "provider_keys", keys);
}

export async function providerKeyStatus(userId: number): Promise<Record<ProviderName, string | null>> {
  const out = {} as Record<ProviderName, string | null>;
  for (const p of PROVIDERS) {
    const k = await getProviderKey(userId, p);
    out[p] = k ? maskSecret(k) : null;
  }
  return out;
}

/** Utilisateur unique de l'installation (application personnelle). */
export async function firstUserId(): Promise<number | null> {
  const [row] = await sql<{ id: number }[]>`SELECT id FROM users ORDER BY id LIMIT 1`;
  return row ? Number(row.id) : null;
}
