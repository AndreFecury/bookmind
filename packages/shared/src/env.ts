import { z } from "zod";

export const apiEnvSchema = z.object({
  NODE_ENV: z.enum(["development", "test", "production"]).default("development"),
  PORT: z.coerce.number().default(3333),
  DATABASE_URL: z.string().url(),
  JWT_ACCESS_SECRET: z.string().min(32),
  JWT_REFRESH_SECRET: z.string().min(32),
  S3_ENDPOINT: z.string().url(),
  S3_BUCKET: z.string().min(1),
  S3_ACCESS_KEY: z.string().min(1),
  S3_SECRET_KEY: z.string().min(1),
  LLM_PROVIDER: z.enum(["anthropic", "openai", "mock"]),
  LLM_API_KEY: z.string().optional(),
  LLM_MODEL_FAST: z.string(),
  LLM_MODEL_STRONG: z.string(),
  EMBEDDING_PROVIDER: z.enum(["openai", "voyage", "mock"]),
  EMBEDDING_API_KEY: z.string().optional(),
  EMBEDDING_MODEL: z.string(),
  EMBEDDING_DIMENSIONS: z.coerce.number().default(1024),
  GOOGLE_CLIENT_ID: z.string().optional(),
  APPLE_CLIENT_ID: z.string().optional(),
});

export type ApiEnv = z.infer<typeof apiEnvSchema>;
