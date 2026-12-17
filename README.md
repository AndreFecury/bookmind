<p align="center">
  <img src="docs/assets/bookmind.svg" width="560" alt="BookMind AI: leitor de livros com inteligência artificial, em criação" />
</p>

# BookMind AI

Leitor de livros com IA para o celular. Você importa um EPUB ou TXT, lê, **seleciona um trecho e pede "Explicar"**; a explicação vem com **citação verificável** do próprio livro. Também dá para **perguntar ao livro inteiro** (busca híbrida + citações). O livro é o centro; a IA é uma camada sobre ele.

> **Status: em criação.** Existe uma fatia vertical que roda de ponta a ponta no backend e está ligada no app. Nada foi testado com um LLM ou um modelo de embeddings real (não há chave configurada) e o app **ainda não foi aberto em um aparelho ou emulador**. A seção [O que está pronto](#o-que-está-pronto-e-o-que-não-está) diz exatamente o que foi executado.

![Gravação no emulador Android: cadastro, importar o EPUB, abrir o leitor, selecionar um trecho e tocar em Explicar; a resposta cita os trechos do livro](docs/bookmind-demo.gif)

*Gravado no emulador Android (Pixel 7, API 36), com a API de desenvolvimento e os provedores **fake** de IA: cadastro, importar um EPUB, abrir o leitor, selecionar um trecho e tocar em Explicar. A resposta é do provedor fake (determinístico), não de um modelo de verdade; o que a tela mostra é a citação `[S1]` resolvida pelo servidor e a frase sem fonte marcada em cinza como interpretação.*

## Como funciona

```mermaid
flowchart LR
  subgraph App["App (React Native + Expo)"]
    L[Biblioteca] --> R[Leitor<br/>WebView + epub.js]
    R -->|seleção| S[Barra de seleção]
    S -->|Explicar / Simplificar| X[Sheet de IA]
    S -->|Perguntar| A2[Tela Ask]
  end

  subgraph API["API (Node + Fastify + Zod)"]
    AU[Auth<br/>argon2id + JWT curto<br/>refresh rotativo]
    BK[Biblioteca<br/>upload validado por conteúdo]
    EX[/explain · SSE/]
    AS[/ask · SSE/]
    W[Worker de ingestão<br/>pg-boss]
    CT[Citações<br/>IDs resolvidos no backend]
  end

  subgraph DB["PostgreSQL 16 + pgvector"]
    T[(users · books · chapters<br/>book_chunks · highlights)]
    RLS{{RLS por user_id}}
  end

  ST[(Storage<br/>disco / S3-MinIO)]
  LLM[[LlmProvider<br/>fake · anthropic]]
  EMB[[EmbeddingService<br/>fake · openai]]

  L -->|importa EPUB/TXT| BK --> ST
  BK -->|enfileira| W
  W -->|fase 1: extrai + chunks| T
  W -->|fase 2: embeddings| EMB --> T
  X --> EX --> LLM
  A2 --> AS -->|retrieval híbrido RRF| T
  AS --> LLM
  EX --> CT
  AS --> CT
  T --- RLS
  App --> AU
```

### Decisões técnicas

- **RAG híbrido (vetor + palavra-chave) com RRF.** Uma única query no Postgres roda a busca vetorial (`pgvector`, HNSW) e a lexical (`tsvector`) e funde por Reciprocal Rank Fusion. Sem reranker até uma avaliação mostrar necessidade.
- **Citações por ID, resolvidas no backend.** Os trechos entram no prompt como `<source id="S1">…`. O modelo só pode citar `[S1]`, `[S2]`. O servidor transforma o ID em capítulo, posição e o trecho **real** do banco; IDs que não existem são **descartados**; frases sem citação válida aparecem como **interpretação**. A página nunca vem do modelo.
- **Conteúdo do livro é dado, não instrução.** O texto fica delimitado em `<source>`/`<selection>` e o prompt de sistema manda ignorar ordens que apareçam ali (defesa contra prompt injection).
- **Explicar sem retrieval.** Contexto = seleção + parágrafos vizinhos (modelo rápido). Só "Perguntar ao livro" usa RAG (modelo forte).
- **Isolamento por usuário em duas camadas.** `user_id` em toda query **e** RLS no Postgres (`app.user_id` por transação). O RLS só vale para role sem `BYPASSRLS`; por isso há um teste que troca para uma role restrita.
- **Ingestão em duas fases.** Fase 1 extrai texto e capítulos e o livro já abre; fase 2 gera embeddings em segundo plano. Falha na fase 2 **não** derruba o livro: ele fica legível com "indexação de IA falhou, tentar de novo".
- **Provedores abstratos.** `LlmProvider` e `EmbeddingService` por env. O padrão é um provedor **FAKE determinístico** (sem rede, sem chave), usado em dev e nos testes. Há um provedor real de LLM (Anthropic, por streaming) e de embeddings (compatível com OpenAI) prontos, **sem chave**.
- **Vetor de 1024 dimensões**, fixo na coluna `vector(1024)`. A API se recusa a subir com `EMBEDDING_DIMENSIONS` diferente, e o modelo real escolhido precisa suportar 1024.
- **Upload validado por conteúdo** (não por extensão): EPUB precisa de `mimetype` correto e `container.xml`; TXT não pode ter bytes nulos; limites de tamanho e de entradas do ZIP.

## Como rodar local

Pré-requisitos: Node 22+, pnpm 9, Docker.

```bash
pnpm install
pnpm db:up                                   # Postgres + pgvector e MinIO
cp .env.example apps/api/.env                # edite os dois segredos JWT
pnpm db:migrate                              # aplica 0001 e 0002
pnpm --filter @bookmind/api dev              # API em http://localhost:3333 (provedores fake)
```

App (precisa de *development build*, não roda no Expo Go por causa do `react-native-webview`):

```bash
node apps/mobile/scripts/build-reader-assets.mjs   # epub.js e JSZip pinados (já versionados)
cd apps/mobile
EXPO_PUBLIC_API_URL=http://<ip-da-maquina>:3333 npx expo run:android
```

### Testes

```bash
pnpm typecheck && pnpm lint
pnpm --filter @bookmind/api test             # unidade + integração (precisa de Postgres com pgvector)
pnpm --filter @bookmind/mobile test          # parser de SSE
```

Os testes de integração usam um Postgres de verdade: por padrão `postgres://bookmind:bookmind@localhost:5432/postgres` (o do `docker compose`); mude com `TEST_DATABASE_URL`. Cada arquivo cria e apaga o próprio banco. Sem Docker, dá para usar o servidor PGlite incluído: `node apps/api/scripts/pglite-server.mjs` e `TEST_DB_MODE=pglite TEST_DATABASE_URL=postgres://postgres:postgres@127.0.0.1:54329/postgres`.

## O que está pronto (e o que não está)

**Executado e passando** (detalhes em [docs/HANDOFF.md](docs/HANDOFF.md)):

- Backend: auth (cadastro, login, refresh rotativo com detecção de reuso, logout), biblioteca (upload EPUB/TXT, listar, abrir, progresso, exclusão definitiva), worker de ingestão, retriever híbrido, Explicar e Perguntar em SSE, citações verificáveis, RLS.
- 67 testes no total: 37 de unidade e 30 de integração (inclui um teste de que **um usuário não lê o livro de outro** em todas as rotas, e um de RLS com role restrita).
- Fumaça por HTTP real (socket) do Explicar em streaming.
- CI no GitHub Actions verde com `pgvector/pgvector:pg16` de verdade: install, typecheck (api, shared, mobile), lint, 67 testes e build da API.
- App: `tsc` sem erros, `expo prebuild` ok, teste do parser de SSE e **build de debug do Android no GitHub Actions verde** (arm64 e x86_64).
- **App rodando de verdade no emulador** (Pixel 7, API 36, x86_64; APK de debug do CI, JS servido pelo Metro): cadastro, login, importar um EPUB pelo seletor de arquivos do Android, abrir o leitor (epub.js no WebView), selecionar um trecho, a barra Explicar/Simplificar/Perguntar e a folha do Explicar com citações e fontes. A API foi a de desenvolvimento (`apps/api/src/dev/pglite-api.ts`: mesmas rotas, Postgres-em-WASM e fila que processa na hora), com os provedores **fake**. O EPUB usado é o sintético dos testes, não um livro de domínio público.
- Dois defeitos que só apareceram rodando o app, já corrigidos: (1) importar qualquer arquivo falhava com a mensagem "Use an EPUB or TXT file under 50 MB", mas a causa real era `Unsupported FormDataPart implementation` (o `FormData` com `{ uri, name, type }` não funciona com o `fetch` do Expo); o envio agora usa `uploadAsync` do `expo-file-system` e a tela mostra o motivo real do erro; (2) o CI só gerava APK arm64, que não roda no emulador x86_64; agora gera os dois.

**Escrito, mas ainda NÃO executado:**

- O app em um **aparelho físico** (só rodou no emulador). Também não foram exercitados: reindexar, excluir livro, Simplificar e Perguntar, modo claro, refresh de sessão expirada, tela de erro de indexação.
- Qualquer chamada a um LLM ou a embeddings reais. O provedor Anthropic e o de embeddings da OpenAI estão prontos, mas nunca foram chamados.
- A API contra o `pg-boss` com Postgres de verdade e o Dockerfile (a fila real não foi exercitada; nos testes a fila processa na hora).

**Fica para depois:** login com Google e Apple, destaques e notas (a tabela existe), flashcards e FSRS, sync, estatísticas, PDF, assinatura Free/Pro, `ai_usage` (hoje só se registra a contagem de tokens no log), deploy (precisa de conta e de chave de API).

## Estrutura

```
apps/api        Fastify + Zod + pg + pg-boss (auth, books, ai, rag, workers)
apps/mobile     Expo + Expo Router + Zustand + TanStack Query
packages/shared Zod schemas, env, design tokens
infra/          docker-compose e migrations SQL
docs/           HANDOFF.md, especificação original
```
