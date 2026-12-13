import { getJson } from "../providers/http.js";
import { cached } from "./market.js";
import { getProviderKey } from "./settings.js";

const SOURCE = "Finnhub (finnhub.io), calendrier des introductions en Bourse";
const TTL = 6 * 3600_000;

export interface IpoRow {
  date: string | null;
  name: string;
  symbol: string | null;
  exchange: string | null;
  status: "expected" | "priced" | "filed" | "withdrawn" | "other";
  priceLow: number | null;
  priceHigh: number | null;
  shares: number | null;
  totalValue: number | null;
}

const num = (v: unknown) => (typeof v === "number" && Number.isFinite(v) && v > 0 ? v : null);
const day = (d: Date) => d.toISOString().slice(0, 10);

/** « 10.00-12.00 » ou « 15 » → fourchette de prix. */
function parsePrice(p: unknown): [number | null, number | null] {
  if (typeof p === "number") return [num(p), num(p)];
  if (typeof p !== "string" || !p.trim()) return [null, null];
  const parts = p.split("-").map((x) => Number(x.trim())).filter((x) => Number.isFinite(x) && x > 0);
  if (parts.length === 0) return [null, null];
  return [Math.min(...parts), Math.max(...parts)];
}

export function mapIpo(r: Record<string, unknown>): IpoRow {
  const [lo, hi] = parsePrice(r.price);
  const st = String(r.status ?? "").toLowerCase();
  return {
    date: typeof r.date === "string" && r.date ? r.date : null,
    name: String(r.name ?? r.symbol ?? "Société sans nom"),
    symbol: typeof r.symbol === "string" && r.symbol ? r.symbol : null,
    exchange: typeof r.exchange === "string" && r.exchange ? r.exchange : null,
    status: (["expected", "priced", "filed", "withdrawn"].includes(st) ? st : "other") as IpoRow["status"],
    priceLow: lo,
    priceHigh: hi,
    shares: num(r.numberOfShares),
    totalValue: num(r.totalSharesValue),
  };
}

/** Introductions des 30 derniers jours et des 3 prochains mois (données en cache 6 h). */
export async function ipoCalendar(userId: number, force = false) {
  const key = await getProviderKey(userId, "finnhub");
  if (!key) return { hasKey: false, source: SOURCE, fetchedAt: null, stale: false, error: null, from: null, to: null, rows: [] as IpoRow[] };
  const now = new Date();
  const from = day(new Date(now.getTime() - 30 * 86_400_000));
  const to = day(new Date(now.getTime() + 90 * 86_400_000));
  const c = await cached(
    `fh:ipo:${from.slice(0, 10)}`,
    force ? 5 * 60_000 : TTL,
    async () => {
      const r = await getJson<{ ipoCalendar?: Record<string, unknown>[] }>("Finnhub", `https://finnhub.io/api/v1/calendar/ipo?from=${from}&to=${to}`, { "X-Finnhub-Token": key });
      return (r.ipoCalendar ?? []).map(mapIpo);
    },
    SOURCE,
  );
  const rows = [...c.data].sort((a, b) => (a.date ?? "9999").localeCompare(b.date ?? "9999"));
  return { hasKey: true, source: SOURCE, fetchedAt: c.fetchedAt, stale: c.stale, error: c.error, from, to, rows };
}
