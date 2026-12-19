/**
 * Conseils du jour : synthèse des signaux déjà calculés par l'application (marché, tendances des cours,
 * notes financières, signaux d'alerte, concentration du portefeuille).
 * Chaque piste affiche les raisons chiffrées qui l'ont fait ressortir. Rien n'est inventé ni prédit :
 * sans données, la liste reste vide.
 */
import type { Flag } from "./flags.js";
import type { ScenarioTag } from "./scenarios.js";

export interface DailyMarketItem { label: string; group: "indice" | "secteur" | "crypto"; changePct: number | null; held?: boolean; symbol?: string }

export interface DailyStock {
  key: string;
  name: string;
  symbol: string;
  kind: "stock" | "crypto";
  held: boolean;
  origin: "detenu" | "suivi" | "pepite";
  weight: number | null;
  /** Note sur 100 de l'application, si connue. */
  score: number | null;
  tags: ScenarioTag[];
  trend: "haussiere" | "baissiere" | "neutre" | "inconnue" | null;
  flags: Flag[];
}

export interface DailyInput {
  market: DailyMarketItem[];
  stocks: DailyStock[];
  /** Seuils de concentration dépassés (réglés par l'utilisateur). */
  warnings: string[];
}

export interface DailyIdea {
  key: string;
  name: string;
  symbol: string;
  kind: "stock" | "crypto" | "secteur";
  held: boolean;
  origin: DailyStock["origin"] | "marche";
  points: number;
  reasons: string[];
  /** Ce qu'il faut vérifier avant d'agir. */
  check: string;
}

export type Mood = "favorable" | "calme" | "tendu" | "inconnu";

export interface DailyBrief {
  mood: Mood;
  moodText: string;
  indexAvg: number | null;
  sectorsUp: number;
  sectorsDown: number;
  strongSectors: DailyMarketItem[];
  weakSectors: DailyMarketItem[];
  favor: DailyIdea[];
  avoid: DailyIdea[];
  rules: string[];
}

const fr = (n: number, d = 1) => n.toLocaleString("fr-FR", { maximumFractionDigits: d });
const signed = (n: number) => `${n > 0 ? "+" : ""}${fr(n)} %`;
const MAX = 6;

