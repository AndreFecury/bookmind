import { describe, it, expect } from "vitest";
import { extractTxt, chunkBook } from "./chunker";

describe("chunker", () => {
  const body = (n: number) => Array.from({ length: n }, (_, i) => `Frase número ${i} sobre disciplina e hábitos.`).join(" ");
  const txt = `Capítulo 1\n\n${body(200)}\n\nCapítulo 2\n\n${body(200)}`;

  it("detecta capítulos", () => {
    const b = extractTxt(Buffer.from(txt), "Livro");
    expect(b.chapters.map((c) => c.title)).toEqual(["Capítulo 1", "Capítulo 2"]);
  });

  it("chunks não cruzam capítulos e offsets reproduzem o texto", () => {
    const b = extractTxt(Buffer.from(txt), "Livro");
    const chunks = chunkBook(b);
    expect(chunks.length).toBeGreaterThan(2);
    for (const c of chunks) {
      const ch = b.chapters[c.chapterIdx];
      expect(c.charStart).toBeGreaterThanOrEqual(ch.charStart);
      expect(c.charEnd).toBeLessThanOrEqual(ch.charEnd);
      expect(b.fullText.slice(c.charStart, c.charEnd)).toBe(c.text);
      expect(c.tokenCount).toBeLessThanOrEqual(600);
    }
  });
});
