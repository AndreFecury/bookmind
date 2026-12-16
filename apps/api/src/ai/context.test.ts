import { describe, expect, it } from "vitest";
import { neighborContext } from "./context";

const doc = ["Primeiro parágrafo do livro.", "Segundo parágrafo com a frase alvo dentro dele.", "Terceiro parágrafo depois.", "Quarto parágrafo distante."].join("\n\n");

describe("neighborContext", () => {
  it("localiza a seleção por busca e traz o parágrafo anterior e o seguinte", () => {
    const c = neighborContext(doc, "frase alvo");
    expect(c.start).toBe(doc.indexOf("frase alvo"));
    expect(c.before).toContain("Primeiro parágrafo");
    expect(c.before).toContain("Segundo parágrafo com a ");
    expect(c.after).toContain("dentro dele.");
    expect(c.after).toContain("Terceiro parágrafo");
    expect(c.after).not.toContain("Quarto");
  });

  it("usa os offsets quando eles batem com o texto", () => {
    const s = doc.indexOf("frase alvo");
    const c = neighborContext(doc, "frase alvo", { start: s, end: s + 10 });
    expect(c.start).toBe(s);
  });

  it("ignora offsets que não batem e cai na busca", () => {
    const c = neighborContext(doc, "frase alvo", { start: 3, end: 13 });
    expect(c.start).toBe(doc.indexOf("frase alvo"));
  });

  it("seleção que não está no livro: sem contexto do servidor", () => {
    const c = neighborContext(doc, "não existe aqui");
    expect(c.start).toBeNull();
    expect(c.before).toBe("");
  });
});
