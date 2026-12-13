import { isoDay } from "@ii/core";
import { sql } from "../db.js";
import { fetchCoinGeckoDaily, findCoinGeckoId } from "../providers/coingecko.js";
import { updateFxRates } from "../providers/fx.js";
import { fetchTwelveDataDaily, findTwelveDataSymbol } from "../providers/twelvedata.js";
import { getProviderKey } from "./settings.js";

interface Inst {
  id: number;
  key: string;
  isin: string | null;
  symbol: string | null;
  asset_class: string;
  currency: string | null;
  price_provider: string | null;
  price_symbol: string | null;
  first_day: string;
  last_price_day: string | null;
}

/** Instruments concernés par au moins une transaction, avec la date de début utile. */
async function instrumentsToPrice(): Promise<Inst[]> {
  return sql<Inst[]>`
    SELECT i.id, i.key, i.isin, i.symbol, i.asset_class, i.currency, i.price_provider, i.price_symbol,
           min(t.executed_at)::date::text AS first_day,
           (SELECT max(day)::text FROM prices p WHERE p.instrument_id = i.id) AS last_price_day
    FROM instruments i JOIN transactions t ON t.instrument_id = i.id
    GROUP BY i.id ORDER BY i.id`;
}

async function savePrices(instrumentId: number, currency: string, provider: string, closes: Array<{ day: string; close: number }>) {
  for (const c of closes) {
    await sql`INSERT INTO prices (instrument_id, day, close, currency, provider) VALUES (${instrumentId}, ${c.day}, ${c.close}, ${currency}, ${provider})
              ON CONFLICT (instrument_id, day) DO UPDATE SET close = EXCLUDED.close, currency = EXCLUDED.currency, provider = EXCLUDED.provider, fetched_at = now()`;
  }
}

async function setStatus(id: number, status: string) {
  await sql`UPDATE instruments SET price_status = ${status} WHERE id = ${id}`;
}

/**
 * Met à jour les cours de clôture : chaque cours n'est téléchargé qu'une fois.
 * Actions/ETF via Twelve Data (clé gratuite requise), crypto via CoinGecko.
 */
export async function updatePrices(userId: number): Promise<string> {
  const tdKey = await getProviderKey(userId, "twelvedata");
  const cgKey = await getProviderKey(userId, "coingecko");
  const today = isoDay(new Date());
  const list = await instrumentsToPrice();
  let updated = 0;
  const problems: string[] = [];

  for (const inst of list) {
    if (inst.price_provider === "manual") continue;
    const from = inst.last_price_day ?? inst.first_day;
    if (from >= today) continue;
    try {
      if (inst.asset_class === "crypto") {
        let id = inst.price_provider === "coingecko" ? inst.price_symbol : null;
        if (!id && inst.symbol) {
          const found = await findCoinGeckoId(cgKey, inst.symbol);
          if (!found) {
            await setStatus(inst.id, `Aucune correspondance CoinGecko pour ${inst.symbol}`);
            continue;
          }
          id = found.id;
          await sql`UPDATE instruments SET price_provider = 'coingecko', price_symbol = ${id} WHERE id = ${inst.id}`;
          await setStatus(inst.id, `Correspondance automatique : ${found.label}. À vérifier.`);
        }
        if (!id) continue;
        const days = Math.ceil((Date.now() - Date.parse(from)) / 86_400_000) + 1;
        const closes = await fetchCoinGeckoDaily(cgKey, id, days);
        await savePrices(inst.id, "EUR", "CoinGecko", closes.filter((c) => c.day >= from));
        updated++;
        if (days > 365) await setStatus(inst.id, "Historique limité à 365 jours par l'offre gratuite CoinGecko ; avant, valeur estimée au prix d'achat.");
      } else if (inst.asset_class === "stock" || inst.asset_class === "etf" || inst.asset_class === "fund") {
        if (!tdKey) {
          await setStatus(inst.id, "Cours historiques indisponibles : ajoute une clé Twelve Data gratuite dans Paramètres.");
          continue;
        }
        let ps = inst.price_provider === "twelvedata" ? inst.price_symbol : null;
        if (!ps && inst.symbol) {
          const found = await findTwelveDataSymbol(tdKey, inst.symbol, inst.isin, inst.currency);
          if (!found) {
            await setStatus(inst.id, `Aucune correspondance Twelve Data pour ${inst.symbol}. Indique le symbole à la main.`);
            continue;
          }
          ps = found.priceSymbol;
          await sql`UPDATE instruments SET price_provider = 'twelvedata', price_symbol = ${ps} WHERE id = ${inst.id}`;
          await setStatus(inst.id, `Correspondance automatique : ${found.label}. À vérifier.`);
        }
        if (!ps) continue;
        const { currency, closes } = await fetchTwelveDataDaily(tdKey, ps, from);
        await savePrices(inst.id, currency, "Twelve Data", closes);
        updated++;
      } else {
        await setStatus(inst.id, "Pas de source de cours gratuite pour cette catégorie : valeur fournie par le courtier uniquement.");
      }
    } catch (e) {
      const msg = (e as Error).message;
      problems.push(`${inst.symbol ?? inst.key} : ${msg}`);
      await setStatus(inst.id, `Dernière mise à jour en échec : ${msg}`);
      if (/quota/i.test(msg)) break; // inutile d'insister aujourd'hui
    }
  }

  // Taux de change pour toutes les devises rencontrées.
  const curs = await sql<{ c: string }[]>`
    SELECT DISTINCT currency AS c FROM prices UNION SELECT DISTINCT currency FROM live_quotes UNION SELECT DISTINCT currency FROM instruments WHERE currency IS NOT NULL`;
  const [first] = await sql<{ d: string | null }[]>`SELECT min(executed_at)::date::text AS d FROM transactions`;
  if (first?.d) await updateFxRates(curs.map((r) => r.c), first.d);

  return `${updated} instrument(s) mis à jour${problems.length ? ` ; ${problems.length} problème(s) : ${problems.slice(0, 3).join(" | ")}` : ""}`;
}
