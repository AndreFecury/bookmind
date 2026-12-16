# BookMind AI — HANDOFF

> Documento de transição entre chats/contas. Leia inteiro antes de qualquer alteração.
> Estado: ver "Estado atual" abaixo. As seções 5 a 7 descrevem o ponto de partida original e foram atualizadas onde o código mudou.

## Estado atual

Atualizado em 16/12/2026, depois da primeira execução (uma fatia vertical: importar → ler → selecionar → Explicar com citação verificável).

**Rodou e passou (provedores FAKE, sem chave):**
- `pnpm install`, `tsc --noEmit` (api, shared, mobile), `eslint` (api, shared, mobile).
- API: 67 testes (37 de unidade + 30 de integração contra Postgres com pgvector; localmente com PGlite, o CI usa `pgvector/pgvector:pg16`). Inclui: auth com refresh rotativo e detecção de reuso, upload validado por conteúdo, ingestão de EPUB e TXT, Explicar e Perguntar em SSE, citações (ID inexistente descartado), isolamento entre usuários em todas as rotas e RLS com role restrita.
- Fumaça por socket HTTP real do Explicar (SSE).
- Mobile: `tsc` sem erros, `vitest` do parser de SSE e `expo prebuild --platform android`.

**CI (GitHub Actions):** verde com Postgres + pgvector de verdade (`pgvector/pgvector:pg16`): install, typecheck, lint, 67 testes e build da API.

**NÃO executado:** app em aparelho/emulador; LLM e embeddings reais; `pg-boss` contra Postgres real (nos testes a fila processa na hora); imagem Docker da API.

**Bugs do HANDOFF original:**
1. Guarda do tsquery: corrigida (`$7::text <> ''` + `NULLIF`), com teste de unidade (`toTsQuery("e o?") === null`) e de integração. Observação: no Postgres 17 (PGlite), `to_tsquery('simple','')` só emite um aviso e não lança erro; a guarda antiga estava semanticamente errada, mas o erro não reproduziu.
2. Status na falha de embeddings: corrigido. O livro continua `ready_to_read` com `ingest_error` preenchido; a API expõe `indexingFailed`; `POST /books/:id/reindex` tenta de novo. Teste cobre o ciclo completo.
6. `contextMenuHidden` **não existe** no `react-native-webview` 14 (erro de tipo). Foi removido; `menuItems={[]}` ficou. Precisa conferir em aparelho se o menu nativo do Android ainda aparece.
10. `setStatus` agora usa `withUser`: com uma role sem `BYPASSRLS`, o UPDATE sem `app.user_id` não encontraria a linha.

**Descobertas ao rodar:** `expo-file-system` do SDK 58 moveu a API antiga para `expo-file-system/legacy`; `react-native-webview` 14 tipa `WebView` como function component (wrapper em `features/reader/WebView.ts`); pg-boss v10 recebe as opções de retry no `send`, não no `createQueue`.

**Mudanças de decisão:** provedores `fake` (padrão) no lugar de `mock`; `EMBEDDING_DIMENSIONS` precisa ser 1024 (validado no boot); `GET /books/:id/file-url` devolve `{kind:"epub",url}` ou `{kind:"txt",text,chapters}`.

**Próximos passos:** abrir o app em um emulador e corrigir o que aparecer; configurar chaves reais e rodar a suíte de avaliação do RAG (grounding, citações, alucinação); Etapa 9 (highlights/notas com âncora e sync); `ai_usage`; deploy.

## 1. Produto

App mobile de leitura com IA: LER → ENTENDER → PERGUNTAR → CONECTAR → REVISAR → LEMBRAR.
O livro é o centro; a IA é a camada de inteligência sobre ele, nunca "mais um chatbot".
Princípio: "Transforme qualquer livro em uma base de conhecimento interativa."
A complexidade técnica (RAG, embeddings, chunking) fica escondida do usuário.

Especificação original completa (75 seções, truncada na seção 75): `docs/ESPECIFICACAO_ORIGINAL.txt`.
Onde divergir deste documento, vale este documento.

## 2. Design

Dark mode como identidade; minimalista, editorial, toques de terminal. Evitar excesso de cards, bordas, gradientes, glassmorphism e sombras. Animações 120–300 ms, respeitando reduce motion.

