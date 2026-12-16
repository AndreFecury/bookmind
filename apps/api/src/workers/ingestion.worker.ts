import PgBoss from "pg-boss";
import type { Db, Logger, Storage } from "../types/infra";
import { withUser } from "../types/infra";
import { chunkBook, extractEpub, extractTxt, type ExtractedBook } from "../rag/chunker";
import { EmbeddingError, type EmbeddingService } from "../rag/embedding.service";

export const INGEST_QUEUE = "ingest-book";

export interface IngestJob { bookId: string; userId: string }

export interface IngestDeps {
  boss: PgBoss;
  db: Db;
  storage: Storage;
  embeddings: EmbeddingService;
  log: Logger;
}

const MAX_BOOK_BYTES = 100 * 1024 * 1024;

/** Opções de retry por job (em pg-boss v10 elas vão no send, não no createQueue). */
export const INGEST_SEND_OPTIONS = { retryLimit: 3, retryDelay: 30, retryBackoff: true, expireInSeconds: 60 * 30 } as const;

/** Fila real (pg-boss). Nos testes entra uma fila que processa na hora. */
export function pgBossQueue(boss: PgBoss) {
  return {
    async enqueue(job: IngestJob) {
      await boss.send(INGEST_QUEUE, job, { ...INGEST_SEND_OPTIONS, singletonKey: job.bookId });
    },
  };
}

export async function registerIngestionWorker(deps: IngestDeps) {
  const { boss, log } = deps;
  await boss.createQueue(INGEST_QUEUE);
  // Concorrência baixa: parsing é CPU-bound e embeddings têm rate limit.
  await boss.work<IngestJob>(INGEST_QUEUE, { batchSize: 1, pollingIntervalSeconds: 2 }, async ([job]) => {
    await runIngestJob(deps, job!.data, log);
  });
}

/** Corpo do job. Falha permanente é consumida (não relança); falha transitória relança para o pg-boss reagendar. */
export async function runIngestJob(deps: Omit<IngestDeps, "boss"> & { boss?: PgBoss }, job: IngestJob, log: Logger = deps.log) {
  const { bookId, userId } = job;
  const t0 = Date.now();
  try {
    await processBook(deps, bookId, userId);
    log.info({ bookId, userId, ms: Date.now() - t0 }, "ingest.done");
  } catch (e) {
    const permanent = e instanceof PermanentIngestError;
    log.error({ bookId, userId, permanent, err: (e as Error).message }, "ingest.failed"); // sem conteúdo do livro
    if (e instanceof IndexingFailed) {
      // Bug #2 corrigido: o texto já está legível, então o livro continua "ready_to_read".
      // A UI mostra "indexação de IA falhou, tentar de novo" (ingest_error preenchido).
      await setStatus(deps.db, userId, bookId, "ready_to_read", undefined, "AI indexing failed. Try again.");
      if (e.retryable) throw e.cause; // erro transitório (429/5xx/rede): o pg-boss tenta de novo
      return;
    }
    await setStatus(deps.db, userId, bookId, "failed", undefined, userFacingError(e));
    if (permanent) return; // consome o job sem relançar
    throw e;               // deixa o pg-boss reagendar
  }
}

/** Falha na fase 2 (embeddings), depois de o livro já estar legível. */
export class IndexingFailed extends Error {
  constructor(readonly cause: unknown, readonly retryable: boolean) { super("indexing failed"); }
}

export class PermanentIngestError extends Error {}

function userFacingError(e: unknown): string {
  // Nunca vaza detalhes técnicos para o usuário final.
  if (e instanceof PermanentIngestError) return e.message;
  return "Your book couldn't be processed. Try again.";
}

