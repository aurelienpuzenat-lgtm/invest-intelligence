/**
 * Analyse d'une future introduction en Bourse à partir de faits publiés :
 * - les comptes du dernier exercice déposés à la SEC avec le prospectus (S-1 / F-1) ;
 * - les caractéristiques de l'opération (montant levé, prix, place de cotation).
 * Chaque critère donne un score de 0 à 1 selon une règle affichée. Les critères sans donnée sont exclus.
 * C'est un résumé chiffré pour trier les dossiers à lire en premier, pas une recommandation d'achat.
 */
import { linear, type Criterion } from "./score.js";

export interface IpoFacts {
  /** Comptes du dernier exercice annuel, dans la devise `currency`. */
  revenue: number | null;
  revenuePrev: number | null;
  netIncome: number | null;
  operatingCashFlow: number | null;
  assets: number | null;
  equity: number | null;
  currency: string | null;
  /** Montant levé en dollars (publié, ou estimé milieu de fourchette × nombre d'actions). */
  raise: number | null;
  /** Prix d'introduction (milieu de fourchette), en dollars. */
  price: number | null;
  exchange: string | null;
}

export interface IpoScore {
  score: number | null;
  coverage: number;
  band: "solide" | "mitige" | "fragile" | "insuffisant";
  criteria: Criterion[];
  warnings: string[];
  strengths: string[];
}

interface Def { id: string; group: string; label: string; weight: number; bad: number; good: number; unit: Criterion["unit"]; rule?: string }

const fr = (n: number) => n.toLocaleString("fr-FR", { maximumFractionDigits: 1 });
const money = (n: number) => (n >= 1e9 ? `${fr(n / 1e9)} Md` : `${fr(n / 1e6)} M`);

export const IPO_CRITERIA: Def[] = [
  { id: "growth", group: "Croissance", label: "Croissance du chiffre d'affaires sur un an", weight: 20, bad: 0, good: 40, unit: "%" },
  { id: "netMargin", group: "Rentabilité", label: "Marge nette (bénéfice ou perte / chiffre d'affaires)", weight: 15, bad: -30, good: 10, unit: "%" },
  { id: "cashMargin", group: "Rentabilité", label: "Trésorerie générée par l'activité / chiffre d'affaires", weight: 10, bad: -30, good: 10, unit: "%" },
  { id: "equityRatio", group: "Solidité financière", label: "Fonds propres / total du bilan", weight: 10, bad: 0, good: 50, unit: "%" },
  {
    id: "revenueSize", group: "Taille", label: "Chiffre d'affaires annuel (en dollars)", weight: 15, bad: Math.log10(5e6), good: Math.log10(200e6), unit: "",
    rule: "5 M$ ou moins → 0 point ; 200 M$ ou plus → 15 points, progressif entre les deux (échelle logarithmique). Compté seulement pour des comptes en dollars.",
  },
  {
    id: "raise", group: "Opération", label: "Montant levé (en dollars)", weight: 15, bad: Math.log10(10e6), good: Math.log10(200e6), unit: "",
    rule: "10 M$ ou moins → 0 point ; 200 M$ ou plus → 15 points, progressif entre les deux (échelle logarithmique). Les très petites introductions sont souvent les plus instables.",
  },
  { id: "price", group: "Opération", label: "Prix d'introduction par action (en dollars)", weight: 5, bad: 4, good: 10, unit: "", rule: "4 $ ou moins → 0 point ; 10 $ ou plus → 5 points, linéaire entre les deux." },
  {
    id: "exchange", group: "Opération", label: "Compartiment de cotation", weight: 10, bad: 0, good: 1, unit: "",
    rule: "NYSE, Nasdaq Global Select ou Global Market → 10 points (règles d'admission plus exigeantes) ; Nasdaq Capital Market ou NYSE American → 4 points.",
  },
];

const defaultRule = (d: Def) => `${fr(d.bad)} % ou moins → 0 point ; ${fr(d.good)} % ou plus → ${d.weight} points, linéaire entre les deux.`;

export function exchangeTier(ex: string | null): number | null {
  if (!ex) return null;
  const e = ex.toLowerCase();
  if (/capital|american|amex|mkt/.test(e)) return 0.4;
  if (/nyse|global/.test(e)) return 1;
  if (/nasdaq/.test(e)) return 0.7; // compartiment non précisé
  return null;
}

