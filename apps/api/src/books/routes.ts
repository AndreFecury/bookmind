import type { FastifyInstance, FastifyReply, FastifyRequest } from "fastify";
import { z } from "zod";
import { progressBody } from "@bookmind/shared/schemas";
import { BookNotFound, type BookService } from "./service";
import { UploadRejected } from "./validate";
import type { LocalStorage } from "../storage/local";

const idParam = z.object({ id: z.string().uuid() });

export function bookRoutes(
  books: BookService,
  auth: (req: FastifyRequest, reply: FastifyReply) => Promise<unknown>,
  opts: { local?: LocalStorage } = {},
) {
  return async (app: FastifyInstance) => {
    // Download de arquivos do storage local por URL assinada (HMAC + expiração). Sem login: a assinatura é a autorização.
    if (opts.local) {
      const local = opts.local;
      app.get("/files", async (req, reply) => {
        const q = z.object({ key: z.string().max(500), exp: z.coerce.number(), sig: z.string().max(200) }).safeParse(req.query);
        if (!q.success || !local.verify(q.data.key, q.data.exp, q.data.sig)) return reply.code(403).send({ error: "forbidden" });
        try {
          const buf = await local.getObject(q.data.key);
          return reply.header("content-type", "application/octet-stream").header("cache-control", "private, no-store").send(buf);
        } catch { return reply.code(404).send({ error: "not_found" }); }
      });
    }

    app.register(async (priv) => {
      priv.addHook("preHandler", auth);
      priv.setErrorHandler((err, _req, reply) => {
        if (err instanceof BookNotFound) return reply.code(404).send({ error: "not_found", message: "Livro não encontrado." });
        if (err instanceof UploadRejected) return reply.code(415).send({ error: "unsupported_file", message: err.message });
        throw err;
      });

      priv.post("/books", async (req, reply) => {
        if (!req.isMultipart()) return reply.code(400).send({ error: "no_file", message: "Envie um arquivo EPUB ou TXT." });
        const file = await req.file();
        if (!file) return reply.code(400).send({ error: "no_file", message: "Envie um arquivo EPUB ou TXT." });
        const buffer = await file.toBuffer(); // estoura com 413 acima do limite de upload
        if (file.file.truncated) return reply.code(413).send({ error: "too_large", message: "Arquivo grande demais." });
        const book = await books.create(req.userId, { buffer, filename: file.filename });
        return reply.code(201).send(book);
      });

      priv.get("/books", async (req) => books.list(req.userId));

      priv.get("/books/:id", async (req) => books.get(req.userId, idParam.parse(req.params).id));

      priv.get("/books/:id/file-url", async (req) => books.fileUrl(req.userId, idParam.parse(req.params).id));

      priv.put("/books/:id/progress", async (req, reply) => {
        const { id } = idParam.parse(req.params);
        const { position } = progressBody.parse(req.body);
        await books.saveProgress(req.userId, id, position);
        return reply.code(204).send();
      });

      priv.post("/books/:id/reindex", async (req, reply) => {
        await books.retryIndexing(req.userId, idParam.parse(req.params).id);
        return reply.code(202).send({ ok: true });
      });

      priv.delete("/books/:id", async (req, reply) => {
        await books.remove(req.userId, idParam.parse(req.params).id);
        return reply.code(204).send();
      });
    });
  };
}
