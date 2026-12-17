// API de desenvolvimento SEM Docker: mesmas rotas reais, Postgres-em-WASM (PGlite) e fila que processa na hora.
// Serve para rodar o app no emulador quando não há Postgres. Não é o caminho de produção (veja src/server.ts).
// Uso: node scripts/pglite-server.mjs &  e depois  npx tsx src/dev/pglite-api.ts
import { mkdir, writeFile } from "node:fs/promises";
import path from "node:path";
import { buildApp } from "../app";
import { FakeLlm } from "../ai/llm";
import { loadEnv } from "../config";
import { EmbeddingService, FakeEmbeddings } from "../rag/embedding.service";
import { LocalStorage } from "../storage/local";
import type { IngestQueue } from "../books/service";
import { runIngestJob } from "../workers/ingestion.worker";
import { createTestDb } from "../test/db";
import { makeEpub } from "../test/fixtures";

process.env.TEST_DB_MODE = "pglite";
const db = await createTestDb();
const publicUrl = process.env.PUBLIC_API_URL ?? "http://10.0.2.2:3333";
const env = loadEnv({
  NODE_ENV: "development",
  DATABASE_URL: db.url,
  PUBLIC_API_URL: publicUrl,
  JWT_ACCESS_SECRET: "dev-access-secret-dev-access-secret-123456",
  JWT_REFRESH_SECRET: "dev-refresh-secret-dev-refresh-secret-12345",
});
const dir = path.resolve(".data/dev-storage");
await mkdir(dir, { recursive: true });
const storage = new LocalStorage(dir, publicUrl, env.JWT_ACCESS_SECRET);
const embeddings = new EmbeddingService(new FakeEmbeddings(1024));
const log = { info() {}, warn() {}, error: console.error };
const queue: IngestQueue = {
  async enqueue(job) {
    try { await runIngestJob({ db: db.pool, storage, embeddings, log }, job, log); } catch (e) { console.error("ingestão falhou:", e); }
  },
};
const app = await buildApp({ env, db: db.pool, storage, embeddings, llm: new FakeLlm(), queue });
await app.listen({ port: 3333, host: "0.0.0.0" });
await writeFile(path.resolve(".data/exemplo.epub"), makeEpub({ title: "Hábitos e Disciplina", author: "Autor de Exemplo" }));
console.log("API de desenvolvimento em :3333 (EPUB de exemplo em .data/exemplo.epub)");