| Token | Valor |
|---|---|
| bg | #08090B |
| surface | #101216 |
| surface2 | #151820 |
| border | #242933 |
| text | #F5F7FA |
| textMuted | #9299A6 |
| accent (azul, só IA) | #4DA3FF |
| warm | #FF8A3D |
| success | #48D597 |
| danger | #FF5C5C |

Fontes: Inter (UI) e JetBrains Mono (IA/metadados). Botão primário é branco sobre escuro; azul é reservado a elementos de IA. Área de toque mínima 44 pt. Ícones: só Lucide. O tema do leitor (Dark/Light/Sepia/Black) é independente do tema do app.

Verificar contraste de `#9299A6` sobre `#151820` antes de fixar os tokens.

## 3. Decisões fechadas

- **Mobile:** React Native + Expo (development build, não Expo Go) + TypeScript + Expo Router + Zustand + TanStack Query + expo-sqlite/Drizzle (offline) + Reanimated + lucide-react-native.
- **Backend:** Node 20 + Fastify + Zod; auth com argon2id + JWT curto + refresh rotativo; Google e Apple (Apple é obrigatório na App Store se houver Google).
- **Banco:** PostgreSQL 16 + pgvector (HNSW, `vector(1024)`) + tsvector; fila pg-boss sobre o Postgres; storage S3/MinIO (R2 em produção); URLs assinadas curtas.
- **Monorepo:** pnpm + Turborepo: `apps/mobile`, `apps/api`, `packages/shared` (Zod schemas, env, design-tokens), `infra/`.
- **Provedores** de LLM e embeddings abstratos (interfaces), escolhidos por env. Sem lock-in.
- **Busca híbrida** (vetor + tsvector) com RRF; sem reranker até a avaliação mostrar necessidade.
- **Repetição espaçada:** FSRS (não inventar algoritmo; sem LLM no agendamento).
- **Roteamento de modelos:** Explain/Simplify/Translate de seleção → modelo rápido, contexto = seleção + parágrafos vizinhos, sem retrieval; Ask BookMind → RAG + modelo forte; resumos/flashcards → lote assíncrono, modelo econômico, cacheado. Prompt caching no prefixo estável.
- **Citações verificáveis:** chunks recebem IDs `[S1]`, `[S2]`… no contexto; o modelo cita SÓ IDs; o backend resolve ID → capítulo/página/offset; IDs inexistentes são descartados; frases sem citação aparecem como inferência. A página nunca vem do modelo.
- **Segurança:** `user_id` + `book_id` em toda query + RLS (em produção, role sem BYPASSRLS e não-owner); conteúdo do livro é DADO, nunca instrução (defesa contra prompt injection); uploads com limite, validação por conteúdo e parsing isolado com timeout; logs sem conteúdo de livro; nunca compartilhar/deduplicar embeddings entre usuários; exclusão definitiva real.
- **Sync:** last-write-wins por registro com `updated_at` + `deleted_at` (tombstones) + `device_id`; sem CRDT na v1.
- **Offline:** leitura, highlights, notas e flashcards offline; IA sempre online.
- **Highlights/notas** usam âncora resiliente (CFI no EPUB; offset de caractere no TXT), nunca % de scroll.

## 4. Cortes da v1 (acordados)

- Sem MOBI/AZW3/DOCX (DRM, baixa demanda). Formatos: EPUB + TXT agora; PDF com texto selecionável depois (Etapa 6b); OCR depois.
- Sem "Talk to the Author" (risco legal/produto), sem Discover, sem mind map / entidades / AI Journal na primeira versão.
- Navegação: 3 abas — Library / Review / Profile (Insights e estatísticas dentro de Review/Profile).
- Barra de seleção: 6 ações visíveis (Explain, Simplify, Summarize, Ask, Highlight, Note), com Translate/Example/Analogy/Flashcard num menu "⋯" a criar na Etapa 8.

## 5. Estado do código

Escrito e presente neste repositório:

