import type { Pool, PoolClient } from "pg";

export type Db = Pool;
export type Tx = PoolClient;

export interface Storage {
  getObject(key: string): Promise<Buffer>;
  putObject(key: string, body: Buffer | string, contentType: string): Promise<void>;
  /** Apaga tudo sob o prefixo (exclusão definitiva). */
  deletePrefix(prefix: string): Promise<void>;
  /** URL de download com validade curta. */
  getSignedUrl(key: string, ttlSeconds: number): Promise<string>;
}

export interface Logger {
  info(obj: object, msg?: string): void;
  warn(obj: object, msg?: string): void;
  error(obj: object, msg?: string): void;
}

/** Executa fn numa transação com app.user_id setado (ativa RLS). */
export async function withUser<T>(db: Db, userId: string, fn: (tx: Tx) => Promise<T>): Promise<T> {
  const tx = await db.connect();
  try {
    await tx.query("BEGIN");
    await tx.query("SELECT set_config('app.user_id', $1, true)", [userId]);
    const out = await fn(tx);
    await tx.query("COMMIT");
    return out;
  } catch (e) {
    await tx.query("ROLLBACK");
    throw e;
  } finally {
    tx.release();
  }
}
