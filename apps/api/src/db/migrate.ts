import { readdir, readFile } from "node:fs/promises";
import path from "node:path";
import { fileURLToPath } from "node:url";
import type { Pool } from "pg";

/** Procura infra/migrations subindo a partir deste arquivo e do diretório atual. */
async function findDir(dir?: string): Promise<string> {
  const here = path.dirname(fileURLToPath(import.meta.url));
  const tried = dir ? [dir] : [
    path.resolve(here, "../../../../infra/migrations"), // apps/api/src/db
    path.resolve(here, "../../../infra/migrations"),    // apps/api/dist
    path.resolve(process.cwd(), "infra/migrations"),
    path.resolve(process.cwd(), "../../infra/migrations"),
    path.resolve(process.cwd(), "migrations"),          // imagem Docker
  ];
  for (const d of tried) {
    try { await readdir(d); return d; } catch { /* tenta o próximo */ }
  }
  throw new Error(`pasta de migrations não encontrada (tentei: ${tried.join(", ")})`);
}

/** Aplica, em ordem, as migrations ainda não registradas. Cada uma roda numa transação. */
export async function migrate(pool: Pool, dir?: string): Promise<string[]> {
  const folder = await findDir(dir);
  const files = (await readdir(folder)).filter((f) => /^\d+.*\.sql$/.test(f)).sort();
  await pool.query(`CREATE TABLE IF NOT EXISTS schema_migrations (name text PRIMARY KEY, applied_at timestamptz NOT NULL DEFAULT now())`);
  const done = new Set((await pool.query<{ name: string }>(`SELECT name FROM schema_migrations`)).rows.map((r) => r.name));
  const applied: string[] = [];
  for (const f of files) {
    if (done.has(f)) continue;
    const sql = await readFile(path.join(folder, f), "utf8");
    const client = await pool.connect();
    try {
      await client.query("BEGIN");
      await client.query(sql);
      await client.query(`INSERT INTO schema_migrations (name) VALUES ($1)`, [f]);
      await client.query("COMMIT");
      applied.push(f);
    } catch (e) {
      await client.query("ROLLBACK");
      throw new Error(`migration ${f} falhou: ${(e as Error).message}`);
    } finally {
      client.release();
    }
  }
  return applied;
}
