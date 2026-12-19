import { parseBrokerCsv, computePeriod, type PeriodKey } from "@ii/core";
import type { FastifyInstance } from "fastify";
import { z } from "zod";
import { requireUser } from "../auth.js";
import { encryptSecret, maskSecret, decryptSecret } from "../crypto.js";
import { sql } from "../db.js";
import { bitpandaCheck } from "../providers/bitpanda.js";
import { t212Detect } from "../providers/trading212.js";
import { saveImport } from "../services/importer.js";
import { lastJobRun, runJob } from "../services/jobs.js";
import { computeDashboard, computeHistory } from "../services/portfolio.js";
import { updatePrices } from "../services/prices.js";
import { DEFAULT_PROFILE, getSetting, PROVIDERS, providerKeyStatus, setProviderKey, setSetting } from "../services/settings.js";
import { syncAccount } from "../services/sync.js";
import { cryptoOverview } from "../services/market.js";
import { ipoCalendar } from "../services/ipo.js";
import { ipoAnalysisState, refreshIpoAnalysis } from "../services/ipoAnalysis.js";
import { simulate } from "../services/simulator.js";
import { flagsOverview } from "../services/flags.js";
import { newsOverview, refreshCompanyNews } from "../services/news.js";
import { setStartupKeywords, startupsOverview } from "../services/startups.js";
import { analysisDetail, analysisOverview, refreshAnalysis } from "../services/analysis.js";
import { finnhubSearch } from "../providers/finnhub.js";
import { getProviderKey } from "../services/settings.js";
import { checkAlerts, getAlertConfig, sendTest, setAlertConfig, getTelegramToken, setTelegramToken, telegramTokenMasked } from "../services/alerts.js";
import { telegramFindChat, telegramGetMe } from "../providers/telegram.js";
import { accountsOverview } from "../services/accounts.js";
import { marketSnapshot } from "../services/marketwatch.js";
import { opportunitiesOverview, refreshOpportunities } from "../services/opportunities.js";
import { pepitesOverview, refreshPepites, setSecContact } from "../services/pepites.js";
import { dailyOverview, generateDailyAi } from "../services/daily.js";
import { chat, CLAUDE_MODELS, getAssistantConfig, GROQ_MODELS, ollamaModels, setAssistantConfig } from "../services/assistant.js";

const PERIODS = ["1D", "7D", "1M", "3M", "6M", "1Y", "3Y", "ALL"] as const;

