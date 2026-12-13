import { sql } from "../db.js";
import { getJson, sleep } from "../providers/http.js";
import { analysisTargets } from "./analysis.js";
import { cached } from "./market.js";
import { getProviderKey } from "./settings.js";

const SOURCE = "Finnhub (finnhub.io), agrégateur d'actualités financières";
const COMPANY_TTL = 60 * 60_000;
const MARKET_TTL = 30 * 60_000;

export interface NewsItem {
  id: string;
  headline: string;
  summary: string;
  source: string;
  url: string;
  datetime: string;
  related: string | null;
}

type Raw = Record<string, unknown>;

function mapNews(r: Raw): NewsItem | null {
  const url = typeof r.url === "string" ? r.url : "";
  const headline = typeof r.headline === "string" ? r.headline.trim() : "";
  const ts = typeof r.datetime === "number" ? r.datetime : 0;
  if (!/^https?:\/\//.test(url) || !headline || !ts) return null;
  return {
    id: String(r.id ?? url),
    headline,
    summary: typeof r.summary === "string" ? r.summary.trim().slice(0, 600) : "",
    source: typeof r.source === "string" && r.source ? r.source : new URL(url).hostname,
    url,
    datetime: new Date(ts * 1000).toISOString(),
    related: typeof r.related === "string" && r.related ? r.related : null,
  };
}

const day = (d: Date) => d.toISOString().slice(0, 10);
let lastCall = 0;
async function fh<T>(path: string, key: string): Promise<T> {
  const wait = lastCall + 1_100 - Date.now();
  if (wait > 0) await sleep(wait);
  lastCall = Date.now();
  return getJson<T>("Finnhub", `https://finnhub.io/api/v1${path}`, { "X-Finnhub-Token": key });
}

function dedupe(items: NewsItem[]): NewsItem[] {
  const seen = new Set<string>();
  return items.filter((n) => {
    const k = n.headline.toLowerCase();
    if (seen.has(k) || seen.has(n.url)) return false;
    seen.add(k);
    seen.add(n.url);
    return true;
  });
}

let refreshing = false;

/** Télécharge les actualités des 7 derniers jours pour chaque entreprise (en arrière-plan, 60 appels/minute max). */
export async function refreshCompanyNews(userId: number): Promise<string> {
  if (refreshing) return "Déjà en cours";
  const key = await getProviderKey(userId, "finnhub");
  if (!key) throw new Error("Clé Finnhub manquante");
  refreshing = true;
  let n = 0;
  try {
    const { targets } = await analysisTargets(userId);
    const symbols = [...new Set(targets.map((t) => t.symbol).filter((s): s is string => !!s))];
    const to = new Date();
    const from = new Date(to.getTime() - 7 * 86_400_000);
    for (const sym of symbols) {
      try {
        await cached(`fh:news:${sym}`, COMPANY_TTL, async () => {
          const r = await fh<Raw[]>(`/company-news?symbol=${encodeURIComponent(sym)}&from=${day(from)}&to=${day(to)}`, key);
          return dedupe((Array.isArray(r) ? r : []).map(mapNews).filter((x): x is NewsItem => !!x)).slice(0, 15);
        }, SOURCE);
        n++;
      } catch (e) {
        const msg = (e as Error).message;
        if (/quota|429/.test(msg)) break;
        // Symbole non couvert : liste vide mémorisée pour ne pas réessayer en boucle.
        await sql`INSERT INTO market_cache (key, data, source) VALUES (${`fh:news:${sym}`}, ${sql.json([])}, ${SOURCE})
          ON CONFLICT (key) DO UPDATE SET data = EXCLUDED.data, fetched_at = now()`;
      }
    }
    return `Actualités de ${n}/${symbols.length} entreprise(s) à jour`;
  } finally {
    refreshing = false;
  }
}

export async function newsOverview(userId: number) {
  const key = await getProviderKey(userId, "finnhub");
  if (!key) return { hasKey: false, refreshing: false, needsRefresh: false, source: SOURCE, companies: [], market: null, crypto: null };

  const { targets } = await analysisTargets(userId);
  const syms = [...new Set(targets.map((t) => t.symbol).filter((s): s is string => !!s))];
  const rows = syms.length
    ? await sql<{ key: string; data: NewsItem[]; fetched_at: Date }[]>`SELECT key, data, fetched_at FROM market_cache WHERE key IN ${sql(syms.map((s) => `fh:news:${s}`))}`
    : [];
  const byKey = new Map(rows.map((r) => [r.key.slice("fh:news:".length), r]));
  const companies = targets
    .filter((t) => t.symbol)
    .map((t) => {
      const r = byKey.get(t.symbol!);
      return { symbol: t.symbol!, name: t.name, held: t.held, items: r?.data ?? [], fetchedAt: r?.fetched_at.toISOString() ?? null };
    });
  const needsRefresh = syms.some((s) => {
    const r = byKey.get(s);
    return !r || Date.now() - r.fetched_at.getTime() > COMPANY_TTL;
  });

  const general = async (category: "general" | "crypto") => {
    try {
      const c = await cached(`fh:news:cat:${category}`, MARKET_TTL, async () => {
        const r = await fh<Raw[]>(`/news?category=${category}`, key);
        return dedupe((Array.isArray(r) ? r : []).map(mapNews).filter((x): x is NewsItem => !!x)).slice(0, 40);
      }, SOURCE);
      return { items: c.data, fetchedAt: c.fetchedAt, stale: c.stale, error: c.error };
    } catch (e) {
      return { items: [] as NewsItem[], fetchedAt: null, stale: true, error: (e as Error).message };
    }
  };

  return { hasKey: true, refreshing, needsRefresh, source: SOURCE, companies, market: await general("general"), crypto: await general("crypto") };
}
