import { scoreStock, type StockScore } from "@ii/core";
import { sql } from "../db.js";
import { FINNHUB_SUFFIX, finnhubMetrics, finnhubProfile, finnhubSearch, type FinnhubProfile } from "../providers/finnhub.js";
import { ProviderError } from "../providers/http.js";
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

export type InstRow = {
  id: number; name: string | null; asset_class: string; analysis_symbol: string | null; price_provider: string | null;
  price_symbol: string | null; symbol: string | null; isin: string | null; broker_ticker: string | null;
};

/** Suffixe de place de cotation des tickers Trading 212 (« MCp_EQ » = Paris) → suffixe Finnhub. */
const T212_SUFFIX: Record<string, string> = { p: ".PA", d: ".DE", l: ".L", a: ".AS", m: ".MI", e: ".MC", z: ".SW", b: ".BR", s: ".ST", h: ".HE", o: ".OL", c: ".CO", v: ".VI" };
/** Pays de l'ISIN → place principale (dernier recours). */
const ISIN_SUFFIX: Record<string, string> = { US: "", FR: ".PA", DE: ".DE", NL: ".AS", IT: ".MI", ES: ".MC", GB: ".L", CH: ".SW", BE: ".BR", SE: ".ST", FI: ".HE", NO: ".OL", DK: ".CO", AT: ".VI", PT: ".LS", IE: ".IR", CA: ".TO" };

/** Symbole Finnhub d'un titre détenu : choix manuel, puis place de cotation connue, puis ticker du courtier, puis pays de l'ISIN. */
export function finnhubSymbolOf(i: InstRow): { symbol: string | null; guessed: boolean } {
  if (i.analysis_symbol) return { symbol: i.analysis_symbol, guessed: false };
  if (i.price_provider === "twelvedata" && i.price_symbol) {
    const [sym, mic] = i.price_symbol.split("|");
    if (sym && mic && mic in FINNHUB_SUFFIX) return { symbol: `${sym}${FINNHUB_SUFFIX[mic]}`, guessed: true };
  }
  const t = i.broker_ticker ?? (i.symbol && /_/.test(i.symbol) ? i.symbol : null);
  if (t) {
    const us = /^([A-Z0-9.]+)_US_EQ$/.exec(t);
    if (us) return { symbol: us[1]!.replace(/\./g, "-"), guessed: true };
    const eu = /^([A-Z0-9]+)([a-z])_EQ$/.exec(t);
    if (eu && eu[2]! in T212_SUFFIX) return { symbol: `${eu[1]}${T212_SUFFIX[eu[2]!]}`, guessed: true };
  }
  const base = i.symbol?.split("_")[0]?.replace(/[a-z]+$/, "") ?? null;
  if (base) {
    const cc = i.isin?.slice(0, 2) ?? "US";
    if (cc in ISIN_SUFFIX) return { symbol: `${base}${ISIN_SUFFIX[cc]}`, guessed: true };
  }
  return { symbol: null, guessed: true };
}

export interface Skipped { etf: number; crypto: number; other: number; names: string[] }

/** Titres à analyser : positions issues des imports CSV et positions synchronisées par API, plus la liste de suivi. */
export async function analysisTargets(userId: number): Promise<{ targets: AnalysisTarget[]; skipped: Skipped; heldCount: number }> {
  const dash = await computeDashboard(userId);
  const weights = new Map<number, number>();
  for (const p of dash.positions) if (p.quantity > 0) weights.set(p.instrumentId, p.weight);

  // Positions en direct (API) : comptent même sans historique importé.
  const live = await sql<{ instrument_id: number; value_eur: number | null }[]>`SELECT instrument_id, value_eur FROM live_quotes WHERE quantity > 0`;
  const liveIds = live.map((l) => Number(l.instrument_id)).filter((id) => !weights.has(id));
  const liveTotal = live.reduce((s, l) => s + (l.value_eur ?? 0), 0);
  const ids = [...weights.keys(), ...liveIds];
  const insts = ids.length
    ? await sql<InstRow[]>`SELECT id, name, asset_class, analysis_symbol, price_provider, price_symbol, symbol, isin, broker_ticker FROM instruments WHERE id IN ${sql(ids)}`
    : [];

  const skipped: Skipped = { etf: 0, crypto: 0, other: 0, names: [] };
  const targets: AnalysisTarget[] = [];
  for (const i of insts) {
    const id = Number(i.id);
    if (i.asset_class !== "stock") {
      if (i.asset_class === "etf") skipped.etf++;
      else if (i.asset_class === "crypto") skipped.crypto++;
      else skipped.other++;
      continue;
    }
    const s = finnhubSymbolOf(i);
    let weight = weights.get(id) ?? null;
    if (weight === null && liveTotal > 0) {
      const v = live.find((l) => Number(l.instrument_id) === id)?.value_eur;
      weight = v ? v / Math.max(liveTotal, dash.totals.value) : null;
    }
    targets.push({ symbol: s.symbol, name: i.name ?? i.symbol ?? i.isin ?? `#${id}`, held: true, weight, instrumentId: id, watchId: null, isin: i.isin, symbolGuessed: s.guessed });
  }
  const heldSymbols = new Set(targets.map((t) => t.symbol));
  const watch = await sql<{ id: number; symbol: string; name: string | null }[]>`SELECT id, symbol, name FROM watchlist WHERE user_id = ${userId} ORDER BY added_at`;
  for (const w of watch) {
    if (heldSymbols.has(w.symbol)) continue;
    targets.push({ symbol: w.symbol, name: w.name ?? w.symbol, held: false, weight: null, instrumentId: null, watchId: Number(w.id), isin: null, symbolGuessed: false });
  }
  return { targets, skipped, heldCount: insts.length };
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
  reason?: string;
}

