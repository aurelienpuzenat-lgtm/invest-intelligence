/**
 * Analyse des futures introductions en Bourse : comptes officiels déposés à la SEC avec le prospectus
 * (données structurées « companyfacts »), caractéristiques de l'opération, et, pour les introductions déjà
 * réalisées, l'évolution du cours depuis le prix d'introduction (à titre d'information, non noté).
 */
import { scoreIpo, type IpoScore } from "@ii/core";
import { sql } from "../db.js";
import { getJson, ProviderError, sleep } from "../providers/http.js";
import { secUserAgent } from "../providers/sec.js";
import { fetchYahooDaily, YAHOO_SOURCE } from "../providers/yahoo.js";
import { ipoCalendar, norm, type IpoRow } from "./ipo.js";
import { getSecContact } from "./pepites.js";

export const IPO_ANALYSIS_SOURCE = "SEC EDGAR (data.sec.gov), comptes déposés avec le prospectus (données structurées XBRL)";
const CACHE_KEY = (uid: number) => `ipo:analysis:${uid}`;
const TTL = 24 * 3600_000;
const MAX_ROWS = 60;

export interface IpoAccounts {
  fiscalEnd: string | null;
  currency: string | null;
  revenue: number | null;
  revenuePrev: number | null;
  netIncome: number | null;
  operatingCashFlow: number | null;
  assets: number | null;
  equity: number | null;
  cash: number | null;
}

export interface IpoAnalysis {
  key: string;
  name: string;
  cik: string | null;
  filingsUrl: string | null;
  accounts: IpoAccounts | null;
  result: IpoScore;
  sinceIpo: { ipoPrice: number; lastClose: number; lastDay: string; changePct: number; source: string } | null;
  note: string | null;
}

export const rowKey = (r: Pick<IpoRow, "symbol" | "name">) => (r.symbol ? `s:${r.symbol.toUpperCase()}` : `n:${norm(r.name)}`);

type Unit = { start?: string; end: string; val: number; fy?: number; fp?: string; form?: string; filed?: string };
type Facts = { facts?: Record<string, Record<string, { units?: Record<string, Unit[]> }>> };

const TAGS = {
  revenue: ["Revenues", "RevenueFromContractWithCustomerExcludingAssessedTax", "RevenueFromContractWithCustomerIncludingAssessedTax", "SalesRevenueNet", "Revenue", "RevenueFromContractsWithCustomers"],
  netIncome: ["NetIncomeLoss", "ProfitLoss", "NetIncomeLossAvailableToCommonStockholdersBasic"],
  ocf: ["NetCashProvidedByUsedInOperatingActivities", "CashFlowsFromUsedInOperatingActivities"],
  assets: ["Assets"],
  equity: ["StockholdersEquity", "Equity", "StockholdersEquityIncludingPortionAttributableToNoncontrollingInterest", "EquityAttributableToOwnersOfParent"],
  cash: ["CashAndCashEquivalentsAtCarryingValue", "CashAndCashEquivalents", "Cash"],
};

const days = (a: string, b: string) => (Date.parse(b) - Date.parse(a)) / 86_400_000;

/** Toutes les valeurs d'un indicateur (US GAAP ou IFRS), dans la première devise trouvée (USD de préférence). */
function series(f: Facts, tags: string[]): { unit: string; points: Unit[] } | null {
  for (const ns of ["us-gaap", "ifrs-full"]) {
    for (const t of tags) {
      const units = f.facts?.[ns]?.[t]?.units;
      if (!units) continue;
      const unit = units.USD ? "USD" : Object.keys(units).find((u) => /^[A-Z]{3}$/.test(u));
      if (unit && units[unit]?.length) return { unit, points: units[unit]! };
    }
  }
  return null;
}

