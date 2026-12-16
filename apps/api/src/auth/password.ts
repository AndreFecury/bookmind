import { hash, verify } from "@node-rs/argon2";

// Argon2id (algorithm = 2). Parâmetros no padrão OWASP (19 MiB, 2 iterações, 1 thread).
const OPTS = { algorithm: 2, memoryCost: 19456, timeCost: 2, parallelism: 1 } as const;

export const hashPassword = (password: string) => hash(password, OPTS);

export async function verifyPassword(passwordHash: string, password: string): Promise<boolean> {
  try { return await verify(passwordHash, password); } catch { return false; }
}

/** Hash válido usado para igualar o tempo de resposta quando o e-mail não existe. */
export const DUMMY_HASH_PROMISE = hashPassword("dummy-password-for-timing");