async function processBook({ db, storage, embeddings, log }: Omit<IngestDeps, "boss">, bookId: string, userId: string) {
  /* ---------- Fase 1: extração (o livro abre para leitura ao final) ---------- */
  const book = await withUser(db, userId, async (tx) => {
    const r = await tx.query(`SELECT format, storage_key, title, ingest_status FROM books WHERE id=$1 AND user_id=$2`, [bookId, userId]);
    return r.rows[0] as { format: "epub" | "txt" | "pdf"; storage_key: string; title: string; ingest_status: string } | undefined;
  });
  if (!book) throw new PermanentIngestError("Book not found.");
  if (book.ingest_status === "ready") return; // idempotência: reentrega do job
  if (book.format === "pdf") throw new PermanentIngestError("PDF import isn't supported yet.");

  await setStatus(db, userId, bookId, "extracting", 0.02);

  const raw = await storage.getObject(book.storage_key);
  if (raw.length > MAX_BOOK_BYTES) throw new PermanentIngestError("File is too large.");

  let extracted: ExtractedBook;
  try {
    extracted = book.format === "epub" ? extractEpub(raw, book.title) : extractTxt(raw, book.title);
  } catch (e) {
    log.warn({ bookId, err: (e as Error).message }, "ingest.extract_failed");
    throw new PermanentIngestError("This file couldn't be read. It may be damaged or protected.");
  }
  if (extracted.fullText.length < 500) throw new PermanentIngestError("This book has too little readable text.");

  const chunks = chunkBook(extracted);
  await setStatus(db, userId, bookId, "extracting", 0.15);

  // Persiste capítulos e chunks SEM embedding, tudo numa transação.
  // Reprocessar apaga o que existia (idempotente).
  const chunkIds: string[] = [];
  await withUser(db, userId, async (tx) => {
    await tx.query(`DELETE FROM book_chunks WHERE book_id=$1 AND user_id=$2`, [bookId, userId]);
    await tx.query(`DELETE FROM chapters WHERE book_id=$1 AND user_id=$2`, [bookId, userId]);

    const chapterIds = new Map<number, string>();
    for (const c of extracted.chapters) {
      const r = await tx.query(
        `INSERT INTO chapters (book_id,user_id,idx,title,href,char_start,char_end) VALUES ($1,$2,$3,$4,$5,$6,$7) RETURNING id`,
        [bookId, userId, c.idx, c.title, c.href, c.charStart, c.charEnd],
      );
      chapterIds.set(c.idx, r.rows[0].id);
    }

    // Inserção em lotes; tsv calculado no banco.
    const BATCH = 200;
    for (let i = 0; i < chunks.length; i += BATCH) {
      const slice = chunks.slice(i, i + BATCH);
      const values: unknown[] = [];
      const rowsSql = slice.map((c, j) => {
        const o = j * 9;
        values.push(bookId, userId, chapterIds.get(c.chapterIdx), c.chunkIndex, c.text, c.charStart, c.charEnd, c.tokenCount, c.text);
        return `($${o + 1},$${o + 2},$${o + 3},$${o + 4},$${o + 5},$${o + 6},$${o + 7},$${o + 8}, to_tsvector('simple', $${o + 9}))`;
      });
      const r = await tx.query(
        `INSERT INTO book_chunks (book_id,user_id,chapter_id,chunk_index,text,char_start,char_end,token_count,tsv)
         VALUES ${rowsSql.join(",")} RETURNING id`,
        values,
      );
      chunkIds.push(...r.rows.map((x: any) => x.id));
    }

    await tx.query(
      `UPDATE books SET title=COALESCE(NULLIF($3,''),title), author=COALESCE($4,author), total_chars=$5,
              ingest_status='ready_to_read', ingest_progress=0.2, ingest_error=NULL WHERE id=$1 AND user_id=$2`,
      [bookId, userId, extracted.title ?? "", extracted.author, extracted.fullText.length],
    );
  });

  // Texto normalizado fica no storage: é a fonte dos offsets de TXT e das citações.
  const normalizedKey = `users/${userId}/books/${bookId}/normalized.txt`;
  await storage.putObject(normalizedKey, extracted.fullText, "text/plain; charset=utf-8");
  await withUser(db, userId, (tx) => tx.query(`UPDATE books SET normalized_key=$3 WHERE id=$1 AND user_id=$2`, [bookId, userId, normalizedKey]));

  /* ---------- Fase 2: embeddings (em background, o usuário já pode ler) ---------- */
  await setStatus(db, userId, bookId, "embedding", 0.2);
  let tokensUsed = 0;
  try {
    // Só embarca o que ainda não tem vetor do modelo atual (retomada após falha parcial).
    const texts = chunks.map((c) => c.text);
    let lastReported = 0;
    const emb = await embeddings.embedDocuments(texts, async (done, total) => {
      const p = 0.2 + 0.78 * (done / total);
      if (p - lastReported >= 0.05 || done === total) {
        lastReported = p;
        await setStatus(db, userId, bookId, "embedding", p);
      }
    });

    const { vectors } = emb;
    tokensUsed = emb.tokensUsed;

    await withUser(db, userId, async (tx) => {
      const BATCH = 100;
      for (let i = 0; i < chunkIds.length; i += BATCH) {
        const ids = chunkIds.slice(i, i + BATCH);
        const vecs = vectors.slice(i, i + BATCH).map((v) => `[${v.join(",")}]`);
        await tx.query(
          `UPDATE book_chunks AS c SET embedding = d.v::vector, embedding_model = $3
           FROM (SELECT unnest($1::uuid[]) AS id, unnest($2::text[]) AS v) d
           WHERE c.id = d.id AND c.user_id = $4`,
          [ids, vecs, embeddings.model, userId],
        );
      }
      await tx.query(`UPDATE books SET ingest_status='ready', ingest_progress=1, ingest_error=NULL WHERE id=$1 AND user_id=$2`, [bookId, userId]);
    });
  } catch (e) {
    // Não deixa o livro "failed": o texto já abre para leitura.
    const retryable = e instanceof EmbeddingError ? e.retryable : true;
    throw new IndexingFailed(e, retryable);
  }

  log.info({ bookId, userId, chunks: chunks.length, embeddingTokens: tokensUsed, model: embeddings.model }, "ingest.embedded");
}

async function setStatus(db: Db, userId: string, bookId: string, status: string, progress?: number, error?: string) {
  // withUser (e não db.query direto): com uma role sem BYPASSRLS, o UPDATE sem app.user_id não acharia a linha.
  await withUser(db, userId, (tx) => tx.query(
    `UPDATE books SET ingest_status=$3, ingest_progress=COALESCE($4, ingest_progress), ingest_error=$5 WHERE id=$1 AND user_id=$2`,
    [bookId, userId, status, progress ?? null, error ?? null],
  ));
}
