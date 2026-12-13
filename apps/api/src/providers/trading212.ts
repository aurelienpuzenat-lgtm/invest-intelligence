import { guessEquityClass, parseTrading212Csv } from "@ii/core";
import { sql } from "../db.js";
import { saveImport, upsertInstrument, type ImportSummary } from "../services/importer.js";
import { getJson, ProviderError, sleep } from "./http.js";

const BASE = "https://live.trading212.com/api/v0";

function auth(key: string, secret: string) {
  return { Authorization: `Basic ${Buffer.from(`${key}:${secret}`).toString("base64")}` };
}

export async function t212Summary(key: string, secret: string) {
  return getJson<{ currency?: string; totalValue?: number; id?: number }>("Trading 212", `${BASE}/equity/account/summary`, auth(key, secret));
}

interface T212Position {
  instrument?: { ticker?: string; isin?: string; name?: string; currency?: string };
  ticker?: string;
  quantity?: number;
  currentPrice?: number;
  averagePricePaid?: number;
  averagePrice?: number;
  walletImpact?: { currency?: string; currentValue?: number; totalCost?: number };
}

/** Positions en direct : met à jour les derniers cours fournis par Trading 212. */
export async function syncT212Positions(key: string, secret: string): Promise<number> {
  const positions = await getJson<T212Position[]>("Trading 212", `${BASE}/equity/positions`, auth(key, secret));
  const now = new Date();
  let n = 0;
  for (const p of positions) {
    const isin = p.instrument?.isin ?? null;
    const ticker = p.instrument?.ticker ?? p.ticker ?? null;
    const name = p.instrument?.name ?? null;
    if (!isin && !ticker) continue;
    const currency = p.instrument?.currency ?? null;
    const id = await upsertInstrument({
      key: isin ?? `T212:${ticker}`,
      isin,
      symbol: ticker ? ticker.split("_")[0]!.replace(/[a-z]$/, "") : null,
      name,
      assetClass: guessEquityClass(isin, name),
      currency,
    });
    if (p.currentPrice === undefined) continue;
    const valueEur = p.walletImpact?.currency === "EUR" ? (p.walletImpact.currentValue ?? null) : null;
    await sql`
      INSERT INTO live_quotes (instrument_id, price, currency, value_eur, quantity, provider, as_of)
      VALUES (${id}, ${p.currentPrice}, ${currency ?? "EUR"}, ${valueEur}, ${p.quantity ?? null}, 'Trading 212', ${now})
      ON CONFLICT (instrument_id) DO UPDATE SET price = EXCLUDED.price, currency = EXCLUDED.currency,
        value_eur = EXCLUDED.value_eur, quantity = EXCLUDED.quantity, provider = EXCLUDED.provider, as_of = EXCLUDED.as_of`;
    n++;
  }
  return n;
}

/**
 * Historique complet : on demande à Trading 212 un export CSV (endpoint officiel),
 * puis on l'importe avec le même analyseur que l'import manuel.
 */
export async function syncT212History(accountId: number, key: string, secret: string, from: Date): Promise<ImportSummary> {
  const headers = { ...auth(key, secret), "content-type": "application/json" };
  const res = await fetch(`${BASE}/equity/history/exports`, {
    method: "POST",
    headers,
    body: JSON.stringify({
      dataIncluded: { includeDividends: true, includeInterest: true, includeOrders: true, includeTransactions: true },
      timeFrom: from.toISOString(),
      timeTo: new Date().toISOString(),
    }),
    signal: AbortSignal.timeout(20_000),
  });
  if (res.status === 429) throw new ProviderError("Trading 212", "trop de demandes d'export, réessaie dans quelques minutes", 429);
  if (!res.ok) throw new ProviderError("Trading 212", `demande d'export refusée (HTTP ${res.status})`, res.status);
  const { reportId } = (await res.json()) as { reportId: number };

  for (let attempt = 0; attempt < 20; attempt++) {
    await sleep(30_000);
    const reports = await getJson<Array<{ reportId: number; status: string; downloadLink?: string }>>("Trading 212", `${BASE}/equity/history/exports`, auth(key, secret));
    const r = reports.find((x) => x.reportId === reportId);
    if (!r) continue;
    if (r.status === "Failed" || r.status === "Canceled") throw new ProviderError("Trading 212", `export ${r.status}`);
    if (r.status === "Finished" && r.downloadLink) {
      const csv = await fetch(r.downloadLink, { signal: AbortSignal.timeout(60_000) });
      if (!csv.ok) throw new ProviderError("Trading 212", `téléchargement de l'export impossible (HTTP ${csv.status})`);
      const parsed = parseTrading212Csv(await csv.text());
      return saveImport(accountId, parsed, "api", `export-api-${reportId}.csv`);
    }
  }
  throw new ProviderError("Trading 212", "l'export n'était pas prêt après 10 minutes");
}
