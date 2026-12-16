// Servidor Postgres de TESTE sem Docker: PGlite (Postgres compilado para WASM, com a extensão pgvector)
// exposto por socket. Serve só como alternativa local quando o Docker não está disponível.
// O CI e o docker-compose usam Postgres + pgvector de verdade.
import { PGlite } from "@electric-sql/pglite";
import { vector } from "@electric-sql/pglite-pgvector";
import { PGLiteSocketServer } from "@electric-sql/pglite-socket";

const port = Number(process.env.PGLITE_PORT ?? 54329);
const db = await PGlite.create({ extensions: { vector } });
await db.query("CREATE EXTENSION IF NOT EXISTS vector");
const server = new PGLiteSocketServer({ db, port, host: "127.0.0.1" });
await server.start();
console.log(`pglite pronto em postgres://postgres:postgres@127.0.0.1:${port}/postgres`);
process.on("SIGINT", async () => { await server.stop(); await db.close(); process.exit(0); });
