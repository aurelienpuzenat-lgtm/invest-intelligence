import { guessEquityClass, parseTrading212Csv } from "@ii/core";
import { sql } from "../db.js";
import { saveImport, upsertInstrument, type ImportSummary } from "../services/importer.js";
import { getJson, ProviderError, sleep } from "./http.js";

export type T212Env = "live" | "demo";

/** Identifiants Trading 212 : clé + secret (format actuel) ou clé seule (anciennes clés). */
export interface T212Creds {
  key: string;
  secret: string | null;
  env: T212Env;
}

const baseOf = (env: T212Env) => `https://${env}.trading212.com/api/v0`;

function auth(c: T212Creds): Record<string, string> {
  if (!c.secret) return { Authorization: c.key };
  return { Authorization: `Basic ${Buffer.from(`${c.key}:${c.secret}`).toString("base64")}` };
}

/** Test de connexion sur /equity/positions (limite : 1 requête par seconde, contre 1 toutes les 5 s pour /account/summary). */
async function probe(c: T212Creds) {
  return getJson<unknown[]>("Trading 212", `${baseOf(c.env)}/equity/positions`, auth(c));
}

/**
 * Teste la clé : compte réel puis compte démo, et aussi clé/secret inversés (erreur de copie fréquente).
 * Renvoie les identifiants qui fonctionnent, ou une erreur expliquant quoi vérifier.
 */
export async function t212Detect(rawKey: string, rawSecret: string | null): Promise<T212Creds> {
  // Les clés ne contiennent jamais d'espace : on retire espaces, retours à la ligne et caractères invisibles collés par erreur.
  const clean = (v: string) => v.replace(/[\s\u200B-\u200D\uFEFF\u00A0]/g, "");
  const key = clean(rawKey);
  const secret = rawSecret ? clean(rawSecret) || null : null;
  const tries: T212Creds[] = [
    { key, secret, env: "live" },
    { key, secret, env: "demo" },
  ];
  if (secret) tries.push({ key: secret, secret: key, env: "live" }, { key: secret, secret: key, env: "demo" });
  // Ancien format (clé seule dans l'en-tête Authorization), au cas où une ancienne clé est utilisée.
  if (secret) tries.push({ key, secret: null, env: "live" });
  let last: unknown = null;
  const statuses = new Set<number>();
  const details: string[] = [];
  for (const c of tries) {
    try {
      await probe(c);
      return c;
    } catch (e) {
      last = e;
      if (e instanceof ProviderError && e.status) {
        statuses.add(e.status);
        details.push(`${c.env === "live" ? "réel" : "démo"}${!c.secret ? " (ancien format)" : c.key === key ? "" : " (clé/secret inversés)"} : HTTP ${e.status}`);
        if (e.status === 429) break;
      } else break; // réseau : inutile d'insister
    }
    await sleep(1_100); // limite Trading 212 : 1 requête / seconde environ
  }
  if (statuses.has(403) || statuses.has(401)) {
    throw new ProviderError(
      "Trading 212",
      `clé refusée [${details.join(" ; ")}]. Solution la plus fréquente : dans Trading 212, supprime TOUTES tes clés API existantes, puis crée-en une seule nouvelle. Vérifie aussi : 1) que tu as copié la clé ET le secret affichés à la création ` +
        "(le secret n'est montré qu'une fois, sinon recrée une clé) ; 2) que la clé a les permissions « Account data » et « Portfolio » ; " +
        "3) qu'aucune restriction d'adresse IP n'est activée sur la clé ; 4) qu'elle a été créée depuis ton compte Invest ou ISA (pas CFD).",
      [...statuses].includes(403) ? 403 : 401,
    );
  }
  throw last instanceof Error ? last : new Error(String(last));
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

/** Positions en direct : met à jour les derniers cours fournis par Trading 212, et la photo du compte. */
export async function syncT212Positions(c: T212Creds, accountId?: number): Promise<number> {
  const positions = await getJson<T212Position[]>("Trading 212", `${baseOf(c.env)}/equity/positions`, auth(c));
  const now = new Date();
  let n = 0;
  const snapshot: Array<{ id: number; qty: number | null; value: number | null; cost: number | null; currency: string }> = [];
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
    if (ticker) await sql`UPDATE instruments SET broker_ticker = ${ticker} WHERE id = ${id} AND broker_ticker IS DISTINCT FROM ${ticker}`;
    if (p.currentPrice === undefined) continue;
    const wi = p.walletImpact;
    if (wi?.currency && typeof wi.currentValue === "number")
      snapshot.push({ id, qty: p.quantity ?? null, value: wi.currentValue, cost: wi.totalCost ?? null, currency: wi.currency });
    else if (typeof p.quantity === "number")
      snapshot.push({ id, qty: p.quantity, value: p.quantity * p.currentPrice, cost: p.averagePricePaid ?? p.averagePrice ? p.quantity * (p.averagePricePaid ?? p.averagePrice)! : null, currency: currency ?? "EUR" });
    const valueEur = p.walletImpact?.currency === "EUR" ? (p.walletImpact.currentValue ?? null) : null;
    await sql`
      INSERT INTO live_quotes (instrument_id, price, currency, value_eur, quantity, provider, as_of)
      VALUES (${id}, ${p.currentPrice}, ${currency ?? "EUR"}, ${valueEur}, ${p.quantity ?? null}, 'Trading 212', ${now})
      ON CONFLICT (instrument_id) DO UPDATE SET price = EXCLUDED.price, currency = EXCLUDED.currency,
        value_eur = EXCLUDED.value_eur, quantity = EXCLUDED.quantity, provider = EXCLUDED.provider, as_of = EXCLUDED.as_of`;
    n++;
  }
  if (accountId !== undefined) await saveAccountPositions(accountId, snapshot, now);
  return n;
}

