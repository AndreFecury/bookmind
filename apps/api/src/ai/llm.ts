/** Interface de provedor de LLM. Sem lock-in: o resto do código só conhece isto. */
export type ModelTier = "fast" | "strong";

export interface LlmMessage { role: "user" | "assistant"; content: string }

export interface LlmRequest {
  tier: ModelTier;
  system: string;
  messages: LlmMessage[];
  maxTokens: number;
  signal?: AbortSignal;
}

export type LlmChunk =
  | { type: "text"; text: string }
  | { type: "usage"; inputTokens: number; outputTokens: number };

export interface LlmProvider {
  readonly name: string;
  stream(req: LlmRequest): AsyncIterable<LlmChunk>;
}

export class LlmError extends Error {
  constructor(message: string, readonly retryable = false) { super(message); }
}

/* ---------- FAKE determinístico ---------- */

/**
 * Responde sem rede e sempre igual para a mesma entrada. Segue o contrato real:
 * só cita IDs [S#] que apareceram no prompt, e inclui uma frase SEM citação (inferência)
 * para exercitar essa parte do pipeline.
 *
 * Para os testes de segurança de citações, a entrada pode forçar um ID inexistente com o
 * marcador `[[FAKE:HALLUCINATE]]` na pergunta.
 */
export class FakeLlm implements LlmProvider {
  readonly name = "fake";

  async *stream(req: LlmRequest): AsyncIterable<LlmChunk> {
    const prompt = req.messages.map((m) => m.content).join("\n");
    const ids = [...new Set([...prompt.matchAll(/<source id="(S\d+)"/g)].map((m) => m[1]!))];
    const mode = /<task>(\w+)<\/task>/.exec(prompt)?.[1] ?? "ask";
    const first = ids[0];
    const second = ids[1];
    const parts: string[] = [];
    if (mode === "explain" || mode === "simplify") {
      const quote = /<selection>([\s\S]*?)<\/selection>/.exec(prompt)?.[1]?.trim().slice(0, 80) ?? "";
      parts.push(mode === "simplify" ? `Em palavras simples, o trecho diz: "${quote}" ${first ? `[${first}].` : "."}` : `O trecho selecionado afirma: "${quote}" ${first ? `[${first}].` : "."}`);
      if (second) parts.push(`O contexto ao redor ajuda a entender a ideia ${`[${second}].`}`);
    } else {
      const q = /<question>([\s\S]*?)<\/question>/.exec(prompt)?.[1]?.trim().slice(0, 80) ?? "";
      if (ids.length === 0) parts.push("Não encontrei esse assunto no livro.");
      else {
        parts.push(`Sobre "${q}", o livro trata do tema na passagem indicada ${`[${first}].`}`);
        if (second) parts.push(`Há também um trecho relacionado ${`[${second}].`}`);
        if (/\[\[FAKE:HALLUCINATE\]\]/.test(prompt)) parts.push("Esta frase cita uma fonte que não existe [S99].");
      }
    }
    parts.push("Esta é uma leitura minha, não está no texto.");
    const text = parts.join(" ");
    for (const piece of text.match(/.{1,24}/gs) ?? []) yield { type: "text", text: piece };
    yield { type: "usage", inputTokens: Math.ceil(prompt.length / 4), outputTokens: Math.ceil(text.length / 4) };
  }
}

/* ---------- Provedor real: Anthropic (streaming por SSE). Pronto, mas sem chave configurada. ---------- */

export class AnthropicLlm implements LlmProvider {
  readonly name = "anthropic";
  constructor(
    private readonly apiKey: string,
    private readonly models: Record<ModelTier, string>,
    private readonly baseUrl = "https://api.anthropic.com",
  ) {}

  async *stream(req: LlmRequest): AsyncIterable<LlmChunk> {
    const res = await fetch(`${this.baseUrl}/v1/messages`, {
      method: "POST",
      headers: { "content-type": "application/json", "x-api-key": this.apiKey, "anthropic-version": "2023-06-01" },
      body: JSON.stringify({
        model: this.models[req.tier],
        max_tokens: req.maxTokens,
        stream: true,
        // O prefixo estável (instruções) fica no system com cache_control para prompt caching.
        system: [{ type: "text", text: req.system, cache_control: { type: "ephemeral" } }],
        messages: req.messages,
      }),
      signal: req.signal ?? AbortSignal.timeout(120_000),
    });
    if (!res.ok || !res.body) {
      throw new LlmError(`llm provider ${res.status}`, res.status === 429 || res.status >= 500); // corpo não é logado
    }
    let inputTokens = 0;
    let outputTokens = 0;
    const decoder = new TextDecoder();
    let buf = "";
    for await (const chunk of res.body as unknown as AsyncIterable<Uint8Array>) {
      buf += decoder.decode(chunk, { stream: true });
      let i: number;
      while ((i = buf.indexOf("\n\n")) >= 0) {
        const raw = buf.slice(0, i);
        buf = buf.slice(i + 2);
        const data = raw.split("\n").find((l) => l.startsWith("data:"))?.slice(5).trim();
        if (!data) continue;
        let ev: any;
        try { ev = JSON.parse(data); } catch { continue; }
        if (ev.type === "content_block_delta" && ev.delta?.type === "text_delta") yield { type: "text", text: ev.delta.text };
        else if (ev.type === "message_start") inputTokens = ev.message?.usage?.input_tokens ?? 0;
        else if (ev.type === "message_delta") outputTokens = ev.usage?.output_tokens ?? outputTokens;
        else if (ev.type === "error") throw new LlmError("llm stream error", false);
      }
    }
    yield { type: "usage", inputTokens, outputTokens };
  }
}

export function createLlmProvider(env: {
  LLM_PROVIDER: "fake" | "anthropic";
  LLM_API_KEY?: string;
  LLM_MODEL_FAST: string;
  LLM_MODEL_STRONG: string;
}): LlmProvider {
  if (env.LLM_PROVIDER === "fake") return new FakeLlm();
  if (!env.LLM_API_KEY) throw new Error("LLM_API_KEY required");
  return new AnthropicLlm(env.LLM_API_KEY, { fast: env.LLM_MODEL_FAST, strong: env.LLM_MODEL_STRONG });
}
