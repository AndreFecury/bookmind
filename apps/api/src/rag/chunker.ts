import AdmZip from "adm-zip";
import { XMLParser } from "fast-xml-parser";
import { parse as parseHtml } from "node-html-parser";
import path from "node:path";

/* ---------- Tipos públicos ---------- */

export interface ExtractedChapter {
  idx: number;
  title: string;
  href: string | null;   // EPUB: caminho do spine item relativo ao zip
  text: string;          // texto normalizado deste capítulo
  charStart: number;     // offset no texto global concatenado
  charEnd: number;
}

export interface ExtractedBook {
  title: string | null;
  author: string | null;
  language: string | null;
  chapters: ExtractedChapter[];
  fullText: string;      // concatenação dos capítulos, separados por "\n\n"
}

export interface Chunk {
  chapterIdx: number;
  chunkIndex: number;    // global e crescente
  text: string;
  charStart: number;     // offset no fullText
  charEnd: number;
  tokenCount: number;
}

export interface ChunkOptions {
  targetTokens: number;   // alvo (~400)
  maxTokens: number;      // teto rígido (~550)
  overlapTokens: number;  // sobreposição (~50)
}

export const DEFAULT_CHUNK_OPTIONS: ChunkOptions = {
  targetTokens: 400,
  maxTokens: 550,
  overlapTokens: 50,
};

const MAX_ENTRY_BYTES = 20 * 1024 * 1024;   // proteção contra zip bomb, por entrada
const MAX_TOTAL_BYTES = 200 * 1024 * 1024;  // proteção contra zip bomb, total
const MAX_ENTRIES = 5000;

/* ---------- Estimativa de tokens ---------- */

/**
 * Estimativa barata (sem tokenizer): ~4 chars/token para EN, ~3.6 para PT.
 * Suficiente para dimensionar chunks. Contagem exata só importa para cobrança,
 * e essa vem da resposta do provedor.
 */
export function estimateTokens(s: string): number {
  return Math.ceil(s.length / 3.8);
}

/* ---------- Normalização ---------- */

export function normalizeText(raw: string): string {
  return raw
    .replace(/\r\n?/g, "\n")
    .replace(/­/g, "")                 // soft hyphen
    .replace(/[​-‍﻿]/g, "")  // zero-width
    .replace(/(\p{L})-\n(\p{L})/gu, "$1$2") // hifenização de fim de linha
    .replace(/[ \t\f\v]+/g, " ")
    .replace(/ *\n */g, "\n")
    .replace(/\n{3,}/g, "\n\n")
    .trim();
}

/* ---------- Extração: TXT ---------- */

const CHAPTER_HEADING = new RegExp(
  "^(?:(?:cap[ií]tulo|chapter|parte|part|livro|book)\\s+(?:[0-9]+|[ivxlcdm]+|\\p{L}+)\\b.*|[0-9]{1,3}\\.\\s+\\S.*)$",
  "iu",
);

export function extractTxt(buf: Buffer, fallbackTitle: string): ExtractedBook {
  const text = normalizeText(decodeText(buf));
  const lines = text.split("\n");

  // Detecta headings: linha curta, isolada por linhas em branco, casando o padrão.
  const headings: { line: number; title: string }[] = [];
  for (let i = 0; i < lines.length; i++) {
    const l = lines[i].trim();
    if (!l || l.length > 80) continue;
    const isolated = (i === 0 || lines[i - 1].trim() === "") && (i === lines.length - 1 || lines[i + 1].trim() === "");
    if (isolated && CHAPTER_HEADING.test(l)) headings.push({ line: i, title: l });
  }

  const chapters: ExtractedChapter[] = [];
  if (headings.length < 2) {
    chapters.push(makeChapter(0, fallbackTitle, null, text, 0));
  } else {
    if (headings[0].line > 0) {
      const pre = lines.slice(0, headings[0].line).join("\n").trim();
      if (pre.length > 200) chapters.push(makeChapter(chapters.length, "Preâmbulo", null, pre, 0));
    }
    for (let h = 0; h < headings.length; h++) {
      const start = headings[h].line;
      const end = h + 1 < headings.length ? headings[h + 1].line : lines.length;
      const body = lines.slice(start + 1, end).join("\n").trim();
      if (body.length === 0) continue;
      chapters.push(makeChapter(chapters.length, headings[h].title, null, body, 0));
    }
  }
  return finalize({ title: fallbackTitle, author: null, language: null }, chapters);
}

