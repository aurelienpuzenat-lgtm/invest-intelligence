import { sql } from "../db.js";
import { getJson } from "../providers/http.js";
import { getProviderKey } from "./settings.js";

const CG = "https://api.coingecko.com/api/v3";
const SOURCE = "CoinGecko (api.coingecko.com)";
/** Durée de validité du cache : 10 minutes (quota gratuit). */
const TTL_MS = 10 * 60_000;

interface Cached<T> { data: T; fetchedAt: string; source: string }

export async function cached<T>(key: string, maxAgeMs: number, fetcher: () => Promise<T>, source = SOURCE): Promise<Cached<T> & { stale: boolean; error: string | null }> {
  const [row] = await sql<{ data: T; fetched_at: Date; source: string }[]>`SELECT data, fetched_at, source FROM market_cache WHERE key = ${key}`;
  if (row && Date.now() - row.fetched_at.getTime() < maxAgeMs) {
    return { data: row.data, fetchedAt: row.fetched_at.toISOString(), source: row.source, stale: false, error: null };
  }
  try {
    const data = await fetcher();
    const [saved] = await sql<{ fetched_at: Date }[]>`
      INSERT INTO market_cache (key, data, source, fetched_at) VALUES (${key}, ${sql.json(data as never)}, ${source}, now())
      ON CONFLICT (key) DO UPDATE SET data = EXCLUDED.data, source = EXCLUDED.source, fetched_at = EXCLUDED.fetched_at
      RETURNING fetched_at`;
    return { data, fetchedAt: saved!.fetched_at.toISOString(), source, stale: false, error: null };
  } catch (e) {
    // Données précédentes conservées, mais signalées comme anciennes.
    if (row) return { data: row.data, fetchedAt: row.fetched_at.toISOString(), source: row.source, stale: true, error: (e as Error).message };
    throw e;
  }
}

export interface CoinRow {
  id: string;
  symbol: string;
  name: string;
  image: string | null;
  rank: number | null;
  price: number | null;
  marketCap: number | null;
  volume24h: number | null;
  change1h: number | null;
  change24h: number | null;
  change7d: number | null;
  change30d: number | null;
  change1y: number | null;
  ath: number | null;
  athChangePct: number | null;
  athDate: string | null;
  circulatingSupply: number | null;
  maxSupply: number | null;
  sparkline: number[];
  lastUpdated: string | null;
  held: boolean;
}

type Raw = Record<string, unknown>;
const n = (v: unknown): number | null => (typeof v === "number" && Number.isFinite(v) ? v : null);

function mapCoin(c: Raw): Omit<CoinRow, "held"> {
  const spark = (c.sparkline_in_7d as { price?: number[] } | undefined)?.price ?? [];
  // On réduit la courbe 7 j (168 points horaires) à ~42 points pour l'affichage.
  const step = Math.max(1, Math.floor(spark.length / 42));
  return {
    id: String(c.id),
    symbol: String(c.symbol ?? "").toUpperCase(),
    name: String(c.name ?? c.id),
    image: typeof c.image === "string" ? c.image : null,
    rank: n(c.market_cap_rank),
    price: n(c.current_price),
    marketCap: n(c.market_cap),
    volume24h: n(c.total_volume),
    change1h: n(c.price_change_percentage_1h_in_currency),
    change24h: n(c.price_change_percentage_24h_in_currency) ?? n(c.price_change_percentage_24h),
    change7d: n(c.price_change_percentage_7d_in_currency),
    change30d: n(c.price_change_percentage_30d_in_currency),
    change1y: n(c.price_change_percentage_1y_in_currency),
    ath: n(c.ath),
    athChangePct: n(c.ath_change_percentage),
    athDate: typeof c.ath_date === "string" ? c.ath_date : null,
    circulatingSupply: n(c.circulating_supply),
    maxSupply: n(c.max_supply),
    sparkline: spark.filter((_, i) => i % step === 0),
    lastUpdated: typeof c.last_updated === "string" ? c.last_updated : null,
  };
}

