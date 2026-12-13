import { ProviderError } from "./http.js";

/**
 * Yahoo Finance (service public non officiel, sans clé) : historique quotidien des actions et ETF du monde entier,
 * utilisé en secours quand Twelve Data ne couvre pas un titre (offre gratuite limitée surtout aux États-Unis).
 * Symboles au format Yahoo : AAPL, MC.PA, VUSA.L, SAP.DE…
 */
export const YAHOO_SOURCE = "Yahoo Finance (finance.yahoo.com), cours de clôture quotidiens, service non officiel";

export async function fetchYahooDaily(symbol: string): Promise<{ currency: string; closes: Array<{ day: string; close: number }> }> {
  let res: Response;
  try {
    res = await fetch(`https://query1.finance.yahoo.com/v8/finance/chart/${encodeURIComponent(symbol)}?range=2y&interval=1d`, {
      headers: { accept: "application/json", "user-agent": "Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7)" },
      signal: AbortSignal.timeout(20_000),
    });
  } catch (e) {
    throw new ProviderError("Yahoo Finance", `injoignable (${(e as Error).message})`);
  }
  const j = (await res.json().catch(() => null)) as {
    chart?: {
      result?: Array<{ meta?: { currency?: string }; timestamp?: number[]; indicators?: { quote?: Array<{ close?: Array<number | null> }> } }> | null;
      error?: { description?: string } | null;
    };
  } | null;
  if (!res.ok || !j?.chart?.result?.[0]) {
    const msg = j?.chart?.error?.description ?? `erreur HTTP ${res.status}`;
    throw new ProviderError("Yahoo Finance", res.status === 404 ? `symbole ${symbol} introuvable` : msg, res.status);
  }
  const r = j.chart.result[0];
  let currency = r.meta?.currency ?? "USD";
  const ts = r.timestamp ?? [];
  const close = r.indicators?.quote?.[0]?.close ?? [];
  // Cours en pence (Londres) convertis en livres.
  const factor = currency === "GBp" || currency === "GBX" ? 0.01 : 1;
  if (factor !== 1) currency = "GBP";
  const byDay = new Map<string, number>();
  ts.forEach((t, i) => {
    const c = close[i];
    if (typeof c === "number" && Number.isFinite(c) && c > 0) byDay.set(new Date(t * 1000).toISOString().slice(0, 10), c * factor);
  });
  return { currency, closes: [...byDay.entries()].map(([day, c]) => ({ day, close: c })) };
}
