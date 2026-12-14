import { decryptSecret, encryptSecret, maskSecret } from "../crypto.js";
import { sql } from "../db.js";
import { telegramSend } from "../providers/telegram.js";
import { ipoCalendar } from "./ipo.js";
import { marketSnapshot } from "./marketwatch.js";
import { opportunitiesOverview } from "./opportunities.js";
import { computeDashboard } from "./portfolio.js";
import { DEFAULT_PROFILE, getSetting, setSetting, type InvestorProfile } from "./settings.js";

export interface AlertConfig {
  enabled: boolean;
  telegramChatId: string | null;
  telegramChatName: string | null;
  /** N'envoie que des pourcentages sur Telegram (pas de montants en euros). */
  hideAmounts: boolean;
  portfolioMovePct: number;
  positionMovePct: number;
  concentration: boolean;
  jobErrors: boolean;
  dailySummary: boolean;
  dailySummaryHour: number;
  /** Alertes du marché (affichées dans l'application). */
  marketMoves: boolean;
  indexMovePct: number;
  sectorMovePct: number;
  cryptoMovePct: number;
  priceZones: boolean;
  newPepites: boolean;
  ipoSoon: boolean;
}

export const DEFAULT_ALERTS: AlertConfig = {
  enabled: true,
  telegramChatId: null,
  telegramChatName: null,
  hideAmounts: true,
  portfolioMovePct: 3,
  positionMovePct: 8,
  concentration: true,
  jobErrors: true,
  dailySummary: false,
  dailySummaryHour: 19,
  marketMoves: true,
  indexMovePct: 2,
  sectorMovePct: 3,
  cryptoMovePct: 7,
  priceZones: true,
  newPepites: true,
  ipoSoon: true,
};

export async function getAlertConfig(userId: number): Promise<AlertConfig> {
  return { ...DEFAULT_ALERTS, ...(await getSetting<Partial<AlertConfig>>(userId, "alerts", {})) };
}

export async function setAlertConfig(userId: number, cfg: AlertConfig) {
  await setSetting(userId, "alerts", cfg);
}

export async function getTelegramToken(userId: number): Promise<string | null> {
  const enc = await getSetting<string | null>(userId, "telegram_token", null);
  if (!enc) return null;
  try {
    return decryptSecret(enc);
  } catch {
    console.warn("[alertes] jeton Telegram illisible (clé de chiffrement changée ?) : à ressaisir");
    return null;
  }
}

export async function setTelegramToken(userId: number, token: string | null) {
  await setSetting(userId, "telegram_token", token ? encryptSecret(token.trim()) : null);
}

export async function telegramTokenMasked(userId: number) {
  const t = await getTelegramToken(userId);
  return t ? maskSecret(t) : null;
}

const pct = (x: number, digits = 1) => `${x >= 0 ? "+" : ""}${x.toLocaleString("fr-FR", { maximumFractionDigits: digits, minimumFractionDigits: digits })} %`;
const eur = (x: number) => x.toLocaleString("fr-FR", { style: "currency", currency: "EUR", maximumFractionDigits: 0 });
const parisDay = (d = new Date()) => d.toLocaleDateString("sv-SE", { timeZone: "Europe/Paris" });
const parisHour = (d = new Date()) => Number(d.toLocaleString("en-GB", { timeZone: "Europe/Paris", hour: "2-digit", hour12: false }));
function isoWeek(d = new Date()) {
  const t = new Date(Date.UTC(d.getUTCFullYear(), d.getUTCMonth(), d.getUTCDate()));
  const day = t.getUTCDay() || 7;
  t.setUTCDate(t.getUTCDate() + 4 - day);
  const y = t.getUTCFullYear();
  const w = Math.ceil(((t.getTime() - Date.UTC(y, 0, 1)) / 86_400_000 + 1) / 7);
  return `${y}-W${w}`;
}

interface Candidate { rule: string; key: string; title: string; message: string }

/**
 * Enregistre l'alerte si elle est nouvelle (anti-doublon). Les alertes s'affichent uniquement dans l'application.
 * Renvoie true si une nouvelle alerte a été créée.
 */
async function emit(userId: number, _cfg: AlertConfig, c: Candidate): Promise<boolean> {
  const [row] = await sql<{ id: number }[]>`
    INSERT INTO alert_events (user_id, rule, dedupe_key, title, message) VALUES (${userId}, ${c.rule}, ${c.key}, ${c.title}, ${c.message})
    ON CONFLICT (user_id, dedupe_key) DO NOTHING RETURNING id`;
  return !!row;
}

