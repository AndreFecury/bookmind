import type { FastifyInstance, FastifyReply, FastifyRequest } from "fastify";
import { loginBody, refreshBody, registerBody } from "@bookmind/shared/schemas";
import { AuthError, type AuthService } from "./service";
import { verifyAccessToken, type TokenConfig } from "./tokens";

declare module "fastify" {
  interface FastifyRequest { userId: string }
}

/** preHandler: exige `Authorization: Bearer <access token>` e preenche request.userId. */
export function authenticate(cfg: TokenConfig) {
  return async (req: FastifyRequest, reply: FastifyReply) => {
    const h = req.headers.authorization;
    const token = h?.startsWith("Bearer ") ? h.slice(7) : null;
    const userId = token ? await verifyAccessToken(cfg, token) : null;
    if (!userId) return reply.code(401).send({ error: "unauthorized", message: "Entre para continuar." });
    req.userId = userId;
  };
}

export function authRoutes(auth: AuthService) {
  return async (app: FastifyInstance) => {
    app.post("/auth/register", async (req, reply) => {
      const body = registerBody.parse(req.body);
      try { return reply.code(201).send(await auth.register(body.email, body.password)); }
      catch (e) { return handle(e, reply); }
    });
    app.post("/auth/login", async (req, reply) => {
      const body = loginBody.parse(req.body);
      try { return await auth.login(body.email, body.password); }
      catch (e) { return handle(e, reply); }
    });
    app.post("/auth/refresh", async (req, reply) => {
      const body = refreshBody.parse(req.body);
      try { return await auth.refresh(body.refreshToken); }
      catch (e) { return handle(e, reply); }
    });
    app.post("/auth/logout", async (req, reply) => {
      const body = refreshBody.parse(req.body);
      await auth.logout(body.refreshToken);
      return reply.code(204).send();
    });
  };
}

function handle(e: unknown, reply: FastifyReply) {
  if (e instanceof AuthError) {
    const status = e.code === "email_taken" ? 409 : 401;
    return reply.code(status).send({ error: e.code, message: e.message });
  }
  throw e;
}
