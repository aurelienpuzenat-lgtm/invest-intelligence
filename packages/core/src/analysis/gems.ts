/**
 * « Pépites » : sélection de petites et moyennes entreprises à partir de leurs comptes annuels officiels.
 * Règles simples et affichées : chiffre d'affaires dans une fourchette (approximation de la taille),
 * croissance minimale, puis note sur 100 calculée sur quatre critères.
 * C'est un filtre de recherche, pas une recommandation.
 */
import { linear, type Criterion } from "./score.js";

export interface GemFacts {
  revenue: number;
  revenuePrev: number;
  netIncome: number | null;
  operatingCashFlow: number | null;
  assets: number | null;
  liabilities: number | null;
  equity: number | null;
}

export interface GemScore {
  score: number | null;
  coverage: number;
  band: "solide" | "mitige" | "fragile" | "insuffisant";
  criteria: Criterion[];
  warnings: string[];
}

export const GEM_FILTER = {
  /** Chiffre d'affaires annuel minimal et maximal, en dollars. */
  minRevenue: 20e6,
  maxRevenue: 2e9,
  /** Croissance minimale du chiffre d'affaires sur un an. */
  minGrowth: 0.1,
};

interface Def { id: string; group: string; label: string; weight: number; bad: number; good: number }

export const GEM_CRITERIA: Def[] = [
  { id: "growth", group: "Croissance", label: "Croissance du chiffre d'affaires sur un an", weight: 35, bad: 0, good: 40 },
  { id: "netMargin", group: "Rentabilité", label: "Marge nette (bénéfice / chiffre d'affaires)", weight: 25, bad: -10, good: 15 },
  { id: "cashMargin", group: "Rentabilité", label: "Trésorerie générée par l'activité / chiffre d'affaires", weight: 25, bad: -5, good: 20 },
  { id: "equityRatio", group: "Solidité financière", label: "Fonds propres / total du bilan", weight: 15, bad: 10, good: 60 },
];

const fr = (n: number) => n.toLocaleString("fr-FR", { maximumFractionDigits: 1 });
const rule = (d: Def) => `${fr(d.bad)} % ou moins → 0 point ; ${fr(d.good)} % ou plus → ${d.weight} points, linéaire entre les deux.`;

export function gemGrowth(f: Pick<GemFacts, "revenue" | "revenuePrev">): number | null {
  return f.revenuePrev > 0 ? f.revenue / f.revenuePrev - 1 : null;
}

/** L'entreprise entre-t-elle dans le filtre (taille et croissance) ? */
export function isGemCandidate(f: Pick<GemFacts, "revenue" | "revenuePrev">, filter = GEM_FILTER): boolean {
  const g = gemGrowth(f);
  return f.revenue >= filter.minRevenue && f.revenue <= filter.maxRevenue && g !== null && g >= filter.minGrowth;
}

export function scoreGem(f: GemFacts): GemScore {
  const g = gemGrowth(f);
  const equity = f.equity ?? (f.assets !== null && f.liabilities !== null ? f.assets - f.liabilities : null);
  const values: Record<string, number | null> = {
    growth: g === null ? null : g * 100,
    netMargin: f.netIncome === null || f.revenue <= 0 ? null : (f.netIncome / f.revenue) * 100,
    cashMargin: f.operatingCashFlow === null || f.revenue <= 0 ? null : (f.operatingCashFlow / f.revenue) * 100,
    equityRatio: equity === null || !f.assets || f.assets <= 0 ? null : (equity / f.assets) * 100,
  };
  const criteria: Criterion[] = GEM_CRITERIA.map((d) => {
    const v = values[d.id] ?? null;
    return { id: d.id, group: d.group, label: d.label, weight: d.weight, value: v, unit: "%", score: v === null ? null : linear(v, d.bad, d.good), rule: rule(d), field: null };
  });
  const total = GEM_CRITERIA.reduce((s, d) => s + d.weight, 0);
  const avail = criteria.filter((c) => c.score !== null);
  const availW = avail.reduce((s, c) => s + c.weight, 0);
  const coverage = availW / total;
  // Croissance obligatoire, et au moins 60 % des critères (en poids) disponibles.
  const score = values.growth !== null && coverage >= 0.6 ? Math.round((avail.reduce((s, c) => s + c.weight * c.score!, 0) / availW) * 100) : null;

  const warnings: string[] = [];
  if (g !== null && g > 1) warnings.push("Croissance supérieure à 100 % : souvent due à un rachat d'entreprise ou à un changement de périmètre. À vérifier dans le rapport annuel.");
  if (f.netIncome !== null && f.netIncome < 0) warnings.push("Entreprise en perte sur l'exercice.");
  if (f.operatingCashFlow !== null && f.operatingCashFlow < 0) warnings.push("L'activité consomme de la trésorerie : risque de besoin de financement (augmentation de capital, dette).");
  if (equity !== null && equity < 0) warnings.push("Fonds propres négatifs.");

  const band: GemScore["band"] = score === null ? "insuffisant" : score >= 70 ? "solide" : score >= 50 ? "mitige" : "fragile";
  return { score, coverage, band, criteria, warnings };
}
