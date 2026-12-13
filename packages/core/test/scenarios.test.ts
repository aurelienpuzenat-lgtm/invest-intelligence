import { describe, expect, it } from "vitest";
import { computeScenarios } from "../src/analysis/scenarios.js";

const series = (n: number, f: (i: number) => number) =>
  Array.from({ length: n }, (_, i) => ({ day: new Date(Date.UTC(2025, 0, 1) + i * 86_400_000).toISOString().slice(0, 10), close: f(i) }));

describe("scénarios", () => {
  it("refuse un historique trop court", () => {
    expect(computeScenarios(series(30, () => 10))).toBeNull();
  });

  it("encadre le cours actuel de façon symétrique (en log) et sans tendance supposée", () => {
    const s = series(260, (i) => 100 * (1 + 0.02 * Math.sin(i)))!;
    const r = computeScenarios(s, { horizonMonths: 3 })!;
    const [opt, cen, pes] = r.scenarios;
    expect(cen!.price).toBe(r.last);
    expect(opt!.price).toBeGreaterThan(r.last);
    expect(pes!.price).toBeLessThan(r.last);
    expect(Math.log(opt!.price / r.last)).toBeCloseTo(-Math.log(pes!.price / r.last), 10);
    expect(r.points).toBe(253);
  });

  it("élargit la fourchette avec l'horizon", () => {
    const s = series(260, (i) => 100 + 5 * Math.sin(i / 3));
    const a = computeScenarios(s, { horizonMonths: 1 })!;
    const b = computeScenarios(s, { horizonMonths: 12 })!;
    expect(b.scenarios[0]!.price).toBeGreaterThan(a.scenarios[0]!.price);
  });

  it("détecte une tendance haussière et un repli sur un titre bien noté", () => {
    const up = computeScenarios(series(260, (i) => 50 + i * 0.5 + Math.sin(i)))!;
    expect(up.trend).toBe("haussiere");
    expect(up.tags.some((t) => t.id === "trend-up")).toBe(true);

    const fall = computeScenarios(series(260, (i) => (i < 200 ? 100 + i * 0.2 : 140 - (i - 200) * 0.6)), { score: 72 })!;
    expect(fall.tags.some((t) => t.id === "repli-note")).toBe(true);
  });

  it("place le support et la résistance des 3 derniers mois", () => {
    const r = computeScenarios(series(260, (i) => 100 + (i % 20)))!;
    const sup = r.zones.find((z) => z.id === "support")!;
    const res = r.zones.find((z) => z.id === "resistance")!;
    expect(sup.price).toBe(100);
    expect(res.price).toBe(119);
    expect(r.scenarios[0]!.invalidation).toContain("100");
  });
});