export async function apiRoutes(app: FastifyInstance) {
  app.addHook("preHandler", requireUser);
  const uid = (req: { userId: number | null }) => req.userId as number;

  // ---------- Comptes ----------
  app.get("/api/accounts", async (req) => {
    const rows = await sql<{ id: number; platform: string; name: string; currency: string; api_key_enc: string | null; last_sync_at: Date | null; last_sync_status: string | null; tx_count: number }[]>`
      SELECT a.*, (SELECT count(*)::int FROM transactions t WHERE t.account_id = a.id) AS tx_count
      FROM accounts a WHERE user_id = ${uid(req)} ORDER BY id`;
    return rows.map((a) => ({
      id: a.id,
      platform: a.platform,
      name: a.name,
      currency: a.currency,
      apiKey: a.api_key_enc ? maskSecret(decryptSecret(a.api_key_enc)) : null,
      lastSyncAt: a.last_sync_at,
      lastSyncStatus: a.last_sync_status,
      txCount: a.tx_count,
    }));
  });

  app.post("/api/accounts", async (req, reply) => {
    const body = z.object({ platform: z.enum(["trading212", "bitpanda"]), name: z.string().trim().min(1).max(60) }).safeParse(req.body);
    if (!body.success) return reply.code(400).send({ error: "Plateforme ou nom invalide" });
    const [row] = await sql<{ id: number }[]>`
      INSERT INTO accounts (user_id, platform, name) VALUES (${uid(req)}, ${body.data.platform}, ${body.data.name})
      ON CONFLICT (user_id, platform, name) DO UPDATE SET name = EXCLUDED.name RETURNING id`;
    return { id: row!.id };
  });

  app.delete("/api/accounts/:id", async (req) => {
    const id = Number((req.params as { id: string }).id);
    await sql`DELETE FROM accounts WHERE id = ${id} AND user_id = ${uid(req)}`;
    return { ok: true };
  });

  /** Enregistre une clé API en lecture seule après l'avoir testée. Jamais de mot de passe. */
  app.put("/api/accounts/:id/api-key", async (req, reply) => {
    const id = Number((req.params as { id: string }).id);
    const body = z.object({ apiKey: z.string().trim().min(8).max(500).nullable(), apiSecret: z.string().trim().max(500).optional() }).safeParse(req.body);
    if (!body.success) return reply.code(400).send({ error: "Clé invalide" });
    const [acc] = await sql<{ platform: string }[]>`SELECT platform FROM accounts WHERE id = ${id} AND user_id = ${uid(req)}`;
    if (!acc) return reply.code(404).send({ error: "Compte introuvable" });
    if (body.data.apiKey === null) {
      await sql`UPDATE accounts SET api_key_enc = NULL, api_secret_enc = NULL, api_env = NULL WHERE id = ${id}`;
      return { ok: true };
    }
    let apiKey = body.data.apiKey;
    let apiSecret = body.data.apiSecret || null;
    let env: string | null = null;
    try {
      if (acc.platform === "trading212") {
        const c = await t212Detect(apiKey, apiSecret);
        apiKey = c.key;
        apiSecret = c.secret;
        env = c.env;
      } else {
        await bitpandaCheck(apiKey);
      }
    } catch (e) {
      return reply.code(400).send({ error: `Test de connexion échoué : ${(e as Error).message}` });
    }
    await sql`UPDATE accounts SET api_key_enc = ${encryptSecret(apiKey)},
      api_secret_enc = ${apiSecret ? encryptSecret(apiSecret) : null}, api_env = ${env} WHERE id = ${id}`;
    return { ok: true, env };
  });

  app.post("/api/accounts/:id/sync", async (req, reply) => {
    const id = Number((req.params as { id: string }).id);
    const { history } = (req.body ?? {}) as { history?: boolean };
    const [acc] = await sql`SELECT id FROM accounts WHERE id = ${id} AND user_id = ${uid(req)}`;
    if (!acc) return reply.code(404).send({ error: "Compte introuvable" });
    if (history) {
      // L'export Trading 212 peut prendre plusieurs minutes : tâche de fond.
      void runJob(`sync-history-${id}`, async () => ({ result: null, message: await syncAccount(id, { history: true }) }));
      return { started: true, message: "Récupération de l'historique lancée (quelques minutes)." };
    }
    try {
      return { message: await syncAccount(id) };
    } catch (e) {
      return reply.code(502).send({ error: (e as Error).message });
    }
  });

  // ---------- Import CSV ----------
  app.post("/api/accounts/:id/import", { bodyLimit: 25 * 1024 * 1024 }, async (req, reply) => {
    const id = Number((req.params as { id: string }).id);
    const body = z.object({ filename: z.string().max(200).optional(), content: z.string().min(1), dryRun: z.boolean().optional() }).safeParse(req.body);
    if (!body.success) return reply.code(400).send({ error: "Fichier vide ou invalide" });
    const [acc] = await sql<{ platform: "trading212" | "bitpanda"; currency: string }[]>`SELECT platform, currency FROM accounts WHERE id = ${id} AND user_id = ${uid(req)}`;
    if (!acc) return reply.code(404).send({ error: "Compte introuvable" });
    let parsed;
    try {
      parsed = parseBrokerCsv(body.data.content, acc.platform, acc.currency);
    } catch (e) {
      return reply.code(400).send({ error: (e as Error).message });
    }
    if (parsed.transactions.length === 0 && parsed.issues.length > 0 && parsed.issues[0]!.line === 1) {
      return reply.code(400).send({ error: parsed.issues[0]!.message });
    }
    if (body.data.dryRun) {
      const byType: Record<string, number> = {};
      for (const t of parsed.transactions) byType[t.type] = (byType[t.type] ?? 0) + 1;
      const dates = parsed.transactions.map((t) => t.executedAt.getTime());
      return {
        preview: true,
        count: parsed.transactions.length,
        byType,
        from: dates.length ? new Date(Math.min(...dates)) : null,
        to: dates.length ? new Date(Math.max(...dates)) : null,
        skipped: parsed.skipped,
        issues: parsed.issues.slice(0, 50),
        issueCount: parsed.issues.length,
        sample: parsed.transactions.slice(0, 8),
      };
    }
    const summary = await saveImport(id, parsed, "csv", body.data.filename ?? null);
    // Récupère les cours manquants en arrière-plan.
    void runJob("prices", async () => ({ result: null, message: await updatePrices(uid(req)) }));
    return summary;
  });

  app.get("/api/accounts/:id/transactions", async (req) => {
    const id = Number((req.params as { id: string }).id);
    return sql`
      SELECT t.id, t.type, t.executed_at, t.quantity, t.price, t.price_currency, t.amount, t.amount_currency, t.fees, t.note, t.source,
             i.name, i.symbol, i.isin
      FROM transactions t JOIN accounts a ON a.id = t.account_id LEFT JOIN instruments i ON i.id = t.instrument_id
      WHERE a.id = ${id} AND a.user_id = ${uid(req)} ORDER BY t.executed_at DESC LIMIT 2000`;
  });

  // ---------- Portefeuille ----------
  app.get("/api/dashboard", async (req) => computeDashboard(uid(req)));
  app.get("/api/accounts/overview", async (req) => accountsOverview(uid(req)));

  app.get("/api/history", async (req) => {
    const q = z.object({ period: z.enum(PERIODS).default("1Y") }).parse(req.query);
    const points = await computeHistory(uid(req));
    const perf = computePeriod(points, q.period as PeriodKey);
    const from = perf?.from ?? points[0]?.date ?? "";
    return { period: q.period, performance: perf, points: points.filter((p) => p.date >= from) };
  });

  app.get("/api/instruments/:id", async (req, reply) => {
    const id = Number((req.params as { id: string }).id);
    const [inst] = await sql`SELECT * FROM instruments WHERE id = ${id}`;
    if (!inst) return reply.code(404).send({ error: "Instrument introuvable" });
    const txs = await sql`
      SELECT t.type, t.executed_at, t.quantity, t.price, t.price_currency, t.amount, t.fees, t.note, a.platform, a.name AS account
      FROM transactions t JOIN accounts a ON a.id = t.account_id
      WHERE t.instrument_id = ${id} AND a.user_id = ${uid(req)} ORDER BY t.executed_at DESC`;
    const prices = await sql`SELECT day, close, currency, provider FROM prices WHERE instrument_id = ${id} ORDER BY day`;
    return { instrument: inst, transactions: txs, prices };
  });

  /** Correction manuelle de la source de cours d'un instrument. */
  app.patch("/api/instruments/:id", async (req, reply) => {
    const id = Number((req.params as { id: string }).id);
    const body = z
      .object({
        priceProvider: z.enum(["twelvedata", "coingecko", "manual"]).nullable().optional(),
        priceSymbol: z.string().trim().max(100).nullable().optional(),
        assetClass: z.enum(["stock", "etf", "crypto", "metal", "commodity", "fund", "other"]).optional(),
        sector: z.string().trim().max(80).nullable().optional(),
      })
      .safeParse(req.body);
    if (!body.success) return reply.code(400).send({ error: "Données invalides" });
    const d = body.data;
    if (d.priceProvider !== undefined || d.priceSymbol !== undefined) {
      await sql`UPDATE instruments SET price_provider = ${d.priceProvider ?? null}, price_symbol = ${d.priceSymbol ?? null},
        price_status = 'Source de cours définie manuellement' WHERE id = ${id}`;
      await sql`DELETE FROM prices WHERE instrument_id = ${id}`;
    }
    if (d.assetClass) await sql`UPDATE instruments SET asset_class = ${d.assetClass} WHERE id = ${id}`;
    if (d.sector !== undefined) await sql`UPDATE instruments SET sector = ${d.sector}, sector_source = ${d.sector ? "Saisie manuelle" : null} WHERE id = ${id}`;
    return { ok: true };
  });

  // ---------- Données et tâches ----------
  app.post("/api/prices/update", async (req) => {
    void runJob("prices", async () => ({ result: null, message: await updatePrices(uid(req)) }));
    return { started: true };
  });

  app.get("/api/jobs", async () =>
    sql`SELECT job, started_at, finished_at, status, message FROM job_runs ORDER BY started_at DESC LIMIT 30`,
  );

  // ---------- Marché crypto (CoinGecko) ----------
  app.get("/api/crypto", async (req, reply) => {
    const force = (req.query as { force?: string }).force === "1";
    try {
      return await cryptoOverview(uid(req), force);
    } catch (e) {
      return reply.code(502).send({ error: `Données crypto indisponibles : ${(e as Error).message}` });
    }
  });

  // ---------- Analyse des actions (note sur 100) ----------
  app.get("/api/analysis", async (req) => {
    const o = await analysisOverview(uid(req));
    // Premier affichage : on lance l'actualisation des titres sans données, en arrière-plan.
    if (o.hasKey && !o.refreshing && o.rows.some((r) => r.status === "pending" || (r.status === "no-symbol" && r.isin))) {
      void runJob("analysis", async () => ({ result: null, message: await refreshAnalysis(uid(req)) }));
      o.refreshing = true;
    }
    return o;
  });

  app.post("/api/analysis/refresh", async (req, reply) => {
    if (!(await getProviderKey(uid(req), "finnhub"))) return reply.code(400).send({ error: "Ajoute d'abord ta clé Finnhub gratuite dans Paramètres." });
    void runJob("analysis", async () => ({ result: null, message: await refreshAnalysis(uid(req), true) }));
    return { started: true };
  });

  app.get("/api/analysis/stock/:symbol", async (req, reply) => {
    const symbol = (req.params as { symbol: string }).symbol.toUpperCase();
    if (!/^[A-Z0-9.\-]{1,20}$/.test(symbol)) return reply.code(400).send({ error: "Symbole invalide" });
    try {
      return await analysisDetail(uid(req), symbol);
    } catch (e) {
      return reply.code(502).send({ error: (e as Error).message });
    }
  });

  app.get("/api/analysis/search", async (req, reply) => {
    const q = String((req.query as { q?: string }).q ?? "").trim();
    if (q.length < 1 || q.length > 40) return [];
    const key = await getProviderKey(uid(req), "finnhub");
    if (!key) return reply.code(400).send({ error: "Clé Finnhub manquante" });
    try {
      return await finnhubSearch(key, q);
    } catch (e) {
      return reply.code(502).send({ error: (e as Error).message });
    }
  });

  app.post("/api/watchlist", async (req, reply) => {
    const body = z.object({ symbol: z.string().trim().toUpperCase().regex(/^[A-Z0-9.\-]{1,20}$/), name: z.string().trim().max(200).optional() }).safeParse(req.body);
    if (!body.success) return reply.code(400).send({ error: "Symbole invalide" });
    await sql`INSERT INTO watchlist (user_id, symbol, name) VALUES (${uid(req)}, ${body.data.symbol}, ${body.data.name ?? null})
      ON CONFLICT (user_id, symbol) DO NOTHING`;
    return { ok: true };
  });

  app.delete("/api/watchlist/:id", async (req) => {
    await sql`DELETE FROM watchlist WHERE id = ${Number((req.params as { id: string }).id)} AND user_id = ${uid(req)}`;
    return { ok: true };
  });

  /** Symbole Finnhub forcé pour un titre détenu (si la correspondance automatique est fausse). */
  app.put("/api/analysis/instrument/:id", async (req, reply) => {
    const body = z.object({ symbol: z.string().trim().toUpperCase().regex(/^[A-Z0-9.\-]{1,20}$/).nullable() }).safeParse(req.body);
    if (!body.success) return reply.code(400).send({ error: "Symbole invalide" });
    await sql`UPDATE instruments SET analysis_symbol = ${body.data.symbol} WHERE id = ${Number((req.params as { id: string }).id)}`;
    return { ok: true };
  });

  // ---------- Signaux d'alerte (investissements à éviter) ----------
  app.get("/api/flags", async (req) => {
    const o = await flagsOverview(uid(req));
    if (o.hasKey && !o.refreshing && o.pendingStocks > 0) {
      void runJob("analysis", async () => ({ result: null, message: await refreshAnalysis(uid(req)) }));
      o.refreshing = true;
    }
    return o;
  });

  // ---------- Actualités ----------
  app.get("/api/news", async (req) => {
    const o = await newsOverview(uid(req));
    if (o.hasKey && !o.refreshing && o.needsRefresh) {
      void runJob("news", async () => ({ result: null, message: await refreshCompanyNews(uid(req)) }));
      o.refreshing = true;
    }
    return o;
  });

  // ---------- Startups (levées de fonds, flux RSS de médias spécialisés) ----------
  app.get("/api/startups", async (req) => startupsOverview(uid(req)));

  app.put("/api/startups/keywords", async (req, reply) => {
    const body = z.object({ keywords: z.array(z.string().max(60)).max(50) }).safeParse(req.body);
    if (!body.success) return reply.code(400).send({ error: "Liste invalide" });
    return { keywords: await setStartupKeywords(uid(req), body.data.keywords) };
  });

  // ---------- Calendrier des introductions en Bourse ----------
  const startIpoAnalysis = (userId: number) => {
    void runJob("ipo-analyse", async () => ({ result: null, message: await refreshIpoAnalysis(userId) }));
  };
  app.get("/api/ipo", async (req, reply) => {
    try {
      const force = (req.query as { force?: string }).force === "1";
      const cal = await ipoCalendar(uid(req), force);
      let a = await ipoAnalysisState(uid(req));
      const lastRun = await lastJobRun("ipo-analyse");
      const recentError = lastRun?.status === "error" && Date.now() - Date.parse(lastRun.startedAt) < 30 * 60_000;
      // Analyse lancée en arrière-plan : au premier passage, une fois par jour, ou sur « Actualiser ».
      if (cal.hasSecContact && !a.running && (force || (a.needsRefresh && !recentError))) {
        startIpoAnalysis(uid(req));
        a = { ...a, running: true };
      }
      return { ...cal, analysis: { ...a, lastRun } };
    } catch (e) {
      return reply.code(502).send({ error: `Calendrier indisponible : ${(e as Error).message}` });
    }
  });

  // ---------- Simulateur d'investissement ----------
  const allocSchema = z.object({ actions: z.number().min(0).max(100), obligations: z.number().min(0).max(100), monetaire: z.number().min(0).max(100), crypto: z.number().min(0).max(100) }).partial();
  app.post("/api/simulator", async (req, reply) => {
    const body = z.object({
      amount: z.number().positive().max(1e9),
      horizonYears: z.number().int().min(1).max(40),
      spreadMonths: z.number().int().min(1).max(120),
      custom: allocSchema.nullable().optional(),
    }).safeParse(req.body);
    if (!body.success) return reply.code(400).send({ error: "Paramètres invalides : montant positif, durée de 1 à 40 ans, étalement de 1 à 120 mois." });
    try {
      return await simulate(uid(req), body.data);
    } catch (e) {
      return reply.code(502).send({ error: `Simulation impossible : ${(e as Error).message}` });
    }
  });

  // ---------- Alertes ----------
  const alertSchema = z.object({
    enabled: z.boolean(),
    hideAmounts: z.boolean(),
    portfolioMovePct: z.number().min(0.5).max(50),
    positionMovePct: z.number().min(1).max(90),
    concentration: z.boolean(),
    jobErrors: z.boolean(),
    dailySummary: z.boolean(),
    dailySummaryHour: z.number().int().min(0).max(23),
    marketMoves: z.boolean(),
    indexMovePct: z.number().min(0.5).max(20),
    sectorMovePct: z.number().min(0.5).max(20),
    cryptoMovePct: z.number().min(1).max(50),
    priceZones: z.boolean(),
    newPepites: z.boolean(),
    ipoSoon: z.boolean(),
  }).partial();

  app.get("/api/alerts", async (req) => {
    const lastSeen = await getSetting<string | null>(uid(req), "alerts_last_seen", null);
    return {
      config: await getAlertConfig(uid(req)),
      lastSeen,
      events: await sql`SELECT id, rule, title, message, created_at FROM alert_events
        WHERE user_id = ${uid(req)} ORDER BY created_at DESC LIMIT 200`,
    };
  });

  /** Nombre d'alertes non lues (pastille du menu). */
  app.get("/api/alerts/unread", async (req) => {
    const lastSeen = await getSetting<string | null>(uid(req), "alerts_last_seen", null);
    const [r] = await sql<{ n: number }[]>`SELECT count(*)::int AS n FROM alert_events WHERE user_id = ${uid(req)}
      AND created_at > ${lastSeen ? new Date(lastSeen) : new Date(0)}`;
    return { count: r?.n ?? 0 };
  });
  app.post("/api/alerts/seen", async (req) => {
    await setSetting(uid(req), "alerts_last_seen", new Date().toISOString());
    return { ok: true };
  });

  /** Le marché maintenant : indices, secteurs et cryptos (cache 10 minutes). */
  app.get("/api/market", async (req) => marketSnapshot(uid(req)));

  app.put("/api/alerts/config", async (req, reply) => {
    const body = alertSchema.safeParse(req.body);
    if (!body.success) return reply.code(400).send({ error: "Réglages invalides" });
    const cur = await getAlertConfig(uid(req));
    await setAlertConfig(uid(req), { ...cur, ...body.data });
    return { ok: true };
  });

  app.put("/api/alerts/telegram-token", async (req, reply) => {
    const body = z.object({ token: z.string().trim().max(200).nullable() }).safeParse(req.body);
    if (!body.success) return reply.code(400).send({ error: "Jeton invalide" });
    const cur = await getAlertConfig(uid(req));
    if (!body.data.token) {
      await setTelegramToken(uid(req), null);
      await setAlertConfig(uid(req), { ...cur, telegramChatId: null, telegramChatName: null });
      return { ok: true };
    }
    if (!/^\d+:[\w-]{20,}$/.test(body.data.token)) return reply.code(400).send({ error: "Ce n'est pas un jeton de bot Telegram (format attendu : 123456789:ABC…)." });
    try {
      const me = await telegramGetMe(body.data.token);
      await setTelegramToken(uid(req), body.data.token);
      await setAlertConfig(uid(req), { ...cur, telegramChatId: null, telegramChatName: null });
      return { ok: true, bot: me.username };
    } catch (e) {
      return reply.code(400).send({ error: (e as Error).message });
    }
  });

  app.post("/api/alerts/telegram-detect", async (req, reply) => {
    const token = await getTelegramToken(uid(req));
    if (!token) return reply.code(400).send({ error: "Enregistre d'abord le jeton du bot." });
    try {
      const chat = await telegramFindChat(token);
      if (!chat) return reply.code(404).send({ error: "Aucun message reçu : ouvre ton bot dans Telegram, envoie /start, puis réessaie." });
      const cur = await getAlertConfig(uid(req));
      await setAlertConfig(uid(req), { ...cur, telegramChatId: String(chat.id), telegramChatName: chat.name });
      return { ok: true, name: chat.name };
    } catch (e) {
      return reply.code(502).send({ error: (e as Error).message });
    }
  });

  app.post("/api/alerts/test", async (req, reply) => {
    try {
      await sendTest(uid(req));
      return { ok: true };
    } catch (e) {
      return reply.code(400).send({ error: (e as Error).message });
    }
  });

  app.post("/api/alerts/check", async (req, reply) => {
    try {
      return { message: await checkAlerts(uid(req)) };
    } catch (e) {
      return reply.code(500).send({ error: (e as Error).message });
    }
  });

  // ---------- Opportunités du moment ----------
  const startOpp = (userId: number) => {
    void runJob("opportunites", async () => ({ result: null, message: await refreshOpportunities(userId) }));
  };
  app.get("/api/opportunities", async (req) => {
    const h = Number((req.query as { h?: string }).h ?? 3);
    const horizon = [1, 3, 6, 12].includes(h) ? h : 3;
    const o = await opportunitiesOverview(uid(req), horizon);
    const recent = o.lastRefresh && Date.now() - Date.parse(o.lastRefresh.at) < 30 * 60_000;
    if (o.pending > 0 && !o.refreshing && !recent) {
      startOpp(uid(req));
      return { ...o, refreshing: true };
    }
    return o;
  });
  app.post("/api/opportunities/refresh", async (req) => {
    startOpp(uid(req));
    return { ok: true };
  });

  // ---------- Conseils du jour ----------
  app.get("/api/daily", async (req) => dailyOverview(uid(req)));
  app.post("/api/daily/ai", async (req, reply) => {
    try {
      return await generateDailyAi(uid(req));
    } catch (e) {
      return reply.code(502).send({ error: (e as Error).message });
    }
  });

  // ---------- Pépites du marché ----------
  const startPepites = (userId: number) => {
    void runJob("pepites", async () => ({ result: null, message: await refreshPepites(userId) }));
  };
  app.get("/api/pepites", async (req) => {
    const o = await pepitesOverview(uid(req));
    // Première visite ou données de plus de 7 jours : analyse lancée en arrière-plan (sauf échec récent).
    // Sans e-mail de contact, la SEC refuse l'accès : on attend que l'utilisateur le renseigne.
    const recentError = o.lastError && Date.now() - Date.parse(o.lastError.at) < 30 * 60_000;
    if (o.secContact && o.needsRefresh && !o.refreshing && !recentError) {
      startPepites(uid(req));
      return { ...o, refreshing: true };
    }
    return o;
  });
  app.post("/api/pepites/refresh", async (req, reply) => {
    const o = await pepitesOverview(uid(req));
    if (!o.secContact) return reply.code(400).send({ error: "Indique d'abord l'e-mail de contact demandé par la SEC." });
    startPepites(uid(req));
    return { ok: true };
  });
  app.put("/api/pepites/contact", async (req, reply) => {
    const body = z.object({ contact: z.string().trim().email().max(200).nullable() }).safeParse(req.body);
    if (!body.success) return reply.code(400).send({ error: "Adresse e-mail invalide" });
    await setSecContact(uid(req), body.data.contact);
    if (body.data.contact) startPepites(uid(req)); // analyse lancée dès que l'adresse est enregistrée
    return { ok: true };
  });

  // ---------- Assistant IA ----------
  app.get("/api/assistant/config", async (req) => {
    const keys = await providerKeyStatus(uid(req));
    return {
      config: await getAssistantConfig(uid(req)),
      groqModels: GROQ_MODELS,
      claudeModels: CLAUDE_MODELS,
      keys: { groq: keys.groq !== null, anthropic: keys.anthropic !== null },
    };
  });

  app.put("/api/assistant/config", async (req, reply) => {
    const body = z
      .object({
        provider: z.enum(["groq", "ollama", "claude"]),
        groqModel: z.enum(GROQ_MODELS as [string, ...string[]]),
        ollamaModel: z.string().trim().min(1).max(100),
        ollamaUrl: z.string().trim().url().max(200),
        claudeModel: z.enum(Object.keys(CLAUDE_MODELS) as [string, ...string[]]),
        share: z.object({ groq: z.boolean(), ollama: z.boolean(), claude: z.boolean() }),
        includeAmounts: z.boolean(),
      })
      .safeParse(req.body);
    if (!body.success) return reply.code(400).send({ error: body.error.issues[0]?.message ?? "Réglages invalides" });
    await setAssistantConfig(uid(req), body.data);
    return { ok: true };
  });

  app.post("/api/assistant/chat", async (req, reply) => {
    const body = z
      .object({
        messages: z
          .array(z.object({ role: z.enum(["user", "assistant"]), content: z.string().trim().min(1).max(4000) }))
          .min(1)
          .max(20),
      })
      .safeParse(req.body);
    if (!body.success) return reply.code(400).send({ error: "Message invalide (4 000 caractères maximum)." });
    const msgs = body.data.messages;
    if (msgs[0]?.role !== "user" || msgs[msgs.length - 1]?.role !== "user")
      return reply.code(400).send({ error: "La conversation doit commencer et finir par une question." });
    try {
      return await chat(uid(req), msgs);
    } catch (e) {
      return reply.code(502).send({ error: (e as Error).message });
    }
  });

  app.get("/api/assistant/ollama-models", async (req) => {
    const cfg = await getAssistantConfig(uid(req));
    try {
      return { ok: true, models: await ollamaModels(cfg.ollamaUrl) };
    } catch (e) {
      return { ok: false, models: [], error: (e as Error).message };
    }
  });

  // ---------- Paramètres ----------
  app.get("/api/settings", async (req) => ({
    profile: await getSetting(uid(req), "profile", DEFAULT_PROFILE),
    providerKeys: await providerKeyStatus(uid(req)),
  }));

  app.put("/api/settings/profile", async (req, reply) => {
    const body = z
      .object({
        horizon: z.enum(["court", "moyen", "long"]),
        risk: z.enum(["prudent", "equilibre", "dynamique"]),
        capital: z.number().nonnegative().nullable(),
        maxLinePct: z.number().min(1).max(100),
        maxSectorPct: z.number().min(1).max(100),
        maxCryptoPct: z.number().min(0).max(100),
        maxSpeculativePct: z.number().min(0).max(100),
      })
      .safeParse(req.body);
    if (!body.success) return reply.code(400).send({ error: body.error.issues[0]?.message ?? "Profil invalide" });
    await setSetting(uid(req), "profile", body.data);
    return { ok: true };
  });

  app.put("/api/settings/provider-keys/:provider", async (req, reply) => {
    const provider = (req.params as { provider: string }).provider;
    if (!(PROVIDERS as readonly string[]).includes(provider)) return reply.code(404).send({ error: "Fournisseur inconnu" });
    const body = z.object({ key: z.string().trim().max(300).nullable() }).safeParse(req.body);
    if (!body.success) return reply.code(400).send({ error: "Clé invalide" });
    await setProviderKey(uid(req), provider as (typeof PROVIDERS)[number], body.data.key || null);
    return { ok: true };
  });

  /** Export RGPD : toutes tes données, sans les secrets. */
  app.get("/api/export", async (req, reply) => {
    const accounts = await sql`SELECT id, platform, name, currency, created_at FROM accounts WHERE user_id = ${uid(req)}`;
    const ids = accounts.map((a) => a.id as number);
    const transactions = ids.length ? await sql`SELECT * FROM transactions WHERE account_id IN ${sql(ids)}` : [];
    const settings = await sql`SELECT key, value FROM settings WHERE user_id = ${uid(req)} AND key <> 'provider_keys'`;
    reply.header("content-disposition", `attachment; filename="invest-intelligence-export.json"`);
    return { exportedAt: new Date(), accounts, transactions, settings };
  });
}
