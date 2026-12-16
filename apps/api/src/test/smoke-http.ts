// Fumaça por HTTP de verdade (socket, não inject): cadastro, upload, Explicar em streaming SSE.
// Uso: TEST_DB_MODE=pglite TEST_DATABASE_URL=... npx tsx src/test/smoke-http.ts
import { buildTestApp } from "./app";
import { createTestDb } from "./db";
import { makeTxt } from "./fixtures";

const db = await createTestDb();
const t = await buildTestApp(db);
await t.app.listen({ port: 3399, host: "127.0.0.1" });
const base = "http://127.0.0.1:3399";
try {
  const reg = await (await fetch(`${base}/auth/register`, { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ email: "smoke@exemplo.com", password: "senha-bem-longa-123" }) })).json() as any;
  const auth = { authorization: `Bearer ${reg.accessToken}` };
  const form = new FormData();
  form.append("file", new Blob([new Uint8Array(makeTxt())]), "livro.txt");
  const book = await (await fetch(`${base}/books`, { method: "POST", headers: auth, body: form })).json() as any;
  console.log("livro:", book.id, book.ingestStatus);
  const res = await fetch(`${base}/books/${book.id}/explain`, { method: "POST", headers: { ...auth, "content-type": "application/json" }, body: JSON.stringify({ text: "a disciplina diária constrói hábitos duradouros" }) });
  console.log("status:", res.status, res.headers.get("content-type"));
  const t0 = Date.now();
  const reader = res.body!.getReader();
  const dec = new TextDecoder();
  let n = 0;
  for (;;) {
    const { value, done } = await reader.read();
    if (done) break;
    const chunk = dec.decode(value);
    n++;
    for (const block of chunk.split("\n\n").filter(Boolean)) console.log(`+${Date.now() - t0}ms`, block.split("\n")[0], (block.split("\n")[1] ?? "").slice(0, 110));
  }
  console.log("chunks de rede recebidos:", n);
} finally {
  await t.close();
  await db.drop();
}
