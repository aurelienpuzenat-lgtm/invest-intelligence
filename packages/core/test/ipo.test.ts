import { describe, expect, it } from "vitest";
import { exchangeTier, scoreIpo } from "../src/analysis/ipo.js";

const base = { revenue: null, revenuePrev: null, netIncome: null, operatingCashFlow: null, assets: null, equity: null, currency: "USD", raise: null, price: null, exchange: null };

describe("scoreIpo", () => {
  it("note un dossier solide", () => {
    const s = scoreIpo({ ...base, revenue: 300e6, revenuePrev: 200e6, netIncome: 30e6, operatingCashFlow: 40e6, assets: 500e6, equity: 300e6, raise: 400e6, price: 20, exchange: "NYSE" });
    expect(s.score).toBe(100);
    expect(s.band).toBe("solide");
    expect(s.strengths.length).toBeGreaterThan(0);
  });
  it("pénalise une micro-introduction en perte", () => {
    const s = scoreIpo({ ...base, revenue: 3e6, revenuePrev: 3.2e6, netIncome: -4e6, operatingCashFlow: -3e6, assets: 5e6, equity: 1e6, raise: 8e6, price: 4, exchange: "NASDAQ Capital" });
    expect(s.score).toBeLessThan(25);
    expect(s.band).toBe("fragile");
    expect(s.warnings.some((w) => w.includes("Micro-introduction"))).toBe(true);
  });
  it("ne note pas sans comptes", () => {
    const s = scoreIpo({ ...base, raise: 100e6, price: 15, exchange: "NYSE" });
    expect(s.score).toBeNull();
    expect(s.band).toBe("insuffisant");
  });
  it("ignore la taille pour des comptes hors dollars", () => {
    const s = scoreIpo({ ...base, currency: "EUR", revenue: 100e6, revenuePrev: 80e6, netIncome: 5e6, operatingCashFlow: 6e6, assets: 200e6, equity: 80e6, raise: 50e6, price: 12, exchange: "Nasdaq Global" });
    expect(s.criteria.find((c) => c.id === "revenueSize")!.score).toBeNull();
    expect(s.score).not.toBeNull();
  });
  it("classe les compartiments", () => {
    expect(exchangeTier("NASDAQ Global Select")).toBe(1);
    expect(exchangeTier("NASDAQ Capital")).toBe(0.4);
    expect(exchangeTier(null)).toBeNull();
  });
});
