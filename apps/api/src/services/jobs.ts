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

/** Dernière exécution d'une tâche (persistante, visible même après un redémarrage). */
export async function lastJobRun(job: string) {
  const [r] = await sql<{ started_at: Date; finished_at: Date | null; status: string; message: string | null }[]>`
    SELECT started_at, finished_at, status, message FROM job_runs WHERE job = ${job} ORDER BY started_at DESC LIMIT 1`;
  return r
    ? { startedAt: r.started_at.toISOString(), finishedAt: r.finished_at?.toISOString() ?? null, status: r.status as "ok" | "error" | "running", message: r.message }
    : null;
}
