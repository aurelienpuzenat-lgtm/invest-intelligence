import type { NormalizedTransaction } from "../types.js";

/** Transaction minimale pour les calculs (montants en devise du compte). */
export interface LedgerTx {
  type: NormalizedTransaction["type"];
  executedAt: Date;
  instrumentId: string | null;
  quantity: number | null;
  amount: number;
  fees: number;
}

export interface PositionState {
  instrumentId: string;
  quantity: number;
  /** Coût de revient des titres détenus (méthode du prix moyen pondéré). */
  costBasis: number;
  realizedPnl: number;
  dividends: number;
  firstBuyAt: Date | null;
}

export interface LedgerState {
  positions: Map<string, PositionState>;
  deposits: number;
  withdrawals: number;
  interest: number;
  feesPaid: number;
  dividends: number;
  realizedPnl: number;
}

const EPS = 1e-9;

export function emptyLedger(): LedgerState {
  return { positions: new Map(), deposits: 0, withdrawals: 0, interest: 0, feesPaid: 0, dividends: 0, realizedPnl: 0 };
}

function pos(state: LedgerState, id: string): PositionState {
  let p = state.positions.get(id);
  if (!p) {
    p = { instrumentId: id, quantity: 0, costBasis: 0, realizedPnl: 0, dividends: 0, firstBuyAt: null };
    state.positions.set(id, p);
  }
  return p;
}

/**
 * Applique une transaction. Retourne le flux net "investi" du jour :
 * positif quand de l'argent entre dans les titres (achat, transfert entrant),
 * négatif quand il en sort (vente, transfert sortant).
 */
export function applyTx(state: LedgerState, tx: LedgerTx): number {
  switch (tx.type) {
    case "deposit":
      state.deposits += tx.amount;
      return 0;
    case "withdrawal":
      state.withdrawals += tx.amount;
      return 0;
    case "interest":
      state.interest += tx.amount;
      return 0;
    case "fee":
      state.feesPaid += tx.amount;
      return 0;
    case "dividend": {
      state.dividends += tx.amount;
      if (tx.instrumentId) pos(state, tx.instrumentId).dividends += tx.amount;
      return 0;
    }
    case "buy":
    case "transfer_in":
    case "reward": {
      if (!tx.instrumentId || !tx.quantity) return 0;
      const p = pos(state, tx.instrumentId);
      p.quantity += tx.quantity;
      p.costBasis += tx.amount;
      if (!p.firstBuyAt) p.firstBuyAt = tx.executedAt;
      if (tx.type === "buy") state.feesPaid += tx.fees;
      return tx.amount;
    }
    case "sell":
    case "transfer_out": {
      if (!tx.instrumentId || !tx.quantity) return 0;
      const p = pos(state, tx.instrumentId);
      const qty = Math.min(tx.quantity, p.quantity);
      const avg = p.quantity > EPS ? p.costBasis / p.quantity : 0;
      const removedCost = avg * qty;
      p.quantity -= qty;
      p.costBasis -= removedCost;
      if (p.quantity < EPS) {
        p.quantity = 0;
        p.costBasis = 0;
      }
      if (tx.type === "sell") {
        const pnl = tx.amount - removedCost;
        p.realizedPnl += pnl;
        state.realizedPnl += pnl;
        state.feesPaid += tx.fees;
        return -tx.amount;
      }
      return -removedCost;
    }
  }
}

export function sortTx<T extends { executedAt: Date }>(txs: T[]): T[] {
  return [...txs].sort((a, b) => a.executedAt.getTime() - b.executedAt.getTime());
}

export function buildLedger(txs: LedgerTx[]): LedgerState {
  const state = emptyLedger();
  for (const tx of sortTx(txs)) applyTx(state, tx);
  return state;
}
