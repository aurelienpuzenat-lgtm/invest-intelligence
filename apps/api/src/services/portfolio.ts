import {
  buildDailySeries,
  buildLedger,
  computeAllPeriods,
  isoDay,
  PriceBook,
  type LedgerTx,
  type SeriesPoint,
} from "@ii/core";
import { sql } from "../db.js";
import { FxBook } from "../providers/fx.js";
import { DEFAULT_PROFILE, getSetting, type InvestorProfile } from "./settings.js";

interface TxRow {
  account_id: number;
  type: LedgerTx["type"];
  executed_at: Date;
  instrument_id: number | null;
  quantity: number | null;
  amount: number;
  fees: number;
  withholding_tax: number;
}

interface InstRow {
  id: number;
  key: string;
  isin: string | null;
  symbol: string | null;
  name: string | null;
  asset_class: string;
  currency: string | null;
  sector: string | null;
  sector_source: string | null;
  country: string | null;
  country_source: string | null;
  price_provider: string | null;
  price_symbol: string | null;
  price_status: string | null;
}

export const CLASS_LABEL: Record<string, string> = {
  stock: "Actions", etf: "ETF", crypto: "Cryptomonnaies", metal: "Métaux", commodity: "Matières premières", fund: "Fonds et indices", other: "Autres",
};
export const PLATFORM_LABEL: Record<string, string> = { trading212: "Trading 212", bitpanda: "Bitpanda" };

export function toLedger(rows: TxRow[]): LedgerTx[] {
  return rows.map((r) => ({
    type: r.type,
    executedAt: new Date(r.executed_at),
    instrumentId: r.instrument_id ? String(r.instrument_id) : null,
    quantity: r.quantity,
    amount: Number(r.amount),
    fees: Number(r.fees),
  }));
}

export interface PriceSource {
  provider: string;
  day: string;
  live: boolean;
}

/** Charge cours + taux de change et construit le carnet de cours en EUR. */
export async function loadPriceBook(today: string) {
  const fx = await FxBook.load();
  const book = new PriceBook();
  const source = new Map<string, PriceSource>();
  const missingFx = new Set<string>();
  const rows = await sql<{ instrument_id: number; day: string; close: number; currency: string; provider: string }[]>`
    SELECT instrument_id, day, close, currency, provider FROM prices ORDER BY instrument_id, day`;
  for (const r of rows) {
    const eur = fx.toEur(Number(r.close), r.currency, r.day);
    if (eur === null) {
      missingFx.add(r.currency);
      continue;
    }
    const id = String(r.instrument_id);
    book.set(id, r.day, eur);
    source.set(id, { provider: r.provider, day: r.day, live: false });
  }
  // Derniers cours des courtiers (moins de 4 jours) : ils fixent la valeur du jour.
  const live = await sql<{ instrument_id: number; price: number; currency: string; value_eur: number | null; quantity: number | null; provider: string; as_of: Date }[]>`
    SELECT * FROM live_quotes WHERE as_of > now() - interval '4 days'`;
  for (const q of live) {
    const id = String(q.instrument_id);
    const eur =
      q.value_eur !== null && q.quantity && Number(q.quantity) > 0 ? Number(q.value_eur) / Number(q.quantity) : fx.toEur(Number(q.price), q.currency, today);
    if (eur === null) {
      missingFx.add(q.currency);
      continue;
    }
    book.set(id, today, eur);
    source.set(id, { provider: q.provider, day: new Date(q.as_of).toISOString(), live: true });
  }
  return { book, source, missingFx: [...missingFx] };
}

export async function loadUserData(userId: number) {
  const accounts = await sql<{ id: number; platform: string; name: string; last_sync_at: Date | null; last_sync_status: string | null; has_key: boolean }[]>`
    SELECT id, platform, name, last_sync_at, last_sync_status, api_key_enc IS NOT NULL AS has_key FROM accounts WHERE user_id = ${userId} ORDER BY id`;
  const ids = accounts.map((a) => a.id);
  const txs = ids.length
    ? await sql<TxRow[]>`SELECT account_id, type, executed_at, instrument_id, quantity, amount, fees, withholding_tax FROM transactions WHERE account_id IN ${sql(ids)}`
    : [];
  const instruments = await sql<InstRow[]>`
    SELECT * FROM instruments WHERE id IN (SELECT DISTINCT instrument_id FROM transactions WHERE account_id IN ${sql(ids.length ? ids : [0])} AND instrument_id IS NOT NULL)`;
  return { accounts, txs, instruments };
}

