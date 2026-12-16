import type { AnswerSegment, ResolvedCitation } from "@bookmind/shared/schemas";

/** Fonte numerada que entra no prompt. O modelo só enxerga ID + texto; o resto (capítulo, offset) fica no servidor. */
export interface Source {
  id: string;            // "S1"
  chapterIdx: number;
  chapterTitle: string;
  charStart: number;
  charEnd: number;
  text: string;
}

export const CITATION_RE = /\[(S\d+)\]/g;

/**
 * Resolve as citações da resposta do modelo:
 *  - IDs que existem em `sources` viram citações resolvidas (capítulo/offset vêm do servidor, nunca do modelo);
 *  - IDs inexistentes são DESCARTADOS do texto e listados em `discardedCitationIds`;
 *  - cada frase sem citação válida é marcada como inferência.
 */
export function resolveAnswer(raw: string, sources: Source[], totalChars: number) {
  const byId = new Map(sources.map((s) => [s.id, s]));
  const discarded = new Set<string>();
  const used: string[] = [];

  const cleaned = raw.replace(CITATION_RE, (_m, id: string) => {
    if (byId.has(id)) { if (!used.includes(id)) used.push(id); return `[${id}]`; }
    discarded.add(id);
    return "";
  }).replace(/[ \t]+([.,;:!?])/g, "$1").replace(/ {2,}/g, " ").trim();

  const segments: AnswerSegment[] = splitSentences(cleaned).map((text) => {
    const ids = [...new Set([...text.matchAll(CITATION_RE)].map((m) => m[1]!))].filter((id) => byId.has(id));
    return { text, citations: ids, inference: ids.length === 0 };
  });

  const citations: ResolvedCitation[] = used.map((id) => {
    const s = byId.get(id)!;
    return {
      id,
      chapterIdx: s.chapterIdx,
      chapterTitle: s.chapterTitle,
      charStart: s.charStart,
      charEnd: s.charEnd,
      percent: totalChars > 0 ? Math.min(1, s.charStart / totalChars) : 0,
      quote: s.text.length > 300 ? `${s.text.slice(0, 297)}...` : s.text,
    };
  });

  return { answer: cleaned, segments, citations, discardedCitationIds: [...discarded] };
}

/** Divide em frases mantendo a pontuação e as citações coladas no fim da frase. */
export function splitSentences(text: string): string[] {
  const out: string[] = [];
  const re = /[^.!?\n]+(?:[.!?]+(?:\s*\[S\d+\])*|$)\s*/g;
  for (const m of text.matchAll(re)) {
    const t = m[0].trim();
    if (t) out.push(t);
  }
  return out;
}

/** Remove, do trecho em streaming, um "[S" ainda incompleto no fim (evita mostrar meio ID). */
export function holdIncompleteCitation(buffer: string): { safe: string; held: string } {
  const i = buffer.lastIndexOf("[");
  if (i >= 0 && !buffer.slice(i).includes("]") && buffer.length - i <= 6) return { safe: buffer.slice(0, i), held: buffer.slice(i) };
  return { safe: buffer, held: "" };
}
