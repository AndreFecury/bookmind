import { apiEnvSchema, type ApiEnv } from "@bookmind/shared/env";

export function loadEnv(source: Record<string, string | undefined> = process.env): ApiEnv {
  const parsed = apiEnvSchema.safeParse(source);
  if (!parsed.success) {
    const msg = parsed.error.issues.map((i) => `${i.path.join(".")}: ${i.message}`).join("; ");
    throw new Error(`variáveis de ambiente inválidas: ${msg}`);
  }
  return parsed.data;
}