/** Valeur annuelle (période de 11 à 13 mois) la plus récente, et celle de l'année d'avant. */
function annual(f: Facts, tags: string[]) {
  const s = series(f, tags);
  if (!s) return null;
  const yearly = s.points.filter((p) => p.start && days(p.start, p.end) > 330 && days(p.start, p.end) < 400);
  if (!yearly.length) return null;
  const latestEnd = yearly.map((p) => p.end).sort().at(-1)!;
  const pickEnd = (end: string) => yearly.filter((p) => p.end === end).sort((a, b) => (b.filed ?? "").localeCompare(a.filed ?? ""))[0] ?? null;
  const cur = pickEnd(latestEnd)!;
  const prevEnd = yearly.map((p) => p.end).filter((e) => Math.abs(days(e, latestEnd) - 365) < 20).sort().at(-1);
  return { unit: s.unit, end: latestEnd, val: cur.val, prev: prevEnd ? pickEnd(prevEnd)?.val ?? null : null };
}

function instant(f: Facts, tags: string[], at: string | null) {
  const s = series(f, tags);
  if (!s) return null;
  const pts = s.points.filter((p) => !p.start);
  if (!pts.length) return null;
  // Bilan à la date de clôture de l'exercice si possible, sinon le plus récent.
  const same = at ? pts.filter((p) => p.end === at) : [];
  const p = (same.length ? same : pts).sort((a, b) => a.end.localeCompare(b.end) || (a.filed ?? "").localeCompare(b.filed ?? "")).at(-1)!;
  return p.val;
}

export function accountsFromFacts(f: Facts): IpoAccounts | null {
  const rev = annual(f, TAGS.revenue);
  const ni = annual(f, TAGS.netIncome);
  if (!rev && !ni) return null;
  const end = rev?.end ?? ni?.end ?? null;
  const sameYear = (x: ReturnType<typeof annual>) => (x && (!end || x.end === end) ? x.val : null);
  return {
    fiscalEnd: end,
    currency: rev?.unit ?? ni?.unit ?? null,
    revenue: sameYear(rev),
    revenuePrev: rev?.prev ?? null,
    netIncome: sameYear(ni),
    operatingCashFlow: sameYear(annual(f, TAGS.ocf)),
    assets: instant(f, TAGS.assets, end),
    equity: instant(f, TAGS.equity, end),
    cash: instant(f, TAGS.cash, end),
  };
}

interface EftsHit { _source?: { ciks?: string[]; display_names?: string[] } }

