import { describe, expect, it } from "vitest";
import { linear, scoreStock } from "../src/analysis/score.js";

describe("note sur 100", () => {
  it("linear fonctionne dans les deux sens", () => {
    expect(linear(10, 0, 20)).toBe(0.5);
    expect(linear(30, 0, 20)).toBe(1);
    expect(linear(1, 2, 0)).toBe(0.5);
    expect(linear(-5, 2, 0)).toBe(1);
  });

  it("entreprise solide : note élevée, couverture complète", () => {
    const s = scoreStock({
      roeTTM: 30, netProfitMarginTTM: 25, revenueGrowth5Y: 12, epsGrowth5Y: 18,
      "totalDebt/totalEquityQuarterly": 0.4, currentRatioQuarterly: 1.8, peTTM: 22, pbQuarterly: 5,
      "52WeekPriceReturnDaily": 15, beta: 1.1,
    });
    expect(s.coverage).toBe(1);
    expect(s.score).toBeGreaterThanOrEqual(70);
    expect(s.band).toBe("solide");
  });

  it("PER négatif = 0 point, entreprise en perte : note faible", () => {
    const s = scoreStock({ roeTTM: -15, netProfitMarginTTM: -30, revenueGrowth5Y: -5, peTTM: -12, beta: 2.4, "52WeekPriceReturnDaily": -45 });
    expect(s.criteria.find((c) => c.id === "pe")!.score).toBe(0);
    expect(s.score).toBe(0);
    expect(s.band).toBe("fragile");
  });

  it("données insuffisantes : pas de note", () => {
    const s = scoreStock({ beta: 1, peTTM: 15 });
    expect(s.score).toBeNull();
    expect(s.band).toBe("insuffisant");
    expect(s.coverage).toBeCloseTo(0.2);
  });

  it("critères manquants exclus et note recalculée", () => {
    const s = scoreStock({ roeTTM: 20, netProfitMarginTTM: 20, revenueGrowth5Y: 15, epsGrowth5Y: 15, peTTM: 10, beta: 0.8 });
    expect(s.coverage).toBeCloseTo(0.65);
    expect(s.score).toBe(100);
  });

  it("valeurs texte numériques acceptées", () => {
    expect(scoreStock({ roeTTM: "20" }).criteria[0]!.value).toBe(20);
  });
});
