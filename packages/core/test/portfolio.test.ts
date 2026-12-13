import { describe, expect, it } from "vitest";
import { buildDailySeries, buildLedger, computePeriod, PriceBook, type LedgerTx } from "../src/index.js";

const d = (s: string) => new Date(`${s}T12:00:00Z`);

describe("ledger (prix moyen pondéré)", () => {
  it("calcule coût de revient et plus-value réalisée", () => {
    const txs: LedgerTx[] = [
      { type: "buy", executedAt: d("2024-01-01"), instrumentId: "A", quantity: 10, amount: 100, fees: 0 },
      { type: "buy", executedAt: d("2024-01-02"), instrumentId: "A", quantity: 10, amount: 200, fees: 0 },
      { type: "sell", executedAt: d("2024-01-03"), instrumentId: "A", quantity: 5, amount: 100, fees: 0 },
      { type: "dividend", executedAt: d("2024-01-04"), instrumentId: "A", quantity: null, amount: 3, fees: 0 },
    ];
    const l = buildLedger(txs);
    const p = l.positions.get("A")!;
    expect(p.quantity).toBe(15);
    expect(p.costBasis).toBeCloseTo(225); // 15 * 15
    expect(p.realizedPnl).toBeCloseTo(25); // 100 - 5*15
    expect(l.dividends).toBe(3);
  });
});

describe("série et performance", () => {
  const txs: LedgerTx[] = [
    { type: "buy", executedAt: d("2024-01-01"), instrumentId: "A", quantity: 10, amount: 100, fees: 0 },
    { type: "buy", executedAt: d("2024-01-03"), instrumentId: "A", quantity: 10, amount: 120, fees: 0 },
  ];
  const book = new PriceBook();
  book.set("A", "2024-01-01", 10);
  book.set("A", "2024-01-02", 12);
  book.set("A", "2024-01-03", 12);
  book.set("A", "2024-01-04", 13.2);

  it("valorise chaque jour avec report du dernier cours", () => {
    const s = buildDailySeries(txs, book, "2024-01-05");
    expect(s.points.map((p) => p.value)).toEqual([100, 120, 240, 264, 264]);
    expect(s.points[2]!.flow).toBe(120);
    expect(s.missingPrices).toEqual([]);
  });

  it("calcule un TWR qui neutralise les apports", () => {
    const s = buildDailySeries(txs, book, "2024-01-05");
    const all = computePeriod(s.points, "ALL")!;
    // +20 % le 2, 0 % le 3, +10 % le 4 → 1.2 * 1.1 - 1 = 32 %
    expect(all.twr).toBeCloseTo(0.32);
    expect(all.pnl).toBeCloseTo(264 - 220);
  });

  it("marque comme estimé un actif sans cours", () => {
    const s = buildDailySeries([{ type: "buy", executedAt: d("2024-01-01"), instrumentId: "B", quantity: 2, amount: 50, fees: 0 }], new PriceBook(), "2024-01-02");
    expect(s.points[1]!.value).toBe(50);
    expect(s.points[1]!.estimated).toBe(true);
    expect(s.missingPrices).toEqual(["B"]);
  });
});