/** Retrouve le numéro SEC d'une société à partir de son nom, via ses propres dépôts S-1 / F-1 / 424B4. */
async function findCik(ua: string, name: string): Promise<string | null> {
  const start = new Date(Date.now() - 540 * 86_400_000).toISOString().slice(0, 10);
  const end = new Date().toISOString().slice(0, 10);
  const q = encodeURIComponent(`"${name.replace(/["]/g, "")}"`);
  const r = await getJson<{ hits?: { hits?: EftsHit[] } }>(
    "SEC",
    `https://efts.sec.gov/LATEST/search-index?q=${q}&forms=S-1,F-1,424B4&dateRange=custom&startdt=${start}&enddt=${end}`,
    { "user-agent": ua },
    30_000,
  );
  const target = norm(name);
  for (const h of r.hits?.hits ?? []) {
    const names = h._source?.display_names ?? [];
    for (let i = 0; i < names.length; i++) {
      const n = norm(names[i]!.split(/\s+\(/)[0]!);
      if (n && (n === target || n.startsWith(target) || target.startsWith(n))) return h._source?.ciks?.[i] ?? null;
    }
  }
  return null;
}

async function companyFacts(ua: string, cik: string): Promise<Facts | null> {
  try {
    return await getJson<Facts>("SEC", `https://data.sec.gov/api/xbrl/companyfacts/CIK${cik.padStart(10, "0")}.json`, { "user-agent": ua }, 60_000);
  } catch (e) {
    if (e instanceof ProviderError && e.status === 404) return null; // pas encore de données structurées
    throw e;
  }
}

const mid = (r: IpoRow) => (r.priceLow !== null && r.priceHigh !== null ? (r.priceLow + r.priceHigh) / 2 : r.priceLow);
const raiseOf = (r: IpoRow) => r.totalValue ?? (mid(r) !== null && r.shares !== null ? mid(r)! * r.shares : null);

async function analyseRow(ua: string, r: IpoRow): Promise<IpoAnalysis> {
  let note: string | null = null;
  let cik = r.cik ?? null;
  if (!cik) {
    try {
      cik = await findCik(ua, r.name);
      await sleep(150);
    } catch (e) {
      note = `Recherche SEC impossible : ${(e as Error).message}`;
    }
  }
  let accounts: IpoAccounts | null = null;
  if (cik) {
    try {
      const f = await companyFacts(ua, cik);
      accounts = f ? accountsFromFacts(f) : null;
      await sleep(150);
    } catch (e) {
      note = `Comptes SEC indisponibles : ${(e as Error).message}`;
    }
  } else if (!note) note = "Société non retrouvée à la SEC (souvent une société étrangère ou un nom différent dans le dossier).";

  let sinceIpo: IpoAnalysis["sinceIpo"] = null;
  const ipoPrice = r.status === "priced" ? mid(r) : null;
  if (ipoPrice && r.symbol && r.date && r.date <= new Date().toISOString().slice(0, 10)) {
    try {
      const y = await fetchYahooDaily(r.symbol);
      const last = y.closes.at(-1);
      if (last && y.currency === "USD") sinceIpo = { ipoPrice, lastClose: last.close, lastDay: last.day, changePct: (last.close / ipoPrice - 1) * 100, source: YAHOO_SOURCE };
    } catch { /* cours non disponible : rien d'affiché */ }
  }

  const result = scoreIpo({
    revenue: accounts?.revenue ?? null,
    revenuePrev: accounts?.revenuePrev ?? null,
    netIncome: accounts?.netIncome ?? null,
    operatingCashFlow: accounts?.operatingCashFlow ?? null,
    assets: accounts?.assets ?? null,
    equity: accounts?.equity ?? null,
    currency: accounts?.currency ?? null,
    raise: raiseOf(r),
    price: mid(r),
    exchange: r.exchange,
  });
  return {
    key: rowKey(r),
    name: r.name,
    cik,
    filingsUrl: cik ? `https://www.sec.gov/cgi-bin/browse-edgar?action=getcompany&CIK=${cik}&type=&dateb=&owner=include&count=40` : null,
    accounts,
    result,
    sinceIpo,
    note,
  };
}

let running = false;

/** Lignes à analyser : à venir, dossiers déposés, et introductions des 30 derniers jours (hors retirées). */
export async function refreshIpoAnalysis(userId: number): Promise<string> {
  if (running) return "Analyse déjà en cours";
  const contact = await getSecContact(userId);
  if (!contact) throw new Error("Adresse e-mail de contact SEC non renseignée : clique sur « Utiliser mon e-mail de connexion » en haut de la page.");
  running = true;
  try {
    const ua = secUserAgent(contact);
    const cal = await ipoCalendar(userId);
    const rows = cal.rows.filter((r) => r.status !== "withdrawn").slice(0, MAX_ROWS);
    const out: IpoAnalysis[] = [];
    for (const r of rows) out.push(await analyseRow(ua, r));
    await sql`INSERT INTO market_cache (key, data, source, fetched_at) VALUES (${CACHE_KEY(userId)}, ${sql.json(out as never)}, ${IPO_ANALYSIS_SOURCE}, now())
      ON CONFLICT (key) DO UPDATE SET data = EXCLUDED.data, source = EXCLUDED.source, fetched_at = now()`;
    const scored = out.filter((a) => a.result.score !== null).length;
    return `${out.length} introductions analysées, ${scored} notées (comptes disponibles à la SEC)`;
  } finally {
    running = false;
  }
}

export async function ipoAnalysisState(userId: number) {
  const [row] = await sql<{ data: IpoAnalysis[]; fetched_at: Date }[]>`SELECT data, fetched_at FROM market_cache WHERE key = ${CACHE_KEY(userId)}`;
  return {
    running,
    fetchedAt: row?.fetched_at.toISOString() ?? null,
    needsRefresh: !row || Date.now() - row.fetched_at.getTime() > TTL,
    items: row?.data ?? [],
    source: IPO_ANALYSIS_SOURCE,
  };
}
