import { sql } from "../db.js";
import { getJson as rawGetJson } from "../providers/http.js";
import { cached } from "./market.js";
import { getProviderKey } from "./settings.js";
import { getSecContact } from "./pepites.js";
import { secUserAgent } from "../providers/sec.js";

const FINNHUB = "Finnhub (finnhub.io)";
const NASDAQ = "Nasdaq (nasdaq.com, calendrier des IPO)";
const SEC = "SEC EDGAR (sec.gov), dossiers d'introduction déposés (S-1, F-1) et prospectus définitifs (424B4)";
const TTL = 6 * 3600_000;
/** Une réponse vide est redemandée au bout de 30 min, pour ne pas rester bloqué 6 h sur un calendrier vide. */
const EMPTY_TTL = 30 * 60_000;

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
  source?: string;
  /** Numéro d'entreprise à la SEC, quand la source le donne. */
  cik?: string | null;
}

/** Journal technique des derniers appels (sans clé ni e-mail), affiché sur la page pour diagnostiquer un calendrier vide. */
export interface IpoTrace { at: string; provider: string; url: string; ok: boolean; ms: number; detail: string }
let trace: IpoTrace[] = [];

async function getJson<T>(provider: string, url: string, headers: Record<string, string> = {}, timeoutMs?: number): Promise<T> {
  const t0 = Date.now();
  try {
    const r = await rawGetJson<T>(provider, url, headers, timeoutMs);
    const txt = JSON.stringify(r) ?? "null";
    trace.push({ at: new Date().toISOString(), provider, url, ok: true, ms: Date.now() - t0, detail: `${txt.length} caractères : ${txt.slice(0, 400)}` });
    return r;
  } catch (e) {
    trace.push({ at: new Date().toISOString(), provider, url, ok: false, ms: Date.now() - t0, detail: (e as Error).message });
    throw e;
  }
}

export interface IpoSourceStatus {
  name: string;
  used: boolean;
  count: number;
  fetchedAt: string | null;
  stale: boolean;
  error: string | null;
  note: string | null;
}

const num = (v: unknown) => (typeof v === "number" && Number.isFinite(v) && v > 0 ? v : null);
const day = (d: Date) => d.toISOString().slice(0, 10);

/** « 10.00-12.00 » ou « 15 » → fourchette de prix. */
function parsePrice(p: unknown): [number | null, number | null] {
  if (typeof p === "number") return [num(p), num(p)];
  if (typeof p !== "string" || !p.trim()) return [null, null];
  const parts = p.replace(/[$,\s]/g, "").split("-").map(Number).filter((x) => Number.isFinite(x) && x > 0);
  if (parts.length === 0) return [null, null];
  return [Math.min(...parts), Math.max(...parts)];
}

/** « $17,250,000 » ou « 1,500,000 » → nombre. */
function parseAmount(v: unknown): number | null {
  if (typeof v === "number") return num(v);
  if (typeof v !== "string") return null;
  return num(Number(v.replace(/[$,\s]/g, "")));
}

/** « 12/16/2026 » (format américain) ou « 2026-12-16 » → « 2026-12-16 ». */
function parseUsDate(v: unknown): string | null {
  if (typeof v !== "string" || !v.trim()) return null;
  const m = v.trim().match(/^(\d{1,2})\/(\d{1,2})\/(\d{4})/);
  if (m) return `${m[3]}-${m[1]!.padStart(2, "0")}-${m[2]!.padStart(2, "0")}`;
  return /^\d{4}-\d{2}-\d{2}/.test(v) ? v.slice(0, 10) : null;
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
    source: FINNHUB,
  };
}

type NasdaqRaw = Record<string, unknown>;
export interface NasdaqCalendar {
  data?: {
    priced?: { rows?: NasdaqRaw[] | null } | null;
    upcoming?: { upcomingTable?: { rows?: NasdaqRaw[] | null } | null } | null;
    filed?: { rows?: NasdaqRaw[] | null } | null;
    withdrawn?: { rows?: NasdaqRaw[] | null } | null;
  } | null;
}