function decodeText(buf: Buffer): string {
  // UTF-8 com BOM, UTF-16 LE/BE e fallback latin1 para arquivos legados.
  if (buf[0] === 0xef && buf[1] === 0xbb && buf[2] === 0xbf) return buf.subarray(3).toString("utf8");
  if (buf[0] === 0xff && buf[1] === 0xfe) return buf.subarray(2).toString("utf16le");
  if (buf[0] === 0xfe && buf[1] === 0xff) {
    const swapped = Buffer.from(buf.subarray(2));
    swapped.swap16();
    return swapped.toString("utf16le");
  }
  const utf8 = buf.toString("utf8");
  // Se há muitos U+FFFD, provavelmente é latin1/windows-1252.
  const bad = (utf8.match(/�/g) ?? []).length;
  return bad > Math.max(3, utf8.length / 2000) ? buf.toString("latin1") : utf8;
}

/* ---------- Extração: EPUB ---------- */

const xml = new XMLParser({
  ignoreAttributes: false,
  attributeNamePrefix: "@_",
  removeNSPrefix: true,
  isArray: (name) => ["item", "itemref", "navPoint", "rootfile", "creator", "li", "a"].includes(name),
});

export function extractEpub(buf: Buffer, fallbackTitle: string): ExtractedBook {
  const zip = new AdmZip(buf);
  const entries = zip.getEntries();
  if (entries.length > MAX_ENTRIES) throw new Error("epub: too many entries");
  let total = 0;
  for (const e of entries) {
    const size = e.header.size;
    if (size > MAX_ENTRY_BYTES) throw new Error("epub: entry too large");
    total += size;
    if (total > MAX_TOTAL_BYTES) throw new Error("epub: uncompressed size too large");
    // Zip-slip: nunca usamos o nome para escrever em disco, mas rejeitamos por higiene.
    if (e.entryName.includes("..")) throw new Error("epub: invalid entry name");
  }

  const read = (p: string): string | null => {
    const e = zip.getEntry(p);
    return e ? e.getData().toString("utf8") : null;
  };

  const container = read("META-INF/container.xml");
  if (!container) throw new Error("epub: missing container.xml");
  const opfPath: string | undefined = xml.parse(container)?.container?.rootfiles?.rootfile?.[0]?.["@_full-path"];
  if (!opfPath) throw new Error("epub: missing rootfile");
  const opfRaw = read(opfPath);
  if (!opfRaw) throw new Error("epub: missing opf");

  const opf = xml.parse(opfRaw).package;
  const opfDir = path.posix.dirname(opfPath);
  const resolve = (href: string) => path.posix.normalize(path.posix.join(opfDir === "." ? "" : opfDir, decodeURIComponent(href.split("#")[0])));

  const meta = opf.metadata ?? {};
  const title = textOf(meta.title) ?? fallbackTitle;
  const author = textOf(meta.creator?.[0]);
  const language = textOf(meta.language);

  const manifest = new Map<string, { href: string; type: string; props: string }>();
  for (const it of opf.manifest?.item ?? []) {
    manifest.set(it["@_id"], { href: it["@_href"], type: it["@_media-type"], props: it["@_properties"] ?? "" });
  }

  // Mapa href -> título, vindo do sumário (nav.xhtml do EPUB3 ou toc.ncx do EPUB2).
  const tocTitles = new Map<string, string>();
  const navItem = [...manifest.values()].find((m) => m.props.split(" ").includes("nav"));
  if (navItem) {
    const html = read(resolve(navItem.href));
    if (html) readNavToc(html, path.posix.dirname(resolve(navItem.href)), tocTitles);
  }
  const ncxId = opf.spine?.["@_toc"];
  if (tocTitles.size === 0 && ncxId && manifest.get(ncxId)) {
    const ncxPath = resolve(manifest.get(ncxId)!.href);
    const ncx = read(ncxPath);
    if (ncx) readNcxToc(ncx, path.posix.dirname(ncxPath), tocTitles);
  }

  const chapters: ExtractedChapter[] = [];
  for (const ref of opf.spine?.itemref ?? []) {
    if (ref["@_linear"] === "no") continue;
    const item = manifest.get(ref["@_idref"]);
    if (!item || !/x?html/.test(item.type)) continue;
    const href = resolve(item.href);
    const html = read(href);
    if (!html) continue;
    const text = htmlToText(html);
    if (text.length < 40) continue; // capas, páginas em branco, etc.
    const heading = firstHeading(html);
    chapters.push(makeChapter(chapters.length, tocTitles.get(href) ?? heading ?? `Seção ${chapters.length + 1}`, href, text, 0));
  }
  if (chapters.length === 0) throw new Error("epub: no readable content");

  return finalize({ title, author, language }, chapters);
}

