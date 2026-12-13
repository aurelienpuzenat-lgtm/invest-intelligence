import type { SeriesPoint } from "./series.js";
import { addDays } from "./series.js";

export type PeriodKey = "1D" | "7D" | "1M" | "3M" | "6M" | "1Y" | "3Y" | "ALL";

export const PERIOD_DAYS: Record<Exclude<PeriodKey, "ALL">, number> = {
  "1D": 1,
  "7D": 7,
  "1M": 30,
  "3M": 91,
  "6M": 182,
  "1Y": 365,
  "3Y": 1095,
};

export interface PeriodPerformance {
  period: PeriodKey;
  from: string;
  to: string;
  startValue: number;
  endValue: number;
  /** Achats - ventes sur la période. */
  netFlows: number;
  /** Gain ou perte en EUR, hors apports : fin - début - flux nets. */
  pnl: number;
  /**
   * Rendement pondéré par le temps (TWR) : neutralise l'effet des achats/ventes,
   * c'est la mesure à comparer avec un indice. null si non calculable.
   */
  twr: number | null;
  /** Vrai si la période contient des valorisations estimées. */
  estimated: boolean;
}

export function periodStart(points: SeriesPoint[], period: PeriodKey): string | null {
  if (points.length === 0) return null;
  const first = points[0]!.date;
  if (period === "ALL") return first;
  const last = points[points.length - 1]!.date;
  const start = addDays(last, -PERIOD_DAYS[period]);
  return start < first ? first : start;
}

/**
 * Performance sur une période.
 * Convention : les flux d'un jour sont investis en début de journée → rendement du jour
 * r = V_j / (V_{j-1} + F_j) - 1. Pour la période "origine", le point de départ vaut 0 et
 * le premier achat est neutralisé.
 */
export function computePeriod(points: SeriesPoint[], period: PeriodKey): PeriodPerformance | null {
  const from = periodStart(points, period);
  if (!from || points.length === 0) return null;
  const startIdx = points.findIndex((p) => p.date >= from);
  if (startIdx < 0) return null;
  const last = points[points.length - 1]!;
  const isAll = period === "ALL";
  const startPoint = points[startIdx]!;
  // Pour "ALL", on part d'une valeur nulle avant le premier jour.
  const startValue = isAll ? 0 : startPoint.value;
  const firstIncluded = isAll ? startIdx : startIdx + 1;

  let netFlows = 0;
  let growth = 1;
  let prev = startValue;
  let valid = false;
  let estimated = startPoint.estimated;
  for (let k = firstIncluded; k < points.length; k++) {
    const p = points[k]!;
    netFlows += p.flow;
    estimated ||= p.estimated;
    const base = prev + p.flow; // capital engagé au début du jour
    if (base > 1e-6) {
      growth *= p.value / base;
      valid = true;
    }
    prev = p.value;
  }
  const endValue = last.value;
  return {
    period,
    from,
    to: last.date,
    startValue,
    endValue,
    netFlows,
    pnl: endValue - startValue - netFlows,
    twr: valid ? growth - 1 : null,
    estimated,
  };
}

export function computeAllPeriods(points: SeriesPoint[]): PeriodPerformance[] {
  const keys: PeriodKey[] = ["1D", "7D", "1M", "3M", "6M", "1Y", "3Y", "ALL"];
  return keys.map((k) => computePeriod(points, k)).filter((x): x is PeriodPerformance => x !== null);
}
