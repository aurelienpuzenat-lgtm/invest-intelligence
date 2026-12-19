import Anthropic from "@anthropic-ai/sdk";
import { getJson } from "../providers/http.js";
import { analysisOverview } from "./analysis.js";
import { flagsOverview } from "./flags.js";
import { computeDashboard } from "./portfolio.js";
import { accountsOverview } from "./accounts.js";
import { opportunitiesOverview } from "./opportunities.js";
import { sql } from "../db.js";
import { getProviderKey, getSetting, setSetting } from "./settings.js";

export type AiProvider = "groq" | "ollama" | "claude";

export interface AssistantConfig {
  provider: AiProvider;
  groqModel: string;
  ollamaModel: string;
  ollamaUrl: string;
  claudeModel: string;
  /** Autorisation d'envoyer un résumé du portefeuille, par fournisseur. */
  share: Record<AiProvider, boolean>;
  includeAmounts: boolean;
}

export const DEFAULT_ASSISTANT: AssistantConfig = {
  provider: "groq",
  groqModel: "openai/gpt-oss-120b",
  ollamaModel: "llama3.1:8b",
  ollamaUrl: "http://host.docker.internal:11434",
  claudeModel: "claude-opus-5-5",
  share: { groq: false, ollama: true, claude: false },
  includeAmounts: false,
};

export const GROQ_MODELS = ["openai/gpt-oss-120b", "llama-3.3-70b-versatile", "openai/gpt-oss-20b", "llama-3.1-8b-instant"];
/** Prix publics en dollars par million de jetons (entrée, sortie). */
export const CLAUDE_MODELS: Record<string, { label: string; input: number; output: number }> = {
  "claude-opus-5-5": { label: "Claude Opus 5.5 (le plus capable)", input: 4, output: 20 },
  "claude-sonnet-5-5": { label: "Claude Sonnet 5.5 (équilibré)", input: 2, output: 10 },
  "claude-haiku-5-5": { label: "Claude Haiku 5.5 (le moins cher)", input: 0.1, output: 0.5 },
};

export async function getAssistantConfig(userId: number): Promise<AssistantConfig> {
  const saved = await getSetting<Partial<AssistantConfig>>(userId, "assistant", {});
  return { ...DEFAULT_ASSISTANT, ...saved, share: { ...DEFAULT_ASSISTANT.share, ...(saved.share ?? {}) } };
}

export async function setAssistantConfig(userId: number, cfg: AssistantConfig) {
  await setSetting(userId, "assistant", cfg);
}

const SYSTEM = `Tu es l'assistant d'Invest Intelligence, une application personnelle de suivi d'investissements. Tu réponds en français simple, de façon courte et structurée.

Règles impératives :
1. Tu donnes de l'information et de la pédagogie, pas de conseil en investissement personnalisé. Ne recommande jamais d'acheter, de vendre ou de conserver un titre précis, et ne donne pas de montant à investir. Tu peux expliquer les éléments à prendre en compte, les risques, et les questions à se poser.
2. N'invente jamais un cours, une valorisation, un ratio, une date (introduction en Bourse, résultats) ni une actualité. Pour les chiffres, utilise uniquement le CONTEXTE fourni et cite sa source et sa date. Si une information n'y figure pas, dis clairement que tu ne l'as pas. Si tu utilises tes connaissances générales, précise qu'elles peuvent être anciennes ou inexactes.
3. Ne garantis jamais un rendement. Présente toute projection comme une hypothèse incertaine.
4. Rappelle les risques (perte en capital, volatilité, concentration) quand c'est pertinent.
5. Pour une décision importante, suggère de vérifier les documents officiels ou de consulter un conseiller en investissements financiers agréé.`;

const pct = (x: number | null | undefined) => (x === null || x === undefined ? "n.d." : `${(x * 100).toLocaleString("fr-FR", { maximumFractionDigits: 1 })} %`);
const eur = (x: number) => x.toLocaleString("fr-FR", { style: "currency", currency: "EUR", maximumFractionDigits: 0 });

