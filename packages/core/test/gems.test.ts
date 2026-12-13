import { describe, expect, it } from "vitest";
import { isGemCandidate, scoreGem } from "../src/analysis/gems.js";

describe("pépites", () => {
  it("filtre la taille et la croissance", () => {
    expect(isGemCandidate({ revenue: 100e6, revenuePrev: 80e6 })).toBe(true);
    expect(isGemCandidate({ revenue: 100e6, revenuePrev: 95e6 })).toBe(false); // +5 %
    expect(isGemCandidate({ revenue: 5e9, revenuePrev: 3e9 })).toBe(false); // trop grande
    expect(isGemCandidate({ revenue: 10e6, revenuePrev: 5e6 })).toBe(false); // trop petite
    expect(isGemCandidate({ revenue: 50e6, revenuePrev: 0 })).toBe(false);
  });

  it("note au maximum une entreprise rentable, en forte croissance et peu endettée", () => {
    const s = scoreGem({ revenue: 140e6, revenuePrev: 100e6, netIncome: 21e6, operatingCashFlow: 28e6, assets: 200e6, liabilities: 60e6, equity: null });
    expect(s.score).toBe(100);
    expect(s.band).toBe("solide");
    expect(s.warnings).toEqual([]);
  });

  it("calcule une note intermédiaire et signale les pertes", () => {
    const s = scoreGem({ revenue: 120e6, revenuePrev: 100e6, netIncome: -6e6, operatingCashFlow: null, assets: 100e6, liabilities: null, equity: 35e6 });
    // croissance 20 % → 0,5 ; marge -5 % → 0,2 ; fonds propres 35 % → 0,5 ; trésorerie absente
    expect(s.score).toBe(Math.round(((35 * 0.5 + 25 * 0.2 + 15 * 0.5) / 75) * 100));
    expect(s.warnings.some((w) => w.includes("perte"))).toBe(true);
  });

  it("refuse de noter avec trop peu de données", () => {
    const s = scoreGem({ revenue: 120e6, revenuePrev: 100e6, netIncome: null, operatingCashFlow: null, assets: null, liabilities: null, equity: null });
    expect(s.score).toBeNull();
    expect(s.band).toBe("insuffisant");
  });
});
