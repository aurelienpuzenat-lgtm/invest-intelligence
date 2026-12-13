import type { NormalizedTransaction, ParseIssue, ParseResult, TransactionType } from "../types.js";
import { col, guessEquityClass, num, parseDate, readCsv, stableId, type Row } from "./util.js";

/** Le CSV Trading 212 a une colonne "Action" et une colonne "ISIN". */
export function looksLikeTrading212(headers: string[]): boolean {
  const h = headers.map((x) => x.toLowerCase());
  return h.includes("action") && h.includes("time") && h.includes("isin");
}

function mapAction(action: string): TransactionType | "skip" | null {
  const a = action.toLowerCase();
  if (a.includes("currency conversion")) return "skip";
  if (a.startsWith("dividend")) return "dividend";
  if (a.includes("interest")) return "interest";
  if (a === "deposit") return "deposit";
  if (a === "withdrawal") return "withdrawal";
  if (/\bbuy\b/.test(a)) return "buy";
  if (/\bsell\b/.test(a)) return "sell";
  if (a.includes("fee")) return "fee";
  if (a.includes("card debit") || a.includes("spending")) return "withdrawal";
  if (a.includes("cashback")) return "deposit";
  return null;
}

/** Devise du montant "Total" : colonne "Currency (Total)" ou en-tête "Total (EUR)". */
function totalWithCurrency(row: Row, headers: string[]): { total: number | null; currency: string | null } {
  const plain = col(row, "Total");
  if (plain !== undefined) {
    return { total: num(plain), currency: col(row, "Currency (Total)") || null };
  }
  const legacy = headers.find((h) => /^Total \(([A-Z]{3})\)$/.test(h));
  if (legacy) {
    const cur = /^Total \(([A-Z]{3})\)$/.exec(legacy)?.[1] ?? null;
    return { total: num(row[legacy]), currency: cur };
  }
  return { total: null, currency: null };
}

/** Somme des colonnes de frais/taxes exprimées dans la devise du compte. */
function feesIn(row: Row, headers: string[], accountCurrency: string): { fees: number; withholding: number; foreign: string[] } {
  let fees = 0;
  let withholding = 0;
  const foreign: string[] = [];
  for (const h of headers) {
    if (h.startsWith("Currency (") || h.startsWith("Total")) continue;
    if (!/(fee|tax)$/i.test(h) && !/(fee|tax) \(/i.test(h)) continue;
    const amount = num(row[h]);
    if (amount === null || amount === 0) continue;
    const legacyCur = /\(([A-Z]{3})\)$/.exec(h)?.[1];
    const cur = legacyCur ?? (col(row, `Currency (${h})`) || accountCurrency);
    const value = Math.abs(amount);
    if (cur !== accountCurrency) {
      foreign.push(`${h}: ${value} ${cur}`);
      continue;
    }
    if (/withholding/i.test(h)) withholding += value;
    else fees += value;
  }
  return { fees, withholding, foreign };
}

export function parseTrading212Csv(text: string, accountCurrency = "EUR"): ParseResult {
  const { headers, rows } = readCsv(text);
  const issues: ParseIssue[] = [];
  const transactions: NormalizedTransaction[] = [];
  let skipped = 0;

  rows.forEach((row, i) => {
    const line = i + 2;
    const action = col(row, "Action") ?? "";
    const type = mapAction(action);
    if (type === "skip") {
      skipped++;
      return;
    }
    if (type === null) {
      issues.push({ line, message: `Action non reconnue : « ${action} » (ligne ignorée)` });
      return;
    }
    const executedAt = parseDate(col(row, "Time"));
    if (!executedAt) {
      issues.push({ line, message: "Date illisible (colonne Time)" });
      return;
    }
    const { total, currency } = totalWithCurrency(row, headers);
    if (total === null) {
      issues.push({ line, message: "Montant total manquant (colonne Total)" });
      return;
    }
    const amountCurrency = currency ?? accountCurrency;
    const isin = col(row, "ISIN") || null;
    const symbol = col(row, "Ticker") || null;
    const name = col(row, "Name") || null;
    const needsInstrument = type === "buy" || type === "sell" || type === "dividend";
    if (needsInstrument && !isin && !symbol) {
      issues.push({ line, message: "Instrument manquant (ISIN et Ticker vides)" });
      return;
    }
    const quantity = num(col(row, "No. of shares"));
    const price = num(col(row, "Price / share"));
    const priceCurrency = col(row, "Currency (Price / share)") || null;
    if ((type === "buy" || type === "sell") && (quantity === null || quantity <= 0)) {
      issues.push({ line, message: "Quantité manquante pour un achat/vente" });
      return;
    }
    const { fees, withholding, foreign } = feesIn(row, headers, amountCurrency);
    const id = col(row, "ID") || stableId("t212", [action, col(row, "Time"), isin ?? symbol ?? "", String(total), String(quantity)]);

    transactions.push({
      externalId: `t212:${id}:${type}`,
      type,
      executedAt,
      instrument: needsInstrument
        ? {
            key: isin ?? `T212:${symbol}`,
            isin,
            symbol,
            name,
            assetClass: guessEquityClass(isin, name),
            currency: priceCurrency,
          }
        : null,
      quantity: quantity !== null ? Math.abs(quantity) : null,
      price,
      priceCurrency,
      amount: Math.abs(total),
      amountCurrency,
      fees,
      withholdingTax: withholding,
      note: foreign.length ? `Frais en devise étrangère non convertis : ${foreign.join(", ")}` : (col(row, "Notes") || null),
    });
  });

  return { platform: "trading212", transactions, issues, skipped };
}
