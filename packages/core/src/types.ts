export type Platform = "trading212" | "bitpanda";

export type AssetClass = "stock" | "etf" | "crypto" | "metal" | "commodity" | "fund" | "other";

export type TransactionType =
  | "buy"
  | "sell"
  | "dividend"
  | "interest"
  | "deposit"
  | "withdrawal"
  | "fee"
  | "transfer_in"
  | "transfer_out"
  | "reward";

/** Identifiant d'un instrument tel que vu par une plateforme. */
export interface InstrumentRef {
  /** Clé stable propre à la plateforme (ISIN si connu, sinon symbole). */
  key: string;
  isin: string | null;
  symbol: string | null;
  name: string | null;
  assetClass: AssetClass;
  /** Devise de cotation de l'instrument (prix unitaire). */
  currency: string | null;
}

/**
 * Transaction normalisée, indépendante de la plateforme.
 * Les montants "cash" sont exprimés dans la devise du compte (EUR par défaut).
 */
export interface NormalizedTransaction {
  externalId: string;
  type: TransactionType;
  executedAt: Date;
  instrument: InstrumentRef | null;
  /** Quantité d'actif (toujours positive). */
  quantity: number | null;
  /** Prix unitaire dans la devise de l'instrument. */
  price: number | null;
  priceCurrency: string | null;
  /** Montant en devise du compte, toujours positif ; le sens dépend du type. */
  amount: number;
  amountCurrency: string;
  /** Frais et taxes en devise du compte (positifs). */
  fees: number;
  /** Impôt retenu à la source (dividendes), en devise du compte. */
  withholdingTax: number;
  note: string | null;
}

export interface ParseIssue {
  line: number;
  message: string;
}

export interface ParseResult {
  platform: Platform;
  transactions: NormalizedTransaction[];
  issues: ParseIssue[];
  /** Lignes ignorées volontairement (ex. conversions de devises internes). */
  skipped: number;
}
