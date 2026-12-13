import { cryptoFlags, stockFlags, type Flag } from "@ii/core";
import { analysisOverview } from "./analysis.js";
import { cryptoOverview } from "./market.js";
import { sql } from "../db.js";

export interface FlagRow {
  kind: "stock" | "crypto";
  name: string;
  symbol: string | null;
  held: boolean;
  weight: number | null;
  flags: Flag[];
  status: "ok" | "pending" | "no-data";
  reason: string | null;
  source: string;
  fetchedAt: string | null;
}

/** Signaux d'alerte factuels sur les actions (détenues et suivies) et les cryptos détenues. */
export async function flagsOverview(userId: number) {
  const a = await analysisOverview(userId);
  const symbols = a.rows.map((r) => r.symbol).filter((s): s is string => !!s);
  const metrics = symbols.length
    ? await sql<{ key: string; data: Record<string, number | string | null> }[]>`SELECT key, data FROM market_cache WHERE key IN ${sql(symbols.map((s) => `fh:metric:${s}`))}`
    : [];
  const bySym = new Map(metrics.map((m) => [m.key.slice("fh:metric:".length), m.data]));

  const stocks: FlagRow[] = a.rows.map((r) => {
    const m = r.symbol ? bySym.get(r.symbol) : undefined;
    const base = { kind: "stock" as const, name: r.name, symbol: r.symbol, held: r.held, weight: r.weight, source: a.source, fetchedAt: r.fetchedAt };
    if (!m) return { ...base, flags: [], status: r.status === "no-symbol" ? "no-data" : "pending", reason: r.status === "no-symbol" ? "Symbole inconnu (à indiquer dans Analyse des actions)" : null };
    if (typeof m.__error === "string" || Object.keys(m).length === 0) return { ...base, flags: [], status: "no-data", reason: typeof m.__error === "string" ? m.__error : "Aucun indicateur publié" };
    return { ...base, flags: stockFlags(m), status: "ok", reason: null };
  });

  let cryptos: FlagRow[] = [];
  let cryptoError: string | null = null;
  try {
    const c = await cryptoOverview(userId);
    cryptos = c.markets.coins
      .filter((x) => x.held)
      .map((x) => ({
        kind: "crypto" as const,
        name: x.name,
        symbol: x.symbol,
        held: true,
        weight: null,
        flags: cryptoFlags(x),
        status: "ok" as const,
        reason: null,
        source: c.source,
        fetchedAt: c.markets.fetchedAt,
      }));
  } catch (e) {
    cryptoError = (e as Error).message;
  }

  const rank = (r: FlagRow) => r.flags.filter((f) => f.severity === "eleve").length * 10 + r.flags.length;
  return {
    hasKey: a.hasKey,
    refreshing: a.refreshing,
    stocks: stocks.sort((x, y) => rank(y) - rank(x)),
    cryptos: cryptos.sort((x, y) => rank(y) - rank(x)),
    cryptoError,
    pendingStocks: stocks.filter((s) => s.status === "pending").length,
  };
}
