/**
 * Exemples concrets pour illustrer une répartition : pris uniquement dans les autres rubriques de l'application
 * (Opportunités, Pépites, Cryptomonnaies, Futures IPO, Startups), en écartant ce qui est signalé dans
 * « Investissements à éviter ». Ce sont des pistes à étudier, pas des recommandations.
 */
import { flagsOverview } from "./flags.js";
import { ipoAnalysisState } from "./ipoAnalysis.js";
import { ipoCalendar } from "./ipo.js";
import { cryptoOverview } from "./market.js";
import { opportunitiesOverview } from "./opportunities.js";
import { pepitesOverview } from "./pepites.js";
import { startupsOverview } from "./startups.js";

export interface Idea {
  name: string;
  symbol: string | null;
  /** Part de la catégorie attribuée à cette idée dans l'exemple (0 à 1). Null : à surveiller, pas de montant. */
  share: number | null;
  why: string;
  from: string;
  link: string | null;
}

export interface SimIdeas {
  actions: Idea[];
  obligations: Idea[];
  monetaire: Idea[];
  crypto: Idea[];
  ipo: Idea[];
  startups: Idea[];
  excluded: string[];
  rules: string[];
}

const up = (s: string | null | undefined) => (s ?? "").toUpperCase();

export async function simIdeas(userId: number): Promise<SimIdeas> {
  // 1. Ce qu'il faut écarter : un signal de risque élevé dans « Investissements à éviter ».
  const excludedSet = new Set<string>();
  const excluded: string[] = [];
  try {
    const f = await flagsOverview(userId);
    for (const r of [...f.stocks, ...f.cryptos]) {
      if (r.flags.some((x) => x.severity === "eleve")) {
        if (r.symbol) excludedSet.add(up(r.symbol));
        excludedSet.add(up(r.name));
        excluded.push(`${r.name}${r.symbol ? ` (${r.symbol})` : ""}`);
      }
    }
  } catch { /* rubrique indisponible */ }
  const ok = (name: string, symbol: string | null) => !excludedSet.has(up(name)) && !(symbol && excludedSet.has(up(symbol)));

  // 2. Actions : un ETF monde comme base, puis jusqu'à 3 titres repérés dans l'application.
  const picks: Idea[] = [];
  const seen = new Set<string>();
  try {
    const o = await opportunitiesOverview(userId, 3);
    for (const r of o.rows) {
      if (picks.length >= 3 || r.kind !== "stock" || !r.result || !ok(r.name, r.symbol)) continue;
      const pos = r.result.tags.filter((t) => t.tone === "positif");
      const prud = r.result.tags.filter((t) => t.tone === "prudence");
      if (!pos.length || prud.length) continue;
      seen.add(up(r.symbol));
      picks.push({ name: r.name, symbol: r.symbol, share: 0, why: `Signal favorable dans Opportunités du moment : ${pos.map((t) => t.label.toLowerCase()).join(", ")}.`, from: "Opportunités du moment", link: "/opportunites" });
    }
  } catch { /* facultatif */ }
  try {
    const p = await pepitesOverview(userId);
    const rows = (p.data?.rows ?? []) as Array<{ name: string; ticker: string | null; growth: number; result: { score: number | null } }>;
    for (const r of rows) {
      if (picks.length >= 3) break;
      if (!r.ticker || seen.has(up(r.ticker)) || (r.result.score ?? 0) < 70 || !ok(r.name, r.ticker)) continue;
      seen.add(up(r.ticker));
      picks.push({ name: r.name, symbol: r.ticker, share: 0, why: `Pépite du marché notée ${r.result.score}/100 (chiffre d'affaires +${Math.round(r.growth * 100)} % sur un an).`, from: "Pépites du marché", link: "/pepites" });
    }
  } catch { /* facultatif */ }
  const etfShare = picks.length ? 0.5 : 1;
  for (const p of picks) p.share = 0.5 / picks.length;
  const actions: Idea[] = [
    { name: "ETF actions monde (MSCI World)", symbol: "IWDA", share: etfShare, why: "Environ 1 500 grandes entreprises de 23 pays en un seul produit : la base la plus diversifiée.", from: "Repère du simulateur", link: null },
    ...picks,
  ];

  // 3. Crypto : les deux plus grandes, plus éventuellement une crypto repérée dans Opportunités.
  const crypto: Idea[] = [];
  try {
    const c = await cryptoOverview(userId);
    const coins = c.markets.coins;
    for (const id of ["bitcoin", "ethereum"]) {
      const x = coins.find((k) => k.id === id);
      if (x && ok(x.name, up(x.symbol))) crypto.push({ name: x.name, symbol: up(x.symbol), share: 0, why: `N° ${x.rank ?? "?"} par capitalisation (CoinGecko).`, from: "Cryptomonnaies", link: "/crypto" });
    }
  } catch {
    crypto.push({ name: "Bitcoin", symbol: "BTC", share: 0, why: "Première cryptomonnaie par capitalisation.", from: "Repère du simulateur", link: "/crypto" });
  }
  try {
    const o = await opportunitiesOverview(userId, 3);
    const r = o.rows.find((x) => x.kind === "crypto" && x.result && !crypto.some((c) => up(c.symbol) === up(x.symbol)) && ok(x.name, x.symbol)
      && x.result.tags.some((t) => t.tone === "positif") && !x.result.tags.some((t) => t.tone === "prudence"));
    if (r) crypto.push({ name: r.name, symbol: up(r.symbol), share: 0, why: `Signal favorable dans Opportunités du moment : ${r.result!.tags.filter((t) => t.tone === "positif").map((t) => t.label.toLowerCase()).join(", ")}.`, from: "Opportunités du moment", link: "/opportunites" });
  } catch { /* facultatif */ }
  const weights = crypto.length >= 3 ? [0.6, 0.3, 0.1] : crypto.length === 2 ? [0.65, 0.35] : [1];
  crypto.forEach((c, i) => (c.share = weights[i] ?? 0));

  // 4. Futures IPO bien notées : à surveiller (pas achetables avant leur cotation).
  const ipo: Idea[] = [];
  try {
    const a = await ipoAnalysisState(userId);
    const cal = await ipoCalendar(userId);
    const today = new Date().toISOString().slice(0, 10);
    const upcoming = new Set(cal.rows.filter((r) => r.status === "filed" || (r.status !== "withdrawn" && (r.date ?? "9999") >= today)).map((r) => r.name));
    for (const x of a.items.filter((i) => (i.result.score ?? 0) >= 60 && upcoming.has(i.name)).sort((p, q) => q.result.score! - p.result.score!).slice(0, 3))
      ipo.push({ name: x.name, symbol: x.key.startsWith("s:") ? x.key.slice(2) : null, share: null, why: `Dossier noté ${x.result.score}/100. Achetable seulement après sa première cotation.`, from: "Futures IPO", link: "/ipo" });
  } catch { /* facultatif */ }

  // 5. Startups : levées de fonds récentes, non cotées.
  const startups: Idea[] = [];
  try {
    const s = await startupsOverview(userId);
    for (const i of s.items.filter((x) => x.fundraising).slice(0, 3))
      startups.push({ name: i.title, symbol: null, share: null, why: `${i.amount ? `Levée annoncée : ${i.amount}. ` : ""}Non cotée : on ne peut pas l'acheter en Bourse, c'est une entreprise à suivre.`, from: `Startups (${i.feed})`, link: i.link });
  } catch { /* facultatif */ }

  return {
    actions,
    obligations: [{ name: "ETF obligations zone euro", symbol: "IEAG", share: 1, why: "Des centaines d'emprunts d'États et d'entreprises de la zone euro en un seul produit.", from: "Repère du simulateur", link: null }],
    monetaire: [{ name: "ETF monétaire euro (ou un livret / compte rémunéré)", symbol: "XEON", share: 1, why: "Rapporte à peu près le taux de la Banque centrale européenne, avec très peu de variations.", from: "Repère du simulateur", link: null }],
    crypto,
    ipo,
    startups,
    excluded,
    rules: [
      "Actions : la moitié sur l'ETF monde, l'autre moitié partagée à parts égales entre les titres repérés (tout sur l'ETF si aucun titre n'est repéré).",
      "Crypto : la plus grosse part sur le bitcoin, puis l'ether, et une petite part sur une crypto repérée dans Opportunités s'il y en a une.",
      "Sont écartés les titres avec un signal de risque élevé dans Investissements à éviter.",
    ],
  };
}
