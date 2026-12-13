import { getJson, sleep } from "./http.js";

const BASE = "https://api.coingecko.com/api/v3";
/** Offre Demo : on reste sous 30 appels/minute. */
const SPACING_MS = 2_500;
let lastCall = 0;

async function call<T>(path: string, apiKey: string | null): Promise<T> {
  const wait = lastCall + SPACING_MS - Date.now();
  if (wait > 0) await sleep(wait);
  lastCall = Date.now();
  return getJson<T>("CoinGecko", `${BASE}${path}`, apiKey ? { "x-cg-demo-api-key": apiKey } : {});
}

/** Identifiant CoinGecko d'un symbole (ex. BTC → bitcoin) : correspondance exacte la mieux classée. */
export async function findCoinGeckoId(apiKey: string | null, symbol: string): Promise<{ id: string; label: string } | null> {
  const res = await call<{ coins: Array<{ id: string; name: string; symbol: string; market_cap_rank: number | null }> }>(
    `/search?query=${encodeURIComponent(symbol)}`,
    apiKey,
  );
  const exact = res.coins.filter((c) => c.symbol.toUpperCase() === symbol.toUpperCase());
  if (exact.length === 0) return null;
  exact.sort((a, b) => (a.market_cap_rank ?? 1e9) - (b.market_cap_rank ?? 1e9));
  const best = exact[0]!;
  return { id: best.id, label: `${best.name} (rang ${best.market_cap_rank ?? "?"})` };
}

/** Cours quotidiens en EUR. L'offre Demo limite l'historique à 365 jours. */
export async function fetchCoinGeckoDaily(apiKey: string | null, id: string, days: number): Promise<Array<{ day: string; close: number }>> {
  const d = Math.max(1, Math.min(days, 365));
  const res = await call<{ prices: Array<[number, number]> }>(
    `/coins/${encodeURIComponent(id)}/market_chart?vs_currency=eur&days=${d}&interval=daily`,
    apiKey,
  );
  const byDay = new Map<string, number>();
  for (const [ms, price] of res.prices) byDay.set(new Date(ms).toISOString().slice(0, 10), price);
  return [...byDay.entries()].map(([day, close]) => ({ day, close }));
}