export function mapNasdaq(r: NasdaqRaw, status: IpoRow["status"]): IpoRow {
  const [lo, hi] = parsePrice(r.proposedSharePrice);
  const date =
    status === "priced" ? parseUsDate(r.pricedDate)
    : status === "expected" ? parseUsDate(r.expectedPriceDate)
    : status === "withdrawn" ? parseUsDate(r.withdrawDate) ?? parseUsDate(r.filedDate)
    : parseUsDate(r.filedDate);
  const sym = typeof r.proposedTickerSymbol === "string" && r.proposedTickerSymbol.trim() ? r.proposedTickerSymbol.trim() : null;
  const ex = typeof r.proposedExchange === "string" && r.proposedExchange.trim() ? r.proposedExchange.trim() : null;
  return {
    date,
    name: String(r.companyName ?? sym ?? "Société sans nom").trim(),
    symbol: sym,
    exchange: ex,
    status,
    priceLow: lo,
    priceHigh: hi,
    shares: parseAmount(r.sharesOffered),
    totalValue: parseAmount(r.dollarValueOfSharesOffered),
    source: NASDAQ,
  };
}

export function parseNasdaq(j: NasdaqCalendar): IpoRow[] {
  const d = j.data ?? {};
  return [
    ...(d.priced?.rows ?? []).map((r) => mapNasdaq(r, "priced")),
    ...(d.upcoming?.upcomingTable?.rows ?? []).map((r) => mapNasdaq(r, "expected")),
    ...(d.filed?.rows ?? []).map((r) => mapNasdaq(r, "filed")),
    ...(d.withdrawn?.rows ?? []).map((r) => mapNasdaq(r, "withdrawn")),
  ];
}

const NASDAQ_HEADERS = {
  "user-agent": "Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0 Safari/537.36",
  accept: "application/json, text/plain, */*",
  "accept-language": "en-US,en;q=0.9",
  origin: "https://www.nasdaq.com",
  referer: "https://www.nasdaq.com/",
};

/** Durée de cache : courte si la dernière réponse enregistrée était vide. */
async function ttlFor(key: string, force: boolean): Promise<number> {
  if (force) return 0; // « Actualiser » : toujours un nouvel appel
  const [row] = await sql<{ n: number | null }[]>`
    SELECT CASE WHEN jsonb_typeof(data) = 'array' THEN jsonb_array_length(data) END AS n FROM market_cache WHERE key = ${key}`;
  return row && row.n === 0 ? EMPTY_TTL : TTL;
}

async function load(key: string, force: boolean, source: string, fetcher: () => Promise<IpoRow[]>, note: string | null = null): Promise<{ rows: IpoRow[]; status: IpoSourceStatus }> {
  try {
    const c = await cached(key, await ttlFor(key, force), fetcher, source);
    return { rows: c.data, status: { name: source, used: true, count: c.data.length, fetchedAt: c.fetchedAt, stale: c.stale, error: c.error, note } };
  } catch (e) {
    return { rows: [], status: { name: source, used: true, count: 0, fetchedAt: null, stale: false, error: (e as Error).message, note } };
  }
}

/** Finnhub, interrogé par tranches de 30 jours (une seule requête sur 4 mois peut revenir vide). */
async function fromFinnhub(key: string, from: Date, to: Date): Promise<IpoRow[]> {
  const out: IpoRow[] = [];
  const errors: string[] = [];
  let ok = 0;
  for (let start = from; start < to; start = new Date(start.getTime() + 30 * 86_400_000)) {
    const end = new Date(Math.min(start.getTime() + 29 * 86_400_000, to.getTime()));
    try {
      const r = await getJson<{ ipoCalendar?: Record<string, unknown>[] | null }>(
        "Finnhub",
        `https://finnhub.io/api/v1/calendar/ipo?from=${day(start)}&to=${day(end)}`,
        { "X-Finnhub-Token": key },
      );
      out.push(...(r.ipoCalendar ?? []).map(mapIpo));
      ok++;
    } catch (e) {
      errors.push((e as Error).message);
    }
  }
  if (ok === 0 && errors.length) throw new Error(errors[0]);
  return out;
}

/** Nasdaq : calendrier public, sans clé, mois par mois (3 mois passés, mois en cours et 3 suivants : les dossiers déposés restent utiles plusieurs mois). */
async function fromNasdaq(now: Date): Promise<IpoRow[]> {
  const out: IpoRow[] = [];
  const errors: string[] = [];
  let ok = 0;
  for (let k = -3; k <= 3; k++) {
    const m = new Date(Date.UTC(now.getUTCFullYear(), now.getUTCMonth() + k, 1));
    const ym = `${m.getUTCFullYear()}-${String(m.getUTCMonth() + 1).padStart(2, "0")}`;
    try {
      const j = await getJson<NasdaqCalendar>("Nasdaq", `https://api.nasdaq.com/api/ipo/calendar?date=${ym}`, NASDAQ_HEADERS, 12_000);
      out.push(...parseNasdaq(j));
      ok++;
    } catch (e) {
      const msg = (e as Error).message;
      errors.push(msg.replace("clé API refusée ou permissions insuffisantes", "accès refusé par le site"));
      // Site bloqué ou muet : inutile d'attendre les autres mois.
      if (ok === 0 && /injoignable|accès refusé|refusée|timeout|aborted/i.test(msg)) break;
    }
  }
  if (ok === 0 && errors.length) throw new Error(errors[0]);
  return out;
}

