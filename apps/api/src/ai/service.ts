import type { AiStreamEvent, AskBody, ExplainBody } from "@bookmind/shared/schemas";
import type { Db, Logger, Storage } from "../types/infra";
import { withUser } from "../types/infra";
import type { HybridRetriever } from "../rag/retriever";
import { holdIncompleteCitation, resolveAnswer, type Source } from "./citations";
import { neighborContext } from "./context";
import type { LlmProvider } from "./llm";
import { LlmError } from "./llm";
import { SYSTEM_PROMPT, askPrompt, explainPrompt } from "./prompts";

export class AiNotReady extends Error {}
export class AiBookNotFound extends Error {}

type Emit = (ev: AiStreamEvent) => void | Promise<void>;

interface BookRow {
  id: string;
  ingest_status: string;
  normalized_key: string | null;
  total_chars: number | null;
}

export class AiService {
  constructor(
    private readonly deps: { db: Db; storage: Storage; retriever: HybridRetriever; llm: LlmProvider; log: Logger },
  ) {}

  private async book(userId: string, bookId: string): Promise<BookRow> {
    const row = await withUser(this.deps.db, userId, async (tx) => {
      const r = await tx.query(`SELECT id, ingest_status, normalized_key, total_chars FROM books WHERE id=$1 AND user_id=$2 AND deleted_at IS NULL`, [bookId, userId]);
      return r.rows[0] as BookRow | undefined;
    });
    if (!row) throw new AiBookNotFound();
    return row;
  }

  /** Explicar/Simplificar a seleção. Modelo rápido, contexto = seleção + parágrafos vizinhos, sem retrieval. */
  async explain(userId: string, bookId: string, body: ExplainBody, emit: Emit, signal?: AbortSignal) {
    const book = await this.book(userId, bookId);
    if (!book.normalized_key) throw new AiNotReady("O livro ainda está sendo preparado.");
    const full = (await this.deps.storage.getObject(book.normalized_key)).toString("utf8");

    const anchor = body.anchor?.kind === "txt" ? body.anchor : undefined;
    const ctx = neighborContext(full, body.text, { start: anchor?.start, end: anchor?.end, clientContext: body.context });
    // Não achou no texto do livro (EPUB com diferenças de espaçamento): usa o parágrafo enviado pelo leitor.
    const before = ctx.start == null ? "" : ctx.before;
    const after = ctx.start == null ? "" : ctx.after;
    const clientContext = ctx.start == null ? (body.context ?? "") : "";

    const { content, sources } = explainPrompt(body.action, { before: before || clientContext, selection: ctx.selection, after });

    // Resolve onde cada fonte está no livro (o servidor, não o modelo, diz o capítulo e o offset).
    const chapters = await this.chapters(userId, bookId);
    const place = (start: number | null) => chapters.find((c) => start != null && start >= c.charStart && start < c.charEnd) ?? null;
    const located: Source[] = sources.map((s, i) => {
      let start: number | null = null;
      let end: number | null = null;
      if (ctx.start != null) {
        if (i === 0) { start = ctx.start; end = ctx.end!; }
        else if (s.text === (before || clientContext)) { start = Math.max(0, ctx.start - s.text.length); end = ctx.start; }
        else { start = ctx.end!; end = ctx.end! + s.text.length; }
      }
      const ch = place(start);
      return { ...s, chapterIdx: ch?.idx ?? 0, chapterTitle: ch?.title ?? "", charStart: start ?? 0, charEnd: end ?? 0 };
    });

    await this.run({ tier: "fast", userMessage: content, sources: located, totalChars: book.total_chars ?? 0, emit, signal, maxTokens: 600, kind: body.action });
  }

  /** Perguntar ao livro: RAG híbrido + modelo forte, citações resolvidas pelo backend. */
  async ask(userId: string, bookId: string, body: AskBody, emit: Emit, signal?: AbortSignal) {
    const book = await this.book(userId, bookId);
    if (book.ingest_status !== "ready") throw new AiNotReady("A indexação de IA deste livro ainda não terminou.");
    const { chunks, embeddingTokens } = await this.deps.retriever.retrieve({ userId, bookId, query: body.question, topK: 6 });
    this.deps.log.info({ bookId, userId, embeddingTokens, retrieved: chunks.length }, "ask.retrieved");

    const sources: Source[] = chunks.map((c, i) => ({
      id: `S${i + 1}`,
      chapterIdx: c.chapterIdx,
      chapterTitle: c.chapterTitle,
      charStart: c.charStart,
      charEnd: c.charEnd,
      text: c.text,
    }));
    await this.run({ tier: "strong", userMessage: askPrompt(body.question, sources), sources, totalChars: book.total_chars ?? 0, emit, signal, maxTokens: 900, kind: "ask" });
  }

  private async chapters(userId: string, bookId: string) {
    return withUser(this.deps.db, userId, async (tx) => {
      const r = await tx.query(`SELECT idx, title, char_start AS "charStart", char_end AS "charEnd" FROM chapters WHERE book_id=$1 AND user_id=$2 ORDER BY idx`, [bookId, userId]);
      return r.rows as { idx: number; title: string; charStart: number; charEnd: number }[];
    });
  }

  private async run(p: {
    tier: "fast" | "strong"; userMessage: string; sources: Source[]; totalChars: number; emit: Emit;
    signal?: AbortSignal; maxTokens: number; kind: string;
  }) {
    let raw = "";
    let held = "";
    let usage = { inputTokens: 0, outputTokens: 0 };
    try {
      for await (const chunk of this.deps.llm.stream({ tier: p.tier, system: SYSTEM_PROMPT, messages: [{ role: "user", content: p.userMessage }], maxTokens: p.maxTokens, signal: p.signal })) {
        if (p.signal?.aborted) return;
        if (chunk.type === "usage") { usage = chunk; continue; }
        raw += chunk.text;
        const { safe, held: h } = holdIncompleteCitation(held + chunk.text);
        held = h;
        if (safe) await p.emit({ event: "delta", data: { text: safe } });
      }
      if (held) await p.emit({ event: "delta", data: { text: held } });
      const final = resolveAnswer(raw, p.sources, p.totalChars);
      await p.emit({ event: "final", data: final });
      // Só contagem de tokens: o conteúdo do livro e da conversa nunca vai para o log.
      this.deps.log.info({ kind: p.kind, tier: p.tier, provider: this.deps.llm.name, ...usage, discarded: final.discardedCitationIds.length }, "ai.usage");
    } catch (e) {
      this.deps.log.error({ kind: p.kind, err: e instanceof LlmError ? e.message : (e as Error).message }, "ai.failed");
      await p.emit({ event: "error", data: { message: "Não consegui gerar a resposta agora. Tente de novo." } });
    }
    await p.emit({ event: "done", data: {} });
  }
}