export async function saveAccountPositions(
  accountId: number,
  rows: Array<{ id: number; qty: number | null; value: number | null; cost: number | null; currency: string }>,
  asOf: Date,
) {
  await sql.begin(async (tx) => {
    await tx`DELETE FROM account_positions WHERE account_id = ${accountId}`;
    for (const r of rows)
      await tx`INSERT INTO account_positions (account_id, instrument_id, quantity, value, cost, currency, as_of)
        VALUES (${accountId}, ${r.id}, ${r.qty}, ${r.value}, ${r.cost}, ${r.currency}, ${asOf})
        ON CONFLICT (account_id, instrument_id) DO UPDATE SET quantity = account_positions.quantity + EXCLUDED.quantity,
          value = account_positions.value + EXCLUDED.value, cost = COALESCE(account_positions.cost, 0) + COALESCE(EXCLUDED.cost, 0)`;
  });
}

interface T212Summary {
  currency?: string;
  totalValue?: number;
  cash?: { availableToTrade?: number; inPies?: number; reservedForOrders?: number };
  investments?: { currentValue?: number; totalCost?: number; realizedProfitLoss?: number; unrealizedProfitLoss?: number };
}

/** Liquidités et totaux du compte (endpoint officiel, 1 requête toutes les 5 secondes, permission « Account data »). */
export async function syncT212Summary(c: T212Creds, accountId: number): Promise<string> {
  const s = await getJson<T212Summary>("Trading 212", `${baseOf(c.env)}/equity/account/summary`, auth(c));
  const n = (x: number | undefined) => (typeof x === "number" && Number.isFinite(x) ? x : 0);
  const cashDetail = { disponible: n(s.cash?.availableToTrade), dansLesPies: n(s.cash?.inPies), reserveOrdres: n(s.cash?.reservedForOrders) };
  const cash = cashDetail.disponible + cashDetail.dansLesPies + cashDetail.reserveOrdres;
  await sql`
    INSERT INTO account_snapshots (account_id, currency, cash, cash_detail, investments_value, total_cost, unrealized_pnl, realized_pnl, source, as_of)
    VALUES (${accountId}, ${s.currency ?? "EUR"}, ${cash}, ${sql.json(cashDetail)}, ${s.investments?.currentValue ?? null}, ${s.investments?.totalCost ?? null},
      ${s.investments?.unrealizedProfitLoss ?? null}, ${s.investments?.realizedProfitLoss ?? null}, 'Trading 212 (API)', now())
    ON CONFLICT (account_id) DO UPDATE SET currency = EXCLUDED.currency, cash = EXCLUDED.cash, cash_detail = EXCLUDED.cash_detail,
      investments_value = EXCLUDED.investments_value, total_cost = EXCLUDED.total_cost, unrealized_pnl = EXCLUDED.unrealized_pnl,
      realized_pnl = EXCLUDED.realized_pnl, source = EXCLUDED.source, as_of = EXCLUDED.as_of`;
  return `liquidités ${cash.toLocaleString("fr-FR", { maximumFractionDigits: 2 })} ${s.currency ?? ""}`.trim();
}

/**
 * Historique complet : on demande à Trading 212 un export CSV (endpoint officiel),
 * puis on l'importe avec le même analyseur que l'import manuel.
 */
export async function syncT212History(accountId: number, c: T212Creds, from: Date): Promise<ImportSummary> {
  const headers = { ...auth(c), "content-type": "application/json" };
  const res = await fetch(`${baseOf(c.env)}/equity/history/exports`, {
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
    const reports = await getJson<Array<{ reportId: number; status: string; downloadLink?: string }>>("Trading 212", `${baseOf(c.env)}/equity/history/exports`, auth(c));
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
