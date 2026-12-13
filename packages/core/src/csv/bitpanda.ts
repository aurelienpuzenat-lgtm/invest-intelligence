import type { AssetClass, NormalizedTransaction, ParseIssue, ParseResult, TransactionType } from "../types.js";
import { col, num, parseDate, readCsv } from "./util.js";

/** L'export Bitpanda commence par quelques lignes d'avertissement avant l'en-tête "Transaction ID,...". */
export function findBitpandaHeader(text: string): number {
  const lines = text.replace(/^﻿/, "").split(/\r?\n/);
  return lines.findIndex((l) => /^"?Transaction ID"?\s*[,;]/i.test(l.trim()));
}

export function looksLikeBitpanda(text: string): boolean {
  return findBitpandaHeader(text) >= 0;
}

export function mapBitpandaClass(raw: string | undefined): AssetClass | "fiat" {
  const v = (raw ?? "").toLowerCase();
  if (v.startsWith("fiat")) return "fiat";
  if (v.includes("crypto")) return "crypto";
  if (v.includes("etf")) return "etf";
  if (v.includes("stock")) return "stock";
  if (v.includes("metal")) return "metal";
  if (v.includes("commodit")) return "commodity";
  if (v.includes("index")) return "fund";
  return "other";
}

export function parseBitpandaCsv(text: string, accountCurrency = "EUR"): ParseResult {
  const issues: ParseIssue[] = [];
  const transactions: NormalizedTransaction[] = [];
  let skipped = 0;
  const headerIdx = findBitpandaHeader(text);
  if (headerIdx < 0) {
    return { platform: "bitpanda", transactions, issues: [{ line: 1, message: "En-tête « Transaction ID » introuvable : ce fichier n'est pas un export Bitpanda" }], skipped };
  }
  const lines = text.replace(/^﻿/, "").split(/\r?\n/);
  const { rows } = readCsv(lines.slice(headerIdx).join("\n"));

  rows.forEach((row, i) => {
    const line = headerIdx + i + 2;
    const id = col(row, "Transaction ID");
    const rawType = (col(row, "Transaction Type") ?? "").toLowerCase();
    const inOut = (col(row, "In/Out") ?? "").toLowerCase();
    const executedAt = parseDate(col(row, "Timestamp"));
    if (!id || !executedAt) {
      issues.push({ line, message: "Identifiant ou date manquant" });
      return;
    }
    const cls = mapBitpandaClass(col(row, "Asset class"));
    const fiat = col(row, "Fiat") || accountCurrency;
    const amountFiat = num(col(row, "Amount Fiat"));
    const amountAsset = num(col(row, "Amount Asset"));
    const asset = col(row, "Asset") || null;
    const marketPrice = num(col(row, "Asset market price"));
    const marketPriceCur = col(row, "Asset market price currency") || fiat;
    const feeRaw = num(col(row, "Fee"));
    const feeAsset = col(row, "Fee asset") || null;
    const incoming = inOut.startsWith("in");

    // Mouvements d'euros : dépôts et retraits du compte.
    if (cls === "fiat") {
      if (rawType === "deposit" || rawType === "withdrawal") {
        const amount = amountFiat ?? amountAsset;
        if (amount === null) {
          issues.push({ line, message: "Montant manquant pour un dépôt/retrait" });
          return;
        }
        transactions.push(base(id, rawType as TransactionType, executedAt, Math.abs(amount), fiat));
      } else {
        skipped++; // transferts internes d'euros (ex. vers un plan d'épargne)
      }
      return;
    }

    let type: TransactionType | null = null;
    if (rawType === "buy") type = "buy";
    else if (rawType === "sell") type = "sell";
    else if (rawType === "transfer" || rawType === "transfer(stake)" || rawType === "transfer(unstake)") {
      if (rawType !== "transfer") {
        skipped++; // déplacement vers/depuis le staking : pas de changement de propriété
        return;
      }
      type = incoming ? "transfer_in" : "transfer_out";
    } else if (rawType.includes("reward") || rawType.includes("staking") || rawType.includes("bonus") || rawType.includes("airdrop")) {
      type = "reward";
    } else if (rawType === "deposit") type = "transfer_in";
    else if (rawType === "withdrawal") type = "transfer_out";

    if (!type) {
      issues.push({ line, message: `Type de transaction non reconnu : « ${rawType} » (ligne ignorée)` });
      return;
    }
    if (!asset || amountAsset === null || amountAsset === 0) {
      issues.push({ line, message: "Actif ou quantité manquant" });
      return;
    }
    const quantity = Math.abs(amountAsset);
    const estimatedValue = marketPrice !== null && marketPriceCur === fiat ? quantity * marketPrice : null;
    const amount = amountFiat !== null ? Math.abs(amountFiat) : estimatedValue;
    if (amount === null) {
      issues.push({ line, message: "Valeur en euros introuvable (Amount Fiat et prix de marché absents)" });
      return;
    }
    let fees = 0;
    let note: string | null = null;
    if (feeRaw !== null && feeRaw !== 0) {
      if (feeAsset === fiat) fees = Math.abs(feeRaw);
      else if (feeAsset === asset && marketPrice !== null && marketPriceCur === fiat) fees = Math.abs(feeRaw) * marketPrice;
      else note = `Frais de ${feeRaw} ${feeAsset ?? "?"} non convertis`;
    }
    if (amountFiat === null) note = [note, "Valeur estimée au prix de marché du jour"].filter(Boolean).join(" ; ");

    transactions.push({
      ...base(id, type, executedAt, amount, fiat),
      instrument: {
        key: `${cls}:${asset.toUpperCase()}`,
        isin: null,
        symbol: asset.toUpperCase(),
        name: asset.toUpperCase(),
        assetClass: cls,
        currency: marketPriceCur,
      },
      quantity,
      price: marketPrice,
      priceCurrency: marketPriceCur,
      fees,
      note,
    });
  });

  return { platform: "bitpanda", transactions, issues, skipped };
}

function base(id: string, type: TransactionType, executedAt: Date, amount: number, currency: string): NormalizedTransaction {
  return {
    externalId: `bp:${id}`,
    type,
    executedAt,
    instrument: null,
    quantity: null,
    price: null,
    priceCurrency: null,
    amount,
    amountCurrency: currency,
    fees: 0,
    withholdingTax: 0,
    note: null,
  };
}
