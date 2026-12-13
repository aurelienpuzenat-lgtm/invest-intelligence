import { applyTx, emptyLedger, sortTx, type LedgerState, type LedgerTx } from "./ledger.js";

export const DAY_MS = 86_400_000;

export function isoDay(d: Date): string {
  return d.toISOString().slice(0, 10);
}

export function addDays(day: string, n: number): string {
  return isoDay(new Date(Date.parse(`${day}T00:00:00Z`) + n * DAY_MS));
}

/** Cours en EUR par instrument et par jour, avec report du dernier cours connu. */
export class PriceBook {
  private series = new Map<string, { days: string[]; prices: number[] }>();

  set(instrumentId: string, day: string, priceEur: number): void {
    let s = this.series.get(instrumentId);
    if (!s) {
      s = { days: [], prices: [] };
      this.series.set(instrumentId, s);
    }
    // insertion triée (les ajouts sont presque toujours en fin)
    let i = s.days.length;
    while (i > 0 && (s.days[i - 1] as string) > day) i--;
    if (s.days[i - 1] === day) {
      s.prices[i - 1] = priceEur;
      return;
    }
    s.days.splice(i, 0, day);
    s.prices.splice(i, 0, priceEur);
  }

  /** Dernier cours connu à la date `day` ou avant. */
  get(instrumentId: string, day: string): { price: number; day: string } | null {
    const s = this.series.get(instrumentId);
    if (!s || s.days.length === 0) return null;
    let lo = 0;
    let hi = s.days.length - 1;
    if ((s.days[0] as string) > day) return null;
    while (lo < hi) {
      const mid = (lo + hi + 1) >> 1;
      if ((s.days[mid] as string) <= day) lo = mid;
      else hi = mid - 1;
    }
    return { price: s.prices[lo] as number, day: s.days[lo] as string };
  }

  has(instrumentId: string): boolean {
    return (this.series.get(instrumentId)?.days.length ?? 0) > 0;
  }
}

export interface SeriesPoint {
  date: string;
  /** Valeur de marché des actifs détenus, en EUR. */
  value: number;
  /** Coût de revient des actifs détenus. */
  invested: number;
  /** Flux net investi ce jour-là (achats - ventes). */
  flow: number;
  /** Vrai si au moins un actif a été valorisé avec un cours de remplacement (dernier prix de transaction). */
  estimated: boolean;
}

export interface SeriesResult {
  points: SeriesPoint[];
  ledger: LedgerState;
  /** Instruments valorisés sans aucun cours de marché. */
  missingPrices: string[];
  /** Prix unitaire (EUR) utilisé pour le dernier jour, par instrument détenu. */
  lastPrices: Map<string, { price: number; estimated: boolean }>;
}

/**
 * Reconstitue la valeur quotidienne du portefeuille à partir des transactions et des cours.
 * Quand un cours manque, on utilise le dernier prix d'achat/vente connu et le point est marqué "estimé".
 */
export function buildDailySeries(txs: LedgerTx[], prices: PriceBook, toDay: string): SeriesResult {
  const sorted = sortTx(txs);
  const ledger = emptyLedger();
  const points: SeriesPoint[] = [];
  const fallback = new PriceBook();
  const missing = new Set<string>();
  let lastPrices = new Map<string, { price: number; estimated: boolean }>();
  if (sorted.length === 0) return { points, ledger, missingPrices: [], lastPrices: new Map() };

  let day = isoDay(sorted[0]!.executedAt);
  let i = 0;
  while (day <= toDay) {
    let flow = 0;
    while (i < sorted.length && isoDay(sorted[i]!.executedAt) <= day) {
      const tx = sorted[i]!;
      if (tx.instrumentId && tx.quantity && (tx.type === "buy" || tx.type === "sell" || tx.type === "transfer_in" || tx.type === "reward")) {
        fallback.set(tx.instrumentId, isoDay(tx.executedAt), tx.amount / tx.quantity);
      }
      flow += applyTx(ledger, tx);
      i++;
    }
    let value = 0;
    let invested = 0;
    let estimated = false;
    const isLast = day >= toDay;
    const used = new Map<string, { price: number; estimated: boolean }>();
    for (const p of ledger.positions.values()) {
      if (p.quantity <= 0) continue;
      invested += p.costBasis;
      const market = prices.get(p.instrumentId, day);
      if (market) {
        value += p.quantity * market.price;
        if (isLast) used.set(p.instrumentId, { price: market.price, estimated: false });
        continue;
      }
      const fb = fallback.get(p.instrumentId, day);
      const unit = fb ? fb.price : p.costBasis / p.quantity;
      value += p.quantity * unit;
      estimated = true;
      if (!prices.has(p.instrumentId) || !fb) missing.add(p.instrumentId);
      if (isLast) used.set(p.instrumentId, { price: unit, estimated: true });
    }
    if (isLast) lastPrices = used;
    points.push({ date: day, value, invested, flow, estimated });
    day = addDays(day, 1);
  }
  return { points, ledger, missingPrices: [...missing], lastPrices };
}
