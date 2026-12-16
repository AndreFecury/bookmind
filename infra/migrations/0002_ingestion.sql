-- Capítulos extraídos na fase 1 (o livro já abre para leitura com isso).
CREATE TABLE IF NOT EXISTS chapters (
  id            uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  book_id       uuid NOT NULL REFERENCES books(id) ON DELETE CASCADE,
  user_id       uuid NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  idx           int  NOT NULL,
  title         text NOT NULL,
  href          text,                       -- EPUB: href do spine item
  char_start    int  NOT NULL DEFAULT 0,    -- offset no texto normalizado do livro
  char_end      int  NOT NULL DEFAULT 0,
  UNIQUE (book_id, idx)
);
CREATE INDEX IF NOT EXISTS chapters_book_idx ON chapters (book_id, idx);

-- Ajustes em book_chunks para busca híbrida e rastreabilidade de citações.
ALTER TABLE book_chunks
  ADD COLUMN IF NOT EXISTS user_id         uuid REFERENCES users(id) ON DELETE CASCADE,
  ADD COLUMN IF NOT EXISTS chapter_id      uuid REFERENCES chapters(id) ON DELETE CASCADE,
  ADD COLUMN IF NOT EXISTS chunk_index     int,
  ADD COLUMN IF NOT EXISTS char_start      int,
  ADD COLUMN IF NOT EXISTS char_end        int,
  ADD COLUMN IF NOT EXISTS token_count     int,
  ADD COLUMN IF NOT EXISTS embedding_model text,
  ADD COLUMN IF NOT EXISTS tsv             tsvector;

-- Config 'simple' evita stemming errado em livros multilíngues.
-- Se você só indexa PT, troque por 'portuguese'.
CREATE INDEX IF NOT EXISTS book_chunks_tsv_idx ON book_chunks USING gin (tsv);
CREATE INDEX IF NOT EXISTS book_chunks_book_idx ON book_chunks (book_id, chunk_index);

-- Estado do processamento (progresso real para a UI).
ALTER TABLE books
  ADD COLUMN IF NOT EXISTS ingest_status   text NOT NULL DEFAULT 'pending'
    CHECK (ingest_status IN ('pending','extracting','ready_to_read','embedding','ready','failed')),
  ADD COLUMN IF NOT EXISTS ingest_progress real NOT NULL DEFAULT 0,
  ADD COLUMN IF NOT EXISTS ingest_error    text,
  ADD COLUMN IF NOT EXISTS format          text CHECK (format IN ('epub','txt','pdf')),
  ADD COLUMN IF NOT EXISTS storage_key     text,
  ADD COLUMN IF NOT EXISTS normalized_key  text,   -- texto normalizado (para TXT e offsets)
  ADD COLUMN IF NOT EXISTS total_chars     int;

-- RLS de defesa em profundidade. A API deve setar app.user_id por transação.
ALTER TABLE chapters    ENABLE ROW LEVEL SECURITY;
ALTER TABLE book_chunks ENABLE ROW LEVEL SECURITY;

DROP POLICY IF EXISTS chapters_owner ON chapters;
CREATE POLICY chapters_owner ON chapters
  USING (user_id = NULLIF(current_setting('app.user_id', true), '')::uuid);

DROP POLICY IF EXISTS chunks_owner ON book_chunks;
CREATE POLICY chunks_owner ON book_chunks
  USING (user_id = NULLIF(current_setting('app.user_id', true), '')::uuid);

-- Necessário para o endpoint PUT /books/:id/progress (ver HANDOFF.md)
ALTER TABLE books
  ADD COLUMN IF NOT EXISTS position jsonb,
  ADD COLUMN IF NOT EXISTS percent  real DEFAULT 0;
