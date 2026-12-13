import { GEM_FILTER, gemGrowth, isGemCandidate, scoreGem, type GemFacts, type GemScore } from "@ii/core";
import { sql } from "../db.js";
import { finnhubProfile, type FinnhubProfile } from "../providers/finnhub.js";
import { sleep } from "../providers/http.js";
import { SEC_SOURCE, secFrame, secTickers, secUserAgent, type FramePoint } from "../providers/sec.js";
import { cached } from "./market.js";
import { lastJobRun } from "./jobs.js";
import { getProviderKey, getSetting, setSetting } from "./settings.js";

const CACHE_KEY = "pepites:v1";
const TTL = 7 * 24 * 3600_000;
const PROFILE_TTL = 7 * 24 * 3600_000;
const FH_SOURCE = "Finnhub (finnhub.io), indicateurs financiers publiés par l'entreprise";
/** Au-delà de 10 milliards de dollars de capitalisation, ce n'est plus une petite ou moyenne entreprise. */
const MAX_CAP_MUSD = 10_000;
const ENRICH = 40;
const KEEP = 100;

const REVENUE_TAGS = ["RevenueFromContractWithCustomerExcludingAssessedTax", "Revenues", "RevenueFromContractWithCustomerIncludingAssessedTax"];

export interface GemRow {
  cik: number;
  name: string;
  ticker: string | null;
  loc: string | null;
  fiscalEnd: string;
  filingUrl: string;
  revenue: number;
  revenuePrev: number;
  growth: number;
  facts: GemFacts;
  result: GemScore;
  marketCapMusd: number | null;
  size: "petite" | "moyenne" | null;
  industry: string | null;
  exchange: string | null;
}

export interface PepitesData {
  year: number;
  universe: number;
  candidates: number;
  excludedLarge: number;
  enriched: boolean;
  rows: GemRow[];
}

/** Dernier exercice complet : les comptes de l'année N sont presque tous publiés fin mars N+1. */
function targetYear(now = new Date()): number {
  return now.getUTCFullYear() - (now.getUTCMonth() >= 4 ? 1 : 2);
}

function filingUrl(cik: number, accn: string) {
  return `https://www.sec.gov/Archives/edgar/data/${cik}/${accn.replace(/-/g, "")}/`;
}

