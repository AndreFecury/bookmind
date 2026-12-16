/** Contexto para "Explicar": a seleção + parágrafos vizinhos, sem retrieval. */

export interface NeighborContext {
  before: string;
  selection: string;
  after: string;
  /** Offsets da seleção no texto normalizado (quando localizada). */
  start: number | null;
  end: number | null;
}

const MAX_SIDE = 1200; // caracteres de contexto por lado

/**
 * Localiza a seleção no texto normalizado do livro (por offsets, se confiáveis; senão por busca do texto)
 * e devolve até um parágrafo de cada lado. Se não achar, usa o contexto enviado pelo leitor.
 */
export function neighborContext(
  fullText: string,
  selection: string,
  opts: { start?: number; end?: number; clientContext?: string } = {},
): NeighborContext {
  const sel = selection.trim();
  let start: number | null = null;

  if (opts.start != null && opts.end != null && opts.end > opts.start && fullText.slice(opts.start, opts.end).trim() === sel) {
    start = opts.start + (fullText.slice(opts.start, opts.end).length - fullText.slice(opts.start, opts.end).trimStart().length);
  } else {
    const idx = fullText.indexOf(sel);
    if (idx >= 0) start = idx;
  }

  if (start == null) {
    // Não achou no livro (EPUB com espaçamento diferente, por exemplo): usa o que o leitor mandou.
    return { before: "", selection: sel, after: "", start: null, end: null };
  }
  const end = start + sel.length;
  const before = paragraphsBefore(fullText, start);
  const after = paragraphsAfter(fullText, end);
  return { before, selection: sel, after, start, end };
}

function paragraphsBefore(text: string, pos: number): string {
  // início do parágrafo que contém `pos`
  const p = text.lastIndexOf("\n\n", pos - 1);
  const inPara = p >= 0 ? text.slice(p + 2, pos) : text.slice(0, pos);
  let out = inPara;
  // mais um parágrafo para trás
  if (p > 0) {
    const q = text.lastIndexOf("\n\n", p - 1);
    out = (q >= 0 ? text.slice(q + 2, p) : text.slice(0, p)) + "\n\n" + inPara;
  }
  return out.length > MAX_SIDE ? out.slice(out.length - MAX_SIDE) : out;
}

function paragraphsAfter(text: string, pos: number): string {
  const p = text.indexOf("\n\n", pos);
  if (p < 0) return text.slice(pos).slice(0, MAX_SIDE);
  let out = text.slice(pos, p);
  const q = text.indexOf("\n\n", p + 2);
  out += "\n\n" + (q >= 0 ? text.slice(p + 2, q) : text.slice(p + 2));
  return out.length > MAX_SIDE ? out.slice(0, MAX_SIDE) : out;
}