interface EftsHit { _id?: string; _source?: { ciks?: string[]; display_names?: string[]; file_date?: string; form?: string } }

/** « Acme Corp  (ACME)  (CIK 0001234567) » → nom et ticker éventuel. */
export function parseDisplayName(dn: string): { name: string; ticker: string | null } {
  const name = dn.split(/\s+\(/)[0]!.trim();
  const groups = [...dn.matchAll(/\(([^)]+)\)/g)].map((m) => m[1]!.trim()).filter((g) => !/^CIK\b/i.test(g));
  return { name, ticker: groups[0]?.split(/[,\s]+/)[0] || null };
}

export function mapSecHits(hits: EftsHit[], status: "filed" | "priced"): IpoRow[] {
  const byCik = new Map<string, IpoRow>();
  for (const h of hits) {
    const src = h._source ?? {};
    const dn = src.display_names?.[0];
    if (!dn || !src.file_date) continue;
    const { name, ticker } = parseDisplayName(dn);
    // Un dossier S-1/F-1 d'une société déjà cotée (elle a un ticker) sert à autre chose qu'une introduction : on l'écarte.
    if (status === "filed" && ticker) continue;
    const cik = src.ciks?.[0] ?? name;
    const prev = byCik.get(cik);
    if (prev && (prev.date ?? "") >= src.file_date) continue;
    byCik.set(cik, {
      date: src.file_date.slice(0, 10), name, symbol: ticker, exchange: null, status,
      priceLow: null, priceHigh: null, shares: null, totalValue: null, source: SEC, cik: src.ciks?.[0] ?? null,
    });
  }
  return [...byCik.values()];
}

/** SEC EDGAR, recherche officielle et gratuite : dépôts S-1/F-1 (dossier déposé) et 424B4 (prix fixé) des 30 derniers jours. */
async function fromSec(contact: string, from: string, to: string): Promise<IpoRow[]> {
  const ua = secUserAgent(contact);
  const run = async (forms: string) => {
    const out: EftsHit[] = [];
    for (let page = 0; page < 3; page++) {
      const r = await getJson<{ hits?: { hits?: EftsHit[]; total?: { value?: number } } }>(
        "SEC",
        `https://efts.sec.gov/LATEST/search-index?forms=${forms}&dateRange=custom&startdt=${from}&enddt=${to}&from=${page * 100}`,
        { "user-agent": ua },
        30_000,
      );
      const hits = r.hits?.hits ?? [];
      out.push(...hits);
      if (hits.length < 100) break;
      await new Promise((res) => setTimeout(res, 200));
    }
    return out;
  };
  const filed = await run("S-1,F-1");
  const priced = await run("424B4");
  return [...mapSecHits(priced, "priced"), ...mapSecHits(filed, "filed")];
}

export const norm = (s: string) => s.toLowerCase().replace(/[^a-z0-9]/g, "").replace(/(incorporated|inc|corp|corporation|ltd|limited|plc|holdings?|group|co|sa|nv|ag)$/g, "");
const RANK: Record<IpoRow["status"], number> = { priced: 4, expected: 3, withdrawn: 2, filed: 1, other: 0 };

