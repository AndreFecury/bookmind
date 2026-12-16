import { randomUUID } from "node:crypto";
import type { BookDetail, BookSummary, ReadingPositionDto } from "@bookmind/shared/schemas";
import type { Db, Storage } from "../types/infra";
import { withUser } from "../types/infra";
import { detectFormat, titleFromFilename } from "./validate";
import { INGEST_QUEUE, type IngestJob } from "../workers/ingestion.worker";

export interface IngestQueue {
  enqueue(job: IngestJob): Promise<void>;
}

export class BookNotFound extends Error {}

const COLS = `id, title, author, format, ingest_status, ingest_progress, ingest_error, position, percent, created_at`;

function toSummary(r: any): BookSummary {
  return {
    id: r.id,
    title: r.title,
    author: r.author,
    format: r.format,
    ingestStatus: r.ingest_status,
    ingestProgress: Number(r.ingest_progress),
    // "indexação de IA falhou, tentar de novo": o texto está legível, mas os embeddings não saíram.
    indexingFailed: r.ingest_status === "ready_to_read" && !!r.ingest_error,
    percent: Number(r.percent ?? 0),
    createdAt: new Date(r.created_at).toISOString(),
  };
}

export class BookService {
  constructor(private readonly db: Db, private readonly storage: Storage, private readonly queue: IngestQueue) {}

  async create(userId: string, file: { buffer: Buffer; filename?: string }): Promise<BookSummary> {
    const format = detectFormat(file.buffer);
    const id = randomUUID();
    const key = `users/${userId}/books/${id}/original.${format}`;
    await this.storage.putObject(key, file.buffer, format === "epub" ? "application/epub+zip" : "text/plain; charset=utf-8");
    const row = await withUser(this.db, userId, async (tx) => {
      const r = await tx.query(
        `INSERT INTO books (id, user_id, title, format, storage_key, ingest_status) VALUES ($1,$2,$3,$4,$5,'pending') RETURNING ${COLS}`,
        [id, userId, titleFromFilename(file.filename), format, key]);
      return r.rows[0];
    });
    await this.queue.enqueue({ bookId: id, userId });
    return toSummary(row);
  }

  async list(userId: string): Promise<BookSummary[]> {
    return withUser(this.db, userId, async (tx) => {
      const r = await tx.query(`SELECT ${COLS} FROM books WHERE user_id = $1 AND deleted_at IS NULL ORDER BY created_at DESC`, [userId]);
      return r.rows.map(toSummary);
    });
  }

  async get(userId: string, bookId: string): Promise<BookDetail> {
    const row = await this.row(userId, bookId);
    return { ...toSummary(row), position: (row.position as ReadingPositionDto | null) ?? null };
  }

  /** EPUB: URL assinada do arquivo. TXT: texto normalizado + capítulos (offsets). */
  async fileUrl(userId: string, bookId: string, ttlSeconds = 300) {
    const row = await this.row(userId, bookId);
    if (row.ingest_status === "pending" || row.ingest_status === "extracting" || (row.ingest_status === "failed" && !row.normalized_key)) {
      return { status: row.ingest_status as string, error: (row.ingest_error as string | null) ?? null };
    }
    if (row.format === "epub") {
      return { kind: "epub" as const, url: await this.storage.getSignedUrl(row.storage_key, ttlSeconds) };
    }
    const text = (await this.storage.getObject(row.normalized_key)).toString("utf8");
    const chapters = await withUser(this.db, userId, async (tx) => {
      const r = await tx.query(`SELECT title, char_start AS start, char_end AS end FROM chapters WHERE book_id=$1 AND user_id=$2 ORDER BY idx`, [bookId, userId]);
      return r.rows as { title: string; start: number; end: number }[];
    });
    return { kind: "txt" as const, text, chapters };
  }

  async saveProgress(userId: string, bookId: string, position: ReadingPositionDto): Promise<void> {
    const n = await withUser(this.db, userId, async (tx) => {
      const r = await tx.query(
        `UPDATE books SET position = $3::jsonb, percent = $4, updated_at = now() WHERE id=$1 AND user_id=$2 AND deleted_at IS NULL`,
        [bookId, userId, JSON.stringify(position), position.percent]);
      return r.rowCount ?? 0;
    });
    if (n === 0) throw new BookNotFound();
  }

  /** Exclusão definitiva: linhas (cascade) e arquivos. */
  async remove(userId: string, bookId: string): Promise<void> {
    const n = await withUser(this.db, userId, async (tx) => {
      const r = await tx.query(`DELETE FROM books WHERE id=$1 AND user_id=$2`, [bookId, userId]);
      return r.rowCount ?? 0;
    });
    if (n === 0) throw new BookNotFound();
    await this.storage.deletePrefix(`users/${userId}/books/${bookId}`);
  }

  /** Dispara de novo a indexação de IA (livro com `indexingFailed`). */
  async retryIndexing(userId: string, bookId: string): Promise<void> {
    await this.row(userId, bookId);
    await this.queue.enqueue({ bookId, userId });
  }

  private async row(userId: string, bookId: string) {
    // user_id SEMPRE no filtro (RLS é a segunda barreira). Livro de outro usuário = "não encontrado".
    const row = await withUser(this.db, userId, async (tx) => {
      const r = await tx.query(`SELECT ${COLS}, storage_key, normalized_key FROM books WHERE id=$1 AND user_id=$2 AND deleted_at IS NULL`, [bookId, userId]);
      return r.rows[0];
    });
    if (!row) throw new BookNotFound();
    return row;
  }
}

export { INGEST_QUEUE };