export function buildDailyBrief(input: DailyInput): DailyBrief {
  const known = (g: DailyMarketItem["group"]) => input.market.filter((m) => m.group === g && m.changePct !== null) as Array<DailyMarketItem & { changePct: number }>;
  const indices = known("indice");
  const sectors = known("secteur");
  const cryptos = known("crypto");
  const indexAvg = indices.length ? indices.reduce((s, m) => s + m.changePct, 0) / indices.length : null;

  let mood: Mood = "inconnu";
  let moodText = "Cours des indices indisponibles : ajoute une clé Finnhub gratuite dans Paramètres pour connaître l'humeur du marché.";
  if (indexAvg !== null) {
    if (indexAvg >= 0.7) {
      mood = "favorable";
      moodText = `Les Bourses montent nettement (${signed(indexAvg)} en moyenne sur les indices suivis).`;
    } else if (indexAvg <= -0.7) {
      mood = "tendu";
      moodText = `Les Bourses reculent nettement (${signed(indexAvg)} en moyenne sur les indices suivis).`;
    } else {
      mood = "calme";
      moodText = `Les Bourses bougent peu (${signed(indexAvg)} en moyenne sur les indices suivis).`;
    }
  }

  const bySector = [...sectors].sort((a, b) => b.changePct - a.changePct);
  const strongSectors = bySector.filter((s) => s.changePct >= 0.8).slice(0, 3);
  const weakSectors = bySector.filter((s) => s.changePct <= -0.8).reverse().slice(0, 3);

  const favor: DailyIdea[] = [];
  const avoid: DailyIdea[] = [];

  for (const s of input.stocks) {
    const high = s.flags.filter((f) => f.severity === "eleve");
    const medium = s.flags.filter((f) => f.severity === "moyen");
    const tag = (id: string) => s.tags.find((t) => t.id === id);

    // Pistes à privilégier.
    let fp = 0;
    const fr_: string[] = [];
    if (tag("trend-up")) {
      fp += 2;
      fr_.push("Tendance haussière : cours au-dessus de ses moyennes 50 et 200 séances.");
    }
    const repli = tag("repli-note");
    if (repli) {
      fp += 3;
      fr_.push(repli.detail);
    }
    if (tag("sma200") && s.trend !== "baissiere") {
      fp += 1;
      fr_.push("Proche de sa moyenne 200 séances, une zone souvent observée par les investisseurs.");
    }
    if (s.score !== null && s.score >= 75) {
      fp += 2;
      if (!repli) fr_.push(`Note financière solide : ${s.score}/100.`);
    } else if (s.score !== null && s.score >= 60) {
      fp += 1;
      if (!repli) fr_.push(`Bonne note financière : ${s.score}/100.`);
    }
    const prudence = s.tags.filter((t) => t.tone === "prudence");
    fp -= prudence.length * 2 + medium.length;
    if (high.length === 0 && fp >= 2 && fr_.length) {
      if (medium.length) fr_.push(`À noter : ${medium.map((f) => f.title.toLowerCase()).join(", ")}.`);
      favor.push({
        key: s.key,
        name: s.name,
        symbol: s.symbol,
        kind: s.kind,
        held: s.held,
        origin: s.origin,
        points: fp,
        reasons: fr_,
        check: s.held
          ? "Déjà en portefeuille : vérifie que la renforcer ne la rend pas trop lourde."
          : "Lis les derniers résultats et l'actualité de l'entreprise avant tout achat.",
      });
    }

    // Pistes à éviter.
    let ap = 0;
    const ar: string[] = [];
    for (const f of high) {
      ap += 3;
      ar.push(`${f.title} : ${f.detail}`);
    }
    if (tag("trend-down")) {
      ap += 2;
      ar.push("Tendance baissière : cours sous ses moyennes 50 et 200 séances.");
    }
    if (tag("near-low")) {
      ap += 1;
      ar.push(tag("near-low")!.detail.replace(/^Moins/, "Cours à moins"));
    }
    if (tag("volatile")) {
      ap += 1;
      ar.push(tag("volatile")!.detail);
    }
    if (s.score !== null && s.score < 40) {
      ap += 1;
      ar.push(`Note financière faible : ${s.score}/100.`);
    }
    if (high.length === 0 && medium.length >= 2) {
      ap += 1;
      ar.push(`Plusieurs signaux d'alerte : ${medium.map((f) => f.title.toLowerCase()).join(", ")}.`);
    }
    if (ap >= 2 && !favor.some((x) => x.key === s.key)) {
      avoid.push({
        key: s.key,
        name: s.name,
        symbol: s.symbol,
        kind: s.kind,
        held: s.held,
        origin: s.origin,
        points: ap,
        reasons: ar,
        check: s.held
          ? "Ne pas renforcer pour l'instant ; vérifie si la raison de ton achat tient toujours."
          : "Attendre un retournement de tendance ou de meilleurs résultats avant de s'y intéresser.",
      });
    }
  }

  // Cryptos en chute ou en flambée sur 24 h : pas le moment d'acheter dans l'urgence.
  for (const c of cryptos) {
    if (c.changePct <= -8 || c.changePct >= 15) {
      const key = `c:${c.symbol ?? c.label}`;
      if (avoid.some((a) => a.symbol === c.symbol)) continue;
      avoid.push({
        key,
        name: c.label,
        symbol: c.symbol ?? c.label,
        kind: "crypto",
        held: !!c.held,
        origin: c.held ? "detenu" : "marche",
        points: Math.abs(c.changePct) >= 15 ? 3 : 2,
        reasons: [`${signed(c.changePct)} en 24 h : mouvement brutal, le prix peut repartir aussi vite dans l'autre sens.`],
        check: c.changePct < 0 ? "Ne pas « rattraper le couteau qui tombe » : attendre que le prix se stabilise." : "Ne pas acheter sur un coup de folie : la hausse est peut-être déjà passée.",
      });
    }
  }

  for (const s of weakSectors)
    avoid.push({
      key: `sect:${s.label}`,
      name: `Secteur ${s.label.toLowerCase()}`,
      symbol: s.symbol ?? s.label,
      kind: "secteur",
      held: false,
      origin: "marche",
      points: s.changePct <= -2 ? 2 : 1,
      reasons: [`${signed(s.changePct)} aujourd'hui, parmi les plus fortes baisses du marché américain.`],
      check: "Une journée ne fait pas une tendance : cherche la cause dans les actualités avant d'en tirer une conclusion.",
    });

  favor.sort((a, b) => b.points - a.points);
  avoid.sort((a, b) => b.points - a.points);

  const rules: string[] = [];
  if (mood === "tendu") rules.push("Marché en baisse : évite de vendre dans la panique et, si tu achètes, fais-le en plusieurs fois plutôt qu'en une seule.");
  if (mood === "favorable") rules.push("Marché en hausse : évite de courir après les titres qui ont déjà fortement monté aujourd'hui.");
  if (mood === "calme") rules.push("Journée calme : bon moment pour un investissement programmé, sans urgence.");
  for (const w of input.warnings) rules.push(`Évite de renforcer ce qui pèse déjà lourd : ${w}`);
  if (strongSectors.length) rules.push(`Secteurs en forme aujourd'hui : ${strongSectors.map((s) => `${s.label.toLowerCase()} (${signed(s.changePct)})`).join(", ")}.`);
  rules.push("Garde toujours une épargne de précaution disponible et n'investis que l'argent dont tu n'as pas besoin à court terme.");

  return {
    mood,
    moodText,
    indexAvg,
    sectorsUp: sectors.filter((s) => s.changePct > 0).length,
    sectorsDown: sectors.filter((s) => s.changePct < 0).length,
    strongSectors,
    weakSectors,
    favor: favor.slice(0, MAX),
    avoid: avoid.slice(0, MAX),
    rules,
  };
}
