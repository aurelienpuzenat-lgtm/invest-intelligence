import { scoreStock, type StockScore } from "@ii/core";
import { sql } from "../db.js";
import { FINNHUB_SUFFIX, finnhubMetrics, finnhubProfile, type FinnhubProfile } from "../providers/finnhub.js";
import { cached } from "./market.js";
import { computeDashboard } from "./portfolio.js";
import { getProviderKey } from "./settings.js";

const SOURCE = "Finnhub (finnhub.io), indicateurs financiers publiés par l'entreprise";
const METRIC_TTL = 24 * 3600_000;
const PROFILE_TTL = 7 * 24 * 3600_000;

export interface AnalysisTarget {
  symbol: string | null;
  name: string;
  held: boolean;
  weight: number | null;
  instrumentId: number | null;
  watchId: number | null;
  isin: string | null;
  symbolGuessed: boolean;
}

/** Symbole Finnhub d'un titre détenu : choix manuel, sinon déduit du marché de cotation utilisé pour les cours. */
function finnhubSymbolOf(i: { analysis_symbol: string | null; price_provider: string | null; price_symbol: string | null; symbol: string | null; isin: string | null }) {
  if (i.analysis_symbol) return { symbol: i.analysis_symbol, guessed: false };
  if (i.price_provider === "twelvedata" && i.price_symbol) {
    const [sym, mic] = i.price_symbol.split("|");
    if (sym && mic && mic in FINNHUB_SUFFIX) return { symbol: `${sym}${FINNHUB_SUFFIX[mic]}`, guessed: true };
  }
  if (i.symbol && (!i.isin || i.isin.startsWith("US"))) return { symbol: i.symbol, guessed: true };
  return { symbol: null, guessed: true };
}

export async function analysisTargets(userId: number): Promise<AnalysisTarget[]> {
  const dash = await computeDashboard(userId);
  const held = dash.positions.filter((p) => p.assetClass === "stock" && p.quantity > 0);
  const ids = held.map((p) => p.instrumentId);
  const insts = ids.length
    ? await sql<{ id: number; analysis_symbol: string | null; price_provider: string | null; price_symbol: string | null; symbol: string | null; isin: string | null }[]>`
        SELECT id, analysis_symbol, price_provider, price_symbol, symbol, isin FROM instruments WHERE id IN ${sql(ids)}`
    : [];
  const byId = new Map(insts.map((i) => [Number(i.id), i]));
  const out: AnalysisTarget[] = held.map((p) => {
    const i = byId.get(p.instrumentId);
    const s = i ? finnhubSymbolOf(i) : { symbol: null, guessed: true };
    return { symbol: s.symbol, name: p.name, held: true, weight: p.weight, instrumentId: p.instrumentId, watchId: null, isin: p.isin, symbolGuessed: s.guessed };
  });
  const heldSymbols = new Set(out.map((t) => t.symbol));
  const watch = await sql<{ id: number; symbol: string; name: string | null }[]>`SELECT id, symbol, name FROM watchlist WHERE user_id = ${userId} ORDER BY added_at`;
  for (const w of watch) {
    if (heldSymbols.has(w.symbol)) continue;
    out.push({ symbol: w.symbol, name: w.name ?? w.symbol, held: false, weight: null, instrumentId: null, watchId: Number(w.id), isin: null, symbolGuessed: false });
  }
  return out;
}

interface CacheRow { data: unknown; fetched_at: Date }

async function readCache(keys: string[]) {
  if (keys.length === 0) return new Map<string, CacheRow>();
  const rows = await sql<(CacheRow & { key: string })[]>`SELECT key, data, fetched_at FROM market_cache WHERE key IN ${sql(keys)}`;
  return new Map(rows.map((r) => [r.key, r]));
}

export interface AnalysisRow extends AnalysisTarget {
  profile: FinnhubProfile | null;
  result: StockScore | null;
  fetchedAt: string | null;
  status: "ok" | "pending" | "no-symbol" | "no-data";
}

