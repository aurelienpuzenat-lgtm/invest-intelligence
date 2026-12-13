import { decryptSecret } from "../crypto.js";
import { sql } from "../db.js";
import { syncBitpandaPositions } from "../providers/bitpanda.js";
import { syncT212History, syncT212Positions, syncT212Summary, type T212Creds } from "../providers/trading212.js";

interface AccountRow {
  id: number;
  platform: "trading212" | "bitpanda";
  api_key_enc: string | null;
  api_secret_enc: string | null;
  api_env: string | null;
  last_sync_at: Date | null;
}

/** Synchronise un compte connecté par API (lecture seule). */
export async function syncAccount(accountId: number, opts: { history?: boolean } = {}): Promise<string> {
  const [acc] = await sql<AccountRow[]>`SELECT id, platform, api_key_enc, api_secret_enc, api_env, last_sync_at FROM accounts WHERE id = ${accountId}`;
  if (!acc || !acc.api_key_enc) return "Aucune clé API : utilise l'import CSV.";
  const key = decryptSecret(acc.api_key_enc);
  try {
    let msg: string;
    if (acc.platform === "trading212") {
      const creds: T212Creds = {
        key,
        secret: acc.api_secret_enc ? decryptSecret(acc.api_secret_enc) : null,
        env: acc.api_env === "demo" ? "demo" : "live",
      };
      const n = await syncT212Positions(creds, acc.id);
      msg = `${n} position(s) actualisée(s)`;
      try {
        msg += ` ; ${await syncT212Summary(creds, acc.id)}`;
      } catch (e) {
        msg += ` ; liquidités indisponibles (${(e as Error).message})`;
      }
      if (opts.history) {
        const [last] = await sql<{ d: Date | null }[]>`SELECT max(executed_at) AS d FROM transactions WHERE account_id = ${acc.id}`;
        const from = last?.d ? new Date(last.d.getTime() - 7 * 86_400_000) : new Date("2015-01-01T00:00:00Z");
        const imp = await syncT212History(acc.id, creds, from);
        msg += ` ; historique : ${imp.inserted} nouvelle(s) transaction(s), ${imp.duplicates} déjà connue(s)`;
      }
    } else {
      const n = await syncBitpandaPositions(key, acc.id);
      msg = `${n} position(s) actualisée(s) (l'historique Bitpanda passe par l'import CSV)`;
    }
    await sql`UPDATE accounts SET last_sync_at = now(), last_sync_status = ${`OK : ${msg}`} WHERE id = ${acc.id}`;
    return msg;
  } catch (e) {
    const msg = (e as Error).message;
    await sql`UPDATE accounts SET last_sync_status = ${`Erreur : ${msg}`} WHERE id = ${acc.id}`;
    throw e;
  }
}
