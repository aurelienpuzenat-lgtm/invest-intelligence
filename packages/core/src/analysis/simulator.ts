/**
 * Simulateur de répartition d'une somme à investir.
 * Tout repose sur l'historique mensuel réel de grandes classes d'actifs :
 * 1. ce qu'aurait donné chaque répartition sur la période passée (rééquilibrage mensuel) ;
 * 2. une fourchette de résultats futurs obtenue en rejouant au hasard des mois réellement observés
 *    (« ré-échantillonnage »). Ce sont des ordres de grandeur si l'avenir ressemblait au passé, pas des prévisions.
 */

export type AssetClassId = "actions" | "obligations" | "monetaire" | "crypto";

export interface MonthlySeries { id: AssetClassId; closes: Array<{ day: string; close: number }> }

export type Allocation = Partial<Record<AssetClassId, number>>;

export interface SimInput {
  amount: number;
  horizonYears: number;
  /** Versement en une fois, ou réparti en versements mensuels égaux sur `spreadMonths` mois. */
  spreadMonths: number;
}

export interface Backtest {
  from: string;
  to: string;
  months: number;
  annualReturn: number;
  annualVolatility: number;
  maxDrawdown: number;
  worst12m: number;
  best12m: number;
  /** Valeur de 100 investis au début, mois par mois. */
  path: Array<{ day: string; value: number }>;
}

export interface Projection {
  invested: number;
  p10: number;
  p50: number;
  p90: number;
  probLoss: number;
  /** Fourchette année par année (valeur du placement). */
  fan: Array<{ year: number; invested: number; p10: number; p50: number; p90: number }>;
}

/** Mois en commun à toutes les séries utilisées, avec le rendement mensuel de chacune. */
export function alignMonthly(series: MonthlySeries[]): { days: string[]; returns: Record<string, number[]> } {
  const maps = series.map((s) => {
    const m = new Map<string, number>();
    for (const c of s.closes) m.set(c.day.slice(0, 7), c.close); // dernier cours du mois
    return { id: s.id, m };
  });
  let months = [...(maps[0]?.m.keys() ?? [])];
  for (const { m } of maps.slice(1)) months = months.filter((k) => m.has(k));
  months.sort();
  const returns: Record<string, number[]> = {};
  for (const { id, m } of maps) {
    returns[id] = [];
    for (let i = 1; i < months.length; i++) returns[id]!.push(m.get(months[i]!)! / m.get(months[i - 1]!)! - 1);
  }
  return { days: months.slice(1), returns };
}

export function normalize(a: Allocation): Allocation {
  const total = Object.values(a).reduce((s, v) => s + (v ?? 0), 0);
  if (total <= 0) return {};
  const out: Allocation = {};
  for (const [k, v] of Object.entries(a)) if (v && v > 0) out[k as AssetClassId] = v / total;
  return out;
}

/** Rendements mensuels d'une répartition rééquilibrée chaque mois. */
export function portfolioReturns(alloc: Allocation, returns: Record<string, number[]>): number[] {
  const a = normalize(alloc);
  const ids = Object.keys(a);
  const n = Math.min(...ids.map((id) => returns[id]?.length ?? 0));
  const out: number[] = [];
  for (let i = 0; i < n; i++) out.push(ids.reduce((s, id) => s + a[id as AssetClassId]! * returns[id]![i]!, 0));
  return out;
}

export function backtest(rets: number[], days: string[]): Backtest {
  let v = 100;
  let peak = 100;
  let maxDd = 0;
  const path = [{ day: days[0] ? prevMonth(days[0]) : "", value: 100 }];
  rets.forEach((r, i) => {
    v *= 1 + r;
    peak = Math.max(peak, v);
    maxDd = Math.min(maxDd, v / peak - 1);
    path.push({ day: days[i]!, value: v });
  });
  const years = rets.length / 12;
  const roll: number[] = [];
  for (let i = 12; i < path.length; i++) roll.push(path[i]!.value / path[i - 12]!.value - 1);
  const mean = rets.reduce((s, r) => s + r, 0) / (rets.length || 1);
  const sd = Math.sqrt(rets.reduce((s, r) => s + (r - mean) ** 2, 0) / Math.max(1, rets.length - 1));
  return {
    from: path[0]!.day,
    to: days.at(-1) ?? "",
    months: rets.length,
    annualReturn: years > 0 ? (v / 100) ** (1 / years) - 1 : 0,
    annualVolatility: sd * Math.sqrt(12),
    maxDrawdown: maxDd,
    worst12m: roll.length ? Math.min(...roll) : 0,
    best12m: roll.length ? Math.max(...roll) : 0,
    path,
  };
}