function textOf(v: unknown): string | null {
  if (v == null) return null;
  if (typeof v === "string") return v.trim() || null;
  if (typeof v === "object" && "#text" in (v as object)) return String((v as Record<string, unknown>)["#text"]).trim() || null;
  return null;
}

function readNavToc(html: string, baseDir: string, out: Map<string, string>) {
  const root = parseHtml(html);
  const nav = root.querySelectorAll("nav").find((n) => (n.getAttribute("epub:type") ?? n.getAttribute("type") ?? "").includes("toc")) ?? root.querySelector("nav");
  for (const a of nav?.querySelectorAll("a") ?? []) {
    const href = a.getAttribute("href");
    if (!href) continue;
    const key = path.posix.normalize(path.posix.join(baseDir === "." ? "" : baseDir, decodeURIComponent(href.split("#")[0])));
    const t = a.text.replace(/\s+/g, " ").trim();
    if (t && !out.has(key)) out.set(key, t);
  }
}

function readNcxToc(ncxXml: string, baseDir: string, out: Map<string, string>) {
  const walk = (points: any[]) => {
    for (const p of points ?? []) {
      const src: string | undefined = p.content?.["@_src"];
      const label = textOf(p.navLabel?.text);
      if (src && label) {
        const key = path.posix.normalize(path.posix.join(baseDir === "." ? "" : baseDir, decodeURIComponent(src.split("#")[0])));
        if (!out.has(key)) out.set(key, label);
      }
      if (p.navPoint) walk(p.navPoint);
    }
  };
  walk(xml.parse(ncxXml)?.ncx?.navMap?.navPoint);
}

function firstHeading(html: string): string | null {
  const h = parseHtml(html).querySelector("h1, h2, h3");
  const t = h?.text.replace(/\s+/g, " ").trim();
  return t && t.length <= 120 ? t : null;
}

const BLOCK_TAGS = new Set(["p", "div", "li", "blockquote", "h1", "h2", "h3", "h4", "h5", "h6", "tr", "section", "article", "pre"]);

export function htmlToText(html: string): string {
  const root = parseHtml(html, { blockTextElements: { script: false, style: false, noscript: false, pre: true } });
  root.querySelectorAll("script, style, nav, svg, img").forEach((n) => n.remove());
  const out: string[] = [];
  const walk = (n: any) => {
    if (n.nodeType === 3) { out.push(n.rawText); return; }
    const tag = (n.tagName ?? "").toLowerCase();
    if (tag === "br") { out.push("\n"); return; }
    for (const c of n.childNodes ?? []) walk(c);
    if (BLOCK_TAGS.has(tag)) out.push("\n\n");
  };
  walk(root);
  return normalizeText(decodeEntities(out.join("")));
}