async function compute(userId: number): Promise<PepitesData> {
  const ua = secUserAgent(await getSecContact(userId));
  let year = targetYear();

  // Chiffre d'affaires sur deux exercices, avec le même indicateur pour les deux années.
  const loadRevenue = async (y: number) => {
    const cur: Map<number, FramePoint>[] = [];
    const prev: Map<number, FramePoint>[] = [];
    for (const tag of REVENUE_TAGS) {
      cur.push(await secFrame(ua, tag, `CY${y}`));
      prev.push(await secFrame(ua, tag, `CY${y - 1}`));
    }
    return { cur, prev };
  };
  let rev = await loadRevenue(year);
  if (rev.cur.reduce((s, m) => s + m.size, 0) < 1500) {
    year -= 1; // exercice pas encore assez publié
    rev = await loadRevenue(year);
  }

  const revenue = new Map<number, { cur: FramePoint; prev: FramePoint }>();
  REVENUE_TAGS.forEach((_, i) => {
    for (const [cik, p] of rev.cur[i]!) {
      const q = rev.prev[i]!.get(cik);
      if (q && !revenue.has(cik)) revenue.set(cik, { cur: p, prev: q });
    }
  });

  const netIncome = await secFrame(ua, "NetIncomeLoss", `CY${year}`);
  const ocf = await secFrame(ua, "NetCashProvidedByUsedInOperatingActivities", `CY${year}`);
  const assets = await secFrame(ua, "Assets", `CY${year}Q4I`);
  const liabilities = await secFrame(ua, "Liabilities", `CY${year}Q4I`);
  const equity = await secFrame(ua, "StockholdersEquity", `CY${year}Q4I`);
  const tickers = await secTickers(ua);

  let rows: GemRow[] = [];
  for (const [cik, r] of revenue) {
    const base = { revenue: r.cur.val, revenuePrev: r.prev.val };
    if (!isGemCandidate(base)) continue;
    const t = tickers.get(cik);
    if (!t) continue; // non coté (ou plus coté)
    const facts: GemFacts = {
      ...base,
      netIncome: netIncome.get(cik)?.val ?? null,
      operatingCashFlow: ocf.get(cik)?.val ?? null,
      assets: assets.get(cik)?.val ?? null,
      liabilities: liabilities.get(cik)?.val ?? null,
      equity: equity.get(cik)?.val ?? null,
    };
    const result = scoreGem(facts);
    if (result.score === null) continue;
    rows.push({
      cik,
      name: r.cur.entityName,
      ticker: t.ticker,
      loc: r.cur.loc,
      fiscalEnd: r.cur.end,
      filingUrl: filingUrl(cik, r.cur.accn),
      revenue: base.revenue,
      revenuePrev: base.revenuePrev,
      growth: gemGrowth(base)!,
      facts,
      result,
      marketCapMusd: null,
      size: null,
      industry: null,
      exchange: null,
    });
  }
  rows.sort((a, b) => b.result.score! - a.result.score! || b.growth - a.growth);
  const candidates = rows.length;

  // Capitalisation boursière (Finnhub, facultatif) pour écarter les grandes entreprises.
  const key = await getProviderKey(userId, "finnhub");
  let excludedLarge = 0;
  if (key) {
    const kept: GemRow[] = [];
    let calls = 0;
    for (const row of rows) {
      if (kept.length >= ENRICH || calls >= ENRICH * 2) {
        kept.push(row);
        continue;
      }
      try {
        const sym = row.ticker!.replace(/\./g, "-");
        const p = await cached(`fh:profile:${sym}`, PROFILE_TTL, async () => {
          calls++;
          await sleep(1100); // 60 appels par minute
          return (await finnhubProfile(key, sym)) ?? {};
        }, FH_SOURCE);
        const prof = p.data as FinnhubProfile;
        const cap = typeof prof.marketCapitalization === "number" && prof.marketCapitalization > 0 ? prof.marketCapitalization : null;
        if (cap !== null && cap > MAX_CAP_MUSD) {
          excludedLarge++;
          continue;
        }
        row.marketCapMusd = cap;
        row.size = cap === null ? null : cap < 2_000 ? "petite" : "moyenne";
        row.industry = prof.finnhubIndustry ?? null;
        row.exchange = prof.exchange ?? null;
      } catch {
        /* capitalisation indisponible : la ligne reste, sans taille */
      }
      kept.push(row);
    }
    rows = kept;
  }

  return { year, universe: revenue.size, candidates, excludedLarge, enriched: !!key, rows: rows.slice(0, KEEP) };
}

let refreshing = false;
let lastError: { at: string; message: string } | null = null;

export async function refreshPepites(userId: number): Promise<string> {
  if (refreshing) return "Analyse déjà en cours";
  refreshing = true;
  try {
    const r = await cached(CACHE_KEY, 0, () => compute(userId), SEC_SOURCE);
    if (r.error) throw new Error(r.error);
    lastError = null;
    const d = r.data;
    return `${d.universe} entreprises examinées (exercice ${d.year}), ${d.candidates} dans le filtre, ${d.rows.length} affichées`;
  } catch (e) {
    lastError = { at: new Date().toISOString(), message: (e as Error).message };
    throw e;
  } finally {
    refreshing = false;
  }
}

export async function pepitesOverview(userId: number) {
  const [row] = await sql<{ data: PepitesData; fetched_at: Date }[]>`SELECT data, fetched_at FROM market_cache WHERE key = ${CACHE_KEY}`;
  const stale = !row || Date.now() - row.fetched_at.getTime() > TTL;
  const [user] = await sql<{ email: string }[]>`SELECT email FROM users WHERE id = ${userId}`;
  const lastRun = await lastJobRun("pepites");
  return {
    lastRun,
    accountEmail: user?.email ?? null,
    source: SEC_SOURCE,
    capSource: FH_SOURCE,
    hasFinnhubKey: !!(await getProviderKey(userId, "finnhub")),
    secContact: await getSecContact(userId),
    filter: GEM_FILTER,
    maxCapMusd: MAX_CAP_MUSD,
    refreshing,
    needsRefresh: stale,
    lastError,
    fetchedAt: row?.fetched_at.toISOString() ?? null,
    data: row?.data ?? null,
  };
}

export async function getSecContact(userId: number): Promise<string | null> {
  return getSetting<string | null>(userId, "sec_contact", null);
}

export async function setSecContact(userId: number, contact: string | null) {
  await setSetting(userId, "sec_contact", contact);
}
