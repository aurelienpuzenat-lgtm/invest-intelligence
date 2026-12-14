import { alignMonthly, backtest, MODEL_ALLOCATIONS, normalize, portfolioReturns, project, type Allocation, type AssetClassId, type MonthlySeries } from "@ii/core";
import { fetchYahooMonthly } from "../providers/yahoo.js";
import { accountsOverview } from "./accounts.js";
import { cached } from "./market.js";
import { simIdeas } from "./simIdeas.js";

const SOURCE = "Yahoo Finance (finance.yahoo.com), cours mensuels ajustés des dividendes, service non officiel";
const TTL = 7 * 24 * 3600_000;

/** Chaque classe d'actifs est représentée par un fonds indiciel coté (ETF) très diffusé, avec une solution de secours. */
export const CLASSES: Array<{ id: AssetClassId; label: string; proxies: Array<{ symbol: string; name: string }> }> = [
  { id: "actions", label: "Actions monde", proxies: [{ symbol: "IWDA.AS", name: "ETF iShares Core MSCI World (euros)" }, { symbol: "URTH", name: "ETF iShares MSCI World (dollars)" }] },
  { id: "obligations", label: "Obligations zone euro", proxies: [{ symbol: "IEAG.AS", name: "ETF iShares Core Euro Aggregate Bond (euros)" }, { symbol: "AGG", name: "ETF iShares Core US Aggregate Bond (dollars)" }] },
  { id: "monetaire", label: "Monétaire (épargne court terme)", proxies: [{ symbol: "XEON.DE", name: "ETF Xtrackers EUR Overnight Rate Swap (euros)" }, { symbol: "BIL", name: "ETF SPDR Bloomberg 1-3 Month T-Bill (dollars)" }] },
  { id: "crypto", label: "Cryptomonnaies (bitcoin)", proxies: [{ symbol: "BTC-EUR", name: "Bitcoin en euros" }, { symbol: "BTC-USD", name: "Bitcoin en dollars" }] },
];

interface Loaded { id: AssetClassId; label: string; symbol: string | null; name: string | null; currency: string | null; fetchedAt: string | null; first: string | null; last: string | null; closes: MonthlySeries["closes"]; error: string | null }

async function loadClass(c: (typeof CLASSES)[number]): Promise<Loaded> {
  const errors: string[] = [];
  for (const p of c.proxies) {
    try {
      const r = await cached(`sim:yahoo:${p.symbol}`, TTL, () => fetchYahooMonthly(p.symbol), SOURCE);
      if (r.data.closes.length < 36) throw new Error("historique trop court");
      return { id: c.id, label: c.label, symbol: p.symbol, name: p.name, currency: r.data.currency, fetchedAt: r.fetchedAt, first: r.data.closes[0]!.day, last: r.data.closes.at(-1)!.day, closes: r.data.closes, error: null };
    } catch (e) {
      errors.push(`${p.symbol} : ${(e as Error).message}`);
    }
  }
  return { id: c.id, label: c.label, symbol: null, name: null, currency: null, fetchedAt: null, first: null, last: null, closes: [], error: errors.join(" ; ") };
}

const TO_CLASS: Record<string, AssetClassId | "autres"> = { Actions: "actions", ETF: "actions", "Fonds et indices": "actions", Cryptomonnaies: "crypto", Liquidités: "monetaire" };

export interface SimRequest { amount: number; horizonYears: number; spreadMonths: number; custom?: Allocation | null }

export async function simulate(userId: number, req: SimRequest) {
  const loaded = await Promise.all(CLASSES.map(loadClass));
  const byId = new Map(loaded.map((l) => [l.id, l]));

  const run = (id: string, label: string, description: string, alloc: Allocation, minYears: number | null) => {
    const a = normalize(alloc);
    const ids = Object.keys(a) as AssetClassId[];
    const missing = ids.filter((i) => !byId.get(i)?.closes.length);
    if (!ids.length || missing.length)
      return { id, label, description, alloc: a, error: `Historique indisponible pour : ${missing.map((m) => byId.get(m)?.label ?? m).join(", ") || "aucune classe choisie"}.`, backtest: null, projection: null, warnings: [] as string[] };
    const { days, returns } = alignMonthly(ids.map((i) => ({ id: i, closes: byId.get(i)!.closes })));
    const rets = portfolioReturns(a, returns);
    const bt = backtest(rets, days);
    const proj = project(rets, req);
    const warnings: string[] = [];
    if (minYears !== null && req.horizonYears < minYears)
      warnings.push(`Horizon de ${req.horizonYears} an${req.horizonYears > 1 ? "s" : ""} : cette répartition est en général envisagée pour ${minYears} ans ou plus, car une baisse peut durer plusieurs années.`);
    if (bt.months < 120) warnings.push(`Historique court (${Math.round(bt.months / 12)} ans) : la fourchette est encore moins fiable.`);
    if ((a.crypto ?? 0) > 0) warnings.push("La part crypto a connu des baisses de plus de 70 % dans le passé, et sa forte hausse historique a peu de chances de se répéter à l'identique.");
    return { id, label, description, alloc: a, error: null, backtest: bt, projection: proj, warnings };
  };

  const profiles = MODEL_ALLOCATIONS.map((m) => run(m.id, m.label, m.description, m.alloc, m.minYears));
  const custom = req.custom && Object.values(req.custom).some((v) => (v ?? 0) > 0) ? run("perso", "Ma répartition", "La répartition que tu as choisie.", req.custom, null) : null;

  // Portefeuille actuel, regroupé dans les mêmes grandes classes (facultatif : n'empêche pas la simulation).
  let current: { total: number; asOf: string; split: Record<string, number> } | null = null;
  try {
    const o = await accountsOverview(userId);
    if (o.totals.total > 0) {
      const split: Record<string, number> = {};
      for (const c of o.byClass) {
        const k = TO_CLASS[c.label] ?? "autres";
        split[k] = (split[k] ?? 0) + c.value;
      }
      current = { total: o.totals.total, asOf: o.asOf, split };
    }
  } catch { /* comptes non disponibles */ }

  let ideas = null;
  try {
    ideas = await simIdeas(userId);
  } catch { /* exemples facultatifs */ }

  return {
    input: req,
    ideas,
    source: SOURCE,
    classes: loaded.map(({ closes: _c, ...l }) => l),
    profiles,
    custom,
    current,
  };
}
