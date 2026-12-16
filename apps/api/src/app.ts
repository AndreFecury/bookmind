import cors from "@fastify/cors";
import multipart from "@fastify/multipart";
import Fastify, { type FastifyInstance } from "fastify";
import { ZodError } from "zod";
import type { ApiEnv } from "@bookmind/shared/env";
import { AiService } from "./ai/service";
import type { LlmProvider } from "./ai/llm";
import { aiRoutes } from "./ai/routes";
import { authenticate, authRoutes } from "./auth/routes";
import { AuthService } from "./auth/service";
import type { TokenConfig } from "./auth/tokens";
import { bookRoutes } from "./books/routes";
import { BookService, type IngestQueue } from "./books/service";
import { HybridRetriever } from "./rag/retriever";
import type { EmbeddingService } from "./rag/embedding.service";
import { LocalStorage } from "./storage/local";
import type { Db, Storage } from "./types/infra";

export interface AppDeps {
  env: ApiEnv;
  db: Db;
  storage: Storage;
  embeddings: EmbeddingService;
  llm: LlmProvider;
  queue: IngestQueue;
  logger?: boolean | object;
}

export async function buildApp(deps: AppDeps): Promise<FastifyInstance> {
  const { env, db, storage } = deps;
  const app = Fastify({ logger: deps.logger ?? false, bodyLimit: 1024 * 1024 });

  await app.register(cors, { origin: false });
  await app.register(multipart, { limits: { fileSize: env.MAX_UPLOAD_MB * 1024 * 1024, files: 1 } });

  app.setErrorHandler((err, req, reply) => {
    if (err instanceof ZodError) {
      return reply.code(400).send({ error: "validation", message: "Dados inválidos.", issues: err.issues.map((i) => ({ path: i.path.join("."), message: i.message })) });
    }
    const code = (err as { code?: string }).code;
    if (code === "FST_REQ_FILE_TOO_LARGE") return reply.code(413).send({ error: "too_large", message: "Arquivo grande demais." });
    if (typeof (err as any).statusCode === "number" && (err as any).statusCode < 500) {
      return reply.code((err as any).statusCode).send({ error: "bad_request", message: (err as Error).message });
    }
    req.log.error({ err: (err as Error).message }, "unhandled"); // sem corpo da requisição (pode ter conteúdo de livro)
    return reply.code(500).send({ error: "internal", message: "Algo deu errado." });
  });

  const tokenCfg: TokenConfig = {
    accessSecret: env.JWT_ACCESS_SECRET,
    refreshSecret: env.JWT_REFRESH_SECRET,
    accessTtlSeconds: env.ACCESS_TOKEN_TTL_SECONDS,
    refreshTtlDays: env.REFRESH_TOKEN_TTL_DAYS,
  };
  const auth = authenticate(tokenCfg);

  app.get("/health", async () => ({ ok: true }));
  await app.register(authRoutes(new AuthService(db, tokenCfg)));
  await app.register(bookRoutes(new BookService(db, storage, deps.queue), auth, { local: storage instanceof LocalStorage ? storage : undefined }));

  const retriever = new HybridRetriever(db, deps.embeddings);
  const ai = new AiService({ db, storage, retriever, llm: deps.llm, log: app.log as any });
  await app.register(aiRoutes(ai, auth));
  return app;
}
