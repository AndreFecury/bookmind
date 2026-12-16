import { describe, expect, it } from "vitest";
import { parseSseBuffer } from "./sse";

describe("parseSseBuffer", () => {
  it("lê eventos completos e guarda o pedaço incompleto", () => {
    const a = parseSseBuffer('event: delta\ndata: {"text":"Olá"}\n\nevent: delta\ndata: {"text":" mun');
    expect(a.events).toEqual([{ event: "delta", data: { text: "Olá" } }]);
    const b = parseSseBuffer(a.rest + 'do"}\n\nevent: done\ndata: {}\n\n');
    expect(b.events).toEqual([{ event: "delta", data: { text: " mundo" } }, { event: "done", data: {} }]);
    expect(b.rest).toBe("");
  });

  it("ignora blocos malformados sem quebrar", () => {
    expect(parseSseBuffer("event: delta\ndata: {nao-json}\n\nevent: done\ndata: {}\n\n").events).toEqual([{ event: "done", data: {} }]);
  });

  it("evento final traz as citações já resolvidas", () => {
    const final = { answer: "x [S1].", segments: [], citations: [{ id: "S1" }], discardedCitationIds: [] };
    const r = parseSseBuffer(`event: final\ndata: ${JSON.stringify(final)}\n\n`);
    expect(r.events[0]).toMatchObject({ event: "final", data: { citations: [{ id: "S1" }] } });
  });
});
