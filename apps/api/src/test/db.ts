import { randomBytes } from "node:crypto";
import pg from "pg";
import { migrate } from "../db/migrate";

export interface TestDb {
  pool: pg.Pool;
  url: string;
  drop(): Promise<void>;
}

const ADMIN_URL = process.env.TEST_DATABASE_URL ?? "postgres://bookmind:bookmind@localhost:5432/postgres";

/** Tenta abrir uma conexão de administração (3 s). */
export async function dbAvailable(): Promise<boolean> {
  const c = new pg.Client({ connectionString: ADMIN_URL, connectionTimeoutMillis: 3000 });
  try { await c.connect(); await c.query("SELECT 1"); return true; }
  catch { return false; }
  finally { await c.end().catch(() => {}); }
}

/**
 * Modo PGlite (TEST_DB_MODE=pglite): servidor Postgres-em-WASM de conexão única, sem CREATE DATABASE.
 * Alternativa local para quando não há Docker; nesse modo "criar banco" recria o schema public.
 */
const PGLITE = process.env.TEST_DB_MODE === "pglite";

/** Cria um banco novo e isolado (migrations aplicadas) para cada arquivo de teste. */
export async function createTestDb(): Promise<TestDb> {
  if (PGLITE) {
    const pool = new pg.Pool({ connectionString: ADMIN_URL, max: 1 });
    await pool.query(`DROP SCHEMA IF EXISTS public CASCADE`);
    await pool.query(`CREATE SCHEMA public`);
    await pool.query(`DROP ROLE IF EXISTS bookmind_app`).catch(() => {});
    await pool.query(`CREATE EXTENSION IF NOT EXISTS vector`);
    await migrate(pool);
    return { pool, url: ADMIN_URL, async drop() { await pool.end(); } };
  }
  const name = `bm_test_${randomBytes(6).toString("hex")}`;
  const admin = new pg.Client({ connectionString: ADMIN_URL });
  await admin.connect();
  await admin.query(`CREATE DATABASE ${name}`);
  await admin.end();
  const u = new URL(ADMIN_URL);
  u.pathname = `/${name}`;
  const pool = new pg.Pool({ connectionString: u.toString(), max: 8 });
  await migrate(pool);
  return {
    pool,
    url: u.toString(),
    async drop() {
      await pool.end();
      const a = new pg.Client({ connectionString: ADMIN_URL });
      await a.connect();
      await a.query(`DROP DATABASE IF EXISTS ${name} WITH (FORCE)`);
      await a.end();
    },
  };
}

/** Em CI (REQUIRE_DB=1) a ausência do banco é falha, não pulo. */
export const requireDb = process.env.REQUIRE_DB === "1";