export async function computeHistory(userId: number): Promise<SeriesPoint[]> {
  const today = isoDay(new Date());
  const { txs } = await loadUserData(userId);
  const { book } = await loadPriceBook(today);
  return buildDailySeries(toLedger(txs), book, today).points;
}

export async function computeDashboard(userId: number) {
  const today = isoDay(new Date());
  const { accounts, txs, instruments } = await loadUserData(userId);
  const { book, source, missingFx } = await loadPriceBook(today);
  const ledgerTxs = toLedger(txs);
  const series = buildDailySeries(ledgerTxs, book, today);
  const ledger = series.ledger;
  const instById = new Map(instruments.map((i) => [String(i.id), i]));
  const profile = await getSetting<InvestorProfile>(userId, "profile", DEFAULT_PROFILE);

  // Prix du jour par instrument : cours de marché, sinon prix moyen d'achat (marqué estimé).
  const priceToday = (id: string, qty: number, cost: number) =>
    series.lastPrices.get(id) ?? { price: qty > 0 ? cost / qty : 0, estimated: true };

  const positions = [...ledger.positions.values()]
    .filter((p) => p.quantity > 0)
    .map((p) => {
      const inst = instById.get(p.instrumentId);
      const { price, estimated } = priceToday(p.instrumentId, p.quantity, p.costBasis);
      const value = p.quantity * price;
      const src = source.get(p.instrumentId);
      return {
        instrumentId: Number(p.instrumentId),
        name: inst?.name ?? inst?.symbol ?? inst?.key ?? "?",
        symbol: inst?.symbol ?? null,
        isin: inst?.isin ?? null,
        assetClass: inst?.asset_class ?? "other",
        quantity: p.quantity,
        costBasis: p.costBasis,
        avgPrice: p.quantity > 0 ? p.costBasis / p.quantity : 0,
        price,
        value,
        unrealizedPnl: value - p.costBasis,
        unrealizedPct: p.costBasis > 0 ? value / p.costBasis - 1 : null,
        realizedPnl: p.realizedPnl,
        dividends: p.dividends,
        firstBuyAt: p.firstBuyAt,
        priceEstimated: estimated,
        priceSource: src ?? null,
        priceStatus: inst?.price_status ?? null,
        priceProvider: inst?.price_provider ?? null,
        priceSymbol: inst?.price_symbol ?? null,
        country: inst?.country ?? null,
        sector: inst?.sector ?? null,
        weight: 0,
      };
    });
  const totalValue = positions.reduce((s, p) => s + p.value, 0);
  for (const p of positions) p.weight = totalValue > 0 ? p.value / totalValue : 0;
  positions.sort((a, b) => b.value - a.value);
  const totalCost = positions.reduce((s, p) => s + p.costBasis, 0);

  // Répartition par plateforme : grand livre par compte.
  const byPlatform = new Map<string, number>();
  for (const acc of accounts) {
    const l = buildLedger(ledgerTxs.filter((_, i) => Number(txs[i]!.account_id) === Number(acc.id)));
    let v = 0;
    for (const p of l.positions.values()) if (p.quantity > 0) v += p.quantity * priceToday(p.instrumentId, p.quantity, p.costBasis).price;
    const label = `${PLATFORM_LABEL[acc.platform] ?? acc.platform}${accounts.filter((a) => a.platform === acc.platform).length > 1 ? ` – ${acc.name}` : ""}`;
    byPlatform.set(label, (byPlatform.get(label) ?? 0) + v);
  }

  const group = (keyOf: (p: (typeof positions)[number]) => string) => {
    const m = new Map<string, number>();
    for (const p of positions) m.set(keyOf(p), (m.get(keyOf(p)) ?? 0) + p.value);
    return [...m.entries()].map(([label, value]) => ({ label, value, weight: totalValue > 0 ? value / totalValue : 0 })).sort((a, b) => b.value - a.value);
  };

  const dividendsByYear = new Map<string, number>();
  for (const t of txs) {
    if (t.type !== "dividend") continue;
    const y = new Date(t.executed_at).getUTCFullYear().toString();
    dividendsByYear.set(y, (dividendsByYear.get(y) ?? 0) + Number(t.amount));
  }

  const ranked = positions.filter((p) => p.unrealizedPct !== null && !p.priceEstimated);
  ranked.sort((a, b) => (b.unrealizedPct ?? 0) - (a.unrealizedPct ?? 0));

  // Seuils du profil : signalements factuels, pas des recommandations.
  const warnings: string[] = [];
  const pctFr = (x: number) => (x * 100).toLocaleString("fr-FR", { maximumFractionDigits: 1 });
  for (const p of positions) {
    // Un ETF diversifié n'est pas une ligne concentrée : seuil par ligne appliqué aux titres individuels.
    if (p.assetClass !== "etf" && p.weight * 100 > profile.maxLinePct) warnings.push(`${p.name} pèse ${pctFr(p.weight)} % du portefeuille (seuil réglé : ${profile.maxLinePct} %).`);
  }
  const cryptoShare = positions.filter((p) => p.assetClass === "crypto").reduce((s, p) => s + p.weight, 0);
  if (cryptoShare * 100 > profile.maxCryptoPct) warnings.push(`Les cryptomonnaies représentent ${pctFr(cryptoShare)} % du portefeuille (seuil réglé : ${profile.maxCryptoPct} %).`);

  const jobs = await sql<{ job: string; started_at: Date; status: string; message: string | null }[]>`
    SELECT DISTINCT ON (job) job, started_at, status, message FROM job_runs ORDER BY job, started_at DESC`;

  return {
    asOf: new Date().toISOString(),
    currency: "EUR",
    empty: txs.length === 0,
    totals: {
      value: totalValue,
      costBasis: totalCost,
      unrealizedPnl: totalValue - totalCost,
      unrealizedPct: totalCost > 0 ? totalValue / totalCost - 1 : null,
      realizedPnl: ledger.realizedPnl,
      dividends: ledger.dividends,
      interest: ledger.interest,
      fees: ledger.feesPaid,
      deposits: ledger.deposits,
      withdrawals: ledger.withdrawals,
      /** Gain total = latent + réalisé + dividendes + intérêts. */
      totalGain: totalValue - totalCost + ledger.realizedPnl + ledger.dividends + ledger.interest,
    },
    periods: computeAllPeriods(series.points),
    positions,
    allocation: {
      platform: [...byPlatform.entries()].map(([label, value]) => ({ label, value, weight: totalValue > 0 ? value / totalValue : 0 })).sort((a, b) => b.value - a.value),
      assetClass: group((p) => CLASS_LABEL[p.assetClass] ?? p.assetClass),
      country: group((p) =>
        p.assetClass === "crypto" ? "Crypto (sans pays)" : p.assetClass === "etf" ? "ETF : exposition non analysée" : (p.country ?? "Non disponible"),
      ),
      sector: group((p) => (p.assetClass === "crypto" ? "Crypto" : p.assetClass === "etf" ? "ETF : exposition non analysée" : (p.sector ?? "Non disponible (phase 2)"))),
    },
    best: ranked.slice(0, 5),
    worst: ranked.slice(-5).reverse(),
    dividendsByYear: [...dividendsByYear.entries()].sort().map(([year, amount]) => ({ year, amount })),
    warnings,
    dataQuality: {
      estimatedPositions: positions.filter((p) => p.priceEstimated).map((p) => p.name),
      missingFx,
      accounts: accounts.map((a) => ({ id: a.id, platform: a.platform, name: a.name, hasKey: a.has_key, lastSyncAt: a.last_sync_at, lastSyncStatus: a.last_sync_status })),
      jobs,
    },
  };
}
