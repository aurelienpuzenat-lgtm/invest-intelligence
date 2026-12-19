import { buildDailyBrief, type DailyBrief, type DailyMarketItem, type DailyStock } from "@ii/core";
import { sql } from "../db.js";
import { aiComplete, getAssistantConfig } from "./assistant.js";
import { flagsOverview, type FlagRow } from "./flags.js";
import { marketSnapshot } from "./marketwatch.js";
import { newsOverview, type NewsItem } from "./news.js";
import { opportunitiesOverview } from "./opportunities.js";
import { computeDashboard } from "./portfolio.js";
import { getProviderKey } from "./settings.js";

const parisDay = (d = new Date()) => d.toLocaleDateString("sv-SE", { timeZone: "Europe/Paris" });
const base = (s: string | null | undefined) => (s ?? "").toUpperCase().split(/[._|-]/)[0]!;

export interface DailyOverview {
  day: string;
  generatedAt: string;
  brief: DailyBrief;
  market: { items: DailyMarketItem[]; fetchedAt: string | null; source: string; error: string | null; hasFinnhubKey: boolean };
  crypto: { fetchedAt: string | null; source: string; error: string | null };
  news: NewsItem[];
  sources: string[];
  coverage: { analysed: number; withPrices: number; pendingPrices: number };
  ai: DailyAi | null;
  aiAvailable: { provider: string; ready: boolean; free: boolean };
}

export interface DailyAi { day: string; text: string; provider: string; model: string; costUsd: number | null; generatedAt: string }

export async function dailyOverview(userId: number): Promise<DailyOverview> {
  const [snap, opp, flags, dash, news] = await Promise.all([
    marketSnapshot(userId),
    opportunitiesOverview(userId, 3).catch(() => null),
    flagsOverview(userId).catch(() => null),
    computeDashboard(userId).catch(() => null),
    newsOverview(userId).catch(() => null),
  ]);

  const market: DailyMarketItem[] = [
    ...snap.quotes.items.map((m) => ({ label: m.label, group: m.group, changePct: m.changePct, symbol: m.symbol })),
    ...snap.crypto.items.map((c) => ({ label: c.label, group: c.group, changePct: c.changePct, symbol: c.symbol, held: c.held })),
  ];

  // Rapprochement des signaux d'alerte avec les titres analysés (symbole puis nom).
  const flagRows: FlagRow[] = flags ? [...flags.stocks, ...flags.cryptos] : [];
  const used = new Set<FlagRow>();
  const findFlags = (symbol: string, name: string, kind: "stock" | "crypto") => {
    const f = flagRows.find((r) => r.kind === kind && ((r.symbol && base(r.symbol) === base(symbol)) || r.name.toLowerCase() === name.toLowerCase()));
    if (f) used.add(f);
    return f?.flags ?? [];
  };

  const stocks: DailyStock[] = (opp?.rows ?? [])
    .filter((r) => r.result)
    .map((r) => ({
      key: r.key,
      name: r.name,
      symbol: r.symbol,
      kind: r.kind,
      held: r.held,
      origin: r.origin,
      weight: r.weight,
      score: r.score,
      tags: r.result!.tags,
      trend: r.result!.trend,
      flags: findFlags(r.symbol, r.name, r.kind),
    }));
  // Titres signalés mais sans historique de cours : retenus pour la liste « à éviter ».
  for (const f of flagRows)
    if (!used.has(f) && f.flags.length)
      stocks.push({ key: `f:${f.kind}:${f.symbol ?? f.name}`, name: f.name, symbol: f.symbol ?? f.name, kind: f.kind, held: f.held, origin: f.held ? "detenu" : "suivi", weight: f.weight, score: null, tags: [], trend: null, flags: f.flags });

  const brief = buildDailyBrief({ market, stocks, warnings: dash?.warnings ?? [] });

  const sources = [snap.hasFinnhubKey ? snap.quoteSource : null, snap.crypto.source, opp?.rows.find((r) => r.source)?.source ?? null, news?.hasKey ? news.source : null].filter(
    (s): s is string => !!s,
  );
  const [ai] = await sql<{ data: DailyAi }[]>`SELECT data FROM market_cache WHERE key = 'daily:ai'`;
  const cfg = await getAssistantConfig(userId);
  const ready = cfg.provider === "ollama" || !!(await getProviderKey(userId, cfg.provider === "groq" ? "groq" : "anthropic"));

  return {
    day: parisDay(),
    generatedAt: new Date().toISOString(),
    brief,
    market: { items: market.filter((m) => m.group !== "crypto"), fetchedAt: snap.quotes.fetchedAt, source: snap.quoteSource, error: snap.quotes.error, hasFinnhubKey: snap.hasFinnhubKey },
    crypto: { fetchedAt: snap.crypto.fetchedAt, source: snap.crypto.source, error: snap.crypto.error },
    news: (news?.market?.items ?? []).slice(0, 6),
    sources,
    coverage: { analysed: stocks.length, withPrices: opp?.rows.filter((r) => r.result).length ?? 0, pendingPrices: opp?.pending ?? 0 },
    ai: ai && ai.data.day === parisDay() ? ai.data : null,
    aiAvailable: { provider: cfg.provider, ready, free: cfg.provider !== "claude" },
  };
}