/** Résumé du portefeuille transmis au modèle (seulement avec l'accord de l'utilisateur). */
export async function buildContext(userId: number, includeAmounts: boolean): Promise<string> {
  const dash = await computeDashboard(userId);
  const lines: string[] = [`CONTEXTE (données de l'application Invest Intelligence, calculées le ${new Date(dash.asOf).toLocaleString("fr-FR", { timeZone: "Europe/Paris" })})`];
  if (dash.empty) lines.push("Aucune transaction importée : la vue d'ensemble ci-dessous vient des comptes connectés par API, s'il y en a.");
  else {
    if (includeAmounts) lines.push(`Valeur totale : ${eur(dash.totals.value)} ; plus-value latente : ${eur(dash.totals.unrealizedPnl)}.`);
    lines.push(`Performance (pondérée par le temps) : ${dash.periods.map((p) => `${p.period} ${pct(p.twr)}${p.estimated ? " (estimée)" : ""}`).join(", ")}.`);
    lines.push("Positions (poids dans le portefeuille, plus-value latente en %, classe, source du dernier cours) :");
    for (const p of dash.positions.filter((x) => x.quantity > 0).slice(0, 40)) {
      const src = p.priceSource ? `${p.priceSource.provider} du ${p.priceSource.day}` : "cours estimé";
      lines.push(`- ${p.name}${p.symbol ? ` (${p.symbol})` : ""} : ${pct(p.weight)}, ${pct(p.unrealizedPct)}, ${p.assetClass}, ${src}${includeAmounts ? `, valeur ${eur(p.value)}` : ""}`);
    }
    lines.push(`Répartition par classe : ${dash.allocation.assetClass.map((s) => `${s.label} ${pct(s.weight)}`).join(", ")}.`);
    if (dash.warnings.length) lines.push(`Seuils dépassés (réglés par l'utilisateur) : ${dash.warnings.join(" ")}`);
  }

  try {
    const a = await analysisOverview(userId);
    const scored = a.rows.filter((r) => r.result?.score !== null && r.result);
    if (scored.length) {
      lines.push(`Notes sur 100 de l'application (source : ${a.source}) :`);
      for (const r of scored) lines.push(`- ${r.name} (${r.symbol}) : ${r.result!.score}/100, données du ${r.fetchedAt?.slice(0, 10) ?? "?"}${r.held ? "" : " (liste de suivi)"}`);
    }
    const f = await flagsOverview(userId);
    const flagged = [...f.stocks, ...f.cryptos].filter((r) => r.flags.length);
    if (flagged.length) {
      lines.push("Signaux d'alerte factuels :");
      for (const r of flagged) lines.push(`- ${r.name} : ${r.flags.map((x) => `${x.title} (${x.detail})`).join(" ; ")} [source : ${r.source}, ${r.fetchedAt?.slice(0, 10) ?? "?"}]`);
    }
  } catch {
    /* notes et signaux facultatifs */
  }

  // Comptes (Trading 212, Bitpanda…) : valeur, liquidités, plus-values, revenus, performance, positions.
  try {
    const acc = await accountsOverview(userId);
    if (acc.accounts.length) {
      const tot = acc.totals.total;
      const share = (x: number) => (tot > 0 ? pct(x / tot) : "n.d.");
      lines.push(
        `COMPTES (page « Mes comptes ») : ${acc.accounts.length} compte(s)${includeAmounts ? `, total ${eur(tot)} dont liquidités ${eur(acc.totals.cash)}` : `, liquidités = ${share(acc.totals.cash)} du total`}${acc.totals.cashKnownFor < acc.accounts.length ? ` (liquidités connues pour ${acc.totals.cashKnownFor} compte(s) seulement)` : ""}.`,
      );
      for (const a of acc.accounts) {
        const perf = a.periods.filter((p) => ["1M", "1Y", "ALL"].includes(p.period)).map((p) => `${p.period} ${pct(p.twr)}${p.estimated ? " (estimée)" : ""}`).join(", ");
        const money = includeAmounts
          ? `total ${eur(a.total)}, placements ${eur(a.investments)}, liquidités ${a.cash === null ? "inconnues" : eur(a.cash)}, plus-value latente ${a.unrealizedPnl === null ? "n.d." : eur(a.unrealizedPnl)}, gains réalisés ${eur(a.realizedPnl)}, dividendes ${eur(a.dividends)}, frais ${eur(a.fees)}`
          : `${share(a.total)} du total, liquidités ${a.cash === null ? "inconnues" : `${a.total > 0 ? pct(a.cash / a.total) : "n.d."} du compte`}`;
        lines.push(`- ${a.label} (source : ${a.valueSource.label}${a.valueSource.asOf ? `, ${a.valueSource.asOf.slice(0, 16).replace("T", " ")} UTC` : ""}) : ${money} ; plus-value latente ${pct(a.unrealizedPct)} ; performance ${perf || "n.d."}.`);
        for (const p of a.positions.slice(0, 25))
          lines.push(`  · ${p.name}${p.symbol ? ` (${p.symbol})` : ""} : ${pct(p.weight)} du compte, ${pct(p.pnlPct)}${includeAmounts ? `, ${eur(p.value)}` : ""}${p.estimated ? " (valeur estimée)" : ""}`);
        if (a.notes.length) lines.push(`  Remarques : ${a.notes.join(" ")}`);
      }
    }
  } catch {
    /* comptes facultatifs */
  }

  // Opportunités du moment : scénarios à 3 mois et signaux.
  try {
    const o = await opportunitiesOverview(userId, 3);
    const ok = o.rows.filter((r) => r.result).slice(0, 15);
    if (ok.length) {
      lines.push("OPPORTUNITÉS DU MOMENT (scénarios à 3 mois fondés sur la volatilité passée, pas des prévisions) :");
      for (const r of ok) {
        const x = r.result!;
        const sc = x.scenarios.map((s) => `${s.label.toLowerCase()} ${s.price.toFixed(2)} ${r.currency ?? ""}`).join(", ");
        lines.push(`- ${r.name} (${r.symbol}, ${r.origin === "detenu" ? "détenu" : r.origin === "suivi" ? "liste de suivi" : "pépite"}) : cours ${x.last.toFixed(2)} ${r.currency ?? ""} au ${x.lastDay} ; ${sc} ; tendance ${x.trend} ; signaux : ${x.tags.map((t) => t.label).join(", ") || "aucun"} [source : ${r.source}]`);
      }
    }
  } catch {
    /* facultatif */
  }

  // Alertes des 7 derniers jours.
  try {
    const ev = await sql<{ title: string; created_at: Date }[]>`SELECT title, created_at FROM alert_events WHERE user_id = ${userId} AND created_at > now() - interval '7 days' ORDER BY created_at DESC LIMIT 20`;
    if (ev.length) {
      lines.push("ALERTES DES 7 DERNIERS JOURS :");
      for (const e of ev) lines.push(`- ${e.created_at.toISOString().slice(0, 10)} : ${e.title.replace(/^\S+\s/, "")}`);
    }
  } catch {
    /* facultatif */
  }
  return lines.join("\n");
}

