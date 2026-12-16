import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { createTestDb, dbAvailable, requireDb, type TestDb } from "../test/db";
import { withUser } from "../types/infra";

const available = await dbAvailable();
if (!available && requireDb) throw new Error("REQUIRE_DB=1 mas o Postgres de teste não está acessível");

/**
 * RLS só vale para roles que NÃO são superuser/owner. O banco de teste roda como superuser (bypass),
 * então o teste troca para uma role restrita (`SET LOCAL ROLE`), que é como a API deve rodar em produção.
 */
describe.skipIf(!available)("RLS (role sem BYPASSRLS)", () => {
  let db: TestDb;
  let userA: string;
  let userB: string;
  let bookA: string;

  beforeAll(async () => {
    db = await createTestDb();
    const { pool } = db;
    await pool.query(`DROP ROLE IF EXISTS bookmind_app`);
    await pool.query(`CREATE ROLE bookmind_app NOLOGIN NOBYPASSRLS`);
    await pool.query(`GRANT USAGE ON SCHEMA public TO bookmind_app`);
    await pool.query(`GRANT SELECT, INSERT, UPDATE, DELETE ON ALL TABLES IN SCHEMA public TO bookmind_app`);
    userA = (await pool.query(`INSERT INTO users (email, password_hash) VALUES ('a@x.com','h') RETURNING id`)).rows[0].id;
    userB = (await pool.query(`INSERT INTO users (email, password_hash) VALUES ('b@x.com','h') RETURNING id`)).rows[0].id;
    bookA = (await pool.query(`INSERT INTO books (user_id, title) VALUES ($1,'Livro da A') RETURNING id`, [userA])).rows[0].id;
    await pool.query(`INSERT INTO highlights (user_id, book_id, anchor, text) VALUES ($1,$2,'{}','trecho secreto')`, [userA, bookA]);
    const ch = (await pool.query(`INSERT INTO chapters (book_id, user_id, idx, title) VALUES ($1,$2,0,'C1') RETURNING id`, [bookA, userA])).rows[0].id;
    await pool.query(`INSERT INTO book_chunks (book_id, user_id, chapter_id, chunk_index, text) VALUES ($1,$2,$3,0,'texto secreto do livro')`, [bookA, userA, ch]);
  });
  afterAll(async () => { await db?.drop(); });

  const asRole = <T>(uid: string | null, fn: (q: (sql: string, p?: unknown[]) => Promise<any[]>) => Promise<T>) =>
    withUser(db.pool, uid ?? "00000000-0000-0000-0000-000000000000", async (tx) => {
      if (uid === null) await tx.query(`SELECT set_config('app.user_id', '', true)`);
      await tx.query(`SET LOCAL ROLE bookmind_app`);
      return fn(async (sql, p) => (await tx.query(sql, p)).rows);
    });

  it("o dono enxerga as próprias linhas", async () => {
    await asRole(userA, async (q) => {
      expect(await q(`SELECT id FROM books`)).toHaveLength(1);
      expect(await q(`SELECT id FROM highlights`)).toHaveLength(1);
      expect(await q(`SELECT id FROM chapters`)).toHaveLength(1);
      expect(await q(`SELECT id FROM book_chunks`)).toHaveLength(1);
    });
  });

  it("outro usuário não enxerga nada, mesmo consultando sem filtro e pelo id", async () => {
    await asRole(userB, async (q) => {
      expect(await q(`SELECT id FROM books`)).toHaveLength(0);
      expect(await q(`SELECT id FROM books WHERE id = $1`, [bookA])).toHaveLength(0);
      expect(await q(`SELECT id FROM highlights`)).toHaveLength(0);
      expect(await q(`SELECT id FROM chapters`)).toHaveLength(0);
      expect(await q(`SELECT id FROM book_chunks`)).toHaveLength(0);
    });
  });

  it("sem app.user_id (vazio) nada é devolvido e nada quebra", async () => {
    await asRole(null, async (q) => {
      expect(await q(`SELECT id FROM books`)).toHaveLength(0);
      expect(await q(`SELECT id FROM book_chunks`)).toHaveLength(0);
    });
  });

  it("outro usuário não consegue alterar nem apagar o livro alheio", async () => {
    await asRole(userB, async (q) => {
      expect(await q(`UPDATE books SET title='hackeado' WHERE id=$1 RETURNING id`, [bookA])).toHaveLength(0);
      expect(await q(`DELETE FROM books WHERE id=$1 RETURNING id`, [bookA])).toHaveLength(0);
    });
    const r = await db.pool.query(`SELECT title FROM books WHERE id=$1`, [bookA]);
    expect(r.rows[0].title).toBe("Livro da A");
  });

  it("não deixa inserir uma linha em nome de outro usuário", async () => {
    await expect(asRole(userB, (q) => q(`INSERT INTO highlights (user_id, book_id, anchor, text) VALUES ($1,$2,'{}','x')`, [userA, bookA]))).rejects.toThrow(/row-level security/);
  });
});
