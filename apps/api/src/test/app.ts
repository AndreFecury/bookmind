import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";
import type { FastifyInstance } from "fastify";
import { buildApp } from "../app";
import { FakeLlm } from "../ai/llm";
import type { LlmProvider } from "../ai/llm";
import { loadEnv } from "../config";
import { EmbeddingService, FakeEmbeddings } from "../rag/embedding.service";
import { LocalStorage } from "../storage/local";
import type { IngestQueue } from "../books/service";
import { runIngestJob } from "../workers/ingestion.worker";
import type { TestDb } from "./db";

export const silentLog = { info() {}, warn() {}, error() {} };

export interface TestApp {
  app: FastifyInstance;
  storage: LocalStorage;
  embeddings: EmbeddingService;
  jobs: { bookId: string; userId: string }[];
  close(): Promise<void>;
}

/**
 * Sobe a API inteira (rotas reais, Postgres real, storage em disco temporário).
 * A fila processa o job NA HORA (await), para os testes serem determinísticos.
 */
export async function buildTestApp(db: TestDb, opts: { llm?: LlmProvider; embeddings?: EmbeddingService; sharedStorage?: LocalStorage } = {}): Promise<TestApp> {
  const dir = await mkdtemp(path.join(tmpdir(), "bm-storage-"));
  const env = loadEnv({
    NODE_ENV: "test",
    DATABASE_URL: db.url,
    JWT_ACCESS_SECRET: "test-access-secret-test-access-secret-1234",
    JWT_REFRESH_SECRET: "test-refresh-secret-test-refresh-secret-12",
    MAX_UPLOAD_MB: "2",
  });
  const storage = opts.sharedStorage ?? new LocalStorage(dir, "http://localhost:3333", env.JWT_ACCESS_SECRET);
  const embeddings = opts.embeddings ?? new EmbeddingService(new FakeEmbeddings(1024));
  const jobs: TestApp["jobs"] = [];
  const queue: IngestQueue = {
    async enqueue(job) {
      jobs.push(job);
      try { await runIngestJob({ db: db.pool, storage, embeddings, log: silentLog }, job, silentLog); } catch { /* falha transitória: o pg-boss tentaria de novo */ }
    },
  };
  const app = await buildApp({ env, db: db.pool, storage, embeddings, llm: opts.llm ?? new FakeLlm(), queue });
  return { app, storage, embeddings, jobs, async close() { await app.close(); await rm(dir, { recursive: true, force: true }); } };
}

/** Cadastra um usuário e devolve os cabeçalhos de autorização. */
export async function signUp(app: FastifyInstance, email: string, password = "senha-bem-longa-123") {
  const res = await app.inject({ method: "POST", url: "/auth/register", payload: { email, password } });
  if (res.statusCode !== 201) throw new Error(`cadastro falhou: ${res.statusCode} ${res.body}`);
  const body = res.json();
  return { ...body, headers: { authorization: `Bearer ${body.accessToken}` } } as { accessToken: string; refreshToken: string; user: { id: string; email: string }; headers: { authorization: string } };
}

/** Lê um corpo SSE completo e devolve os eventos. */
export function parseSse(body: string): { event: string; data: any }[] {
  return body.split("\n\n").filter(Boolean).map((block) => {
    const event = /^event: (.*)$/m.exec(block)?.[1] ?? "message";
    const data = JSON.parse(/^data: (.*)$/m.exec(block)?.[1] ?? "null");
    return { event, data };
  });
}
