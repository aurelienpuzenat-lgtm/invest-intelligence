/**
 * Signaux d'alerte factuels : chaque signal est un constat chiffré comparé à un seuil affiché.
 * Ce n'est ni une prévision, ni une recommandation de vente.
 */
import type { Metrics } from "./score.js";

export type Severity = "eleve" | "moyen";

export interface Flag {
  id: string;
  severity: Severity;
  title: string;
  detail: string;
  value: number;
  threshold: string;
  field: string;
}

const fr = (n: number, d = 1) => n.toLocaleString("fr-FR", { maximumFractionDigits: d });

function get(m: Metrics, fields: string[]): { v: number; f: string } | null {
  for (const f of fields) {
    const raw = m[f];
    const n = typeof raw === "string" ? Number(raw) : raw;
    if (typeof n === "number" && Number.isFinite(n)) return { v: n, f };
  }
  return null;
}

export function stockFlags(m: Metrics): Flag[] {
  const out: Flag[] = [];
  const add = (x: Flag) => out.push(x);

  const margin = get(m, ["netProfitMarginTTM", "netProfitMarginAnnual"]);
  if (margin && margin.v < 0)
    add({ id: "loss", severity: margin.v < -10 ? "eleve" : "moyen", title: "L'entreprise perd de l'argent", detail: `Marge nette de ${fr(margin.v)} % sur 12 mois : les dépenses dépassent le chiffre d'affaires.`, value: margin.v, threshold: "marge nette < 0 %", field: margin.f });

  const rev = get(m, ["revenueGrowthTTMYoy", "revenueGrowthQuarterlyYoy"]);
  if (rev && rev.v < -10)
    add({ id: "revenue-drop", severity: rev.v < -25 ? "eleve" : "moyen", title: "Chiffre d'affaires en baisse", detail: `${fr(rev.v)} % sur un an.`, value: rev.v, threshold: "baisse de plus de 10 % sur un an", field: rev.f });

  const eps = get(m, ["epsGrowthTTMYoy"]);
  if (eps && eps.v < -30)
    add({ id: "eps-drop", severity: "moyen", title: "Bénéfice par action en forte baisse", detail: `${fr(eps.v)} % sur un an.`, value: eps.v, threshold: "baisse de plus de 30 % sur un an", field: eps.f });

  const de = get(m, ["totalDebt/totalEquityQuarterly", "totalDebt/totalEquityAnnual"]);
  if (de && de.v > 2)
    add({ id: "debt", severity: de.v > 4 ? "eleve" : "moyen", title: "Endettement élevé", detail: `La dette représente ${fr(de.v, 2)} fois les capitaux propres.`, value: de.v, threshold: "dette > 2 × capitaux propres", field: de.f });
  if (de && de.v < 0)
    add({ id: "neg-equity", severity: "eleve", title: "Capitaux propres négatifs", detail: "Les dettes dépassent la valeur comptable des actifs (ratio dette/capitaux propres négatif).", value: de.v, threshold: "capitaux propres < 0", field: de.f });

  const cr = get(m, ["currentRatioQuarterly", "currentRatioAnnual"]);
  if (cr && cr.v < 1)
    add({ id: "liquidity", severity: cr.v < 0.7 ? "eleve" : "moyen", title: "Trésorerie à court terme tendue", detail: `Les actifs à court terme couvrent ${fr(cr.v * 100, 0)} % des dettes à court terme.`, value: cr.v, threshold: "liquidité courante < 1", field: cr.f });

  const payout = get(m, ["payoutRatioTTM", "payoutRatioAnnual"]);
  if (payout && payout.v > 100)
    add({ id: "payout", severity: "moyen", title: "Dividende supérieur au bénéfice", detail: `L'entreprise distribue ${fr(payout.v, 0)} % de son bénéfice : ce niveau n'est pas tenable durablement sans hausse des profits.`, value: payout.v, threshold: "taux de distribution > 100 %", field: payout.f });

  const ret = get(m, ["52WeekPriceReturnDaily"]);
  if (ret && ret.v < -30)
    add({ id: "price-drop", severity: ret.v < -50 ? "eleve" : "moyen", title: "Forte baisse du cours", detail: `${fr(ret.v)} % sur 52 semaines.`, value: ret.v, threshold: "baisse de plus de 30 % sur un an", field: ret.f });

  const beta = get(m, ["beta"]);
  if (beta && beta.v > 2)
    add({ id: "volatility", severity: "moyen", title: "Action très volatile", detail: `Bêta de ${fr(beta.v, 2)} : le cours varie en moyenne ${fr(beta.v, 1)} fois plus que le marché.`, value: beta.v, threshold: "bêta > 2", field: beta.f });

  return out;
}

export interface CoinFacts {
  athChangePct: number | null;
  maxSupply: number | null;
  circulatingSupply: number | null;
  marketCap: number | null;
  volume24h: number | null;
  change30d: number | null;
  rank: number | null;
}

export function cryptoFlags(c: CoinFacts): Flag[] {
  const out: Flag[] = [];
  if (c.athChangePct !== null && c.athChangePct < -80)
    out.push({ id: "ath", severity: c.athChangePct < -95 ? "eleve" : "moyen", title: "Très loin de son plus haut historique", detail: `${fr(c.athChangePct)} % par rapport au record.`, value: c.athChangePct, threshold: "plus de 80 % sous le record", field: "ath_change_percentage" });
  if (c.marketCap && c.volume24h !== null && c.volume24h / c.marketCap < 0.01)
    out.push({ id: "liquidity", severity: "moyen", title: "Peu d'échanges", detail: `Volume quotidien égal à ${fr((c.volume24h / c.marketCap) * 100, 2)} % de la capitalisation : vendre une grosse quantité peut faire baisser le prix.`, value: c.volume24h / c.marketCap, threshold: "volume < 1 % de la capitalisation", field: "total_volume" });
  if (c.change30d !== null && c.change30d < -40)
    out.push({ id: "drop30", severity: "eleve", title: "Chute récente", detail: `${fr(c.change30d)} % sur 30 jours.`, value: c.change30d, threshold: "baisse de plus de 40 % en 30 jours", field: "price_change_percentage_30d" });
  if (c.maxSupply === null && c.rank !== null && c.rank > 20)
    out.push({ id: "supply", severity: "moyen", title: "Pas de plafond d'émission", detail: "Aucune offre maximale déclarée : de nouvelles unités peuvent être créées, ce qui peut diluer les détenteurs.", value: 0, threshold: "offre maximale non déclarée (hors 20 premières cryptos)", field: "max_supply" });
  return out;
}
