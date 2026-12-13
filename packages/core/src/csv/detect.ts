import type { ParseResult, Platform } from "../types.js";
import { looksLikeBitpanda, parseBitpandaCsv } from "./bitpanda.js";
import { looksLikeTrading212, parseTrading212Csv } from "./trading212.js";
import { readCsv } from "./util.js";

export function detectPlatform(text: string): Platform | null {
  if (looksLikeBitpanda(text)) return "bitpanda";
  const { headers } = readCsv(text.split(/\r?\n/).slice(0, 2).join("\n"));
  if (looksLikeTrading212(headers)) return "trading212";
  return null;
}

export function parseBrokerCsv(text: string, platform?: Platform, accountCurrency = "EUR"): ParseResult {
  const p = platform ?? detectPlatform(text);
  if (p === "bitpanda") return parseBitpandaCsv(text, accountCurrency);
  if (p === "trading212") return parseTrading212Csv(text, accountCurrency);
  throw new Error("Format de fichier non reconnu : seuls les exports CSV Trading 212 et Bitpanda sont pris en charge.");
}
