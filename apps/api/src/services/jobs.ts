import { sql } from "../db.js";

/** Exécute une tâche en l'enregistrant dans job_runs (visible dans Paramètres > Données). */
export async function runJob<T>(job: string, fn: () => Promise<{ result: T; message: string }>): Promise<T | null> {
  const [run] = await sql<{ id: number }[]>`INSERT INTO job_runs (job) VALUES (${job}) RETURNING id`;
  try {
    const { result, message } = await fn();
    await sql`UPDATE job_runs SET status = 'ok', finished_at = now(), message = ${message} WHERE id = ${run!.id}`;
    return result;
  } catch (e) {
    const msg = (e as Error).message;
    console.error(`[job ${job}]`, msg);
    await sql`UPDATE job_runs SET status = 'error', finished_at = now(), message = ${msg} WHERE id = ${run!.id}`;
    return null;
  }
}
