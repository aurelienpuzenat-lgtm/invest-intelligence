import Papa from "papaparse";
import { createHash } from "node:crypto";

export type Row = Record<string, string>;

/** Lit un CSV avec en-têtes ; supprime le BOM et les espaces des noms de colonnes. */
export function readCsv(text: string): { headers: string[]; rows: Row[] } {
  const clean = text.replace(/^﻿/, "");
  const parsed = Papa.parse<Row>(clean, {
    header: true,
    skipEmptyLines: "greedy",
    transformHeader: (h) => h.trim(),
  });
  return { headers: (parsed.meta.fields ?? []).map((f) => f.trim()), rows: parsed.data };
}

/** Accès insensible à la casse à une colonne. */
export function col(row: Row, ...names: string[]): string | undefined {
  for (const name of names) {
    const wanted = name.toLowerCase();
    for (const k of Object.keys(row)) {
      if (k.toLowerCase() === wanted) {
        const v = row[k];
        if (v !== undefined) return v.trim();
      }
    }
  }
  return undefined;
}

/** Convertit "1 234,56", "1234.56", "-", "" en nombre ou null. */
export function num(value: string | undefined | null): number | null {
  if (value === undefined || value === null) return null;
  let v = value.trim();
  if (v === "" || v === "-" || v.toLowerCase() === "null" || v.toLowerCase() === "n/a") return null;
  v = v.replace(/[\s ]/g, "");
  // Format européen "1.234,56" ou "12,5"
  if (/^-?[\d.]*,\d+$/.test(v)) v = v.replace(/\./g, "").replace(",", ".");
  else v = v.replace(/,/g, "");
  const n = Number(v);
  return Number.isFinite(n) ? n : null;
}

/** Date "2024-01-15 14:23:11" (UTC) ou ISO 8601. */
export function parseDate(value: string | undefined): Date | null {
  if (!value) return null;
  const v = value.trim();
  const m = /^(\d{4})-(\d{2})-(\d{2})[ T](\d{2}):(\d{2})(?::(\d{2})(?:\.(\d+))?)?$/.exec(v);
  if (m) {
    const [, y, mo, d, h, mi, s, ms] = m;
    return new Date(
      Date.UTC(Number(y), Number(mo) - 1, Number(d), Number(h), Number(mi), Number(s ?? 0), Number((ms ?? "0").slice(0, 3).padEnd(3, "0"))),
    );
  }
  const d = new Date(v);
  return Number.isNaN(d.getTime()) ? null : d;
}

export function stableId(prefix: string, parts: Array<string | undefined>): string {
  const h = createHash("sha256").update(parts.map((p) => p ?? "").join("|")).digest("hex").slice(0, 24);
  return `${prefix}-${h}`;
}

const ETF_HINT = /\b(ETF|UCITS|iShares|Vanguard|Xtrackers|Amundi|SPDR|Lyxor|Invesco|WisdomTree|VanEck|HSBC MSCI|Global X)\b/i;

export function guessEquityClass(isin: string | null, name: string | null): "etf" | "stock" {
  if (name && ETF_HINT.test(name)) return "etf";
  if (isin && /^(IE|LU)/.test(isin) && name && /(fund|index|tracker)/i.test(name)) return "etf";
  return "stock";
}