/** Résultats à partir du cache (rapide). Les titres sans données sont « en attente » jusqu'à l'actualisation. */
export async function analysisOverview(userId: number) {
  const hasKey = !!(await getProviderKey(userId, "finnhub"));
  const targets = await analysisTargets(userId);
  const cache = await readCache(targets.filter((t) => t.symbol).flatMap((t) => [`fh:metric:${t.symbol}`, `fh:profile:${t.symbol}`]));
  const rows: AnalysisRow[] = targets.map((t) => {
    if (!t.symbol) return { ...t, profile: null, result: null, fetchedAt: null, status: "no-symbol" };
    const m = cache.get(`fh:metric:${t.symbol}`);
    const p = cache.get(`fh:profile:${t.symbol}`);
    if (!m) return { ...t, profile: (p?.data as FinnhubProfile | null) ?? null, result: null, fetchedAt: null, status: "pending" };
    const metrics = m.data as Record<string, number | string | null>;
    const result = scoreStock(metrics);
    return {
      ...t,
      name: (p?.data as FinnhubProfile | null)?.name ?? t.name,
      profile: (p?.data as FinnhubProfile | null) ?? null,
      result,
      fetchedAt: m.fetched_at.toISOString(),
      status: Object.keys(metrics).length === 0 ? "no-data" : "ok",
    };
  });
  rows.sort((a, b) => (b.result?.score ?? -1) - (a.result?.score ?? -1));
  return { source: SOURCE, hasKey, refreshing, lastRefresh, rows };
}

let refreshing = false;
let lastRefresh: { at: string; message: string } | null = null;

/** Télécharge les indicateurs manquants ou périmés (plus de 24 h). Respecte la limite gratuite de 60 appels/minute. */
export async function refreshAnalysis(userId: number, force = false): Promise<string> {
  if (refreshing) return "Actualisation déjà en cours";
  const key = await getProviderKey(userId, "finnhub");
  if (!key) throw new Error("Clé Finnhub manquante : ajoute-la dans Paramètres › Fournisseurs de données (gratuite).");
  refreshing = true;
  let ok = 0;
  const errors: string[] = [];
  try {
    const symbols = [...new Set((await analysisTargets(userId)).map((t) => t.symbol).filter((s): s is string => !!s))];
    for (const sym of symbols) {
      try {
        await cached(`fh:profile:${sym}`, force ? 0 : PROFILE_TTL, async () => (await finnhubProfile(key, sym)) ?? {}, SOURCE);
        await cached(`fh:metric:${sym}`, force ? 0 : METRIC_TTL, () => finnhubMetrics(key, sym), SOURCE);
        ok++;
      } catch (e) {
        errors.push(`${sym} : ${(e as Error).message}`);
        if (/quota|429/.test((e as Error).message)) break;
      }
    }
    const message = `${ok}/${symbols.length} titre(s) à jour${errors.length ? ` ; erreurs : ${errors.slice(0, 5).join(" ; ")}` : ""}`;
    lastRefresh = { at: new Date().toISOString(), message };
    return message;
  } finally {
    refreshing = false;
  }
}

/** Détail d'un titre : télécharge les données si absentes (2 appels, quelques secondes). */
export async function analysisDetail(userId: number, symbol: string) {
  const key = await getProviderKey(userId, "finnhub");
  if (!key) throw new Error("Clé Finnhub manquante : ajoute-la dans Paramètres (gratuite).");
  const profile = await cached(`fh:profile:${symbol}`, PROFILE_TTL, async () => (await finnhubProfile(key, symbol)) ?? {}, SOURCE);
  const metrics = await cached(`fh:metric:${symbol}`, METRIC_TTL, () => finnhubMetrics(key, symbol), SOURCE);
  const m = metrics.data as Record<string, number | string | null>;
  const pick = (k: string) => (typeof m[k] === "number" ? (m[k] as number) : null);
  return {
    symbol,
    source: SOURCE,
    fetchedAt: metrics.fetchedAt,
    stale: metrics.stale,
    error: metrics.error,
    profile: profile.data as FinnhubProfile,
    result: scoreStock(m),
    facts: {
      marketCap: pick("marketCapitalization"),
      high52: pick("52WeekHigh"),
      low52: pick("52WeekLow"),
      dividendYield: pick("dividendYieldIndicatedAnnual") ?? pick("currentDividendYieldTTM"),
    },
  };
}
