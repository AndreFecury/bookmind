import { describe, expect, it } from "vitest";
import { EmbeddingError, EmbeddingService, FakeEmbeddings, type EmbeddingProvider } from "./embedding.service";

describe("FakeEmbeddings", () => {
  it("é determinístico, tem 1024 dimensões e norma 1", async () => {
    const f = new FakeEmbeddings(1024);
    const a = await f.embed(["hábitos e disciplina"]);
    const b = await f.embed(["hábitos e disciplina"]);
    expect(a.vectors[0]).toEqual(b.vectors[0]);
    expect(a.vectors[0]).toHaveLength(1024);
    expect(Math.hypot(...a.vectors[0]!)).toBeCloseTo(1, 5);
  });

  it("textos parecidos ficam mais próximos que textos diferentes", async () => {
    const f = new FakeEmbeddings(1024);
    const { vectors: [x, y, z] } = await f.embed(["disciplina diária constrói hábitos", "hábitos de disciplina diária", "oceano profundo baleias azuis"]);
    const dot = (p: number[], q: number[]) => p.reduce((s, v, i) => s + v * q[i]!, 0);
    expect(dot(x!, y!)).toBeGreaterThan(dot(x!, z!));
  });
});

describe("EmbeddingService", () => {
  it("faz retry de erro transitório e desiste de erro permanente", async () => {
    let calls = 0;
    const flaky: EmbeddingProvider = {
      model: "x", dimensions: 2,
      async embed(texts) { calls++; if (calls < 3) throw new EmbeddingError("429", true); return { vectors: texts.map(() => [1, 0]), tokensUsed: 1 }; },
    };
    const svc = new EmbeddingService(flaky, { batchSize: 10, maxBatchChars: 1000, maxRetries: 4 });
    await expect(svc.embedDocuments(["a"])).resolves.toBeTruthy();
    expect(calls).toBe(3);

    const dead: EmbeddingProvider = { model: "x", dimensions: 2, async embed() { throw new EmbeddingError("400", false); } };
    await expect(new EmbeddingService(dead).embedDocuments(["a"])).rejects.toThrow("400");
  }, 20000);

  it("agrupa em lotes e reporta progresso", async () => {
    const seen: number[] = [];
    const p: EmbeddingProvider = { model: "x", dimensions: 1, async embed(t) { return { vectors: t.map(() => [1]), tokensUsed: t.length }; } };
    const svc = new EmbeddingService(p, { batchSize: 2, maxBatchChars: 1000, maxRetries: 0 });
    const r = await svc.embedDocuments(["a", "b", "c", "d", "e"], (d) => { seen.push(d); });
    expect(r.vectors).toHaveLength(5);
    expect(seen).toEqual([2, 4, 5]);
  });
});
