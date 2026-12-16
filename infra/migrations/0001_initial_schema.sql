-- Esquema inicial: usuários, sessões, livros, chunks e destaques.
-- A migration 0002 acrescenta capítulos, colunas de ingestão e RLS de chapters/book_chunks.
CREATE EXTENSION IF NOT EXISTS vector;

CREATE TABLE users (
  id            uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  email         text NOT NULL,
  password_hash text NOT NULL,
  created_at    timestamptz NOT NULL DEFAULT now()
);
CREATE UNIQUE INDEX users_email_uniq ON users (lower(email));

-- Refresh tokens rotativos. Guardamos só o HMAC do token; `family_id` permite revogar a cadeia
-- inteira quando um token já usado é reapresentado (reuso = possível roubo).
CREATE TABLE refresh_tokens (
  id          uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  user_id     uuid NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  family_id   uuid NOT NULL,
  token_hash  text NOT NULL UNIQUE,
  expires_at  timestamptz NOT NULL,
  used_at     timestamptz,
  revoked_at  timestamptz,
  created_at  timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX refresh_tokens_user_idx ON refresh_tokens (user_id);
CREATE INDEX refresh_tokens_family_idx ON refresh_tokens (family_id);

CREATE TABLE books (
  id          uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  user_id     uuid NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  title       text NOT NULL,
  author      text,
  created_at  timestamptz NOT NULL DEFAULT now(),
  updated_at  timestamptz NOT NULL DEFAULT now(),
  deleted_at  timestamptz
);
CREATE INDEX books_user_idx ON books (user_id, created_at DESC);

-- `embedding` fica aqui (dimensão fixa em 1024); a 0002 acrescenta `embedding_model` para reindexar.
CREATE TABLE book_chunks (
  id          uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  book_id     uuid NOT NULL REFERENCES books(id) ON DELETE CASCADE,
  text        text NOT NULL,
  embedding   vector(1024),
  created_at  timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX book_chunks_embedding_hnsw ON book_chunks USING hnsw (embedding vector_cosine_ops);

CREATE TABLE highlights (
  id          uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  user_id     uuid NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  book_id     uuid NOT NULL REFERENCES books(id) ON DELETE CASCADE,
  anchor      jsonb NOT NULL,                 -- EPUB: CFI; TXT: offsets de caractere
  text        text NOT NULL,
  color       text NOT NULL DEFAULT 'yellow',
  note        text,
  device_id   text,
  created_at  timestamptz NOT NULL DEFAULT now(),
  updated_at  timestamptz NOT NULL DEFAULT now(),
  deleted_at  timestamptz
);
CREATE INDEX highlights_book_idx ON highlights (book_id, created_at);

-- RLS (defesa em profundidade). A API seta app.user_id por transação (withUser).
-- NULLIF evita erro de cast quando a configuração está vazia fora de uma transação com usuário.
ALTER TABLE books      ENABLE ROW LEVEL SECURITY;
ALTER TABLE highlights ENABLE ROW LEVEL SECURITY;

CREATE POLICY books_owner ON books
  USING (user_id = NULLIF(current_setting('app.user_id', true), '')::uuid);
CREATE POLICY highlights_owner ON highlights
  USING (user_id = NULLIF(current_setting('app.user_id', true), '')::uuid);