export interface ChatMessage {
  role: "user" | "assistant";
  content: string;
}

export interface ChatResult {
  text: string;
  provider: AiProvider;
  model: string;
  sharedPortfolio: boolean;
  costUsd: number | null;
  notice: string | null;
}

async function callGroq(key: string, model: string, system: string, messages: ChatMessage[]) {
  const res = await fetch("https://api.groq.com/openai/v1/chat/completions", {
    method: "POST",
    headers: { authorization: `Bearer ${key}`, "content-type": "application/json" },
    body: JSON.stringify({ model, temperature: 0.3, max_tokens: 2000, messages: [{ role: "system", content: system }, ...messages] }),
    signal: AbortSignal.timeout(90_000),
  });
  const j = (await res.json().catch(() => null)) as { choices?: Array<{ message?: { content?: string } }>; error?: { message?: string } } | null;
  if (!res.ok) {
    if (res.status === 401) throw new Error("Clé Groq refusée : vérifie-la dans Paramètres.");
    if (res.status === 429) throw new Error("Limite gratuite Groq atteinte pour le moment : réessaie dans une minute.");
    if (res.status === 413 || /too large|tokens per minute|TPM/i.test(j?.error?.message ?? ""))
      throw new Error("Demande trop longue pour la limite gratuite de Groq : efface la conversation, ou choisis le modèle « llama-3.1-8b-instant » dans les réglages, puis réessaie.");
    throw new Error(`Groq : ${j?.error?.message ?? `erreur HTTP ${res.status}`}`);
  }
  return j?.choices?.[0]?.message?.content?.trim() ?? "";
}

