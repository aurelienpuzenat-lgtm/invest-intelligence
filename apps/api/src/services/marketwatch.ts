import { finnhubQuote } from "../providers/finnhub.js";
import { cached, cryptoOverview } from "./market.js";
import { getProviderKey } from "./settings.js";

/**
 * Indices et secteurs suivis au travers d'ETF cotés aux États-Unis (cours gratuits via Finnhub).
 * Un ETF réplique son indice : sa variation du jour en donne une bonne approximation, en dollars et aux horaires américains.
 */
export const MARKET_SYMBOLS: Array<{ symbol: string; label: string; group: "indice" | "secteur" }> = [
  { symbol: "SPY", label: "S&P 500", group: "indice" },
  { symbol: "QQQ", label: "Nasdaq 100", group: "indice" },
  { symbol: "DIA", label: "Dow Jones", group: "indice" },
  { symbol: "IWM", label: "Petites capitalisations US (Russell 2000)", group: "indice" },
  { symbol: "FEZ", label: "Euro Stoxx 50", group: "indice" },
  { symbol: "EWQ", label: "Bourse de Paris (proche du CAC 40)", group: "indice" },
  { symbol: "EWG", label: "Bourse de Francfort (proche du DAX)", group: "indice" },
  { symbol: "XLK", label: "Technologie", group: "secteur" },
  { symbol: "XLF", label: "Finance", group: "secteur" },
  { symbol: "XLV", label: "Santé", group: "secteur" },
  { symbol: "XLE", label: "Énergie", group: "secteur" },
  { symbol: "XLI", label: "Industrie", group: "secteur" },
  { symbol: "XLY", label: "Consommation (biens non essentiels)", group: "secteur" },
  { symbol: "XLP", label: "Consommation (biens essentiels)", group: "secteur" },
  { symbol: "XLC", label: "Communication et médias", group: "secteur" },
  { symbol: "XLU", label: "Services publics", group: "secteur" },
  { symbol: "XLB", label: "Matériaux", group: "secteur" },
  { symbol: "XLRE", label: "Immobilier", group: "secteur" },
];

export const QUOTE_SOURCE = "Finnhub (finnhub.io), cours des ETF qui répliquent chaque indice ou secteur";
const TTL = 10 * 60_000;

export interface MarketItem {
  symbol: string;
  label: string;
  group: "indice" | "secteur" | "crypto";
  price: number;
  currency: string;
  changePct: number | null;
  /** Heure du dernier cours. */
  time: string | null;
  held?: boolean;
}

export async function marketSnapshot(userId: number) {
  const key = await getProviderKey(userId, "finnhub");
  let quotes: { items: MarketItem[]; fetchedAt: string | null; stale: boolean; error: string | null } = { items: [], fetchedAt: null, stale: false, error: null };
  if (key) {
    try {
      const c = await cached(
        "fh:quotes:market",
        TTL,
        async () => {
          const out: MarketItem[] = [];
          for (const m of MARKET_SYMBOLS) {
            try {
              const q = await finnhubQuote(key, m.symbol);
              if (q) out.push({ ...m, price: q.c, currency: "USD", changePct: q.dp, time: q.t ? new Date(q.t * 1000).toISOString() : null });
            } catch {
              /* symbole indisponible : ignoré */
            }
          }
          if (out.length === 0) throw new Error("aucun cours reçu de Finnhub");
          return out;
        },
        QUOTE_SOURCE,
      );
      quotes = { items: c.data, fetchedAt: c.fetchedAt, stale: c.stale, error: c.error };
    } catch (e) {
      quotes.error = (e as Error).message;
    }
  }

  let crypto: { items: MarketItem[]; fetchedAt: string | null; error: string | null; source: string } = { items: [], fetchedAt: null, error: null, source: "CoinGecko" };
  try {
    const o = await cryptoOverview(userId);
    const coins = o.markets.coins.filter((c) => c.rank !== null && c.rank <= 10 || c.held);
    crypto = {
      items: coins.map((c) => ({
        symbol: c.symbol,
        label: c.name,
        group: "crypto" as const,
        price: c.price ?? 0,
        currency: "EUR",
        changePct: c.change24h,
        time: c.lastUpdated,
        held: c.held,
      })),
      fetchedAt: o.markets.fetchedAt,
      error: o.markets.error,
      source: o.source,
    };
  } catch (e) {
    crypto.error = (e as Error).message;
  }
  return { hasFinnhubKey: !!key, quoteSource: QUOTE_SOURCE, quotes, crypto };
}
