import { computeScenarios, type Close, type ScenarioResult } from "@ii/core";
import { sql } from "../db.js";
import { fetchCoinGeckoDaily, findCoinGeckoId } from "../providers/coingecko.js";
import { FINNHUB_SUFFIX } from "../providers/finnhub.js";
import { fetchTwelveDataDaily } from "../providers/twelvedata.js";
import { analysisOverview } from "./analysis.js";
import { lastJobRun } from "./jobs.js";
import { cached } from "./market.js";
import { computeDashboard } from "./portfolio.js";
import { getProviderKey } from "./settings.js";

const TTL = 20 * 3600_000;
const TD_SOURCE = "Twelve Data (twelvedata.com), cours de clôture quotidiens";
const CG_SOURCE = "CoinGecko (coingecko.com), cours quotidiens en euros";

interface Target {
  key: string;
  name: string;
  symbol: string;
  kind: "stock" | "crypto";
  held: boolean;
  origin: "detenu" | "suivi" | "pepite";
  weight: number | null;
  /** Instrument détenu dont la correspondance crypto reste à trouver. */
  instrumentId?: number;
  /** Symbole Twelve Data « SYM|MIC » ou identifiant CoinGecko. */
  source: { provider: "twelvedata" | "coingecko"; id: string } | null;
  reason: string | null;
  score: number | null;
}

interface History { currency: string; closes: Close[] }

const MIC_BY_SUFFIX = Object.fromEntries(Object.entries(FINNHUB_SUFFIX).filter(([, s]) => s).map(([mic, s]) => [s, mic]));

/** Symbole Finnhub de la liste de suivi (ex. MC.PA) → symbole Twelve Data (MC|XPAR). */
function tdFromFinnhub(sym: string): string {
  const m = /^(.+)(\.[A-Z]{1,2})$/.exec(sym);
  if (m && MIC_BY_SUFFIX[m[2]!]) return `${m[1]}|${MIC_BY_SUFFIX[m[2]!]}`;
  return sym.replace(/-/g, ".");
}