async function callOllama(url: string, model: string, system: string, messages: ChatMessage[]) {
  let res: Response;
  try {
    res = await fetch(`${url.replace(/\/$/, "")}/api/chat`, {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ model, stream: false, options: { temperature: 0.3 }, messages: [{ role: "system", content: system }, ...messages] }),
      signal: AbortSignal.timeout(300_000),
    });
  } catch (e) {
    throw new Error(`Ollama injoignable (${(e as Error).message}). Vérifie qu'Ollama est lancé sur ton Mac.`);
  }
  const j = (await res.json().catch(() => null)) as { message?: { content?: string }; error?: string } | null;
  if (!res.ok) throw new Error(`Ollama : ${j?.error ?? `erreur HTTP ${res.status}`}${res.status === 404 ? ` (modèle absent : lance « ollama pull ${model} »)` : ""}`);
  return j?.message?.content?.trim() ?? "";
}

async function callClaude(key: string, model: string, system: string, messages: ChatMessage[]) {
  const client = new Anthropic({ apiKey: key });
  const withFallback = model !== "claude-haiku-5-5";
  try {
    const msg = await client.beta.messages
      .stream({
        model,
        max_tokens: 4000,
        system,
        messages,
        output_config: { effort: "medium" },
        ...(withFallback ? { betas: ["server-side-fallback-2026-07-01"], fallbacks: "default" as const } : {}),
      })
      .finalMessage();
    if (msg.stop_reason === "refusal") return { text: "", refused: true, usage: msg.usage, served: msg.model };
    const text = msg.content.map((b) => (b.type === "text" ? b.text : "")).join("").trim();
    return { text, refused: false, usage: msg.usage, served: msg.model };
  } catch (e) {
    if (e instanceof Anthropic.AuthenticationError) throw new Error("Clé Claude refusée : vérifie-la dans Paramètres.");
    if (e instanceof Anthropic.RateLimitError) throw new Error("Limite de requêtes Claude atteinte : réessaie dans une minute.");
    if (e instanceof Anthropic.APIError) {
      if (e.status === 400 && /credit|balance/i.test(e.message)) throw new Error("Crédit Claude épuisé : recharge ton compte sur console.anthropic.com.");
      throw new Error(`Claude : erreur ${e.status ?? ""} ${e.message}`.trim());
    }
    throw new Error(`Claude injoignable (${(e as Error).message})`);
  }
}