/** Variation entre les deux derniers cours de clôture connus de chaque instrument. */
async function lastCloseMoves(ids: number[]) {
  if (ids.length === 0) return new Map<number, { change: number; day: string; prevDay: string; provider: string }>();
  const rows = await sql<{ instrument_id: number; day: string; close: number; provider: string; rn: number }[]>`
    SELECT instrument_id, day, close, provider, rn FROM (
      SELECT instrument_id, day, close, provider, row_number() OVER (PARTITION BY instrument_id ORDER BY day DESC) AS rn
      FROM prices WHERE instrument_id IN ${sql(ids)}) x WHERE rn <= 2`;
  const out = new Map<number, { change: number; day: string; prevDay: string; provider: string }>();
  for (const id of ids) {
    const last = rows.find((r) => Number(r.instrument_id) === id && Number(r.rn) === 1);
    const prev = rows.find((r) => Number(r.instrument_id) === id && Number(r.rn) === 2);
    if (!last || !prev || !prev.close) continue;
    // On ignore les cours trop anciens (plus de 5 jours) : pas d'alerte sur une donnée périmée.
    if (Date.now() - new Date(last.day).getTime() > 5 * 86_400_000) continue;
    out.set(id, { change: last.close / prev.close - 1, day: last.day, prevDay: prev.day, provider: last.provider });
  }
  return out;
}

