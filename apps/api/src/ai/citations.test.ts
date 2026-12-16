import { describe, expect, it } from "vitest";
import { holdIncompleteCitation, resolveAnswer, splitSentences, type Source } from "./citations";

const sources: Source[] = [
  { id: "S1", chapterIdx: 0, chapterTitle: "Hábitos", charStart: 100, charEnd: 300, text: "Texto da fonte um." },
  { id: "S2", chapterIdx: 1, chapterTitle: "Foco", charStart: 1000, charEnd: 1200, text: "Texto da fonte dois." },
];

describe("resolveAnswer (citações verificáveis)", () => {
  it("resolve IDs válidos com capítulo e posição vindos do servidor", () => {
    const r = resolveAnswer("O livro diz isto [S1]. E também aquilo [S2].", sources, 2000);
    expect(r.citations.map((c) => c.id)).toEqual(["S1", "S2"]);
    expect(r.citations[0]).toMatchObject({ chapterTitle: "Hábitos", charStart: 100, charEnd: 300, quote: "Texto da fonte um." });
    expect(r.citations[1]!.percent).toBeCloseTo(0.5);
    expect(r.discardedCitationIds).toEqual([]);
  });

  it("DESCARTA IDs inexistentes: o modelo não inventa fonte", () => {
    const r = resolveAnswer("Afirmo algo [S99]. E isto [S1].", sources, 2000);
    expect(r.answer).not.toContain("S99");
    expect(r.discardedCitationIds).toEqual(["S99"]);
    expect(r.citations.map((c) => c.id)).toEqual(["S1"]);
    // a frase que só tinha a citação inventada vira inferência
    const seg = r.segments.find((s) => s.text.startsWith("Afirmo"))!;
    expect(seg.inference).toBe(true);
    expect(seg.citations).toEqual([]);
  });

  it("marca como inferência a frase sem citação", () => {
    const r = resolveAnswer("Isto está no livro [S1]. Isto é minha leitura.", sources, 2000);
    expect(r.segments.map((s) => s.inference)).toEqual([false, true]);
  });

  it("não devolve página nem número que o modelo tenha escrito como fonte", () => {
    const r = resolveAnswer("Segundo a página 42 [S1].", sources, 2000);
    expect(r.citations[0]).not.toHaveProperty("page");
  });

  it("sem fontes, qualquer citação é descartada", () => {
    const r = resolveAnswer("Dizem que sim [S1].", [], 0);
    expect(r.citations).toEqual([]);
    expect(r.discardedCitationIds).toEqual(["S1"]);
  });
});

describe("splitSentences / streaming", () => {
  it("mantém as citações coladas à frase", () => {
    expect(splitSentences("A é B [S1]. C é D [S2][S1]! E?")).toEqual(["A é B [S1].", "C é D [S2][S1]!", "E?"]);
  });

  it("segura um [S incompleto no fim do trecho em streaming", () => {
    expect(holdIncompleteCitation("texto [S")).toEqual({ safe: "texto ", held: "[S" });
    expect(holdIncompleteCitation("texto [S1]")).toEqual({ safe: "texto [S1]", held: "" });
    expect(holdIncompleteCitation("sem colchete")).toEqual({ safe: "sem colchete", held: "" });
  });
});
