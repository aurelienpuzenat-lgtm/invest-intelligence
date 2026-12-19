import { describe, expect, it } from "vitest";
import { buildDailyBrief, type DailyStock } from "../src/analysis/daily.js";

const stock = (o: Partial<DailyStock>): DailyStock => ({
  key: o.symbol ?? "X", name: o.symbol ?? "X", symbol: "X", kind: "stock", held: false, origin: "suivi", weight: null, score: null, tags: [], trend: null, flags: [], ...o,
});
const up = { id: "trend-up", label: "Tendance haussière", tone: "positif" as const, detail: "" };
const down = { id: "trend-down", label: "Tendance baissière", tone: "prudence" as const, detail: "" };
const loss = { id: "loss", severity: "eleve" as const, title: "L'entreprise perd de l'argent", detail: "Marge nette de -20 %.", value: -20, threshold: "", field: "" };

describe("conseils du jour", () => {
  it("classe les titres en pistes à privilégier et à éviter, avec leurs raisons", () => {
    const b = buildDailyBrief({
      market: [],
      warnings: [],
      stocks: [
        stock({ symbol: "AAA", tags: [up], score: 80, trend: "haussiere" }),
        stock({ symbol: "BBB", tags: [down], score: 30, trend: "baissiere" }),
        stock({ symbol: "CCC", tags: [up], score: 80, flags: [loss] }),
        stock({ symbol: "DDD" }),
      ],
    });
    expect(b.favor.map((x) => x.symbol)).toEqual(["AAA"]);
    expect(b.avoid.map((x) => x.symbol).sort()).toEqual(["BBB", "CCC"]);
    expect(b.favor[0]!.reasons.length).toBeGreaterThan(0);
    expect(b.mood).toBe("inconnu");
  });

  it("déduit l'humeur du marché et repère les secteurs et cryptos extrêmes", () => {
    const b = buildDailyBrief({
      warnings: ["Bitcoin pèse 40 % du portefeuille (seuil réglé : 20 %)."],
      stocks: [],
      market: [
        { label: "S&P 500", group: "indice", changePct: -1.2 },
        { label: "Nasdaq 100", group: "indice", changePct: -1.6 },
        { label: "Énergie", group: "secteur", changePct: 1.1 },
        { label: "Technologie", group: "secteur", changePct: -2.4 },
        { label: "Solana", symbol: "SOL", group: "crypto", changePct: -11 },
        { label: "Bitcoin", symbol: "BTC", group: "crypto", changePct: -1 },
      ],
    });
    expect(b.mood).toBe("tendu");
    expect(b.strongSectors.map((s) => s.label)).toEqual(["Énergie"]);
    expect(b.avoid.map((a) => a.symbol)).toEqual(["SOL", "Technologie"]);
    expect(b.rules.some((r) => r.includes("Bitcoin pèse"))).toBe(true);
  });
});
