import { APP_VERSION } from "./version.js";
import cookie from "@fastify/cookie";
import rateLimit from "@fastify/rate-limit";
import fastifyStatic from "@fastify/static";
import Fastify from "fastify";
import { existsSync } from "node:fs";
import { authPlugin } from "./auth.js";
import { config } from "./config.js";
import { loadMasterKey } from "./crypto.js";
import { migrate } from "./db.js";
import { startScheduler } from "./jobs/scheduler.js";
import { apiRoutes } from "./routes/api.js";

export async function buildServer() {
  const app = Fastify({ logger: { level: process.env.LOG_LEVEL ?? "info" }, bodyLimit: 25 * 1024 * 1024 });
  await app.register(cookie);
  await app.register(rateLimit, { global: false });
  app.addHook("onSend", async (_req, reply) => {
    reply.header("x-content-type-options", "nosniff");
    reply.header("x-frame-options", "DENY");
    reply.header("referrer-policy", "same-origin");
  });
  await app.register(authPlugin);
  await app.register(apiRoutes);
  app.get("/api/health", async () => ({ ok: true, version: APP_VERSION }));

  if (existsSync(config.webDist)) {
    await app.register(fastifyStatic, {
      root: config.webDist,
      wildcard: false,
      // index.html jamais mis en cache : une mise à jour est visible dès le rechargement de la page.
      setHeaders: (res, path) => {
        if (path.endsWith(".html")) res.setHeader("cache-control", "no-cache");
        else if (path.includes("/assets/")) res.setHeader("cache-control", "public, max-age=31536000, immutable");
      },
    });
    // Application monopage : toute route non-API renvoie index.html.
    app.setNotFoundHandler((req, reply) => {
      if (req.url.startsWith("/api/")) return reply.code(404).send({ error: "Introuvable" });
      return reply.sendFile("index.html");
    });
  }
  return app;
}

if (process.argv[1] && import.meta.url.endsWith(process.argv[1].split("/").pop() ?? "")) {
  loadMasterKey();
  await migrate();
  const app = await buildServer();
  await app.listen({ host: config.host, port: config.port });
  if (!config.disableJobs) startScheduler();
}
