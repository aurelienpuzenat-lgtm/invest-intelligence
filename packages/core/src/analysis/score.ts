/**
 * Note sur 100 d'une action à partir d'indicateurs financiers publics.
 * Chaque critère est converti en un score de 0 à 1 par une règle linéaire affichée à l'utilisateur.
 * Les critères sans donnée sont exclus, et la note est recalculée sur les critères disponibles.
 * C'est un résumé chiffré, pas une recommandation.
 */

export type Metrics = Record<string, number | string | null | undefined>;

export interface Criterion {
  id: string;
  group: string;
  label: string;
  weight: number;
  value: number | null;
  unit: "%" | "x" | "";
  score: number | null;
  rule: string;
  field: string | null;
}

export interface GroupScore {
  group: string;
  weight: number;
  score: number | null;
  available: number;
}

export interface StockScore {
  score: number | null;
  coverage: number;
  band: "solide" | "mitige" | "fragile" | "insuffisant";
  groups: GroupScore[];
  criteria: Criterion[];
}

export const MIN_COVERAGE = 0.5;

function pick(m: Metrics, fields: string[]): { value: number | null; field: string | null } {
  for (const f of fields) {
    const v = m[f];
    const n = typeof v === "string" ? Number(v) : v;
    if (typeof n === "number" && Number.isFinite(n)) return { value: n, field: f };
  }
  return { value: null, field: null };
}

/** 0 à `bad` (ou au-delà), 1 à `good` (ou au-delà), linéaire entre les deux. Fonctionne dans les deux sens. */
export function linear(v: number, bad: number, good: number): number {
  const t = (v - bad) / (good - bad);
  return Math.max(0, Math.min(1, t));
}

const fr = (n: number) => n.toLocaleString("fr-FR", { maximumFractionDigits: 2 });

interface Def {
  id: string;
  group: string;
  label: string;
  weight: number;
  fields: string[];
  unit: Criterion["unit"];
  bad: number;
  good: number;
  /** Valeur négative = score nul (ex. PER d'une entreprise en perte). */
  negativeIsZero?: boolean;
}

export const CRITERIA: Def[] = [
  { id: "roe", group: "Rentabilité", label: "Rentabilité des capitaux propres (ROE)", weight: 12.5, fields: ["roeTTM", "roeRfy", "roe5Y"], unit: "%", bad: 0, good: 20 },
  { id: "netMargin", group: "Rentabilité", label: "Marge nette", weight: 12.5, fields: ["netProfitMarginTTM", "netProfitMarginAnnual", "netProfitMargin5Y"], unit: "%", bad: 0, good: 20 },
  { id: "revenueGrowth", group: "Croissance", label: "Croissance annuelle du chiffre d'affaires (5 ans)", weight: 10, fields: ["revenueGrowth5Y", "revenueGrowth3Y", "revenueGrowthTTMYoy"], unit: "%", bad: 0, good: 15 },
  { id: "epsGrowth", group: "Croissance", label: "Croissance annuelle du bénéfice par action (5 ans)", weight: 10, fields: ["epsGrowth5Y", "epsGrowth3Y", "epsGrowthTTMYoy"], unit: "%", bad: 0, good: 15 },
  { id: "debtEquity", group: "Solidité financière", label: "Dette totale / capitaux propres", weight: 10, fields: ["totalDebt/totalEquityQuarterly", "totalDebt/totalEquityAnnual"], unit: "x", bad: 2, good: 0 },
  { id: "currentRatio", group: "Solidité financière", label: "Liquidité courante (actifs / passifs à court terme)", weight: 10, fields: ["currentRatioQuarterly", "currentRatioAnnual"], unit: "x", bad: 0.8, good: 2 },
  { id: "pe", group: "Valorisation", label: "PER (cours / bénéfice)", weight: 10, fields: ["peTTM", "peBasicExclExtraTTM", "peExclExtraTTM", "peAnnual"], unit: "x", bad: 40, good: 10, negativeIsZero: true },
  { id: "pb", group: "Valorisation", label: "Cours / valeur comptable", weight: 5, fields: ["pbQuarterly", "pbAnnual"], unit: "x", bad: 8, good: 1, negativeIsZero: true },
  { id: "return52w", group: "Tendance", label: "Évolution du cours sur 52 semaines", weight: 10, fields: ["52WeekPriceReturnDaily"], unit: "%", bad: -20, good: 20 },
  { id: "beta", group: "Risque", label: "Bêta (sensibilité au marché)", weight: 10, fields: ["beta"], unit: "x", bad: 2, good: 0.8 },
];

function ruleText(d: Def): string {
  const u = d.unit === "%" ? " %" : d.unit === "x" ? "" : "";
  const dir = d.good > d.bad ? "plus c'est élevé, mieux c'est" : "plus c'est bas, mieux c'est";
  const neg = d.negativeIsZero ? " Valeur négative (pertes) : 0 point." : "";
  return `${fr(d.bad)}${u} ou moins favorable → 0 point ; ${fr(d.good)}${u} ou mieux → ${fr(d.weight)} points (${dir}).${neg}`;
}

export function scoreStock(m: Metrics): StockScore {
  const criteria: Criterion[] = CRITERIA.map((d) => {
    const { value, field } = pick(m, d.fields);
    let score: number | null = null;
    if (value !== null) score = d.negativeIsZero && value <= 0 ? 0 : linear(value, d.bad, d.good);
    return { id: d.id, group: d.group, label: d.label, weight: d.weight, value, unit: d.unit, score, rule: ruleText(d), field };
  });

  const total = CRITERIA.reduce((s, d) => s + d.weight, 0);
  const avail = criteria.filter((c) => c.score !== null);
  const availW = avail.reduce((s, c) => s + c.weight, 0);
  const coverage = availW / total;
  const raw = availW > 0 ? avail.reduce((s, c) => s + c.weight * c.score!, 0) / availW : null;
  const score = raw !== null && coverage >= MIN_COVERAGE ? Math.round(raw * 100) : null;

  const groupNames = [...new Set(CRITERIA.map((d) => d.group))];
  const groups: GroupScore[] = groupNames.map((g) => {
    const cs = criteria.filter((c) => c.group === g);
    const w = cs.reduce((s, c) => s + c.weight, 0);
    const a = cs.filter((c) => c.score !== null);
    const aw = a.reduce((s, c) => s + c.weight, 0);
    return { group: g, weight: w, score: aw > 0 ? a.reduce((s, c) => s + c.weight * c.score!, 0) / aw : null, available: a.length };
  });

  const band: StockScore["band"] = score === null ? "insuffisant" : score >= 70 ? "solide" : score >= 50 ? "mitige" : "fragile";
  return { score, coverage, band, groups, criteria };
}
