import AdmZip from "adm-zip";

export type DetectedFormat = "epub" | "txt";

export class UploadRejected extends Error {
  constructor(message: string) { super(message); }
}

const ZIP_MAGIC = [0x50, 0x4b, 0x03, 0x04];

/**
 * Valida pelo CONTEÚDO (nunca pela extensão ou pelo content-type declarado).
 * - EPUB: ZIP válido com `mimetype` = application/epub+zip e META-INF/container.xml.
 * - TXT: sem bytes NUL e texto majoritariamente legível em UTF-8.
 * O parsing pesado do EPUB acontece no worker, com limites próprios; aqui só olhamos a estrutura.
 */
export function detectFormat(buf: Buffer, opts: { maxEntries?: number; maxUncompressedBytes?: number } = {}): DetectedFormat {
  if (buf.length === 0) throw new UploadRejected("Arquivo vazio.");
  if (ZIP_MAGIC.every((b, i) => buf[i] === b)) return validateEpub(buf, opts);
  return validateTxt(buf);
}

function validateEpub(buf: Buffer, { maxEntries = 5000, maxUncompressedBytes = 300 * 1024 * 1024 }): "epub" {
  let zip: AdmZip;
  try { zip = new AdmZip(buf); } catch { throw new UploadRejected("O arquivo não é um EPUB válido."); }
  const entries = zip.getEntries();
  if (entries.length > maxEntries) throw new UploadRejected("O EPUB tem arquivos demais.");
  let total = 0;
  for (const e of entries) {
    total += e.header.size;
    if (total > maxUncompressedBytes) throw new UploadRejected("O EPUB é grande demais depois de descompactado.");
  }
  const mimetype = zip.getEntry("mimetype");
  const container = zip.getEntry("META-INF/container.xml");
  if (!mimetype || !container) throw new UploadRejected("O arquivo não é um EPUB válido.");
  if (mimetype.getData().toString("utf8").trim() !== "application/epub+zip") throw new UploadRejected("O arquivo não é um EPUB válido.");
  return "epub";
}

function validateTxt(buf: Buffer): "txt" {
  const sample = buf.subarray(0, Math.min(buf.length, 64 * 1024));
  if (sample.includes(0)) throw new UploadRejected("Formato não suportado. Envie um EPUB ou TXT.");
  const text = new TextDecoder("utf-8", { fatal: false }).decode(sample);
  let bad = 0;
  for (const ch of text) {
    const c = ch.codePointAt(0)!;
    if (c === 0xfffd || (c < 32 && c !== 9 && c !== 10 && c !== 13)) bad++;
  }
  if (text.length === 0 || bad / text.length > 0.02) throw new UploadRejected("Formato não suportado. Envie um EPUB ou TXT.");
  return "txt";
}

/** Título provisório a partir do nome do arquivo (o worker troca pelo título dos metadados do EPUB). */
export function titleFromFilename(name: string | undefined): string {
  const base = (name ?? "Livro").replace(/\.[^.]+$/, "").replace(/[_\-.]+/g, " ").replace(/\s+/g, " ").trim();
  return (base || "Livro").slice(0, 200);
}
