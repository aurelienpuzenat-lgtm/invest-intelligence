import type { AssetClass } from "@ii/core";
import { sql } from "../db.js";
import { upsertInstrument } from "../services/importer.js";
import { getJson } from "./http.js";

const BASE = "https://api.public.bitpanda.com/v1";

interface Money { value: string }
interface BpPosition { asset_id: string; balance: Money; currency_balance: Money; invested_amount?: Money }
interface BpAsset { id: string; name: string; symbol: string; isin: string | null; group: string | null; type: string | null }

function classOf(a: BpAsset): AssetClass | "fiat" {
  const t = `${a.type ?? ""} ${a.group ?? ""}`.toUpperCase();
  if (t.includes("FIAT")) return "fiat";
  if (t.includes("CRYPTO")) return "crypto";
  if (t.includes("ETF")) return "etf";
  if (t.includes("STOCK") || t.includes("EQUITY")) return "stock";
  if (t.includes("METAL")) return "metal";
  if (t.includes("COMMODIT")) return "commodity";
  if (t.includes("INDEX")) return "fund";
  return "other";
}

export async function bitpandaCheck(key: string) {
  return getJson<unknown>("Bitpanda", `${BASE}/portfolio`, { "x-api-key": key });
}

/** Positions en direct (clé en lecture seule) : met à jour la valeur de chaque actif en EUR. */
export async function syncBitpandaPositions(key: string): Promise<number> {
  const headers = { "x-api-key": key };
  const { data } = await getJson<{ data: BpPosition[] }>("Bitpanda", `${BASE}/portfolio`, headers);
  const held = data.filter((p) => Number(p.balance.value) > 0);
  if (held.length === 0) return 0;
  const ids = held.map((p) => p.asset_id).join(",");
  const assets = await getJson<{ data: BpAsset[] }>("Bitpanda", `${BASE}/assets?id=${encodeURIComponent(ids)}&page_size=200`, headers);
  const byId = new Map(assets.data.map((a) => [a.id, a]));
  const now = new Date();
  let n = 0;
  for (const p of held) {
    const a = byId.get(p.asset_id);
    if (!a) continue;
    const cls = classOf(a);
    if (cls === "fiat") continue;
    const symbol = a.symbol.toUpperCase();
    const id = await upsertInstrument({ key: `${cls}:${symbol}`, isin: a.isin, symbol, name: a.name, assetClass: cls, currency: "EUR" });
    const qty = Number(p.balance.value);
    const valueEur = Number(p.currency_balance.value);
    await sql`
      INSERT INTO live_quotes (instrument_id, price, currency, value_eur, quantity, provider, as_of)
      VALUES (${id}, ${qty > 0 ? valueEur / qty : 0}, 'EUR', ${valueEur}, ${qty}, 'Bitpanda', ${now})
      ON CONFLICT (instrument_id) DO UPDATE SET price = EXCLUDED.price, currency = EXCLUDED.currency,
        value_eur = EXCLUDED.value_eur, quantity = EXCLUDED.quantity, provider = EXCLUDED.provider, as_of = EXCLUDED.as_of`;
    n++;
  }
  return n;
}
