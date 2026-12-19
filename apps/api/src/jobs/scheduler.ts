import { Cron } from "croner";
import { sql } from "../db.js";
import { runJob } from "../services/jobs.js";
import { updatePrices } from "../services/prices.js";
import { firstUserId } from "../services/settings.js";
import { syncAccount } from "../services/sync.js";
import { checkAlerts } from "../services/alerts.js";
import { refreshAnalysis } from "../services/analysis.js";
import { getProviderKey } from "../services/settings.js";
import { refreshPepites } from "../services/pepites.js";
import { refreshOpportunities } from "../services/opportunities.js";
import { morningDaily } from "../services/daily.js";

/**
 * Tâches automatiques (heure de Paris) :
 * - positions des courtiers toutes les 30 minutes (clés en lecture seule) ;
 * - cours de clôture et taux de change chaque soir à 23 h, puis à 7 h en rattrapage ;
 * - historique Trading 212 chaque nuit à 3 h ;
 * - alertes vérifiées après chaque synchronisation et mise à jour des cours.
 */
export function startScheduler() {
  const tz = "Europe/Paris";
  const accountsWithKey = () => sql<{ id: number }[]>`SELECT id FROM accounts WHERE api_key_enc IS NOT NULL`;

  const alerts = async () => {
    const uid = await firstUserId();
    if (uid) await runJob("alerts", async () => ({ result: null, message: await checkAlerts(uid) }));
  };

  // Synchronisation puis vérification des alertes (variations, seuils, résumé quotidien).
  new Cron("*/30 * * * *", { timezone: tz, protect: true }, async () => {
    for (const a of await accountsWithKey()) await runJob(`sync-${a.id}`, async () => ({ result: null, message: await syncAccount(a.id) }));
    await alerts();
  });

  const prices = async () => {
    const uid = await firstUserId();
    if (uid) await runJob("prices", async () => ({ result: null, message: await updatePrices(uid) }));
    await alerts();
  };
  new Cron("0 23 * * *", { timezone: tz, protect: true }, prices);
  new Cron("0 7 * * *", { timezone: tz, protect: true }, prices);

  new Cron("0 3 * * *", { timezone: tz, protect: true }, async () => {
    const rows = await sql<{ id: number }[]>`SELECT id FROM accounts WHERE api_key_enc IS NOT NULL AND platform = 'trading212'`;
    for (const a of rows) await runJob(`sync-history-${a.id}`, async () => ({ result: null, message: await syncAccount(a.id, { history: true }) }));
  });

  // Indicateurs financiers (note sur 100) : chaque jour à 6 h, seulement ceux de plus de 24 h.
  new Cron("0 6 * * *", { timezone: tz, protect: true }, async () => {
    const uid = await firstUserId();
    if (uid && (await getProviderKey(uid, "finnhub"))) await runJob("analysis", async () => ({ result: null, message: await refreshAnalysis(uid) }));
  });

  // Historique des cours pour les Opportunités du moment : chaque jour à 7 h 30 (après les cours du matin).
  new Cron("30 7 * * *", { timezone: tz, protect: true }, async () => {
    const uid = await firstUserId();
    if (uid) await runJob("opportunites", async () => ({ result: null, message: await refreshOpportunities(uid) }));
  });

  // Conseils du jour : commentaire IA rédigé à 8 h 30 (après les cours et les opportunités), si l'IA choisie est gratuite.
  new Cron("30 8 * * *", { timezone: tz, protect: true }, async () => {
    const uid = await firstUserId();
    if (uid) await runJob("conseils", async () => ({ result: null, message: await morningDaily(uid) }));
  });

  // Pépites du marché (comptes annuels SEC) : chaque dimanche à 5 h.
  new Cron("0 5 * * 0", { timezone: tz, protect: true }, async () => {
    const uid = await firstUserId();
    if (uid) await runJob("pepites", async () => ({ result: null, message: await refreshPepites(uid) }));
  });

  // Rattrapage au démarrage (ordinateur éteint la veille).
  setTimeout(() => void prices(), 15_000);
  console.log("[jobs] tâches planifiées démarrées");
}
