export interface EmbeddingProvider {
  readonly model: string;
  readonly dimensions: number;
  /** Retorna um vetor por texto, na mesma ordem. */
  embed(texts: string[], kind: "document" | "query"): Promise<{ vectors: number[][]; tokensUsed: number }>;
}

export class EmbeddingError extends Error {
  constructor(message: string, readonly retryable: boolean) { super(message); }
}

/* ---------- Provedor genérico compatível com a API de embeddings da OpenAI ---------- */

export class OpenAICompatibleEmbeddings implements EmbeddingProvider {
  constructor(
    readonly model: string,
    readonly dimensions: number,
    private readonly apiKey: string,
    private readonly baseUrl = "https://api.openai.com/v1",
  ) {}

  async embed(texts: string[], _kind: "document" | "query") {
    const res = await fetch(`${this.baseUrl}/embeddings`, {
      method: "POST",
      headers: { "content-type": "application/json", authorization: `Bearer ${this.apiKey}` },
      // `dimensions` só é aceito por modelos que suportam vetores encurtados.
      body: JSON.stringify({ model: this.model, input: texts, dimensions: this.dimensions }),
      signal: AbortSignal.timeout(60_000),
    });
    if (!res.ok) {
      const retryable = res.status === 429 || res.status >= 500;
      throw new EmbeddingError(`embedding provider ${res.status}`, retryable); // corpo não é logado (pode ecoar o input)
    }
    const json = (await res.json()) as { data: { index: number; embedding: number[] }[]; usage?: { total_tokens?: number } };
    const vectors = json.data.sort((a, b) => a.index - b.index).map((d) => d.embedding);
    if (vectors.length !== texts.length || vectors.some((v) => v.length !== this.dimensions)) {
      throw new EmbeddingError("embedding dimension/count mismatch", false);
    }
    return { vectors, tokensUsed: json.usage?.total_tokens ?? 0 };
  }
}

/* ---------- Mock determinístico (dev/testes; não usa rede) ---------- */

export class MockEmbeddings implements EmbeddingProvider {
  readonly model = "mock-hash-v1";
  constructor(readonly dimensions = 1024) {}

  async embed(texts: string[]) {
    // Bag-of-words hashing: textos com palavras em comum ficam próximos.
    // Não é semântico de verdade, serve para testar a mecânica do pipeline.
    const vectors = texts.map((t) => {
      const v = new Array<number>(this.dimensions).fill(0);
      for (const w of t.toLowerCase().match(/\p{L}{3,}/gu) ?? []) v[hash(w) % this.dimensions] += 1;
      const norm = Math.sqrt(v.reduce((s, x) => s + x * x, 0)) || 1;
      return v.map((x) => x / norm);
    });
    return { vectors, tokensUsed: texts.reduce((s, t) => s + Math.ceil(t.length / 4), 0) };
  }
}

function hash(s: string): number {
  let h = 2166136261;
  for (let i = 0; i < s.length; i++) { h ^= s.charCodeAt(i); h = Math.imul(h, 16777619); }
  return h >>> 0;
}

/* ---------- Serviço com lotes, retry e backoff ---------- */

export interface EmbeddingServiceOptions {
  batchSize: number;      // itens por requisição
  maxBatchChars: number;  // teto de caracteres por requisição
  maxRetries: number;
}

export class EmbeddingService {
  constructor(
    private readonly provider: EmbeddingProvider,
    private readonly opts: EmbeddingServiceOptions = { batchSize: 64, maxBatchChars: 200_000, maxRetries: 4 },
  ) {}

  get model() { return this.provider.model; }
  get dimensions() { return this.provider.dimensions; }

  async embedQuery(text: string): Promise<{ vector: number[]; tokensUsed: number }> {
    const { vectors, tokensUsed } = await this.withRetry(() => this.provider.embed([text], "query"));
    return { vector: vectors[0], tokensUsed };
  }

  /** Emite `onBatch` a cada lote concluído, para atualizar progresso real. */
  async embedDocuments(
    texts: string[],
    onBatch?: (done: number, total: number) => void | Promise<void>,
  ): Promise<{ vectors: number[][]; tokensUsed: number }> {
    const vectors: number[][] = [];
    let tokensUsed = 0;
    for (const batch of this.batches(texts)) {
      const r = await this.withRetry(() => this.provider.embed(batch, "document"));
      vectors.push(...r.vectors);
      tokensUsed += r.tokensUsed;
      await onBatch?.(vectors.length, texts.length);
    }
    return { vectors, tokensUsed };
  }

  private *batches(texts: string[]): Generator<string[]> {
    let cur: string[] = [];
    let chars = 0;
    for (const t of texts) {
      if (cur.length > 0 && (cur.length >= this.opts.batchSize || chars + t.length > this.opts.maxBatchChars)) {
        yield cur; cur = []; chars = 0;
      }
      cur.push(t); chars += t.length;
    }
    if (cur.length) yield cur;
  }

  private async withRetry<T>(fn: () => Promise<T>): Promise<T> {
    let attempt = 0;
    for (;;) {
      try { return await fn(); }
      catch (e) {
        const retryable = e instanceof EmbeddingError ? e.retryable : true; // erro de rede: tenta de novo
        if (!retryable || attempt >= this.opts.maxRetries) throw e;
        const delay = Math.min(30_000, 500 * 2 ** attempt) * (0.5 + Math.random() / 2); // backoff com jitter
        await new Promise((r) => setTimeout(r, delay));
        attempt++;
      }
    }
  }
}

export function createEmbeddingService(env: {
  EMBEDDING_PROVIDER: "openai" | "voyage" | "mock";
  EMBEDDING_API_KEY?: string;
  EMBEDDING_MODEL: string;
  EMBEDDING_DIMENSIONS: number;
}): EmbeddingService {
  switch (env.EMBEDDING_PROVIDER) {
    case "mock":
      return new EmbeddingService(new MockEmbeddings(env.EMBEDDING_DIMENSIONS));
    case "openai":
      if (!env.EMBEDDING_API_KEY) throw new Error("EMBEDDING_API_KEY required");
      return new EmbeddingService(new OpenAICompatibleEmbeddings(env.EMBEDDING_MODEL, env.EMBEDDING_DIMENSIONS, env.EMBEDDING_API_KEY));
    case "voyage":
      // Voyage usa outro formato de requisição; implemente VoyageEmbeddings aqui.
      throw new Error("voyage provider not implemented yet");
  }
}
