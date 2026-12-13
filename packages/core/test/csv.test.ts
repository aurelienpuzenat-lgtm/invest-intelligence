import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import { detectPlatform, parseBrokerCsv, parseBitpandaCsv, parseTrading212Csv, num } from "../src/index.js";

const fx = (n: string) => readFileSync(new URL(`./fixtures/${n}`, import.meta.url), "utf8");

describe("num", () => {
  it("lit les formats usuels", () => {
    expect(num("1234.5")).toBe(1234.5);
    expect(num("1,234.5")).toBe(1234.5);
    expect(num("1 234,5")).toBe(1234.5);
    expect(num("12,5")).toBe(12.5);
    expect(num("-")).toBeNull();
    expect(num("")).toBeNull();
  });
});

describe("Trading 212", () => {
  const r = parseTrading212Csv(fx("t212.csv"));
  it("détecte le format", () => expect(detectPlatform(fx("t212.csv"))).toBe("trading212"));
  it("normalise achats, ventes, dividendes, dépôts, intérêts", () => {
    expect(r.transactions.map((t) => t.type)).toEqual(["deposit", "buy", "buy", "dividend", "sell", "interest"]);
    const buy = r.transactions[1]!;
    expect(buy.instrument?.isin).toBe("US0378331005");
    expect(buy.quantity).toBe(2);
    expect(buy.amount).toBeCloseTo(337.15);
    expect(buy.fees).toBeCloseTo(0.51);
    expect(r.transactions[2]!.instrument?.assetClass).toBe("etf");
  });
  it("ignore les conversions et signale les actions inconnues", () => {
    expect(r.skipped).toBe(1);
    expect(r.issues).toHaveLength(1);
    expect(r.issues[0]!.message).toContain("Stock split open");
  });
  it("note la retenue à la source en devise étrangère sans l'inventer", () => {
    const div = r.transactions[3]!;
    expect(div.withholdingTax).toBe(0);
    expect(div.note).toContain("Withholding tax");
  });
  it("produit des identifiants stables (dédoublonnage)", () => {
    const again = parseTrading212Csv(fx("t212.csv"));
    expect(again.transactions.map((t) => t.externalId)).toEqual(r.transactions.map((t) => t.externalId));
  });
});

describe("Bitpanda", () => {
  const r = parseBitpandaCsv(fx("bitpanda.csv"));
  it("détecte le format malgré les lignes d'avertissement", () => expect(detectPlatform(fx("bitpanda.csv"))).toBe("bitpanda"));
  it("normalise les transactions", () => {
    expect(r.transactions.map((t) => t.type)).toEqual(["deposit", "buy", "transfer_in", "sell"]);
    const t = r.transactions[2]!;
    expect(t.amount).toBeCloseTo(1000); // 0.5 ETH * 2000
    expect(t.note).toContain("estimée");
    expect(r.transactions[1]!.instrument?.key).toBe("crypto:BTC");
  });
  it("ignore le staking et signale les types inconnus", () => {
    expect(r.skipped).toBe(1);
    expect(r.issues).toHaveLength(1);
  });
  it("refuse un fichier inconnu", () => {
    expect(() => parseBrokerCsv("a,b\n1,2")).toThrow(/non reconnu/);
  });
});
