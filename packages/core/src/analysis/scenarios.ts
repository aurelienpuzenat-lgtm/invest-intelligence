/**
 * Scénarios de prix et zones à surveiller, calculés uniquement à partir de l'historique des cours.
 * Les fourchettes reposent sur la volatilité passée : ce sont des ordres de grandeur, pas des prévisions.
 * Le scénario central ne suppose ni hausse ni baisse.
 */

export interface Close { day: string; close: number }

export interface Scenario {
  id: "optimiste" | "central" | "pessimiste";
  label: string;
  price: number;
  changePct: number;
  hypothesis: string;
  invalidation: string;
}

export interface PriceZone { id: string; label: string; price: number; distancePct: number; note: string }

export interface ScenarioTag { id: string; label: string; tone: "positif" | "neutre" | "prudence"; detail: string }

export interface ScenarioResult {
  last: number;
  lastDay: string;
  points: number;
  firstDay: string;
  volatility: number;
  horizonMonths: number;
  /** Part des variations passées sur la même durée restées dans la fourchette (contrôle a posteriori). */
  historicalHitRate: number | null;
  scenarios: Scenario[];
  zones: PriceZone[];
  tags: ScenarioTag[];
  trend: "haussiere" | "baissiere" | "neutre" | "inconnue";
}

/** Quantile 90 % de la loi normale : 80 % des cas entre les scénarios pessimiste et optimiste. */
const Z80 = 1.2816;
export const MIN_POINTS = 60;

const mean = (a: number[]) => a.reduce((s, x) => s + x, 0) / a.length;
const sma = (closes: number[], n: number) => (closes.length >= n ? mean(closes.slice(-n)) : null);
const fmt = (n: number) => n.toLocaleString("fr-FR", { maximumFractionDigits: n >= 100 ? 0 : n >= 1 ? 2 : 6 });

