import { buildDailySeries, computeAllPeriods, isoDay, type PeriodPerformance } from "@ii/core";
import { sql } from "../db.js";
import { FxBook } from "../providers/fx.js";
import { CLASS_LABEL, loadPriceBook, loadUserData, PLATFORM_LABEL, toLedger } from "./portfolio.js";

/** Une photo API de plus de 2 jours n'est plus considérée comme à jour. */
const FRESH_MS = 2 * 24 * 3600_000;

export interface AccountPosition {
  instrumentId: number;
  name: string;
  symbol: string | null;
  assetClass: string;
  quantity: number | null;
  value: number;
  costBasis: number | null;
  pnl: number | null;
  pnlPct: number | null;
  weight: number;
  estimated: boolean;
}

export interface AccountView {
  id: number;
  platform: string;
  label: string;
  hasKey: boolean;
  lastSyncAt: string | null;
  lastSyncStatus: string | null;
  txCount: number;
  firstTx: string | null;
  /** D'où viennent la valeur et les positions affichées. */
  valueSource: { kind: "api" | "historique" | "aucune"; label: string; asOf: string | null };
  investments: number;
  cash: number | null;
  cashDetail: Record<string, number> | null;
  cashSource: string | null;
  total: number;
  costBasis: number | null;
  unrealizedPnl: number | null;
  unrealizedPct: number | null;
  realizedPnl: number;
  dividends: number;
  interest: number;
  fees: number;
  deposits: number;
  withdrawals: number;
  periods: PeriodPerformance[];
  positions: AccountPosition[];
  notes: string[];
}

