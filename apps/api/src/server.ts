import path from "node:path";
import pg from "pg";
import PgBoss from "pg-boss";
import { buildApp } from "./app";
import { createLlmProvider } from "./ai/llm";
import { loadEnv } from "./config";
import { migrate } from "./db/migrate";
import { createEmbeddingService } from "./rag/embedding.service";
import { LocalStorage } from "./storage/local";
import { S3Storage } from "./storage/s3";
import { pgBossQueue, registerIngestionWorker } from "./workers/ingestion.worker";

const env = loadEnv();
const db = new pg.Pool({ connectionString: env.DATABASE_URL });

const storage =
  env.STORAGE_DRIVER === "s3"
    ? new S3Storage({ endpoint: env.S3_ENDPOINT!, bucket: env.S3_BUCKET!, accessKey: env.S3_ACCESS_KEY!, secretKey: env.S3_SECRET_KEY! })
    : new LocalStorage(path.resolve(env.LOCAL_STORAGE_DIR), env.PUBLIC_API_URL, env.JWT_ACCESS_SECRET);

const embeddings = createEmbeddingService(env);
const llm = createLlmProvider(env);

if (process.env.AUTO_MIGRATE !== "false") {
  const applied = await migrate(db);
  if (applied.length) console.log("migrations aplicadas:", applied.join(", "));
}

const boss = new PgBoss(env.DATABASE_URL);
boss.on("error", (e) => console.error("pg-boss:", e.message));
await boss.start();

const app = await buildApp({ env, db, storage, embeddings, llm, queue: pgBossQueue(boss), logger: { level: "info" } });
// Registro do worker no bootstrap (HANDOFF, seção 7).
await registerIngestionWorker({ boss, db, storage, embeddings, log: app.log as any });

await app.listen({ port: env.PORT, host: "0.0.0.0" });

const shutdown = async () => {
  await app.close();
  await boss.stop();
  await db.end();
  process.exit(0);
};
process.on("SIGINT", shutdown);
process.on("SIGTERM", shutdown);