export function computeScenarios(
  series: Close[],
  opts: { horizonMonths?: number; periodsPerYear?: number; score?: number | null } = {},
): ScenarioResult | null {
  const horizonMonths = opts.horizonMonths ?? 3;
  const ppy = opts.periodsPerYear ?? 252;
  const data = [...series].filter((c) => Number.isFinite(c.close) && c.close > 0).sort((a, b) => a.day.localeCompare(b.day)).slice(-ppy - 1);
  if (data.length < MIN_POINTS) return null;
  const closes = data.map((c) => c.close);
  const last = closes[closes.length - 1]!;

  const rets: number[] = [];
  for (let i = 1; i < closes.length; i++) rets.push(Math.log(closes[i]! / closes[i - 1]!));
  const m = mean(rets);
  const daily = Math.sqrt(rets.reduce((s, r) => s + (r - m) ** 2, 0) / (rets.length - 1));
  const volatility = daily * Math.sqrt(ppy);
  const h = Math.max(1, Math.round((horizonMonths / 12) * ppy));
  const band = Z80 * daily * Math.sqrt(h);
  const up = last * Math.exp(band);
  const down = last * Math.exp(-band);

  // Contrôle : sur l'historique, combien de variations sur h périodes sont restées dans ±band ?
  let hit = 0;
  let n = 0;
  for (let i = h; i < closes.length; i++) {
    n++;
    if (Math.abs(Math.log(closes[i]! / closes[i - h]!)) <= band) hit++;
  }
  const historicalHitRate = n >= 20 ? hit / n : null;

  const window = Math.min(closes.length, Math.round(ppy / 4)); // environ 3 mois
  const recent = closes.slice(-window);
  const support = Math.min(...recent);
  const resistance = Math.max(...recent);
  const high = Math.max(...closes);
  const low = Math.min(...closes);
  const s50 = sma(closes, 50);
  const s200 = sma(closes, 200);
  const dist = (p: number) => (p / last - 1) * 100;
  const periodLabel = data.length > ppy * 0.9 ? "1 an" : `${Math.round((data.length / ppy) * 12)} mois`;

  const zones: PriceZone[] = [
    { id: "high", label: `Plus haut sur ${periodLabel}`, price: high, distancePct: dist(high), note: "Niveau où des vendeurs se sont manifestés par le passé." },
    { id: "resistance", label: "Plus haut des 3 derniers mois", price: resistance, distancePct: dist(resistance), note: "Le dépasser en clôture renforcerait la dynamique récente." },
    { id: "support", label: "Plus bas des 3 derniers mois", price: support, distancePct: dist(support), note: "Le casser en clôture affaiblirait la dynamique récente." },
    { id: "low", label: `Plus bas sur ${periodLabel}`, price: low, distancePct: dist(low), note: "Niveau où des acheteurs sont revenus par le passé." },
  ];
  if (s50 !== null) zones.push({ id: "sma50", label: "Moyenne des 50 dernières séances", price: s50, distancePct: dist(s50), note: "Indique la tendance de court terme." });
  if (s200 !== null) zones.push({ id: "sma200", label: "Moyenne des 200 dernières séances", price: s200, distancePct: dist(s200), note: "Indique la tendance de fond, très suivie par les investisseurs." });
  zones.sort((a, b) => b.price - a.price);

  const trend: ScenarioResult["trend"] =
    s50 === null || s200 === null ? "inconnue" : last > s50 && s50 > s200 ? "haussiere" : last < s50 && s50 < s200 ? "baissiere" : "neutre";

  const hm = `${horizonMonths} mois`;
  const scenarios: Scenario[] = [
    {
      id: "optimiste",
      label: "Optimiste",
      price: up,
      changePct: dist(up),
      hypothesis: `Les variations restent aussi fortes que sur la période passée, dans le sens favorable : environ 1 cas sur 10 ferait mieux d'ici ${hm}.`,
      invalidation: `Remis en cause si le cours clôture sous ${fmt(support)} (plus bas des 3 derniers mois).`,
    },
    {
      id: "central",
      label: "Central",
      price: last,
      changePct: 0,
      hypothesis: "Aucune hausse ni baisse supposée : c'est le cours actuel, point de départ des deux autres scénarios.",
      invalidation: `Remis en cause si le cours sort en clôture de la zone ${fmt(support)} – ${fmt(resistance)} (extrêmes des 3 derniers mois).`,
    },
    {
      id: "pessimiste",
      label: "Pessimiste",
      price: down,
      changePct: dist(down),
      hypothesis: `Mêmes variations, dans le sens défavorable : environ 1 cas sur 10 ferait pire d'ici ${hm}.`,
      invalidation: `Remis en cause si le cours clôture au-dessus de ${fmt(resistance)} (plus haut des 3 derniers mois).`,
    },
  ];

  const tags: ScenarioTag[] = [];
  const drawdown = last / high - 1;
  const score = opts.score ?? null;
  if (score !== null && score >= 60 && drawdown <= -0.15)
    tags.push({ id: "repli-note", label: "Repli sur un titre bien noté", tone: "positif", detail: `Note ${score}/100 et cours ${fmt(Math.abs(drawdown * 100))} % sous son plus haut. À comprendre avant tout : la baisse peut avoir une raison.` });
  if (s200 !== null && Math.abs(last / s200 - 1) <= 0.03)
    tags.push({ id: "sma200", label: "Proche de la moyenne 200 séances", tone: "neutre", detail: "Zone souvent observée par les investisseurs : rebond ou cassure y sont fréquents." });
  if (trend === "haussiere") tags.push({ id: "trend-up", label: "Tendance haussière", tone: "positif", detail: "Cours au-dessus de sa moyenne 50 séances, elle-même au-dessus de la moyenne 200 séances." });
  if (trend === "baissiere") tags.push({ id: "trend-down", label: "Tendance baissière", tone: "prudence", detail: "Cours sous sa moyenne 50 séances, elle-même sous la moyenne 200 séances." });
  if (last <= low * 1.05) tags.push({ id: "near-low", label: "Proche du plus bas", tone: "prudence", detail: `Moins de 5 % au-dessus du plus bas sur ${periodLabel}.` });
  if (last >= high * 0.97) tags.push({ id: "near-high", label: "Proche du plus haut", tone: "neutre", detail: `Moins de 3 % sous le plus haut sur ${periodLabel}.` });
  if (volatility >= 0.6) tags.push({ id: "volatile", label: "Très volatil", tone: "prudence", detail: `Volatilité annuelle de ${fmt(volatility * 100)} % : fortes variations possibles dans les deux sens.` });

  return {
    last,
    lastDay: data[data.length - 1]!.day,
    points: data.length,
    firstDay: data[0]!.day,
    volatility,
    horizonMonths,
    historicalHitRate,
    scenarios,
    zones,
    tags,
    trend,
  };
}