const AI_SYSTEM = `Tu rédiges le « point du jour » d'Invest Intelligence, une application personnelle de suivi d'investissements, en français simple.
Règles impératives :
1. Appuie-toi uniquement sur les DONNÉES DU JOUR fournies. N'invente aucun cours, chiffre, date ni actualité.
2. Présente les titres comme des pistes à étudier ou à éviter selon les signaux, jamais comme une certitude ou une garantie de gain.
3. Ne donne aucun montant à investir.
4. Structure : « Le marché aujourd'hui » (2 à 3 phrases), « Ce que je regarderais » (puces, avec la raison), « Ce que j'éviterais » (puces, avec la raison), « Les actualités à retenir » (si fournies), puis une phrase rappelant le risque de perte en capital.
5. 250 mots maximum.`;

function briefText(o: Omit<DailyOverview, "ai">): string {
  const b = o.brief;
  const l: string[] = [`DONNÉES DU JOUR (${o.day})`, `Humeur du marché : ${b.moodText}`];
  const idx = o.market.items.filter((m) => m.group === "indice" && m.changePct !== null);
  if (idx.length) l.push(`Indices (variation du jour, via ETF) : ${idx.map((m) => `${m.label} ${m.changePct!.toFixed(1)} %`).join(", ")}.`);
  if (b.strongSectors.length) l.push(`Secteurs en hausse : ${b.strongSectors.map((s) => `${s.label} ${s.changePct!.toFixed(1)} %`).join(", ")}.`);
  if (b.weakSectors.length) l.push(`Secteurs en baisse : ${b.weakSectors.map((s) => `${s.label} ${s.changePct!.toFixed(1)} %`).join(", ")}.`);
  l.push("Pistes à privilégier selon les signaux :");
  for (const f of b.favor) l.push(`- ${f.name} (${f.symbol}${f.held ? ", détenu" : ""}) : ${f.reasons.join(" ")}`);
  if (!b.favor.length) l.push("- aucune aujourd'hui");
  l.push("Pistes à éviter selon les signaux :");
  for (const a of b.avoid) l.push(`- ${a.name} (${a.symbol}${a.held ? ", détenu" : ""}) : ${a.reasons.join(" ")}`);
  if (!b.avoid.length) l.push("- aucune aujourd'hui");
  if (b.rules.length) l.push(`Consignes : ${b.rules.join(" ")}`);
  if (o.news.length) {
    l.push("Actualités du marché :");
    for (const n of o.news) l.push(`- ${n.headline} (${n.source}, ${n.datetime.slice(0, 10)})`);
  }
  return l.join("\n");
}

/** Rédige le commentaire du jour avec l'IA choisie dans l'Assistant, mémorisé jusqu'au lendemain. */
export async function generateDailyAi(userId: number): Promise<DailyAi> {
  const o = await dailyOverview(userId);
  const r = await aiComplete(userId, AI_SYSTEM, briefText(o));
  if (!r.text) throw new Error("L'IA n'a renvoyé aucun texte. Réessaie dans un instant.");
  const data: DailyAi = { day: o.day, text: r.text, provider: r.provider, model: r.model, costUsd: r.costUsd, generatedAt: new Date().toISOString() };
  await sql`INSERT INTO market_cache (key, data, source, fetched_at) VALUES ('daily:ai', ${sql.json(data as never)}, ${`${r.provider} ${r.model}`}, now())
    ON CONFLICT (key) DO UPDATE SET data = EXCLUDED.data, source = EXCLUDED.source, fetched_at = EXCLUDED.fetched_at`;
  return data;
}

/** Tâche du matin : commentaire rédigé automatiquement seulement avec un fournisseur gratuit (Groq ou Ollama). */
export async function morningDaily(userId: number): Promise<string> {
  const cfg = await getAssistantConfig(userId);
  if (cfg.provider === "claude") return "Commentaire IA non généré automatiquement (Claude est payant) : bouton disponible dans Conseils du jour.";
  if (cfg.provider === "groq" && !(await getProviderKey(userId, "groq"))) return "Pas de clé Groq : commentaire IA non généré.";
  const r = await generateDailyAi(userId);
  return `Commentaire du jour rédigé par ${r.provider} (${r.model})`;
}
