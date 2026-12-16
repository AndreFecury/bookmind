import type { FastifyInstance, FastifyReply, FastifyRequest } from "fastify";
import { z } from "zod";
import { askBody, explainBody, type AiStreamEvent } from "@bookmind/shared/schemas";
import { AiBookNotFound, AiNotReady, type AiService } from "./service";

const idParam = z.object({ id: z.string().uuid() });

/**
 * Executa `run` e transmite os eventos por SSE. O SSE só abre no primeiro evento: se o livro não existe
 * (404) ou ainda não está pronto (409), a resposta é um JSON normal, e não um fluxo vazio.
 */
async function stream(
  reply: FastifyReply,
  run: (emit: (ev: AiStreamEvent) => void, signal: AbortSignal) => Promise<void>,
) {
  const ac = new AbortController();
  const res = reply.raw;
  let opened = false;
  const open = () => {
    opened = true;
    reply.hijack();
    res.writeHead(200, {
      "content-type": "text/event-stream; charset=utf-8",
      "cache-control": "no-cache, no-transform",
      connection: "keep-alive",
      "x-accel-buffering": "no",
    });
    // Cliente fechou antes do fim: cancela a chamada ao LLM.
    res.on("close", () => { if (!res.writableFinished) ac.abort(); });
  };
  const emit = (ev: AiStreamEvent) => {
    if (!opened) open();
    if (!res.writableEnded) res.write(`event: ${ev.event}\ndata: ${JSON.stringify(ev.data)}\n\n`);
  };
  try {
    await run(emit, ac.signal);
  } catch (e) {
    if (opened) { emit({ event: "error", data: { message: "Não consegui gerar a resposta agora. Tente de novo." } }); }
    else if (e instanceof AiBookNotFound) return reply.code(404).send({ error: "not_found", message: "Livro não encontrado." });
    else if (e instanceof AiNotReady) return reply.code(409).send({ error: "not_ready", message: e.message });
    else throw e;
  } finally {
    if (opened && !res.writableEnded) res.end();
  }
}

export function aiRoutes(ai: AiService, auth: (req: FastifyRequest, reply: FastifyReply) => Promise<unknown>) {
  return async (app: FastifyInstance) => {
    app.addHook("preHandler", auth);

    app.post("/books/:id/explain", async (req, reply) => {
      const { id } = idParam.parse(req.params);
      const body = explainBody.parse(req.body);
      return stream(reply, (emit, signal) => ai.explain(req.userId, id, body, emit, signal));
    });

    app.post("/books/:id/ask", async (req, reply) => {
      const { id } = idParam.parse(req.params);
      const body = askBody.parse(req.body);
      return stream(reply, (emit, signal) => ai.ask(req.userId, id, body, emit, signal));
    });
  };
}
