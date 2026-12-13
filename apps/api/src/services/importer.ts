import type { NormalizedTransaction, ParseResult } from "@ii/core";
import { countryFromIsin } from "@ii/core";
import { sql } from "../db.js";

/** Crée l'instrument s'il n'existe pas et complète les champs vides. */
export async function upsertInstrument(ref: NonNullable<NormalizedTransaction["instrument"]>): Promise<number> {
  const country = ref.assetClass === "stock" ? countryFromIsin(ref.isin) : null;
  const [row] = await sql<{ id: number }[]>`
    INSERT INTO instruments (key, isin, symbol, name, asset_class, currency, country, country_source)
    VALUES (${ref.key}, ${ref.isin}, ${ref.symbol}, ${ref.name}, ${ref.assetClass}, ${ref.currency},
            ${country}, ${country ? "Pays d'émission déduit de l'ISIN" : null})
    ON CONFLICT (key) DO UPDATE SET
      isin = COALESCE(instruments.isin, EXCLUDED.isin),
      symbol = COALESCE(instruments.symbol, EXCLUDED.symbol),
      name = COALESCE(instruments.name, EXCLUDED.name),
      currency = COALESCE(instruments.currency, EXCLUDED.currency),
      country = COALESCE(instruments.country, EXCLUDED.country),
      country_source = COALESCE(instruments.country_source, EXCLUDED.country_source)
    RETURNING id`;
  return Number(row!.id);
}

export interface ImportSummary {
  importId: number;
  inserted: number;
  duplicates: number;
  skipped: number;
  issues: ParseResult["issues"];
  currencyMismatch: number;
}

/** Enregistre un résultat d'analyse CSV ; les transactions déjà connues sont ignorées (dédoublonnage). */
export async function saveImport(accountId: number, parsed: ParseResult, source: "csv" | "api", filename: string | null): Promise<ImportSummary> {
  const [account] = await sql<{ currency: string }[]>`SELECT currency FROM accounts WHERE id = ${accountId}`;
  const accountCurrency = account?.currency ?? "EUR";
  const [imp] = await sql<{ id: number }[]>`
    INSERT INTO imports (account_id, filename, source) VALUES (${accountId}, ${filename}, ${source}) RETURNING id`;
  const importId = Number(imp!.id);
  let inserted = 0;
  let duplicates = 0;
  let currencyMismatch = 0;
  const issues = [...parsed.issues];
  const instrumentIds = new Map<string, number>();

  for (const tx of parsed.transactions) {
    if (tx.amountCurrency !== accountCurrency) {
      currencyMismatch++;
      issues.push({ line: 0, message: `Transaction ${tx.externalId} en ${tx.amountCurrency} alors que le compte est en ${accountCurrency} : ignorée` });
      continue;
    }
    let instrumentId: number | null = null;
    if (tx.instrument) {
      instrumentId = instrumentIds.get(tx.instrument.key) ?? (await upsertInstrument(tx.instrument));
      instrumentIds.set(tx.instrument.key, instrumentId);
    }
    const res = await sql`
      INSERT INTO transactions (account_id, external_id, type, executed_at, instrument_id, quantity, price, price_currency,
                                amount, amount_currency, fees, withholding_tax, note, source, import_id)
      VALUES (${accountId}, ${tx.externalId}, ${tx.type}, ${tx.executedAt}, ${instrumentId}, ${tx.quantity}, ${tx.price},
              ${tx.priceCurrency}, ${tx.amount}, ${tx.amountCurrency}, ${tx.fees}, ${tx.withholdingTax}, ${tx.note},
              ${source}, ${importId})
      ON CONFLICT (account_id, external_id) DO NOTHING`;
    if (res.count === 1) inserted++;
    else duplicates++;
  }
  await sql`
    UPDATE imports SET inserted = ${inserted}, duplicates = ${duplicates}, skipped = ${parsed.skipped},
      issues = ${sql.json(issues as never)} WHERE id = ${importId}`;
  return { importId, inserted, duplicates, skipped: parsed.skipped, issues, currencyMismatch };
}