function prevMonth(ym: string): string {
  const [y, m] = ym.split("-").map(Number) as [number, number];
  return m === 1 ? `${y - 1}-12` : `${y}-${String(m - 1).padStart(2, "0")}`;
}

/** Générateur pseudo-aléatoire déterministe : mêmes paramètres → mêmes résultats. */
function rng(seed: number) {
  let s = seed >>> 0;
  return () => {
    s = (s + 0x6d2b79f5) >>> 0;
    let t = s;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

const quantile = (sorted: number[], q: number) => sorted[Math.min(sorted.length - 1, Math.max(0, Math.round(q * (sorted.length - 1))))]!;

/**
 * Rejoue des blocs de 12 mois consécutifs tirés au hasard dans l'historique (garde l'enchaînement
 * des bonnes et mauvaises années), sur la durée choisie, avec les versements prévus.
 */
export function project(rets: number[], input: SimInput, paths = 2000, seed = 42): Projection {
  const months = Math.max(1, Math.round(input.horizonYears * 12));
  const spread = Math.max(1, Math.min(months, Math.round(input.spreadMonths)));
  const per = input.amount / spread;
  const rand = rng(seed);
  const block = Math.min(12, rets.length);
  const finals: number[] = [];
  const yearly: number[][] = Array.from({ length: Math.ceil(months / 12) }, () => []);
  for (let p = 0; p < paths; p++) {
    let v = 0;
    let start = 0;
    for (let m = 0; m < months; m++) {
      if (m % block === 0) start = Math.floor(rand() * (rets.length - block + 1));
      if (m < spread) v += per;
      v *= 1 + rets[start + (m % block)]!;
      if ((m + 1) % 12 === 0 || m === months - 1) yearly[Math.ceil((m + 1) / 12) - 1]!.push(v);
    }
    finals.push(v);
  }
  finals.sort((a, b) => a - b);
  const fan = yearly.map((vals, i) => {
    const s = [...vals].sort((a, b) => a - b);
    const monthsDone = Math.min(months, (i + 1) * 12);
    return { year: i + 1, invested: per * Math.min(spread, monthsDone), p10: quantile(s, 0.1), p50: quantile(s, 0.5), p90: quantile(s, 0.9) };
  });
  return {
    invested: input.amount,
    p10: quantile(finals, 0.1),
    p50: quantile(finals, 0.5),
    p90: quantile(finals, 0.9),
    probLoss: finals.filter((v) => v < input.amount).length / finals.length,
    fan,
  };
}

/** Répartitions types, à visée pédagogique (pas un conseil personnalisé). */
export const MODEL_ALLOCATIONS: Array<{ id: string; label: string; description: string; alloc: Allocation; minYears: number }> = [
  {
    id: "prudente", label: "Prudente", minYears: 2,
    description: "Surtout des obligations et du monétaire : variations plus faibles, rendement attendu plus faible.",
    alloc: { actions: 0.2, obligations: 0.6, monetaire: 0.2 },
  },
  {
    id: "equilibree", label: "Équilibrée", minYears: 5,
    description: "Moitié actions, moitié placements plus stables : compromis entre croissance et variations.",
    alloc: { actions: 0.5, obligations: 0.4, monetaire: 0.1 },
  },
  {
    id: "dynamique", label: "Dynamique", minYears: 8,
    description: "Majorité d'actions et une petite part de crypto : potentiel plus élevé, baisses fortes possibles.",
    alloc: { actions: 0.8, obligations: 0.15, crypto: 0.05 },
  },
];