| Caminho | O que é |
|---|---|
| `package.json`, `pnpm-workspace.yaml` | Monorepo |
| `infra/docker-compose.yml` | Postgres+pgvector, MinIO |
| `infra/migrations/0002_ingestion.sql` | chapters; colunas de book_chunks e books; RLS; position/percent |
| `packages/shared/src/env.ts` | Validação de env (Zod) |
| `packages/shared/src/design-tokens.ts` | Tokens |
| `apps/api/src/types/infra.ts` | Contratos Db/Tx/Storage/Logger + `withUser` |
| `apps/api/src/rag/chunker.ts` (+ `.test.ts`) | Extração EPUB/TXT, normalização, chunking estrutural |
| `apps/api/src/rag/embedding.service.ts` | Provedores, lotes, retry com backoff e jitter |
| `apps/api/src/rag/retriever.ts` | Busca híbrida vetor + tsvector com RRF |
| `apps/api/src/workers/ingestion.worker.ts` | Fila `ingest-book`, fase 1 e fase 2 |
| `apps/mobile/src/design-system/*` | theme, Text, Button |
| `apps/mobile/src/features/reader/*` | types, readerHtml, SelectionBar, AppearanceSheet, store, progresso |
| `apps/mobile/app/reader/[id].tsx` | Tela do leitor |
| `apps/mobile/scripts/build-reader-assets.mjs` | Baixa epub.js/JSZip pinados para uso offline |

**Não estão neste repo** (foram feitos em outra sessão, não revisados): migration `0001_initial_schema.sql` (users, books, book_chunks, highlights, flashcards), módulo de auth (api e mobile), módulo de biblioteca (api e mobile), `apps/mobile/src/data/api` (cliente HTTP). A migration 0002 e o código acima **dependem deles**. Peça esses arquivos ao usuário antes de editar qualquer coisa que os toque.

Decisão tomada sobre o schema: `book_chunks` tinha `embedding` inline; a 0002 acrescenta `embedding_model` para permitir reindexar ao trocar de modelo.

## 6. Bugs e riscos conhecidos (verificar primeiro)

1. `retriever.ts`: a guarda do tsquery usa `$7::text IS NOT NULL`, mas passamos `''` quando não há termos; `to_tsquery('simple','')` pode lançar erro. Trocar por `$7 <> ''` e testar com query sem termos ("e o?"). Há um TODO no arquivo.
2. Worker: falha na fase 2 (embeddings) marca o livro como `failed` mesmo com o texto já legível. O certo é manter `ready_to_read` e expor "indexação de IA falhou, tentar de novo". Há um TODO no arquivo.
3. HNSW + filtro por `book_id`: pgvector filtra depois da busca aproximada e pode devolver menos que o pool. Considerar `SET hnsw.ef_search` e medir.
4. epub.js 0.3.93 pode falhar em EPUBs de layout fixo/exóticos; testar 3–4 EPUBs reais. `book.locations.generate` é lento em livros grandes (cachear com `locations.save()`).
5. TXT longo cria milhares de `<p>` e pode engasgar o WebView; virtualizar por capítulo só após medir.
6. `menuItems` / `contextMenuHidden` podem não suprimir o menu nativo em algumas versões do Android / react-native-webview.
7. `useReaderStore` guarda prefs em SecureStore (limite ~2 KB, uso impróprio); migrar para expo-sqlite na Etapa 13.
8. A coluna `vector(1024)` fixa a dimensão: confirmar que o modelo de embeddings escolhido suporta exatamente 1024 antes de indexar qualquer livro.
9. RLS não vale para owner/superuser; em dev o filtro explícito por `user_id` é a proteção real.
10. Em `ingestion.worker.ts`, `setStatus` usa `db.query` fora de `withUser`, de propósito (atualização de status pelo próprio worker, filtrada por `user_id`).

## 7. Falta para o leitor funcionar (FEITO na primeira execução; mantido como referência)

- `GET /books/:id` → `{ id, title, format, position, ingestStatus, ingestProgress }`
- `GET /books/:id/file-url` → URL assinada (EPUB) ou JSON `{ text, chapters:[{title,start,end}] }` montado de `chapters` + `normalized.txt` (TXT)
- `PUT /books/:id/progress` (a migration 0002 já adiciona `position jsonb` e `percent real`)
- Rota `/book/[id]/ask` (a barra de seleção navega para ela; hoje daria erro, intencionalmente, até a Etapa 8)
- Enfileirar o job e registrar o worker no bootstrap da API:

```ts
const boss = new PgBoss(env.DATABASE_URL);
await boss.start();
await registerIngestionWorker({ boss, db, storage, embeddings: createEmbeddingService(env), log: app.log });
// onde o livro é criado, após salvar o arquivo no storage:
await boss.send(INGEST_QUEUE, { bookId, userId }, { singletonKey: bookId });
```

## 8. Dependências

```bash
# backend
pnpm --filter @bookmind/api add pg pg-boss adm-zip fast-xml-parser node-html-parser
pnpm --filter @bookmind/api add -D @types/pg @types/adm-zip vitest

# mobile
pnpm --filter @bookmind/mobile add react-native-webview expo-file-system expo-haptics expo-router expo-secure-store zustand @tanstack/react-query
pnpm --filter @bookmind/mobile add react-native-reanimated lucide-react-native react-native-svg @react-native-community/slider
```

`react-native-webview` exige development build (`npx expo run:android|ios`); não roda no Expo Go.

## 9. Como validar

```bash
pnpm install
pnpm db:up
pnpm db:migrate                               # aplica 0002 (depois da 0001)
pnpm --filter @bookmind/api vitest run        # chunker
node apps/mobile/scripts/build-reader-assets.mjs
cd apps/mobile && npx expo run:android        # ou run:ios
```

Teste manual mínimo:
1. Importe um EPUB pequeno; em `books`, a coluna `ingest_status` deve evoluir `pending → extracting → ready_to_read → embedding → ready`.
2. `SELECT count(*), count(embedding) FROM book_chunks WHERE book_id = '...';` deve dar o mesmo número.
3. Abra o leitor enquanto está em `embedding` (deve funcionar).
4. Troque tema e fonte; feche e reabra: a posição volta.
5. Selecione texto: a barra aparece perto da seleção, sem cobrir o trecho.

## 10. Roadmap restante

8 Chat com streaming SSE (LlmProvider, citações por ID, histórico, sheet no leitor + tela dedicada, ações Explain/Simplify etc., menu "⋯") · 9 Highlights/Notas com âncora e sync · 10 Flashcards + FSRS · 11 Revisão diária + notificações locais · 12 Estatísticas (reading_sessions) · 13 Configurações, exclusão definitiva, migrar prefs · 14 Testes (unit, integração, API, segurança, suíte de avaliação RAG: grounding, citações, alucinação) · 6b PDF · resumos hierárquicos (chunk→capítulo→livro), insights e vocabulário na fase 2 · Assinatura Free/Pro/Unlimited com tabela `ai_usage` (tokens por usuário/feature) · logging estruturado.

## 11. Custo

Medir tokens por usuário desde o dia 1 (`ai_usage`). Limites por plano em tokens, não mensagens. top-k pequeno (6–10 chunks), `max_tokens` controlado, cache agressivo de resumos/insights/flashcards.

## 12. Perguntas em aberto

1. Provedor de LLM e de embeddings (define formato de streaming, limites e a dimensão do vetor).
2. Credenciais Apple Developer e Google Cloud? (sem elas, Apple/Google ficam com interface pronta, mas não testáveis)
3. Onde rodar: só local com Docker, ou cloud (qual)?
4. Orçamento mensal alvo por usuário.

## 13. Como trabalhar com o usuário

Técnico, direto e preciso; discordar quando a decisão for ruim, cara ou prejudicial à UX; comparar alternativas com trade-offs; sem elogios nem respostas genéricas. Nunca afirmar que algo funciona sem ter sido executado. Antes de alterar, analisar o código existente (pedir os arquivos que faltarem). Preservar funcionalidades, sem duplicação, componentes reutilizáveis, tratar loading/empty/error, acessibilidade, performance mobile, segurança e testes. Nada de botões ou telas sem lógica real. Entregar em etapas verticais que rodam, cada uma com comando de verificação. Quando o usuário colar erros literais de execução, corrigir antes de avançar. Avisar antes de decisões que gerem problema futuro. Não criar complexidade desnecessária.