/** Fusionne les deux sources : une même société (symbole ou nom) n'apparaît qu'une fois, en gardant la ligne la plus avancée. */
export function mergeIpo(lists: IpoRow[][]): IpoRow[] {
  const byKey = new Map<string, IpoRow>();
  for (const r of lists.flat()) {
    const k = r.symbol ? `s:${r.symbol.toUpperCase()}` : `n:${norm(r.name)}`;
    const prev = byKey.get(k) ?? (r.symbol ? byKey.get(`n:${norm(r.name)}`) : undefined);
    if (!prev) {
      byKey.set(k, r);
      if (r.symbol) byKey.set(`n:${norm(r.name)}`, r);
      continue;
    }
    // Complète la ligne existante sans inventer : seules des valeurs publiées par l'une des sources sont reprises.
    const best = RANK[r.status] > RANK[prev.status] ? r : prev;
    const other = best === r ? prev : r;
    const merged: IpoRow = {
      ...best,
      symbol: best.symbol ?? other.symbol,
      cik: best.cik ?? other.cik ?? null,
      exchange: best.exchange ?? other.exchange,
      priceLow: best.priceLow ?? other.priceLow,
      priceHigh: best.priceHigh ?? other.priceHigh,
      shares: best.shares ?? other.shares,
      totalValue: best.totalValue ?? other.totalValue,
      source: best.source === other.source ? best.source : `${best.source} + ${other.source}`,
    };
    for (const [kk, v] of byKey) if (v === prev) byKey.set(kk, merged);
    byKey.set(k, merged);
  }
  return [...new Set(byKey.values())];
}

/** Introductions des 30 derniers jours et des 3 prochains mois, Finnhub (si clé) + Nasdaq (sans clé). */
export async function ipoCalendar(userId: number, force = false) {
  trace = [];
  const key = await getProviderKey(userId, "finnhub");
  const now = new Date();
  const fromD = new Date(now.getTime() - 30 * 86_400_000);
  const toD = new Date(now.getTime() + 90 * 86_400_000);
  const from = day(fromD);
  const to = day(toD);

  const contact = await getSecContact(userId);
  const [fh, nq, sec] = await Promise.all([
    key
      ? load(`fh:ipo2:${from}`, force, FINNHUB, () => fromFinnhub(key, fromD, toD))
      : Promise.resolve({ rows: [] as IpoRow[], status: { name: FINNHUB, used: false, count: 0, fetchedAt: null, stale: false, error: null, note: "Pas de clé Finnhub enregistrée : source non utilisée." } satisfies IpoSourceStatus }),
    load(`nq:ipo:${from.slice(0, 7)}`, force, NASDAQ, () => fromNasdaq(now), "Calendrier public sans clé (service non officiel, peut changer)."),
    contact
      ? load(`sec:ipo:${from}`, force, SEC, () => fromSec(contact, from, day(now)), "Source officielle. Donne les dépôts de dossiers et les prix fixés, pas les dates futures.")
      : Promise.resolve({ rows: [] as IpoRow[], status: { name: SEC, used: false, count: 0, fetchedAt: null, stale: false, error: null, note: "Adresse e-mail de contact SEC non renseignée (page Pépites du marché) : source non utilisée." } satisfies IpoSourceStatus }),
  ]);

  // Garde le journal du dernier vrai appel (les lectures en cache n'en produisent pas).
  const traceKey = `ipo:trace:${userId}`;
  if (trace.length) {
    await sql`INSERT INTO market_cache (key, data, source, fetched_at) VALUES (${traceKey}, ${sql.json(trace as never)}, 'journal', now())
      ON CONFLICT (key) DO UPDATE SET data = EXCLUDED.data, fetched_at = now()`;
  }
  const [tr] = await sql<{ data: IpoTrace[] }[]>`SELECT data FROM market_cache WHERE key = ${traceKey}`;

  const rows = mergeIpo([fh.rows, nq.rows, sec.rows])
    // Un dossier déposé reste d'actualité tant que l'introduction n'a pas eu lieu : on le garde même s'il date d'avant la période.
    .filter((r) => !r.date || r.status === "filed" || (r.date >= from && r.date <= to))
    .sort((a, b) => (a.date ?? "9999").localeCompare(b.date ?? "9999"));
  const sources = [fh.status, nq.status, sec.status];
  const used = sources.filter((s) => s.used && (s.count > 0 || !s.error));
  const fetched = sources.map((s) => s.fetchedAt).filter(Boolean) as string[];
  const errors = sources.filter((s) => s.error).map((s) => `${s.name} : ${s.error}`);
  return {
    hasKey: Boolean(key),
    source: (used.length ? used : sources.filter((s) => s.used)).map((s) => s.name).join(" + "),
    fetchedAt: fetched.sort().at(-1) ?? null,
    stale: sources.some((s) => s.stale),
    error: errors.length ? errors.join(" · ") : null,
    from,
    to,
    rows,
    sources,
    trace: tr?.data ?? [],
    hasSecContact: Boolean(contact),
    // E-mail de connexion, proposé (jamais envoyé sans clic) comme contact SEC.
    accountEmail: contact ? null : ((await sql<{ email: string }[]>`SELECT email FROM users WHERE id = ${userId}`)[0]?.email ?? null),
  };
}
