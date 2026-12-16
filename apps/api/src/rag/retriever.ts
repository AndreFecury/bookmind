import type { Db } from "../types/infra";
import type { EmbeddingService } from "./embedding.service";

export interface RetrievedChunk {
  chunkId: string;
  chapterId: string;
  chapterIdx: number;
  chapterTitle: string;
  chapterHref: string | null;
  chunkIndex: number;
  text: string;
  charStart: number;
  charEnd: number;
  score: number;          // RRF (só serve para ordenar)
  sources: { vector?: number; keyword?: number }; // rank em cada busca (1-based)
}

export interface RetrieveParams {
  userId: string;
  bookId: string;
  query: string;
  topK?: number;                 // resultado final
  candidatePool?: number;        // candidatos por busca antes do RRF
  chapterIdx?: number;           // restringe a um capítulo (opcional)
  rrfK?: number;                 // constante do RRF
}

const DEFAULTS = { topK: 8, candidatePool: 40, rrfK: 60 };

/** Converte texto livre em tsquery segura (OR entre termos, sem sintaxe do usuário). */
export function toTsQuery(q: string): string | null {
  const terms = [...new Set((q.toLowerCase().match(/[\p{L}\p{N}]{3,}/gu) ?? []))].slice(0, 16);
  if (terms.length === 0) return null;
  return terms.map((t) => `${t.replace(/'/g, "")}:*`).join(" | ");
}

export class HybridRetriever {
  constructor(private readonly db: Db, private readonly embeddings: EmbeddingService) {}

  async retrieve(p: RetrieveParams): Promise<{ chunks: RetrievedChunk[]; embeddingTokens: number }> {
    const topK = p.topK ?? DEFAULTS.topK;
    const pool = p.candidatePool ?? DEFAULTS.candidatePool;
    const rrfK = p.rrfK ?? DEFAULTS.rrfK;

    const { vector, tokensUsed } = await this.embeddings.embedQuery(p.query);
    const tsq = toTsQuery(p.query);

    // Uma única query executa as duas buscas e funde por RRF no banco.
    // user_id + book_id SEMPRE presentes (isolamento explícito, além de RLS).
    //
    // Bug #1 (HANDOFF) corrigido: a guarda do tsquery agora é `$7::text <> ''` (passamos '' quando a
    // query não tem termos) e o to_tsquery recebe NULLIF($7,''), então nunca é avaliado com texto vazio.
    const sql = `
      WITH vec AS (
        SELECT c.id, ROW_NUMBER() OVER (ORDER BY c.embedding <=> $3::vector) AS rnk
        FROM book_chunks c
        WHERE c.user_id = $1 AND c.book_id = $2
          AND c.embedding IS NOT NULL
          AND c.embedding_model = $4
          AND ($6::int IS NULL OR c.chapter_id IN (SELECT id FROM chapters WHERE book_id = $2 AND idx = $6))
        ORDER BY c.embedding <=> $3::vector
        LIMIT $5
      ),
      kw AS (
        SELECT c.id, ROW_NUMBER() OVER (ORDER BY ts_rank_cd(c.tsv, q.query) DESC) AS rnk
        FROM book_chunks c, to_tsquery('simple', NULLIF($7::text, '')) AS q(query)
        WHERE $7::text <> ''
          AND c.user_id = $1 AND c.book_id = $2
          AND c.tsv @@ q.query
          AND ($6::int IS NULL OR c.chapter_id IN (SELECT id FROM chapters WHERE book_id = $2 AND idx = $6))
        ORDER BY ts_rank_cd(c.tsv, q.query) DESC
        LIMIT $5
      ),
      fused AS (
        SELECT COALESCE(vec.id, kw.id) AS id,
               COALESCE(1.0 / ($8 + vec.rnk), 0) + COALESCE(1.0 / ($8 + kw.rnk), 0) AS score,
               vec.rnk AS vrank, kw.rnk AS krank
        FROM vec FULL OUTER JOIN kw ON vec.id = kw.id
      )
      SELECT c.id AS "chunkId", c.chapter_id AS "chapterId", ch.idx AS "chapterIdx",
             ch.title AS "chapterTitle", ch.href AS "chapterHref",
             c.chunk_index AS "chunkIndex", c.text, c.char_start AS "charStart", c.char_end AS "charEnd",
             f.score, f.vrank, f.krank
      FROM fused f
      JOIN book_chunks c ON c.id = f.id
      JOIN chapters ch ON ch.id = c.chapter_id
      ORDER BY f.score DESC, c.chunk_index ASC
      LIMIT $9`;

    // Sem termos úteis passamos '' e a busca por palavra-chave fica vazia; só a busca vetorial responde.
    const { rows } = await this.db.query(sql, [
      p.userId,
      p.bookId,
      toPgVector(vector),
      this.embeddings.model,
      pool,
      p.chapterIdx ?? null,
      tsq ?? "",
      rrfK,
      topK,
    ]);

    const chunks: RetrievedChunk[] = rows.map((r: any) => ({
      chunkId: r.chunkId,
      chapterId: r.chapterId,
      chapterIdx: r.chapterIdx,
      chapterTitle: r.chapterTitle,
      chapterHref: r.chapterHref,
      chunkIndex: r.chunkIndex,
      text: r.text,
      charStart: r.charStart,
      charEnd: r.charEnd,
      score: Number(r.score),
      sources: {
        ...(r.vrank != null ? { vector: Number(r.vrank) } : {}),
        ...(r.krank != null ? { keyword: Number(r.krank) } : {}),
      },
    }));
    return { chunks, embeddingTokens: tokensUsed };
  }
}

export function toPgVector(v: number[]): string {
  return `[${v.join(",")}]`;
}
