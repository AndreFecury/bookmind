import { z } from "zod";

/**
 * Variáveis de ambiente da API.
 *
 * Em dev e nos testes os provedores são FAKE (determinísticos, sem rede e sem chave).
 * Para usar provedores reais, defina LLM_PROVIDER / EMBEDDING_PROVIDER e as chaves no .env.
 *
 * ATENÇÃO: a coluna `book_chunks.embedding` é `vector(1024)`. EMBEDDING_DIMENSIONS precisa ser
 * exatamente 1024, e o modelo escolhido precisa suportar essa dimensão.
 */
export const apiEnvSchema = z.object({
  NODE_ENV: z.enum(["development", "test", "production"]).default("development"),
  PORT: z.coerce.number().default(3333),
  PUBLIC_API_URL: z.string().url().default("http://localhost:3333"),
  DATABASE_URL: z.string().url(),
  JWT_ACCESS_SECRET: z.string().min(32),
  JWT_REFRESH_SECRET: z.string().min(32),
  ACCESS_TOKEN_TTL_SECONDS: z.coerce.number().int().positive().default(900),
  REFRESH_TOKEN_TTL_DAYS: z.coerce.number().int().positive().default(30),
  MAX_UPLOAD_MB: z.coerce.number().positive().default(50),

  STORAGE_DRIVER: z.enum(["local", "s3"]).default("local"),
  LOCAL_STORAGE_DIR: z.string().default("./.data/storage"),
  S3_ENDPOINT: z.string().url().optional(),
  S3_BUCKET: z.string().optional(),
  S3_ACCESS_KEY: z.string().optional(),
  S3_SECRET_KEY: z.string().optional(),

  LLM_PROVIDER: z.enum(["fake", "anthropic"]).default("fake"),
  LLM_API_KEY: z.string().optional(),
  LLM_MODEL_FAST: z.string().default("fake-fast"),
  LLM_MODEL_STRONG: z.string().default("fake-strong"),

  EMBEDDING_PROVIDER: z.enum(["fake", "openai"]).default("fake"),
  EMBEDDING_API_KEY: z.string().optional(),
  EMBEDDING_MODEL: z.string().default("fake-hash-v1"),
  EMBEDDING_DIMENSIONS: z.coerce.number().int().default(1024),

  GOOGLE_CLIENT_ID: z.string().optional(),
  APPLE_CLIENT_ID: z.string().optional(),
}).superRefine((v, ctx) => {
  if (v.EMBEDDING_DIMENSIONS !== 1024) {
    ctx.addIssue({ code: "custom", path: ["EMBEDDING_DIMENSIONS"], message: "deve ser 1024 (a coluna é vector(1024))" });
  }
  if (v.LLM_PROVIDER !== "fake" && !v.LLM_API_KEY) ctx.addIssue({ code: "custom", path: ["LLM_API_KEY"], message: "obrigatória para este provedor" });
  if (v.EMBEDDING_PROVIDER !== "fake" && !v.EMBEDDING_API_KEY) ctx.addIssue({ code: "custom", path: ["EMBEDDING_API_KEY"], message: "obrigatória para este provedor" });
  if (v.STORAGE_DRIVER === "s3" && !(v.S3_ENDPOINT && v.S3_BUCKET && v.S3_ACCESS_KEY && v.S3_SECRET_KEY)) {
    ctx.addIssue({ code: "custom", path: ["S3_ENDPOINT"], message: "S3_* obrigatórias com STORAGE_DRIVER=s3" });
  }
  if (v.NODE_ENV === "production" && (v.LLM_PROVIDER === "fake" || v.EMBEDDING_PROVIDER === "fake")) {
    ctx.addIssue({ code: "custom", path: ["LLM_PROVIDER"], message: "provedor fake não é permitido em produção" });
  }
});

export type ApiEnv = z.infer<typeof apiEnvSchema>;
