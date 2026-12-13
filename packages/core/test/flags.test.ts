import { describe, expect, it } from "vitest";
import { cryptoFlags, stockFlags } from "../src/analysis/flags.js";

describe("signaux d'alerte", () => {
  it("entreprise saine : aucun signal", () => {
    expect(stockFlags({ netProfitMarginTTM: 15, revenueGrowthTTMYoy: 5, "totalDebt/totalEquityQuarterly": 0.5, currentRatioQuarterly: 1.6, "52WeekPriceReturnDaily": 10, beta: 1 })).toEqual([]);
  });
  it("entreprise en difficulté : plusieurs signaux avec gravité", () => {
    const f = stockFlags({ netProfitMarginTTM: -25, revenueGrowthTTMYoy: -30, "totalDebt/totalEquityQuarterly": 5, currentRatioQuarterly: 0.5, "52WeekPriceReturnDaily": -60, beta: 2.5, payoutRatioTTM: 150 });
    expect(f.map((x) => x.id).sort()).toEqual(["debt", "liquidity", "loss", "payout", "price-drop", "revenue-drop", "volatility"]);
    expect(f.find((x) => x.id === "loss")!.severity).toBe("eleve");
  });
  it("capitaux propres négatifs détectés", () => {
    expect(stockFlags({ "totalDebt/totalEquityAnnual": -3 })[0]!.id).toBe("neg-equity");
  });
  it("données absentes : pas de signal inventé", () => {
    expect(stockFlags({})).toEqual([]);
    expect(cryptoFlags({ athChangePct: null, maxSupply: 21e6, circulatingSupply: null, marketCap: null, volume24h: null, change30d: null, rank: 1 })).toEqual([]);
  });
  it("crypto spéculative", () => {
    const f = cryptoFlags({ athChangePct: -97, maxSupply: null, circulatingSupply: 1e9, marketCap: 5e7, volume24h: 1e5, change30d: -55, rank: 300 });
    expect(f.map((x) => x.id).sort()).toEqual(["ath", "drop30", "liquidity", "supply"]);
  });
});