/** Vérifie toutes les règles. Appelée après chaque synchronisation et chaque mise à jour des cours. */
export async function checkAlerts(userId: number): Promise<string> {
  const cfg = await getAlertConfig(userId);
  if (!cfg.enabled) return "Alertes désactivées";
  const created: string[] = [];
  const push = async (c: Candidate) => {
    if (await emit(userId, cfg, c)) created.push(c.title);
  };

  const dash = await computeDashboard(userId);
  const profile = { ...DEFAULT_PROFILE, ...(await getSetting<Partial<InvestorProfile>>(userId, "profile", {})) };
  const today = parisDay();
  const money = (x: number) => (cfg.hideAmounts ? "" : ` (${eur(x)})`);

  if (!dash.empty) {
    // 1. Variation du portefeuille sur 24 h.
    const day = dash.periods.find((p) => p.period === "1D");
    if (day && day.twr !== null && !day.estimated && Math.abs(day.twr * 100) >= cfg.portfolioMovePct) {
      await push({
        rule: "portfolio-move",
        key: `portfolio-move:${today}:${day.twr > 0 ? "up" : "down"}`,
        title: `${day.twr > 0 ? "📈" : "📉"} Portefeuille ${pct(day.twr * 100)} sur 24 h`,
        message: `Variation du ${day.from} au ${day.to}${money(day.pnl)}. Seuil réglé : ${cfg.portfolioMovePct} %. Calcul à partir des derniers cours disponibles.`,
      });
    }

    // 2. Forte variation d'une position (deux dernières clôtures).
    const held = dash.positions.filter((p) => p.quantity > 0 && p.value > 0);
    const moves = await lastCloseMoves(held.map((p) => p.instrumentId));
    for (const p of held) {
      const m = moves.get(p.instrumentId);
      if (!m || Math.abs(m.change * 100) < cfg.positionMovePct) continue;
      await push({
        rule: "position-move",
        key: `position-move:${p.instrumentId}:${m.day}`,
        title: `${m.change > 0 ? "📈" : "📉"} ${p.name} ${pct(m.change * 100)}`,
        message: `Clôture du ${m.day} comparée au ${m.prevDay} (source : ${m.provider}). Poids dans le portefeuille : ${(p.weight * 100).toLocaleString("fr-FR", { maximumFractionDigits: p.weight < 0.01 ? 2 : 1 })} %${money(p.value)}. Seuil réglé : ${cfg.positionMovePct} %.`,
      });
    }

    // 3. Concentration (au plus un rappel par semaine et par sujet).
    if (cfg.concentration) {
      const week = isoWeek();
      for (const p of held) {
        if (p.assetClass === "etf" || p.weight * 100 <= profile.maxLinePct) continue;
        await push({
          rule: "concentration",
          key: `concentration:line:${p.instrumentId}:${week}`,
          title: `⚖️ Concentration : ${p.name}`,
          message: `Cette ligne pèse ${(p.weight * 100).toLocaleString("fr-FR", { maximumFractionDigits: 1 })} % du portefeuille, au-dessus de ton seuil de ${profile.maxLinePct} %.`,
        });
      }
      const crypto = dash.positions.filter((p) => p.assetClass === "crypto").reduce((s, p) => s + p.weight, 0);
      if (crypto * 100 > profile.maxCryptoPct) {
        await push({
          rule: "concentration",
          key: `concentration:crypto:${week}`,
          title: "⚖️ Part des cryptomonnaies",
          message: `Les cryptomonnaies représentent ${(crypto * 100).toLocaleString("fr-FR", { maximumFractionDigits: 1 })} % du portefeuille, au-dessus de ton seuil de ${profile.maxCryptoPct} %.`,
        });
      }
    }

    // 4. Résumé quotidien.
    if (cfg.dailySummary && parisHour() >= cfg.dailySummaryHour) {
      const periods = ["1D", "7D", "1M", "1Y"]
        .map((k) => dash.periods.find((p) => p.period === k))
        .filter((p): p is NonNullable<typeof p> => !!p && p.twr !== null)
        .map((p) => `${{ "1D": "24 h", "7D": "7 j", "1M": "1 mois", "1Y": "1 an" }[p.period as "1D"]} : ${pct(p.twr! * 100)}`);
      const movers = [...moves.entries()]
        .map(([id, m]) => ({ name: held.find((p) => p.instrumentId === id)?.name ?? "?", m }))
        .sort((a, b) => Math.abs(b.m.change) - Math.abs(a.m.change))
        .slice(0, 3)
        .map((x) => `${x.name} ${pct(x.m.change * 100)}`);
      await push({
        rule: "daily-summary",
        key: `daily-summary:${today}`,
        title: `🗓️ Résumé du ${new Date().toLocaleDateString("fr-FR", { timeZone: "Europe/Paris" })}`,
        message: [
          cfg.hideAmounts ? null : `Valeur : ${eur(dash.totals.value)}`,
          periods.length ? `Performance ${periods.join(" · ")}` : "Performance : données insuffisantes",
          movers.length ? `Plus fortes variations : ${movers.join(", ")}` : null,
          dash.warnings.length ? `${dash.warnings.length} signalement(s) de seuil dans le tableau de bord.` : null,
        ].filter(Boolean).join("\n"),
      });
    }
  }

  // 5. Tâches dont la dernière exécution a échoué (une alerte par tâche et par jour au plus).
  if (cfg.jobErrors) {
    const errs = await sql<{ job: string; message: string | null; started_at: Date }[]>`
      SELECT job, message, started_at FROM (
        SELECT DISTINCT ON (job) job, status, message, started_at FROM job_runs
        WHERE started_at > now() - interval '24 hours' AND job <> 'alerts' ORDER BY job, started_at DESC) last
      WHERE status = 'error'`;
    const accNames = new Map((await sql<{ id: number; name: string; platform: string }[]>`SELECT id, name, platform FROM accounts`).map((a) => [Number(a.id), `${a.platform === "trading212" ? "Trading 212" : "Bitpanda"} ${a.name}`]));
    const label = (job: string) => {
      const named: Record<string, string> = { prices: "mise à jour des cours", pepites: "analyse des pépites du marché", opportunites: "cours des Opportunités du moment", analysis: "notes des actions", "ipo-analyse": "analyse des futures introductions en Bourse" };
      if (named[job]) return named[job];
      const m = /^sync-(history-)?(\d+)$/.exec(job);
      if (m) return `${m[1] ? "historique" : "synchronisation"} ${accNames.get(Number(m[2])) ?? `compte ${m[2]}`}`;
      return job;
    };
    for (const e of errs) {
      await push({
        rule: "job-error",
        key: `job-error:${e.job}:${today}`,
        title: `⚠️ Échec : ${label(e.job)}`,
        message: `${e.message ?? "Erreur sans détail."} (le ${e.started_at.toLocaleString("fr-FR", { timeZone: "Europe/Paris" })}). Détails dans Paramètres › Données.`,
      });
    }
  }

  // 6. Alertes du marché.
  try {
    await checkMarketAlerts(userId, cfg, push, today);
  } catch (e) {
    console.warn("[alertes] marché :", (e as Error).message);
  }

  return created.length ? `${created.length} nouvelle(s) alerte(s)` : "Aucune nouvelle alerte";
}