function decodeEntities(s: string): string {
  return s
    .replace(/&nbsp;/g, " ").replace(/&amp;/g, "&").replace(/&lt;/g, "<").replace(/&gt;/g, ">")
    .replace(/&quot;/g, '"').replace(/&#39;|&apos;/g, "'")
    .replace(/&#(\d+);/g, (_, d) => String.fromCodePoint(Number(d)))
    .replace(/&#x([0-9a-f]+);/gi, (_, h) => String.fromCodePoint(parseInt(h, 16)));
}

/* ---------- Montagem com offsets globais ---------- */

function makeChapter(idx: number, title: string, href: string | null, text: string, charStart: number): ExtractedChapter {
  return { idx, title, href, text, charStart, charEnd: charStart + text.length };
}

const SEP = "\n\n";

function finalize(meta: Pick<ExtractedBook, "title" | "author" | "language">, chapters: ExtractedChapter[]): ExtractedBook {
  let cursor = 0;
  const fixed = chapters.map((c, i) => {
    const out = { ...c, idx: i, charStart: cursor, charEnd: cursor + c.text.length };
    cursor = out.charEnd + SEP.length;
    return out;
  });
  return { ...meta, chapters: fixed, fullText: fixed.map((c) => c.text).join(SEP) };
}

/* ---------- Chunking ---------- */

/**
 * Regras:
 *  - nunca cruza limite de capítulo (a citação sempre aponta para um capítulo só);
 *  - agrupa parágrafos inteiros até `targetTokens`;
 *  - parágrafo maior que `maxTokens` é quebrado por sentenças;
 *  - sobreposição = últimos parágrafos/sentenças que somam até `overlapTokens`;
 *  - todo chunk carrega offsets [charStart, charEnd) no fullText, para o leitor
 *    abrir exatamente o trecho citado.
 */
export function chunkBook(book: ExtractedBook, opts: ChunkOptions = DEFAULT_CHUNK_OPTIONS): Chunk[] {
  const chunks: Chunk[] = [];
  let chunkIndex = 0;

  for (const ch of book.chapters) {
    const units = splitUnits(ch.text, ch.charStart, opts.maxTokens);
    let buf: Unit[] = [];
    let bufTokens = 0;

    const flush = () => {
      if (buf.length === 0) return;
      const start = buf[0].start;
      const end = buf[buf.length - 1].end;
      const text = book.fullText.slice(start, end);
      chunks.push({ chapterIdx: ch.idx, chunkIndex: chunkIndex++, text, charStart: start, charEnd: end, tokenCount: estimateTokens(text) });
      // overlap
      const carry: Unit[] = [];
      let t = 0;
      for (let i = buf.length - 1; i >= 0 && t < opts.overlapTokens; i--) {
        carry.unshift(buf[i]);
        t += buf[i].tokens;
      }
      // Se o overlap engoliria o chunk inteiro, descarta para garantir progresso.
      buf = carry.length === buf.length ? [] : carry;
      bufTokens = buf.reduce((s, u) => s + u.tokens, 0);
    };

    for (const u of units) {
      if (bufTokens + u.tokens > opts.targetTokens && buf.length > 0) flush();
      buf.push(u);
      bufTokens += u.tokens;
    }
    // Último chunk do capítulo: sem overlap residual duplicado.
    if (buf.length > 0) {
      const start = buf[0].start;
      const end = buf[buf.length - 1].end;
      const lastEnd = chunks.length ? chunks[chunks.length - 1].charEnd : -1;
      if (end > lastEnd) {
        const text = book.fullText.slice(start, end);
        chunks.push({ chapterIdx: ch.idx, chunkIndex: chunkIndex++, text, charStart: start, charEnd: end, tokenCount: estimateTokens(text) });
      }
    }
  }
  return chunks;
}

interface Unit { start: number; end: number; tokens: number }

function splitUnits(chapterText: string, baseOffset: number, maxTokens: number): Unit[] {
  const units: Unit[] = [];
  const paraRe = /[^\n]+(?:\n(?!\n)[^\n]+)*/g; // blocos separados por linha em branco
  let m: RegExpExecArray | null;
  while ((m = paraRe.exec(chapterText))) {
    const start = baseOffset + m.index;
    const end = start + m[0].length;
    const tokens = estimateTokens(m[0]);
    if (tokens <= maxTokens) {
      units.push({ start, end, tokens });
    } else {
      units.push(...splitBySentences(m[0], start, maxTokens));
    }
  }
  return units;
}

function splitBySentences(paragraph: string, baseOffset: number, maxTokens: number): Unit[] {
  const out: Unit[] = [];
  const sentRe = /[^.!?…]+(?:[.!?…]+["')\]]*\s+|$)/gu;
  let m: RegExpExecArray | null;
  let curStart = -1;
  let curEnd = -1;
  const push = () => {
    if (curStart < 0) return;
    out.push({ start: baseOffset + curStart, end: baseOffset + curEnd, tokens: estimateTokens(paragraph.slice(curStart, curEnd)) });
    curStart = -1;
  };
  while ((m = sentRe.exec(paragraph)) && m[0].length > 0) {
    const s = m.index;
    const e = m.index + m[0].trimEnd().length;
    if (estimateTokens(m[0]) > maxTokens) {
      // sentença gigante (sem pontuação): corte duro por tamanho.
      push();
      const step = Math.floor(maxTokens * 3.8);
      for (let i = s; i < e; i += step) {
        const j = Math.min(e, i + step);
        out.push({ start: baseOffset + i, end: baseOffset + j, tokens: estimateTokens(paragraph.slice(i, j)) });
      }
      continue;
    }
    if (curStart < 0) { curStart = s; curEnd = e; continue; }
    if (estimateTokens(paragraph.slice(curStart, e)) > maxTokens / 2) { push(); curStart = s; curEnd = e; }
    else curEnd = e;
  }
  push();
  return out;
}
