import { join } from "node:path";

export const config = {
  databaseUrl: process.env.DATABASE_URL ?? "postgres://invest:invest@localhost:5432/invest",
  host: process.env.HOST ?? "127.0.0.1",
  port: Number(process.env.PORT ?? 8080),
  dataDir: process.env.DATA_DIR ?? join(process.cwd(), "data"),
  masterKey: process.env.MASTER_KEY ?? "",
  webDist: process.env.WEB_DIST ?? join(process.cwd(), "../web/dist"),
  /** Désactive les tâches planifiées (tests). */
  disableJobs: process.env.DISABLE_JOBS === "1",
  /** Cookie "Secure" uniquement derrière HTTPS. */
  secureCookies: process.env.SECURE_COOKIES === "1",
};