async function targets(userId: number): Promise<Target[]> {
  const dash = await computeDashboard(userId);
  const scores = new Map<string, number>();
  try {
    const a = await analysisOverview(userId);
    for (const r of a.rows) {
      if (r.result?.score === null || r.result?.score === undefined) continue;
      if (r.instrumentId) scores.set(`i:${r.instrumentId}`, r.result.score);
      if (r.symbol) scores.set(`s:${r.symbol}`, r.result.score);
    }
  } catch {
    /* notes facultatives */
  }

  const weights = new Map<number, number>();
  for (const p of dash.positions) if (p.quantity > 0) weights.set(p.instrumentId, p.weight);
  const live = await sql<{ instrument_id: number }[]>`SELECT instrument_id FROM live_quotes WHERE quantity > 0`;
  const ids = [...new Set([...weights.keys(), ...live.map((l) => Number(l.instrument_id))])];
  const insts = ids.length
    ? await sql<{ id: number; name: string | null; symbol: string | null; asset_class: string; price_provider: string | null; price_symbol: string | null; analysis_symbol: string | null; broker_ticker: string | null }[]>`
        SELECT id, name, symbol, asset_class, price_provider, price_symbol, analysis_symbol, broker_ticker FROM instruments WHERE id IN ${sql(ids)}`
    : [];

  const out: Target[] = [];
  const seen = new Set<string>();
  for (const i of insts) {
    const id = Number(i.id);
    const isCrypto = i.asset_class === "crypto";
    if (!isCrypto && !["stock", "etf", "fund"].includes(i.asset_class)) continue;
    const provider = isCrypto ? "coingecko" : "twelvedata";
    let src: Target["source"] = i.price_provider === provider && i.price_symbol ? { provider, id: i.price_symbol } : null;
    // Correspondance de secours : symbole d'analyse ou ticker américain du courtier.
    if (!src && !isCrypto) {
      const us = i.broker_ticker ? /^([A-Z0-9.]+)_US_EQ$/.exec(i.broker_ticker) : null;
      if (i.analysis_symbol) src = { provider: "twelvedata", id: tdFromFinnhub(i.analysis_symbol) };
      else if (us) src = { provider: "twelvedata", id: us[1]! };
    }
    const symbol = i.symbol?.split("_")[0] ?? i.name ?? "?";
    out.push({
      key: `i:${id}`,
      name: i.name ?? symbol,
      symbol,
      kind: isCrypto ? "crypto" : "stock",
      held: true,
      origin: "detenu",
      weight: weights.get(id) ?? null,
      instrumentId: id,
      source: src,
      reason: src
        ? null
        : isCrypto
          ? "Correspondance CoinGecko recherchée à la prochaine actualisation."
          : "Pas de correspondance de cours trouvée : indique le symbole dans Mon portefeuille (clic sur la ligne) ou dans Analyse des actions.",
      score: scores.get(`i:${id}`) ?? (i.analysis_symbol ? scores.get(`s:${i.analysis_symbol}`) : undefined) ?? null,
    });
    if (src) seen.add(src.id.split("|")[0]!.toUpperCase());
  }

  const watch = await sql<{ symbol: string; name: string | null }[]>`SELECT symbol, name FROM watchlist WHERE user_id = ${userId} ORDER BY added_at`;
  for (const w of watch) {
    const td = tdFromFinnhub(w.symbol);
    if (seen.has(td.split("|")[0]!.toUpperCase())) continue;
    out.push({
      key: `w:${w.symbol}`,
      name: w.name ?? w.symbol,
      symbol: w.symbol,
      kind: "stock",
      held: false,
      origin: "suivi",
      weight: null,
      source: { provider: "twelvedata", id: td },
      reason: null,
      score: scores.get(`s:${w.symbol}`) ?? null,
    });
    seen.add(td.split("|")[0]!.toUpperCase());
  }

  // Les meilleures pépites du marché (note d'au moins 60), pour repérer un point d'entrée éventuel.
  const [pep] = await sql<{ data: { rows?: Array<{ ticker: string | null; name: string; result: { score: number | null } }> } }[]>`
    SELECT data FROM market_cache WHERE key = 'pepites:v1'`;
  for (const g of (pep?.data.rows ?? []).filter((r) => r.ticker && (r.result.score ?? 0) >= 60).slice(0, PEPITES_IN_OPP)) {
    const t = g.ticker!.replace(/-/g, ".");
    if (seen.has(t.toUpperCase())) continue;
    seen.add(t.toUpperCase());
    out.push({
      key: `p:${t}`,
      name: g.name,
      symbol: t,
      kind: "stock",
      held: false,
      origin: "pepite",
      weight: null,
      source: { provider: "twelvedata", id: t },
      reason: null,
      score: g.result.score,
    });
  }
  return out;
}

const PEPITES_IN_OPP = 10;

const cacheKey = (s: NonNullable<Target["source"]>) => `hist:${s.provider}:${s.id}`;

let refreshing = false;
let lastRefresh: { at: string; message: string } | null = null;

/** Télécharge un an de cours pour chaque titre (8 secondes par action avec l'offre gratuite Twelve Data). */
export async function refreshOpportunities(userId: number): Promise<string> {
  if (refreshing) return "Actualisation déjà en cours";
  refreshing = true;
  try {
    const tdKey = await getProviderKey(userId, "twelvedata");
    const cgKey = await getProviderKey(userId, "coingecko");
    const all = await targets(userId);
    // Cryptos détenues sans correspondance : recherche CoinGecko, mémorisée (sert aussi aux cours du portefeuille).
    for (const t of all.filter((x) => !x.source && x.kind === "crypto" && x.instrumentId)) {
      try {
        const found = await findCoinGeckoId(cgKey, t.symbol);
        if (found) {
          await sql`UPDATE instruments SET price_provider = 'coingecko', price_symbol = ${found.id} WHERE id = ${t.instrumentId!} AND price_provider IS NULL`;
          t.source = { provider: "coingecko", id: found.id };
        }
      } catch { /* on réessaiera */ }
    }
    const list = all.filter((t) => t.source);
    const from = new Date(Date.now() - 400 * 86_400_000).toISOString().slice(0, 10);
    let ok = 0;
    const errors: string[] = [];
    for (const t of list) {
      const s = t.source!;
      if (s.provider === "twelvedata" && !tdKey) continue;
      try {
        await cached<History>(
          cacheKey(s),
          TTL,
          async () => {
            if (s.provider === "coingecko") return { currency: "EUR", closes: await fetchCoinGeckoDaily(cgKey, s.id, 365) };
            return fetchTwelveDataDaily(tdKey!, s.id, from);
          },
          s.provider === "coingecko" ? CG_SOURCE : TD_SOURCE,
        );
        ok++;
      } catch (e) {
        const msg = (e as Error).message;
        errors.push(`${t.symbol} : ${msg}`);
        if (/quota/i.test(msg)) break;
      }
    }
    const message = `${ok}/${list.length} historique(s) à jour${errors.length ? ` ; erreurs : ${errors.slice(0, 4).join(" ; ")}` : ""}`;
    lastRefresh = { at: new Date().toISOString(), message };
    return message;
  } finally {
    refreshing = false;
  }
}

