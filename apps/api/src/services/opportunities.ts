import { computeScenarios, type Close, type ScenarioResult } from "@ii/core";
import { sql } from "../db.js";
import { fetchCoinGeckoDaily, findCoinGeckoId } from "../providers/coingecko.js";
import { FINNHUB_SUFFIX } from "../providers/finnhub.js";
import { fetchTwelveDataDaily } from "../providers/twelvedata.js";
import { analysisOverview, finnhubSymbolOf, type InstRow } from "./analysis.js";
import { fetchYahooDaily, YAHOO_SOURCE } from "../providers/yahoo.js";
import { lastJobRun } from "./jobs.js";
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
  /** Symbole Yahoo Finance (secours pour les actions et ETF, notamment européens). */
  yahoo: string | null;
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
    ? await sql<InstRow[]>`
        SELECT id, name, symbol, isin, asset_class, price_provider, price_symbol, analysis_symbol, broker_ticker FROM instruments WHERE id IN ${sql(ids)}`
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
    const yahoo = isCrypto ? null : finnhubSymbolOf(i).symbol;
    const symbol = i.symbol?.split("_")[0] ?? i.name ?? "?";
    const loadable = !!src || !!yahoo;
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
      yahoo,
      reason: loadable
        ? null
        : isCrypto
          ? "Correspondance CoinGecko recherchée à la prochaine actualisation."
          : "Pas de correspondance de cours trouvée : indique le symbole dans Mon portefeuille (clic sur la ligne) ou dans Analyse des actions.",
      score: scores.get(`i:${id}`) ?? (i.analysis_symbol ? scores.get(`s:${i.analysis_symbol}`) : undefined) ?? null,
    });
    if (src) seen.add(src.id.split("|")[0]!.toUpperCase());
    if (yahoo) seen.add(yahoo.split(".")[0]!.toUpperCase());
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
      yahoo: w.symbol,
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
      yahoo: g.ticker!.replace(/\./g, "-"),
      reason: null,
      score: g.result.score,
    });
  }
  return out;
}

const PEPITES_IN_OPP = 10;

/** Un titre peut-il être chargé ? */
const loadable = (t: Target) => (t.kind === "crypto" ? !!t.source : !!t.source || !!t.yahoo);
/** Clé de cache de l'historique : une par crypto, une par action (quel que soit le fournisseur qui a répondu). */
const cacheKey = (t: Target) =>
  t.kind === "crypto" ? `hist:coingecko:${t.source!.id}` : `hist:stock:${(t.yahoo ?? t.source!.id.replace("|", ".")).toUpperCase()}`;
const ERRORS_KEY = "opp:errors";

async function saveHistory(key: string, data: History, source: string) {
  await sql`INSERT INTO market_cache (key, data, source, fetched_at) VALUES (${key}, ${sql.json(data as never)}, ${source}, now())
    ON CONFLICT (key) DO UPDATE SET data = EXCLUDED.data, source = EXCLUDED.source, fetched_at = EXCLUDED.fetched_at`;
}

