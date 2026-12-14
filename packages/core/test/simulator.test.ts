import { describe, expect, it } from "vitest";
import { alignMonthly, backtest, portfolioReturns, project } from "../src/analysis/simulator.js";

const mk = (start: number, growth: number, n: number, wobble = 0) =>
  Array.from({ length: n }, (_, i) => ({ day: `${2010 + Math.floor(i / 12)}-${String((i % 12) + 1).padStart(2, "0")}-28`, close: start * (1 + growth) ** i * (1 + (i % 2 ? wobble : -wobble)) }));

describe("simulateur", () => {
  it("aligne les mois communs", () => {
    const a = alignMonthly([{ id: "actions", closes: mk(100, 0.01, 24) }, { id: "monetaire", closes: mk(100, 0.001, 12) }]);
    expect(a.days.length).toBe(11);
    expect(a.returns.actions!.length).toBe(11);
  });
  it("calcule un historique cohérent", () => {
    const a = alignMonthly([{ id: "actions", closes: mk(100, 0.01, 121) }]);
    const b = backtest(portfolioReturns({ actions: 1 }, a.returns), a.days);
    expect(b.annualReturn).toBeCloseTo(1.01 ** 12 - 1, 4);
    expect(b.maxDrawdown).toBe(0);
  });
  it("projette une fourchette ordonnée et reproductible", () => {
    const a = alignMonthly([{ id: "actions", closes: mk(100, 0.005, 121, 0.03) }]);
    const r = portfolioReturns({ actions: 1 }, a.returns);
    const p1 = project(r, { amount: 10000, horizonYears: 5, spreadMonths: 1 });
    const p2 = project(r, { amount: 10000, horizonYears: 5, spreadMonths: 1 });
    expect(p1.p10).toBeLessThanOrEqual(p1.p50);
    expect(p1.p50).toBeLessThanOrEqual(p1.p90);
    expect(p1.p50).toBe(p2.p50);
    expect(p1.fan.length).toBe(5);
  });
  it("étale les versements", () => {
    const a = alignMonthly([{ id: "monetaire", closes: mk(100, 0, 61) }]);
    const p = project(portfolioReturns({ monetaire: 1 }, a.returns), { amount: 1200, horizonYears: 2, spreadMonths: 12 });
    expect(p.p50).toBeCloseTo(1200, 6);
    expect(p.fan[0]!.invested).toBeCloseTo(1200, 6);
  });
});
