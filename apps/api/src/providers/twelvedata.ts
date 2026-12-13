import { getJson, ProviderError, sleep } from "./http.js";

const BASE = "https://api.twelvedata.com";
/** Offre gratuite : 8 crédits/minute, 800/jour → on espace les appels de 8 secondes. */
const SPACING_MS = 8_000;
let lastCall = 0;

async function call<T extends { status?: string; message?: string; code?: number }>(path: string, params: Record<string, string>, apiKey: string): Promise<T> {
  const wait = lastCall + SPACING_MS - Date.now();
  if (wait > 0) await sleep(wait);
  lastCall = Date.now();
  const qs = new URLSearchParams({ ...params, apikey: apiKey });
  const data = await getJson<T>("Twelve Data", `${BASE}${path}?${qs}`);
  if (data.status === "error") throw new ProviderError("Twelve Data", data.message ?? "erreur inconnue", data.code);
  return data;
}

export interface TdCandidate {
  symbol: string;
  instrument_name: string;
  exchange: string;
  mic_code: string;
  currency: string;
  country: string;
  instrument_type: string;
}

/** Place de cotation préférée selon le pays de l'ISIN. */
const MIC_BY_ISIN: Record<string, string[]> = {
  FR: ["XPAR"], NL: ["XAMS"], BE: ["XBRU"], DE: ["XETR", "XFRA"], IT: ["XMIL"], ES: ["XMAD"], PT: ["XLIS"],
  GB: ["XLON"], CH: ["XSWX"], US: ["XNAS", "XNYS"], IE: ["XETR", "XPAR", "XAMS", "XMIL", "XLON"], LU: ["XETR", "XPAR", "XAMS", "XLON"],
};

/**
 * Cherche le symbole Twelve Data d'un titre. Retourne "SYMBOLE|MIC" ou null.
 * C'est une correspondance automatique : l'écran Portefeuille permet de la corriger.
 */
export async function findTwelveDataSymbol(apiKey: string, symbol: string, isin: string | null, currency: string | null): Promise<{ priceSymbol: string; label: string } | null> {
  const res = await call<{ data?: TdCandidate[]; status?: string }>("/symbol_search", { symbol, outputsize: "30" }, apiKey);
  const list = (res.data ?? []).filter((c) => c.symbol.toUpperCase() === symbol.toUpperCase());
  if (list.length === 0) return null;
  const prefs = isin ? (MIC_BY_ISIN[isin.slice(0, 2)] ?? []) : [];
  const cur = currency === "GBX" ? "GBp" : currency;
  const score = (c: TdCandidate) => {
    let s = 0;
    const i = prefs.indexOf(c.mic_code);
    if (i >= 0) s += 10 - i;
    if (cur && c.currency === cur) s += 5;
    if (!isin && (c.mic_code === "XNAS" || c.mic_code === "XNYS")) s += 3;
    return s;
  };
  const best = [...list].sort((a, b) => score(b) - score(a))[0]!;
  return { priceSymbol: `${best.symbol}|${best.mic_code}`, label: `${best.instrument_name} (${best.exchange}, ${best.currency})` };
}

export interface DailyClose {
  day: string;
  close: number;
}

/** Cours de clôture quotidiens depuis `fromDay`. */
export async function fetchTwelveDataDaily(apiKey: string, priceSymbol: string, fromDay: string): Promise<{ currency: string; closes: DailyClose[] }> {
  const [symbol, mic] = priceSymbol.split("|");
  const params: Record<string, string> = { symbol: symbol!, interval: "1day", start_date: fromDay, outputsize: "5000", order: "asc" };
  if (mic) params.mic_code = mic;
  const res = await call<{ meta?: { currency?: string }; values?: Array<{ datetime: string; close: string }>; status?: string }>("/time_series", params, apiKey);
  const currency = res.meta?.currency ?? "USD";
  const closes = (res.values ?? [])
    .map((v) => ({ day: v.datetime.slice(0, 10), close: Number(v.close) }))
    .filter((v) => Number.isFinite(v.close));
  return { currency, closes };
}
