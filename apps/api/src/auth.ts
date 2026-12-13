import type { FastifyInstance, FastifyReply, FastifyRequest } from "fastify";
import { z } from "zod";
import { config } from "./config.js";
import { hashPassword, newToken, sha256, verifyPassword } from "./crypto.js";
import { sql } from "./db.js";

const COOKIE = "ii_session";
const SESSION_DAYS = 30;

declare module "fastify" {
  interface FastifyRequest {
    userId: number | null;
  }
}

const credentials = z.object({
  email: z.string().trim().toLowerCase().email("Adresse e-mail invalide"),
  password: z.string().min(12, "Le mot de passe doit faire au moins 12 caractères").max(200),
});

async function createSession(reply: FastifyReply, userId: number) {
  const token = newToken();
  await sql`INSERT INTO sessions (id, user_id, expires_at) VALUES (${sha256(token)}, ${userId}, now() + ${`${SESSION_DAYS} days`}::interval)`;
  reply.setCookie(COOKIE, token, {
    path: "/",
    httpOnly: true,
    sameSite: "strict",
    secure: config.secureCookies,
    maxAge: SESSION_DAYS * 86400,
  });
}

export async function requireUser(req: FastifyRequest, reply: FastifyReply) {
  if (!req.userId) return reply.code(401).send({ error: "Connexion requise" });
}

export async function authPlugin(app: FastifyInstance) {
  app.decorateRequest("userId", null);
  app.addHook("onRequest", async (req) => {
    const token = req.cookies[COOKIE];
    if (!token) return;
    const [row] = await sql<{ user_id: number }[]>`
      SELECT user_id FROM sessions WHERE id = ${sha256(token)} AND expires_at > now()`;
    if (row) req.userId = Number(row.user_id);
  });

  app.get("/api/auth/status", async (req) => {
    const count = (await sql<{ count: number }[]>`SELECT count(*)::int AS count FROM users`)[0]?.count ?? 0;
    let email: string | null = null;
    if (req.userId) email = (await sql<{ email: string }[]>`SELECT email FROM users WHERE id = ${req.userId}`)[0]?.email ?? null;
    return { needsSetup: count === 0, loggedIn: !!req.userId, email };
  });

  // Création du compte : uniquement si aucun utilisateur n'existe (application personnelle).
  app.post("/api/auth/setup", { config: { rateLimit: { max: 5, timeWindow: "1 minute" } } }, async (req, reply) => {
    const body = credentials.safeParse(req.body);
    if (!body.success) return reply.code(400).send({ error: body.error.issues[0]?.message });
    const count = (await sql<{ count: number }[]>`SELECT count(*)::int AS count FROM users`)[0]?.count ?? 0;
    if (count > 0) return reply.code(409).send({ error: "Un compte existe déjà : connecte-toi." });
    const [user] = await sql<{ id: number }[]>`
      INSERT INTO users (email, password_hash) VALUES (${body.data.email}, ${await hashPassword(body.data.password)}) RETURNING id`;
    await createSession(reply, Number(user!.id));
    return { ok: true };
  });

  app.post("/api/auth/login", { config: { rateLimit: { max: 10, timeWindow: "5 minutes" } } }, async (req, reply) => {
    const body = z.object({ email: z.string().trim().toLowerCase(), password: z.string() }).safeParse(req.body);
    if (!body.success) return reply.code(400).send({ error: "Requête invalide" });
    const [user] = await sql<{ id: number; password_hash: string }[]>`SELECT id, password_hash FROM users WHERE email = ${body.data.email}`;
    const ok = user ? await verifyPassword(body.data.password, user.password_hash) : false;
    if (!user || !ok) return reply.code(401).send({ error: "E-mail ou mot de passe incorrect" });
    await createSession(reply, Number(user.id));
    return { ok: true };
  });

  app.post("/api/auth/logout", async (req, reply) => {
    const token = req.cookies[COOKIE];
    if (token) await sql`DELETE FROM sessions WHERE id = ${sha256(token)}`;
    reply.clearCookie(COOKIE, { path: "/" });
    return { ok: true };
  });
}

// Le hook de session doit s'appliquer à toutes les routes (pas d'encapsulation Fastify).
(authPlugin as unknown as Record<symbol, boolean>)[Symbol.for("skip-override")] = true;