export async function accountsOverview(userId: number) {
  const today = isoDay(new Date());
  const { accounts, txs, instruments } = await loadUserData(userId);
  const { book } = await loadPriceBook(today);
  const fx = await FxBook.load();
  const instById = new Map(instruments.map((i) => [Number(i.id), i]));
  const ids = accounts.map((a) => Number(a.id));

  const snaps = ids.length
    ? await sql<{ account_id: number; currency: string; cash: number | null; cash_detail: Record<string, number> | null; investments_value: number | null; total_cost: number | null; unrealized_pnl: number | null; realized_pnl: number | null; source: string; as_of: Date }[]>`
        SELECT * FROM account_snapshots WHERE account_id IN ${sql(ids)}`
    : [];
  const apiPos = ids.length
    ? await sql<{ account_id: number; instrument_id: number; quantity: number | null; value: number | null; cost: number | null; currency: string; as_of: Date; name: string | null; symbol: string | null; asset_class: string }[]>`
        SELECT p.*, i.name, i.symbol, i.asset_class FROM account_positions p JOIN instruments i ON i.id = p.instrument_id WHERE p.account_id IN ${sql(ids)}`
    : [];

  const views: AccountView[] = [];
  for (const acc of accounts) {
    const id = Number(acc.id);
    const label = `${PLATFORM_LABEL[acc.platform] ?? acc.platform}${accounts.filter((a) => a.platform === acc.platform).length > 1 ? ` – ${acc.name}` : ""}`;
    const rows = txs.filter((t) => Number(t.account_id) === id);
    const notes: string[] = [];
    const series = buildDailySeries(toLedger(rows), book, today);
    const ledger = series.ledger;

    // Positions d'après l'historique des transactions.
    const ledgerPositions: AccountPosition[] = [...ledger.positions.values()]
      .filter((p) => p.quantity > 0)
      .map((p) => {
        const inst = instById.get(Number(p.instrumentId));
        const lp = series.lastPrices.get(p.instrumentId);
        const price = lp?.price ?? (p.quantity > 0 ? p.costBasis / p.quantity : 0);
        const value = p.quantity * price;
        return {
          instrumentId: Number(p.instrumentId),
          name: inst?.name ?? inst?.symbol ?? "?",
          symbol: inst?.symbol ?? null,
          assetClass: inst?.asset_class ?? "other",
          quantity: p.quantity,
          value,
          costBasis: p.costBasis,
          pnl: value - p.costBasis,
          pnlPct: p.costBasis > 0 ? value / p.costBasis - 1 : null,
          weight: 0,
          estimated: lp?.estimated ?? true,
        };
      });

    // Positions fournies par l'API du courtier (plus fiables pour la valeur du jour).
    const snap = snaps.find((s) => Number(s.account_id) === id);
    const fresh = (d: Date) => Date.now() - d.getTime() < FRESH_MS;
    const apiRows = apiPos.filter((p) => Number(p.account_id) === id);
    let positions = ledgerPositions;
    let valueSource: AccountView["valueSource"] = rows.length
      ? { kind: "historique", label: "Transactions importées et cours de marché", asOf: null }
      : { kind: "aucune", label: "Aucune donnée", asOf: null };
    if (apiRows.length && fresh(apiRows[0]!.as_of)) {
      const missingFx = new Set<string>();
      positions = apiRows.map((p) => {
        const value = p.value === null ? null : fx.toEur(Number(p.value), p.currency, today);
        const cost = p.cost === null ? null : fx.toEur(Number(p.cost), p.currency, today);
        if (value === null) missingFx.add(p.currency);
        const fromLedger = ledgerPositions.find((l) => l.instrumentId === Number(p.instrument_id));
        const costBasis = cost ?? fromLedger?.costBasis ?? null;
        const v = value ?? fromLedger?.value ?? 0;
        return {
          instrumentId: Number(p.instrument_id),
          name: p.name ?? p.symbol ?? "?",
          symbol: p.symbol,
          assetClass: p.asset_class,
          quantity: p.quantity === null ? null : Number(p.quantity),
          value: v,
          costBasis,
          pnl: costBasis !== null ? v - costBasis : null,
          pnlPct: costBasis ? v / costBasis - 1 : null,
          weight: 0,
          estimated: value === null,
        };
      });
      if (missingFx.size) notes.push(`Taux de change manquant (${[...missingFx].join(", ")}) : certaines valeurs viennent de l'historique.`);
      valueSource = { kind: "api", label: `${PLATFORM_LABEL[acc.platform] ?? acc.platform} (API, lecture seule)`, asOf: apiRows[0]!.as_of.toISOString() };
    } else if (apiRows.length) {
      notes.push(`Dernière synchronisation API du ${apiRows[0]!.as_of.toLocaleDateString("fr-FR")} : trop ancienne, valeurs calculées depuis l'historique.`);
    }

    const investments = positions.reduce((s, p) => s + p.value, 0);
    for (const p of positions) p.weight = investments > 0 ? p.value / investments : 0;
    positions.sort((a, b) => b.value - a.value);
    const costKnown = positions.every((p) => p.costBasis !== null);
    const costBasis = positions.length && costKnown ? positions.reduce((s, p) => s + (p.costBasis ?? 0), 0) : null;

    let cash: number | null = null;
    let cashDetail: Record<string, number> | null = null;
    let cashSource: string | null = null;
    if (snap && snap.cash !== null) {
      const c = fx.toEur(Number(snap.cash), snap.currency, today);
      if (c !== null) {
        cash = c;
        cashDetail = snap.cash_detail;
        cashSource = `${snap.source}, ${snap.as_of.toLocaleString("fr-FR", { timeZone: "Europe/Paris" })}`;
        if (!fresh(snap.as_of)) notes.push("Liquidités issues d'une synchronisation de plus de 2 jours.");
      }
    }
    if (cash === null) notes.push(acc.has_key ? "Liquidités pas encore reçues : lance une synchronisation." : "Liquidités inconnues sans clé API : l'import CSV ne permet pas de les connaître de façon fiable.");
    if (positions.some((p) => p.estimated)) notes.push("Certaines positions sont valorisées au prix d'achat faute de cours récent.");

    const firstTx = rows.length ? new Date(Math.min(...rows.map((t) => new Date(t.executed_at).getTime()))).toISOString() : null;
    views.push({
      id,
      platform: acc.platform,
      label,
      hasKey: acc.has_key,
      lastSyncAt: acc.last_sync_at?.toISOString() ?? null,
      lastSyncStatus: acc.last_sync_status,
      txCount: rows.length,
      firstTx,
      valueSource,
      investments,
      cash,
      cashDetail,
      cashSource,
      total: investments + (cash ?? 0),
      costBasis,
      unrealizedPnl: costBasis !== null ? investments - costBasis : null,
      unrealizedPct: costBasis ? investments / costBasis - 1 : null,
      realizedPnl: ledger.realizedPnl,
      dividends: ledger.dividends,
      interest: ledger.interest,
      fees: ledger.feesPaid,
      deposits: ledger.deposits,
      withdrawals: ledger.withdrawals,
      periods: rows.length ? computeAllPeriods(series.points) : [],
      positions,
      notes,
    });
  }

  const sum = (f: (v: AccountView) => number | null) => views.reduce((s, v) => s + (f(v) ?? 0), 0);
  const totalValue = sum((v) => v.total);
  const byClass = new Map<string, number>();
  for (const v of views) {
    for (const p of v.positions) byClass.set(CLASS_LABEL[p.assetClass] ?? p.assetClass, (byClass.get(CLASS_LABEL[p.assetClass] ?? p.assetClass) ?? 0) + p.value);
    if (v.cash) byClass.set("Liquidités", (byClass.get("Liquidités") ?? 0) + v.cash);
  }
  return {
    asOf: new Date().toISOString(),
    totals: {
      investments: sum((v) => v.investments),
      cash: sum((v) => v.cash),
      cashKnownFor: views.filter((v) => v.cash !== null).length,
      total: totalValue,
      dividends: sum((v) => v.dividends),
      deposits: sum((v) => v.deposits),
      withdrawals: sum((v) => v.withdrawals),
    },
    split: views.map((v) => ({ id: v.id, label: v.label, total: v.total, weight: totalValue > 0 ? v.total / totalValue : 0 })),
    byClass: [...byClass.entries()].map(([label, value]) => ({ label, value, weight: totalValue > 0 ? value / totalValue : 0 })).sort((a, b) => b.value - a.value),
    accounts: views,
  };
}