export async function cryptoOverview(userId: number, force = false) {
  const key = await getProviderKey(userId, "coingecko");
  const headers: Record<string, string> = key ? { "x-cg-demo-api-key": key } : {};
  const ttl = force ? 60_000 : TTL_MS; // « Actualiser » : au plus une fois par minute.

  const markets = await cached("cg:markets:eur", ttl, async () => {
    const rows = await getJson<Raw[]>(
      "CoinGecko",
      `${CG}/coins/markets?vs_currency=eur&order=market_cap_desc&per_page=100&page=1&sparkline=true&price_change_percentage=1h,24h,7d,30d,1y`,
      headers,
    );
    return rows.map(mapCoin);
  });

  const global = await cached("cg:global", ttl, async () => {
    const g = (await getJson<{ data: Raw }>("CoinGecko", `${CG}/global`, headers)).data;
    const pick = (o: unknown, k: string) => n((o as Record<string, unknown> | undefined)?.[k]);
    return {
      totalMarketCapEur: pick(g.total_market_cap, "eur"),
      totalVolumeEur: pick(g.total_volume, "eur"),
      marketCapChange24h: n(g.market_cap_change_percentage_24h_usd),
      btcDominance: pick(g.market_cap_percentage, "btc"),
      ethDominance: pick(g.market_cap_percentage, "eth"),
      activeCryptos: n(g.active_cryptocurrencies),
    };
  }).catch((e: Error) => ({ data: null, fetchedAt: null, source: SOURCE, stale: true, error: e.message }));

  const trending = await cached("cg:trending", ttl, async () => {
    const t = await getJson<{ coins: Array<{ item: Raw }> }>("CoinGecko", `${CG}/search/trending`, headers);
    return t.coins.slice(0, 10).map(({ item }) => ({
      id: String(item.id),
      symbol: String(item.symbol ?? "").toUpperCase(),
      name: String(item.name ?? item.id),
      rank: n(item.market_cap_rank),
      thumb: typeof item.thumb === "string" ? item.thumb : null,
      change24h: n(((item.data as Raw | undefined)?.price_change_percentage_24h as Raw | undefined)?.eur),
    }));
  }).catch((e: Error) => ({ data: [], fetchedAt: null, source: SOURCE, stale: true, error: e.message }));

  // Cryptos détenues : identifiant CoinGecko connu, sinon symbole.
  const heldRows = await sql<{ symbol: string | null; price_symbol: string | null; price_provider: string | null }[]>`
    SELECT i.symbol, i.price_symbol, i.price_provider FROM instruments i
    WHERE i.asset_class = 'crypto' AND (
      EXISTS (SELECT 1 FROM transactions t JOIN accounts a ON a.id = t.account_id WHERE t.instrument_id = i.id AND a.user_id = ${userId})
      OR EXISTS (SELECT 1 FROM live_quotes q WHERE q.instrument_id = i.id AND q.quantity > 0))`;
  const heldIds = new Set(heldRows.filter((r) => r.price_provider === "coingecko" && r.price_symbol).map((r) => r.price_symbol!));
  const heldSymbols = new Set(heldRows.map((r) => (r.symbol ?? "").toUpperCase()).filter(Boolean));
  const coins: CoinRow[] = markets.data.map((c) => ({ ...c, held: heldIds.has(c.id) || heldSymbols.has(c.symbol) }));

  return {
    source: SOURCE,
    hasKey: !!key,
    markets: { fetchedAt: markets.fetchedAt, stale: markets.stale, error: markets.error, coins },
    global: { fetchedAt: global.fetchedAt, stale: global.stale, error: global.error, data: global.data },
    trending: { fetchedAt: trending.fetchedAt, stale: trending.stale, error: trending.error, coins: trending.data },
  };
}