/** Résultats à partir du cache (rapide). Les titres sans données sont « en attente » jusqu'à l'actualisation. */
export async function analysisOverview(userId: number) {
  const hasKey = !!(await getProviderKey(userId, "finnhub"));
  const { targets, skipped, heldCount } = await analysisTargets(userId);
  const cache = await readCache(targets.filter((t) => t.symbol).flatMap((t) => [`fh:metric:${t.symbol}`, `fh:profile:${t.symbol}`]));
  const rows: AnalysisRow[] = targets.map((t) => {
    if (!t.symbol) return { ...t, profile: null, result: null, fetchedAt: null, status: "no-symbol" };
    const m = cache.get(`fh:metric:${t.symbol}`);
    const p = cache.get(`fh:profile:${t.symbol}`);
    if (!m) return { ...t, profile: (p?.data as FinnhubProfile | null) ?? null, result: null, fetchedAt: null, status: "pending" };
    const metrics = m.data as Record<string, number | string | null>;
    if (typeof metrics.__error === "string") {
      return { ...t, profile: null, result: null, fetchedAt: m.fetched_at.toISOString(), status: "no-data", reason: metrics.__error };
    }
    const result = scoreStock(metrics);
    return {
      ...t,
      name: (p?.data as FinnhubProfile | null)?.name ?? t.name,
      profile: (p?.data as FinnhubProfile | null) ?? null,
      result,
      fetchedAt: m.fetched_at.toISOString(),
      status: Object.keys(metrics).length === 0 ? "no-data" : "ok",
      reason: Object.keys(metrics).length === 0 ? "Finnhub ne publie aucun indicateur pour ce symbole" : undefined,
    };
  });
  rows.sort((a, b) => (b.result?.score ?? -1) - (a.result?.score ?? -1));
  return { source: SOURCE, hasKey, refreshing, lastRefresh, rows, skipped, heldCount };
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
  let notCovered = 0;
  const errors: string[] = [];
  try {
    const { targets } = await analysisTargets(userId);
    // Titres sans symbole : recherche Finnhub par ISIN.
    for (const t of targets.filter((x) => !x.symbol && x.isin && x.instrumentId)) {
      try {
        const found = (await finnhubSearch(key, t.isin!))[0];
        if (found) {
          await sql`UPDATE instruments SET analysis_symbol = ${found.symbol} WHERE id = ${t.instrumentId} AND analysis_symbol IS NULL`;
          t.symbol = found.symbol;
        }
      } catch { /* on continue */ }
    }
    const symbols = [...new Set(targets.map((t) => t.symbol).filter((s): s is string => !!s))];
    for (const sym of symbols) {
      try {
        await cached(`fh:profile:${sym}`, force ? 0 : PROFILE_TTL, async () => (await finnhubProfile(key, sym)) ?? {}, SOURCE);
        await cached(`fh:metric:${sym}`, force ? 0 : METRIC_TTL, () => finnhubMetrics(key, sym), SOURCE);
        ok++;
      } catch (e) {
        const msg = (e as Error).message;
        const status = e instanceof ProviderError ? e.status : undefined;
        if (status === 403 || status === 404) {
          // Symbole non couvert par l'offre gratuite : on le mémorise 24 h pour ne pas le redemander.
          const reason = status === 403 ? "Non couvert par l'offre gratuite de Finnhub" : "Symbole introuvable chez Finnhub";
          await sql`INSERT INTO market_cache (key, data, source, fetched_at) VALUES (${`fh:metric:${sym}`}, ${sql.json({ __error: reason })}, ${SOURCE}, now())
            ON CONFLICT (key) DO UPDATE SET data = EXCLUDED.data, fetched_at = EXCLUDED.fetched_at`;
          notCovered++;
          continue;
        }
        errors.push(`${sym} : ${msg}`);
        if (status === 429 || /quota/.test(msg)) break;
      }
    }
    const message = `${ok}/${symbols.length} titre(s) à jour${notCovered ? `, ${notCovered} non couvert(s) par l'offre gratuite` : ""}${errors.length ? ` ; erreurs : ${errors.slice(0, 5).join(" ; ")}` : ""}`;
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