export function scoreIpo(f: IpoFacts): IpoScore {
  const usd = (f.currency ?? "USD").toUpperCase() === "USD";
  const growth = f.revenue !== null && f.revenuePrev !== null && f.revenuePrev > 0 ? (f.revenue / f.revenuePrev - 1) * 100 : null;
  const rev = f.revenue !== null && f.revenue > 0 ? f.revenue : null;
  const values = {
    growth,
    netMargin: rev !== null && f.netIncome !== null ? (f.netIncome / rev) * 100 : null,
    cashMargin: rev !== null && f.operatingCashFlow !== null ? (f.operatingCashFlow / rev) * 100 : null,
    equityRatio: f.equity !== null && f.assets !== null && f.assets > 0 ? (f.equity / f.assets) * 100 : null,
    revenueSize: usd && rev !== null ? rev : null,
    raise: f.raise !== null && f.raise > 0 ? f.raise : null,
    price: f.price !== null && f.price > 0 ? f.price : null,
    exchange: exchangeTier(f.exchange),
  };
  const criteria: Criterion[] = IPO_CRITERIA.map((d) => {
    const v = (values as Record<string, number | null>)[d.id] ?? null;
    let s: number | null = null;
    if (v !== null) {
      if (d.id === "revenueSize" || d.id === "raise") s = linear(Math.log10(v), d.bad, d.good);
      else if (d.id === "exchange") s = v;
      else s = linear(v, d.bad, d.good);
    }
    return { id: d.id, group: d.group, label: d.label, weight: d.weight, value: v, unit: d.unit, score: s, rule: d.rule ?? defaultRule(d), field: null };
  });
  const total = IPO_CRITERIA.reduce((s, d) => s + d.weight, 0);
  const avail = criteria.filter((c) => c.score !== null);
  const availW = avail.reduce((s, c) => s + c.weight, 0);
  const coverage = availW / total;
  // Une note n'a de sens qu'avec les comptes : chiffre d'affaires et résultat obligatoires, et 60 % des critères (en poids).
  const hasAccounts = rev !== null && f.netIncome !== null;
  const score = hasAccounts && coverage >= 0.6 ? Math.round((avail.reduce((s, c) => s + c.weight * c.score!, 0) / availW) * 100) : null;

  const warnings: string[] = [];
  const strengths: string[] = [];
  if (hasAccounts && score === null) warnings.push("Trop peu de critères disponibles pour une note fiable : lis le prospectus.");
  if (!hasAccounts) warnings.push("Comptes non disponibles en données structurées à la SEC (fréquent tant que la fourchette de prix n'est pas publiée) : lis le prospectus.");
  if (rev === null && f.netIncome !== null) warnings.push("Pas de chiffre d'affaires publié : entreprise encore sans revenus (par exemple en phase de recherche).");
  if (f.netIncome !== null && f.netIncome < 0) warnings.push("Entreprise en perte sur le dernier exercice.");
  if (f.operatingCashFlow !== null && f.operatingCashFlow < 0) warnings.push("L'activité consomme de la trésorerie : elle dépend de l'argent levé pour continuer.");
  if (f.equity !== null && f.equity < 0) warnings.push("Fonds propres négatifs avant l'introduction.");
  if (growth !== null && growth > 100) warnings.push("Croissance supérieure à 100 % : souvent liée à un rachat ou à une très petite base de départ.");
  if (growth !== null && growth < 0) warnings.push("Chiffre d'affaires en baisse sur un an.");
  if (values.raise !== null && values.raise < 25e6) warnings.push(`Micro-introduction (${money(values.raise)} $ levés) : ces titres connaissent souvent des variations extrêmes, à la hausse comme à la baisse.`);
  if (values.price !== null && values.price < 5) warnings.push("Prix d'introduction inférieur à 5 $ : catégorie souvent très spéculative.");
  if (!usd && f.currency) warnings.push(`Comptes publiés en ${f.currency} : la taille n'est pas notée, seules les proportions le sont.`);

  if (growth !== null && growth >= 30 && growth <= 100) strengths.push(`Forte croissance du chiffre d'affaires (+${fr(growth)} % sur un an).`);
  if (f.netIncome !== null && f.netIncome > 0) strengths.push("Entreprise déjà bénéficiaire.");
  if (f.operatingCashFlow !== null && f.operatingCashFlow > 0) strengths.push("L'activité génère déjà de la trésorerie.");
  if (values.raise !== null && values.raise >= 100e6) strengths.push(`Opération de taille significative (${money(values.raise)} $).`);

  const band: IpoScore["band"] = score === null ? "insuffisant" : score >= 70 ? "solide" : score >= 50 ? "mitige" : "fragile";
  return { score, coverage, band, criteria, warnings, strengths };
}