export interface OpportunityRow {
  key: string;
  name: string;
  symbol: string;
  kind: "stock" | "crypto";
  held: boolean;
  origin: Target["origin"];
  weight: number | null;
  score: number | null;
  /** Cours récents pour le graphique (un point sur deux au maximum). */
  chart: Close[];
  currency: string | null;
  source: string | null;
  fetchedAt: string | null;
  status: "ok" | "pending" | "no-source" | "short";
  reason: string | null;
  result: ScenarioResult | null;
}

export async function opportunitiesOverview(userId: number, horizonMonths: number) {
  const list = await targets(userId);
  const keys = list.filter((t) => t.source).map((t) => cacheKey(t.source!));
  const cache = keys.length
    ? new Map(
        (await sql<{ key: string; data: History; source: string; fetched_at: Date }[]>`SELECT key, data, source, fetched_at FROM market_cache WHERE key IN ${sql(keys)}`).map(
          (r) => [r.key, r],
        ),
      )
    : new Map<string, { key: string; data: History; source: string; fetched_at: Date }>();

  let pending = 0;
  const rows: OpportunityRow[] = list.map((t) => {
    const base = { key: t.key, name: t.name, symbol: t.symbol, kind: t.kind, held: t.held, origin: t.origin, weight: t.weight, score: t.score, chart: [] as Close[] };
    if (!t.source) return { ...base, currency: null, source: null, fetchedAt: null, status: "no-source", reason: t.reason, result: null };
    const c = cache.get(cacheKey(t.source));
    if (!c || Date.now() - c.fetched_at.getTime() > TTL) pending++;
    if (!c) return { ...base, currency: null, source: null, fetchedAt: null, status: "pending", reason: null, result: null };
    const result = computeScenarios(c.data.closes, { horizonMonths, periodsPerYear: t.kind === "crypto" ? 365 : 252, score: t.score });
    const closes = [...c.data.closes].sort((a, b) => a.day.localeCompare(b.day)).slice(-(t.kind === "crypto" ? 365 : 252));
    const step = closes.length > 150 ? 2 : 1;
    base.chart = closes.filter((_, i) => i % step === 0 || i === closes.length - 1);
    return {
      ...base,
      currency: c.data.currency,
      source: c.source,
      fetchedAt: c.fetched_at.toISOString(),
      status: result ? "ok" : "short",
      reason: result ? null : `Historique trop court (${c.data.closes.length} cours, 60 minimum).`,
      result,
    };
  });

  // Les titres avec un signal favorable d'abord, puis par note.
  const rank = (r: OpportunityRow) =>
    (r.result?.tags.filter((t) => t.tone === "positif").length ?? -1) * 1000 - (r.result?.tags.filter((t) => t.tone === "prudence").length ?? 0) * 10 + (r.score ?? 0);
  rows.sort((a, b) => rank(b) - rank(a));

  return {
    hasTwelveDataKey: !!(await getProviderKey(userId, "twelvedata")),
    lastRun: await lastJobRun("opportunites"),
    refreshing,
    lastRefresh,
    pending,
    horizonMonths,
    rows,
  };
}
