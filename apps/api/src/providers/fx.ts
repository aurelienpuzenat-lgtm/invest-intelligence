import { sql } from "../db.js";
import { getJson } from "./http.js";

/**
 * Taux de référence de la Banque centrale européenne via Frankfurter (gratuit, sans clé).
 * Stockés comme "1 EUR = rate devise".
 */
export async function updateFxRates(currencies: string[], fromDay: string): Promise<number> {
  const wanted = [...new Set(currencies.map(normalizeCurrency).filter((c) => c !== "EUR"))];
  if (wanted.length === 0) return 0;
  const [last] = await sql<{ day: string }[]>`SELECT max(day)::text AS day FROM fx_rates`;
  const start = last?.day && last.day > fromDay ? last.day : fromDay;
  const url = `https://api.frankfurter.dev/v1/${start}..?base=EUR&symbols=${wanted.join(",")}`;
  const data = await getJson<{ rates: Record<string, Record<string, number>> }>("BCE (Frankfurter)", url);
  let n = 0;
  for (const [day, rates] of Object.entries(data.rates)) {
    for (const [cur, rate] of Object.entries(rates)) {
      await sql`INSERT INTO fx_rates (day, currency, rate) VALUES (${day}, ${cur}, ${rate})
                ON CONFLICT (day, currency) DO UPDATE SET rate = EXCLUDED.rate`;
      n++;
    }
  }
  return n;
}

/** GBX/GBp (pence) → GBP. */
export function normalizeCurrency(c: string): string {
  if (c === "GBX" || c === "GBp") return "GBP";
  return c.toUpperCase();
}

export function currencyFactor(c: string): number {
  return c === "GBX" || c === "GBp" ? 0.01 : 1;
}

/** Table des taux en mémoire, avec report du dernier taux connu (week-ends, jours fériés). */
export class FxBook {
  private byCur = new Map<string, Array<[string, number]>>();
  static async load(): Promise<FxBook> {
    const book = new FxBook();
    const rows = await sql<{ day: string; currency: string; rate: number }[]>`SELECT day, currency, rate FROM fx_rates ORDER BY day`;
    for (const r of rows) {
      const list = book.byCur.get(r.currency) ?? [];
      list.push([r.day, Number(r.rate)]);
      book.byCur.set(r.currency, list);
    }
    return book;
  }
  /** Convertit un montant dans `currency` en EUR à la date `day`. null si aucun taux connu. */
  toEur(amount: number, currency: string, day: string): number | null {
    const cur = normalizeCurrency(currency);
    const value = amount * currencyFactor(currency);
    if (cur === "EUR") return value;
    const list = this.byCur.get(cur);
    if (!list || list.length === 0) return null;
    let lo = 0;
    let hi = list.length - 1;
    if (list[0]![0] > day) return value / list[0]![1];
    while (lo < hi) {
      const mid = (lo + hi + 1) >> 1;
      if (list[mid]![0] <= day) lo = mid;
      else hi = mid - 1;
    }
    return value / list[lo]![1];
  }
}
