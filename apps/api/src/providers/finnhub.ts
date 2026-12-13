import { getJson, sleep } from "./http.js";

const BASE = "https://finnhub.io/api/v1";
/** Offre gratuite : 60 appels par minute. */
const SPACING_MS = 1_100;
let lastCall = 0;

async function call<T>(path: string, params: Record<string, string>, apiKey: string): Promise<T> {
  const wait = lastCall + SPACING_MS - Date.now();
  if (wait > 0) await sleep(wait);
  lastCall = Date.now();
  const qs = new URLSearchParams(params).toString();
  return getJson<T>("Finnhub", `${BASE}${path}?${qs}`, { "X-Finnhub-Token": apiKey });
}

export interface FinnhubProfile {
  name?: string;
  ticker?: string;
  country?: string;
  currency?: string;
  exchange?: string;
  finnhubIndustry?: string;
  marketCapitalization?: number;
  ipo?: string;
  weburl?: string;
}

export async function finnhubProfile(apiKey: string, symbol: string): Promise<FinnhubProfile | null> {
  const p = await call<FinnhubProfile>("/stock/profile2", { symbol }, apiKey);
  return p && p.name ? p : null;
}

export async function finnhubMetrics(apiKey: string, symbol: string): Promise<Record<string, number | string | null>> {
  const r = await call<{ metric?: Record<string, number | string | null> }>("/stock/metric", { symbol, metric: "all" }, apiKey);
  return r.metric ?? {};
}

export async function finnhubSearch(apiKey: string, q: string) {
  const r = await call<{ result?: Array<{ symbol: string; description: string; type: string; displaySymbol: string }> }>("/search", { q }, apiKey);
  return (r.result ?? []).filter((x) => !x.type || /stock|share|adr|reit/i.test(x.type)).slice(0, 15);
}

/** Code marché (MIC, utilisé par Twelve Data) → suffixe Finnhub. */
export const FINNHUB_SUFFIX: Record<string, string> = {
  XNAS: "", XNYS: "", ARCX: "", BATS: "", XASE: "",
  XPAR: ".PA", XETR: ".DE", XFRA: ".F", XAMS: ".AS", XBRU: ".BR", XLIS: ".LS", XMIL: ".MI", XMAD: ".MC",
  XLON: ".L", XSWX: ".SW", XSTO: ".ST", XCSE: ".CO", XHEL: ".HE", XOSL: ".OL", XWBO: ".VI", XDUB: ".IR", XTSE: ".TO",
};

export interface FinnhubQuote { c: number; d: number | null; dp: number | null; pc: number; t: number }

/** Dernier cours d'un titre ou d'un ETF américain (offre gratuite). c = 0 quand le symbole n'est pas couvert. */
export async function finnhubQuote(apiKey: string, symbol: string): Promise<FinnhubQuote | null> {
  const q = await call<FinnhubQuote>("/quote", { symbol }, apiKey);
  return q && q.c > 0 ? q : null;
}