export async function chat(userId: number, history: ChatMessage[]): Promise<ChatResult> {
  const cfg = await getAssistantConfig(userId);
  const share = cfg.share[cfg.provider];
  const context = share
    ? await buildContext(userId, cfg.includeAmounts)
    : "CONTEXTE : l'utilisateur n'a pas autorisé l'envoi de son portefeuille à ce fournisseur. Si la question porte sur son portefeuille, explique-lui qu'il peut l'autoriser en haut de la page « Assistant IA », dans « Réglages de l'assistant » › « Confidentialité », case « Envoyer un résumé de mon portefeuille ».";
  const system = `${SYSTEM}\n\nDate du jour : ${new Date().toLocaleDateString("fr-FR", { timeZone: "Europe/Paris" })}.\n\n${context}`;

  if (cfg.provider === "groq") {
    const key = await getProviderKey(userId, "groq");
    if (!key) throw new Error("Clé Groq manquante : crée-la gratuitement sur console.groq.com puis colle-la dans Paramètres.");
    const text = await callGroq(key, cfg.groqModel, system, history);
    return { text, provider: "groq", model: cfg.groqModel, sharedPortfolio: share, costUsd: 0, notice: null };
  }
  if (cfg.provider === "ollama") {
    const text = await callOllama(cfg.ollamaUrl, cfg.ollamaModel, system, history);
    return { text, provider: "ollama", model: cfg.ollamaModel, sharedPortfolio: share, costUsd: 0, notice: null };
  }
  const key = await getProviderKey(userId, "anthropic");
  if (!key) throw new Error("Clé Claude manquante : crée-la sur console.anthropic.com puis colle-la dans Paramètres.");
  const r = await callClaude(key, cfg.claudeModel, system, history);
  const price = CLAUDE_MODELS[r.served] ?? CLAUDE_MODELS[cfg.claudeModel];
  const costUsd = price ? (r.usage.input_tokens * price.input + r.usage.output_tokens * price.output) / 1e6 : null;
  return {
    text: r.refused ? "Claude a refusé de répondre à cette question pour des raisons de sécurité. Reformule-la ou essaie un autre fournisseur." : r.text,
    provider: "claude",
    model: r.served,
    sharedPortfolio: share,
    costUsd,
    notice: r.served !== cfg.claudeModel ? `Réponse fournie par ${r.served} (modèle de secours).` : null,
  };
}

/** Vérifie qu'Ollama répond et liste les modèles installés. */
export async function ollamaModels(url: string): Promise<string[]> {
  const r = await getJson<{ models?: Array<{ name: string }> }>("Ollama", `${url.replace(/\/$/, "")}/api/tags`, {}, 5_000);
  return (r.models ?? []).map((m) => m.name);
}

/** Demande ponctuelle au fournisseur choisi dans les réglages de l'assistant (sans historique de conversation). */
export async function aiComplete(userId: number, system: string, prompt: string): Promise<{ text: string; provider: AiProvider; model: string; costUsd: number | null }> {
  const cfg = await getAssistantConfig(userId);
  const messages: ChatMessage[] = [{ role: "user", content: prompt }];
  if (cfg.provider === "groq") {
    const key = await getProviderKey(userId, "groq");
    if (!key) throw new Error("Clé Groq manquante : crée-la gratuitement sur console.groq.com puis colle-la dans Paramètres.");
    return { text: await callGroq(key, cfg.groqModel, system, messages), provider: "groq", model: cfg.groqModel, costUsd: 0 };
  }
  if (cfg.provider === "ollama") return { text: await callOllama(cfg.ollamaUrl, cfg.ollamaModel, system, messages), provider: "ollama", model: cfg.ollamaModel, costUsd: 0 };
  const key = await getProviderKey(userId, "anthropic");
  if (!key) throw new Error("Clé Claude manquante : crée-la sur console.anthropic.com puis colle-la dans Paramètres.");
  const r = await callClaude(key, cfg.claudeModel, system, messages);
  if (r.refused) throw new Error("Claude a refusé de rédiger ce commentaire. Essaie un autre fournisseur dans l'Assistant IA.");
  const price = CLAUDE_MODELS[r.served] ?? CLAUDE_MODELS[cfg.claudeModel];
  return { text: r.text, provider: "claude", model: r.served, costUsd: price ? (r.usage.input_tokens * price.input + r.usage.output_tokens * price.output) / 1e6 : null };
}