const fmtPrice = (n: number, cur: string | null) => {
  try {
    return n.toLocaleString("fr-FR", { style: "currency", currency: cur ?? "EUR", maximumFractionDigits: n >= 1 ? 2 : 6 });
  } catch {
    return `${n.toLocaleString("fr-FR", { maximumFractionDigits: 2 })} ${cur ?? ""}`;
  }
};

async function checkMarketAlerts(userId: number, cfg: AlertConfig, push: (c: Candidate) => Promise<void>, today: string) {
  // a. Fortes variations des indices, secteurs et cryptos.
  if (cfg.marketMoves) {
    const m = await marketSnapshot(userId);
    for (const it of [...m.quotes.items, ...m.crypto.items]) {
      if (it.changePct === null) continue;
      const threshold = it.group === "indice" ? cfg.indexMovePct : it.group === "secteur" ? cfg.sectorMovePct : cfg.cryptoMovePct;
      if (it.group === "crypto" && !it.held && !["BTC", "ETH"].includes(it.symbol)) continue;
      if (Math.abs(it.changePct) < threshold) continue;
      // Séance du jour (heure du cours) pour ne pas répéter l'alerte.
      const day = it.time ? it.time.slice(0, 10) : today;
      const what = it.group === "indice" ? "Indice" : it.group === "secteur" ? "Secteur" : "Crypto";
      await push({
        rule: "market-move",
        key: `market-move:${it.symbol}:${day}:${it.changePct > 0 ? "up" : "down"}`,
        title: `${it.changePct > 0 ? "📈" : "📉"} ${what} ${it.label} ${pct(it.changePct)}`,
        message:
          it.group === "crypto"
            ? `Variation sur 24 h (source : CoinGecko, ${it.time ? new Date(it.time).toLocaleString("fr-FR", { timeZone: "Europe/Paris", dateStyle: "short", timeStyle: "short" }) : "heure inconnue"}). Seuil réglé : ${threshold} %.${it.held ? " Tu détiens cette crypto." : ""}`
            : `Variation de la séance, mesurée sur l'ETF ${it.symbol} (source : Finnhub, ${it.time ? new Date(it.time).toLocaleString("fr-FR", { timeZone: "Europe/Paris", dateStyle: "short", timeStyle: "short" }) : "heure inconnue"}). Seuil réglé : ${threshold} %.`,
      });
    }
  }

  // b. Cours qui franchit ou approche une zone des Opportunités du moment.
  if (cfg.priceZones) {
    const o = await opportunitiesOverview(userId, 3);
    for (const r of o.rows) {
      if (!r.result || r.origin === "pepite") continue;
      const x = r.result;
      // Pas d'alerte sur un cours de plus de 5 jours.
      if (Date.now() - Date.parse(x.lastDay) > 5 * 86_400_000) continue;
      const z = (id: string) => x.zones.find((q) => q.id === id)?.price ?? null;
      const sup = z("support");
      const res = z("resistance");
      const s200 = z("sma200");
      const where = r.origin === "detenu" ? "détenu" : "liste de suivi";
      const base = { rule: "price-zone" };
      if (res !== null && x.last >= res)
        await push({ ...base, key: `zone:${r.key}:high3m:${x.lastDay}`, title: `⬆️ ${r.name} au plus haut des 3 derniers mois`, message: `Clôture du ${x.lastDay} à ${fmtPrice(x.last, r.currency)} (${where}). Le scénario pessimiste est remis en cause. Source : ${r.source}.` });
      else if (sup !== null && x.last <= sup)
        await push({ ...base, key: `zone:${r.key}:low3m:${x.lastDay}`, title: `⬇️ ${r.name} au plus bas des 3 derniers mois`, message: `Clôture du ${x.lastDay} à ${fmtPrice(x.last, r.currency)} (${where}). Le scénario optimiste est remis en cause. Source : ${r.source}.` });
      else {
        if (sup !== null && x.last / sup - 1 <= 0.02)
          await push({ ...base, key: `zone:${r.key}:near-low3m:${x.lastDay}`, title: `👀 ${r.name} proche de son plus bas des 3 mois`, message: `Clôture à ${fmtPrice(x.last, r.currency)}, à ${pct((x.last / sup - 1) * 100)} du plancher de ${fmtPrice(sup, r.currency)} (${where}).` });
        if (res !== null && 1 - x.last / res <= 0.02)
          await push({ ...base, key: `zone:${r.key}:near-high3m:${x.lastDay}`, title: `👀 ${r.name} proche de son plus haut des 3 mois`, message: `Clôture à ${fmtPrice(x.last, r.currency)}, à ${pct((x.last / res - 1) * 100)} du plafond de ${fmtPrice(res, r.currency)} (${where}).` });
      }
      if (s200 !== null) {
        // Franchissement de la moyenne 200 séances entre les deux dernières clôtures.
        const prev = r.chart.length >= 2 ? r.chart[r.chart.length - 2]!.close : null;
        if (prev !== null && (prev - s200) * (x.last - s200) < 0)
          await push({
            ...base,
            key: `zone:${r.key}:sma200:${x.lastDay}`,
            title: `↕️ ${r.name} ${x.last > s200 ? "repasse au-dessus" : "passe sous"} sa moyenne 200 séances`,
            message: `Clôture du ${x.lastDay} à ${fmtPrice(x.last, r.currency)}, moyenne 200 séances à ${fmtPrice(s200, r.currency)} (${where}). Indicateur de tendance de fond, pas un signal d'achat ou de vente.`,
          });
      }
    }
  }

  // c. Nouvelles pépites (note d'au moins 60) depuis la dernière analyse.
  if (cfg.newPepites) {
    const [pep] = await sql<{ data: { year: number; rows?: Array<{ ticker: string | null; name: string; growth: number; result: { score: number | null } }> }; fetched_at: Date }[]>`
      SELECT data, fetched_at FROM market_cache WHERE key = 'pepites:v1'`;
    if (pep) {
      const good = (pep.data.rows ?? []).filter((r) => r.ticker && (r.result.score ?? 0) >= 60);
      const known = await getSetting<string[] | null>(userId, "alerts_known_pepites", null);
      if (known === null) {
        await setSetting(userId, "alerts_known_pepites", good.map((r) => r.ticker!)); // première fois : on mémorise sans alerter
      } else {
        const fresh = good.filter((r) => !known.includes(r.ticker!));
        for (const r of fresh.slice(0, 10))
          await push({
            rule: "new-pepite",
            key: `pepite:${r.ticker}:${pep.data.year}`,
            title: `💎 Nouvelle pépite : ${r.name} (${r.ticker}), ${r.result.score}/100`,
            message: `Chiffre d'affaires ${pct(r.growth * 100, 0)} sur l'exercice ${pep.data.year} (comptes officiels SEC, analyse du ${pep.fetched_at.toLocaleDateString("fr-FR")}). Une piste à étudier, pas une recommandation.`,
          });
        if (fresh.length) await setSetting(userId, "alerts_known_pepites", [...known, ...fresh.map((r) => r.ticker!)]);
      }
    }
  }

  // d. Introductions en Bourse dans les 7 prochains jours.
  if (cfg.ipoSoon) {
    const cal = await ipoCalendar(userId);
    const limit = new Date(Date.now() + 7 * 86_400_000).toISOString().slice(0, 10);
    for (const r of cal.rows) {
      if (!r.date || r.date < today || r.date > limit || !["expected", "priced"].includes(r.status)) continue;
      const range = r.priceLow !== null ? (r.priceHigh !== null && r.priceHigh !== r.priceLow ? `${r.priceLow} – ${r.priceHigh} $` : `${r.priceLow} $`) : "prix non communiqué";
      await push({
        rule: "ipo-soon",
        key: `ipo:${r.symbol ?? r.name}:${r.date}`,
        title: `🚀 Introduction en Bourse le ${new Date(r.date).toLocaleDateString("fr-FR")} : ${r.name}`,
        message: `${r.symbol ? `Symbole ${r.symbol}, ` : ""}${r.exchange ?? "place non précisée"}, ${range}. Source : ${cal.source}. Lis le prospectus avant toute décision.`,
      });
    }
  }
}

export async function sendTest(userId: number): Promise<void> {
  const cfg = await getAlertConfig(userId);
  const token = await getTelegramToken(userId);
  if (!token) throw new Error("Enregistre d'abord le jeton du bot Telegram.");
  if (!cfg.telegramChatId) throw new Error("Conversation Telegram non détectée : écris /start à ton bot puis clique sur « Détecter ».");
  await telegramSend(token, cfg.telegramChatId, "✅ Test réussi : Invest Intelligence peut t'envoyer des alertes ici.");
}
