import { describe, expect, it } from "vitest";
import { toTsQuery } from "./retriever";

describe("toTsQuery (guarda do bug #1)", () => {
  it("devolve null quando não há termos úteis (\"e o?\"), para a busca por palavra-chave ser pulada", () => {
    expect(toTsQuery("e o?")).toBeNull();
    expect(toTsQuery("   ")).toBeNull();
    expect(toTsQuery("a, o; é!")).toBeNull();
  });

  it("neutraliza sintaxe de tsquery digitada pelo usuário", () => {
    const q = toTsQuery("disciplina & !hábitos | (foco) :* ' --")!;
    expect(q).toBe("disciplina:* | hábitos:* | foco:*");
    expect(q).not.toMatch(/[!()'&]{1}.*[!()'&]/);
  });

  it("deduplica e limita o número de termos", () => {
    const many = Array.from({ length: 40 }, (_, i) => `palavra${i}`).join(" ");
    expect(toTsQuery(many)!.split(" | ")).toHaveLength(16);
    expect(toTsQuery("foco foco FOCO")).toBe("foco:*");
  });
});