/** Historique déjà enregistré pour le portefeuille (table des cours), s'il est assez long et récent. */
async function storedHistory(instrumentId: number): Promise<History | null> {
  const rows = await sql<{ day: string; close: number; currency: string }[]>`
    SELECT day::text AS day, close, currency FROM prices WHERE instrument_id = ${instrumentId} AND day > now() - interval '400 days' ORDER BY day`;
  if (rows.length < 120) return null;
  const last = rows[rows.length - 1]!;
  if (Date.now() - Date.parse(last.day) > 7 * 86_400_000) return null;
  return { currency: last.currency, closes: rows.map((r) => ({ day: r.day, close: Number(r.close) })) };
}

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
    const list = all.filter(loadable);
    const from = new Date(Date.now() - 400 * 86_400_000).toISOString().slice(0, 10);
    const [fresh] = await sql<{ keys: string[] | null }[]>`
      SELECT array_agg(key) AS keys FROM market_cache WHERE key LIKE 'hist:%' AND fetched_at > now() - make_interval(secs => ${TTL / 1000})`;
    const freshKeys = new Set(fresh?.keys ?? []);
    const errorsByKey: Record<string, string> = {};
    let ok = 0;
    let tdBlocked = false; // quota Twelve Data atteint : on passe directement au secours
    for (const t of list) {
      const key = cacheKey(t);
      if (freshKeys.has(key)) {
        ok++;
        continue;
      }
      const attempts: string[] = [];
      try {
        if (t.kind === "crypto") {
          await saveHistory(key, { currency: "EUR", closes: await fetchCoinGeckoDaily(cgKey, t.source!.id, 365) }, CG_SOURCE);
          ok++;
          continue;
        }
        // 1. Cours déjà enregistrés pour le portefeuille.
        if (t.instrumentId) {
          const h = await storedHistory(t.instrumentId);
          if (h) {
            const [src] = await sql<{ provider: string }[]>`SELECT provider FROM prices WHERE instrument_id = ${t.instrumentId} ORDER BY day DESC LIMIT 1`;
            await saveHistory(key, h, `${src?.provider ?? "Cours du portefeuille"}, cours de clôture quotidiens`);
            ok++;
            continue;
          }
        }
        // 2. Twelve Data (offre gratuite : surtout les places américaines).
        if (tdKey && t.source && !tdBlocked) {
          try {
            const h = await fetchTwelveDataDaily(tdKey, t.source.id, from);
            if (h.closes.length >= 60) {
              await saveHistory(key, h, TD_SOURCE);
              ok++;
              continue;
            }
            attempts.push(`Twelve Data : seulement ${h.closes.length} cours`);
          } catch (e) {
            const msg = (e as Error).message;
            attempts.push(
              /grow|pro plan|venture|available starting|upgrade/i.test(msg)
                ? "Twelve Data : non couvert par l'offre gratuite"
                : `Twelve Data : ${msg.replace(/^\[Twelve Data\] /, "").replace(/\*\*/g, "")}`,
            );
            if (/quota|credits/i.test(msg)) tdBlocked = true;
          }
        } else if (!tdKey) attempts.push("pas de clé Twelve Data");
        // 3. Yahoo Finance (secours, toutes places).
        if (t.yahoo) {
          try {
            const h = await fetchYahooDaily(t.yahoo);
            if (h.closes.length >= 60) {
              await saveHistory(key, h, YAHOO_SOURCE);
              ok++;
              continue;
            }
            attempts.push(`Yahoo Finance : seulement ${h.closes.length} cours`);
          } catch (e) {
            attempts.push(`Yahoo Finance : ${(e as Error).message.replace(/^\[Yahoo Finance\] /, "")}`);
          }
        }
      } catch (e) {
        attempts.push((e as Error).message);
      }
      errorsByKey[t.key] = attempts.join(" ; ") || "aucune source n'a répondu";
    }
    await saveHistory(ERRORS_KEY, errorsByKey as never, "Invest Intelligence");
    const errors = Object.entries(errorsByKey).map(([k, m]) => `${list.find((t) => t.key === k)?.symbol ?? k} : ${m}`);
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
  status: "ok" | "pending" | "no-source" | "short" | "error";
  reason: string | null;
  result: ScenarioResult | null;
}

export async function opportunitiesOverview(userId: number, horizonMonths: number) {
  const list = await targets(userId);
  const keys = [...list.filter(loadable).map(cacheKey), ERRORS_KEY];
  const cache = keys.length
    ? new Map(
        (await sql<{ key: string; data: History; source: string; fetched_at: Date }[]>`SELECT key, data, source, fetched_at FROM market_cache WHERE key IN ${sql(keys)}`).map(
          (r) => [r.key, r],
        ),
      )
    : new Map<string, { key: string; data: History; source: string; fetched_at: Date }>();

  const errors = (cache.get(ERRORS_KEY)?.data ?? {}) as unknown as Record<string, string>;
  let pending = 0;
  const rows: OpportunityRow[] = list.map((t) => {
    const base = { key: t.key, name: t.name, symbol: t.symbol, kind: t.kind, held: t.held, origin: t.origin, weight: t.weight, score: t.score, chart: [] as Close[] };
    if (!loadable(t)) return { ...base, currency: null, source: null, fetchedAt: null, status: "no-source", reason: t.reason, result: null };
    const c = cache.get(cacheKey(t));
    const failure = errors[t.key] ?? null;
    if ((!c || Date.now() - c.fetched_at.getTime() > TTL) && !failure) pending++;
    if (!c)
      return failure
        ? { ...base, currency: null, source: null, fetchedAt: null, status: "error", reason: `Cours introuvables (${failure}).`, result: null }
        : { ...base, currency: null, source: null, fetchedAt: null, status: "pending", reason: null, result: null };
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

  const [pep] = await sql<{ n: number }[]>`SELECT count(*)::int AS n FROM market_cache WHERE key = 'pepites:v1'`;
  return {
    hasPepites: (pep?.n ?? 0) > 0,
    hasTwelveDataKey: !!(await getProviderKey(userId, "twelvedata")),
    lastRun: await lastJobRun("opportunites"),
    refreshing,
    lastRefresh,
    pending,
    horizonMonths,
    rows,
  };
}
