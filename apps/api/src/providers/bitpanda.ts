import type { AssetClass } from "@ii/core";
import { sql } from "../db.js";
import { upsertInstrument } from "../services/importer.js";
import { getJson, ProviderError } from "./http.js";
import { saveAccountPositions } from "./trading212.js";

const BASE = "https://api.public.bitpanda.com/v1";

interface Money { value?: string | number | null }
interface BpPosition { asset_id?: string; balance?: Money | null; currency_balance?: Money | null; invested_amount?: Money | null }
interface BpAsset { id: string; name?: string | null; symbol?: string | null; isin?: string | null; group?: string | null; type?: string | null }

const num = (m: Money | null | undefined): number => {
  const n = Number(m?.value);
  return Number.isFinite(n) ? n : 0;
};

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

/**
 * Vérifie la clé : portefeuille (permission « balance ») et liste des actifs (permission « trading »,
 * en lecture seule, nécessaire pour connaître le nom de chaque actif).
 */
export async function bitpandaCheck(key: string) {
  const headers = { "x-api-key": key };
  try {
    await getJson<unknown>("Bitpanda", `${BASE}/portfolio`, headers);
  } catch (e) {
    if (e instanceof ProviderError && e.status === 401)
      throw new ProviderError("Bitpanda", "clé refusée. Vérifie qu'elle a bien la permission « Balance » (lecture) et qu'elle a été copiée en entier.", 401);
    throw e;
  }
  try {
    await getJson<unknown>("Bitpanda", `${BASE}/assets?page_size=1`, headers);
  } catch (e) {
    if (e instanceof ProviderError && e.status === 401)
      throw new ProviderError("Bitpanda", "il manque la permission « Trading » (lecture seule, sert à lire le nom des actifs). Crée une clé avec « Balance » et « Trading », sans « Trading-write ».", 401);
    throw e;
  }
}

/** Détails des actifs, par petits lots ; en cas de refus d'un lot, un appel par actif. */
async function fetchAssets(ids: string[], headers: Record<string, string>): Promise<BpAsset[]> {
  const out: BpAsset[] = [];
  for (let i = 0; i < ids.length; i += 20) {
    const chunk = ids.slice(i, i + 20);
    try {
      const r = await getJson<{ data: BpAsset[] }>("Bitpanda", `${BASE}/assets?id=${chunk.join(",")}&page_size=${chunk.length}`, headers);
      out.push(...r.data);
    } catch (e) {
      if (!(e instanceof ProviderError) || e.status !== 400) throw e;
      for (const id of chunk) {
        const r = await getJson<{ data: BpAsset[] }>("Bitpanda", `${BASE}/assets?id=${id}`, headers);
        out.push(...r.data);
      }
    }
  }
  return out;
}

/** Positions en direct (clé en lecture seule) : met à jour la valeur de chaque actif en EUR. */
export async function syncBitpandaPositions(key: string, accountId?: number): Promise<number> {
  const headers = { "x-api-key": key };
  const { data } = await getJson<{ data: BpPosition[] }>("Bitpanda", `${BASE}/portfolio`, headers);
  const held = (data ?? []).filter((p): p is BpPosition & { asset_id: string } => !!p.asset_id && num(p.balance) > 0);
  if (held.length === 0) return 0;
  const assets = await fetchAssets([...new Set(held.map((p) => p.asset_id))], headers);
  const byId = new Map(assets.map((a) => [a.id, a]));
  const now = new Date();
  let n = 0;
  let cash = 0;
  const snapshot: Array<{ id: number; qty: number | null; value: number | null; cost: number | null; currency: string }> = [];
  for (const p of held) {
    const a = byId.get(p.asset_id);
    if (!a) {
      console.warn(`[Bitpanda] actif ${p.asset_id} introuvable dans /assets : ignoré`);
      continue;
    }
    const cls = classOf(a);
    if (cls === "fiat") {
      cash += num(p.currency_balance); // portefeuilles en euros ou autres devises, valorisés en EUR
      continue;
    }
    const symbol = (a.symbol ?? "").trim().toUpperCase();
    if (!symbol) {
      console.warn(`[Bitpanda] actif ${a.id} sans symbole : ignoré`);
      continue;
    }
    const id = await upsertInstrument({ key: `${cls}:${symbol}`, isin: a.isin ?? null, symbol, name: a.name ?? symbol, assetClass: cls, currency: "EUR" });
    const qty = num(p.balance);
    const valueEur = num(p.currency_balance);
    const invested = num(p.invested_amount);
    snapshot.push({ id, qty, value: valueEur, cost: invested > 0 ? invested : null, currency: "EUR" });
    await sql`
      INSERT INTO live_quotes (instrument_id, price, currency, value_eur, quantity, provider, as_of)
      VALUES (${id}, ${qty > 0 ? valueEur / qty : 0}, 'EUR', ${valueEur}, ${qty}, 'Bitpanda', ${now})
      ON CONFLICT (instrument_id) DO UPDATE SET price = EXCLUDED.price, currency = EXCLUDED.currency,
        value_eur = EXCLUDED.value_eur, quantity = EXCLUDED.quantity, provider = EXCLUDED.provider, as_of = EXCLUDED.as_of`;
    n++;
  }
  if (accountId !== undefined) {
    await saveAccountPositions(accountId, snapshot, now);
    const investments = snapshot.reduce((s, r) => s + (r.value ?? 0), 0);
    await sql`
      INSERT INTO account_snapshots (account_id, currency, cash, cash_detail, investments_value, total_cost, unrealized_pnl, realized_pnl, source, as_of)
      VALUES (${accountId}, 'EUR', ${cash}, NULL, ${investments}, NULL, NULL, NULL, 'Bitpanda (API)', ${now})
      ON CONFLICT (account_id) DO UPDATE SET currency = EXCLUDED.currency, cash = EXCLUDED.cash, cash_detail = EXCLUDED.cash_detail,
        investments_value = EXCLUDED.investments_value, total_cost = NULL, unrealized_pnl = NULL, realized_pnl = NULL, source = EXCLUDED.source, as_of = EXCLUDED.as_of`;
  }
  return n;
}
