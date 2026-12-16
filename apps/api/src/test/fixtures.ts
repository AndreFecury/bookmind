import AdmZip from "adm-zip";

/** Texto longo e determinístico para os testes (não é conteúdo de livro de verdade). */
export function paragraphs(topic: string, n: number): string[] {
  return Array.from({ length: n }, (_, i) =>
    `${topic}, parágrafo ${i + 1}: a disciplina diária constrói hábitos duradouros, e cada pequena repetição reforça a identidade de quem pratica. ` +
    `Quem repete uma ação com atenção transforma esforço em rotina e rotina em resultado, sem depender apenas de motivação.`);
}

export function makeTxt(): Buffer {
  const c1 = paragraphs("Hábitos", 14).join("\n\n");
  const c2 = paragraphs("Foco", 14).join("\n\n");
  return Buffer.from(`Capítulo 1\n\n${c1}\n\nCapítulo 2\n\n${c2}\n`, "utf8");
}

/** EPUB 3 mínimo, mas válido: mimetype, container.xml, OPF, nav e dois capítulos. */
export function makeEpub(opts: { title?: string; author?: string } = {}): Buffer {
  const zip = new AdmZip();
  zip.addFile("mimetype", Buffer.from("application/epub+zip"));
  zip.addFile("META-INF/container.xml", Buffer.from(
    `<?xml version="1.0"?><container version="1.0" xmlns="urn:oasis:names:tc:opendocument:xmlns:container"><rootfiles><rootfile full-path="OEBPS/content.opf" media-type="application/oebps-package+xml"/></rootfiles></container>`));
  zip.addFile("OEBPS/content.opf", Buffer.from(
    `<?xml version="1.0"?><package xmlns="http://www.idpf.org/2007/opf" version="3.0" unique-identifier="id">
<metadata xmlns:dc="http://purl.org/dc/elements/1.1/"><dc:identifier id="id">urn:uuid:test</dc:identifier><dc:title>${opts.title ?? "Livro de Teste"}</dc:title><dc:creator>${opts.author ?? "Autora Teste"}</dc:creator><dc:language>pt-BR</dc:language></metadata>
<manifest><item id="nav" href="nav.xhtml" media-type="application/xhtml+xml" properties="nav"/><item id="c1" href="c1.xhtml" media-type="application/xhtml+xml"/><item id="c2" href="c2.xhtml" media-type="application/xhtml+xml"/></manifest>
<spine><itemref idref="c1"/><itemref idref="c2"/></spine></package>`));
  zip.addFile("OEBPS/nav.xhtml", Buffer.from(
    `<html xmlns="http://www.w3.org/1999/xhtml" xmlns:epub="http://www.idpf.org/2007/ops"><body><nav epub:type="toc"><ol><li><a href="c1.xhtml">Hábitos</a></li><li><a href="c2.xhtml">Foco</a></li></ol></nav></body></html>`));
  const chap = (h: string, ps: string[]) => `<html xmlns="http://www.w3.org/1999/xhtml"><body><h1>${h}</h1>${ps.map((p) => `<p>${p}</p>`).join("")}</body></html>`;
  zip.addFile("OEBPS/c1.xhtml", Buffer.from(chap("Hábitos", paragraphs("Hábitos", 14))));
  zip.addFile("OEBPS/c2.xhtml", Buffer.from(chap("Foco", paragraphs("Foco", 14))));
  return zip.toBuffer();
}

/** Monta o corpo multipart/form-data para injetar no Fastify. */
export function multipartBody(filename: string, data: Buffer, contentType = "application/octet-stream") {
  const boundary = "----bookmindtest" + Math.random().toString(16).slice(2);
  const head = Buffer.from(`--${boundary}\r\nContent-Disposition: form-data; name="file"; filename="${filename}"\r\nContent-Type: ${contentType}\r\n\r\n`);
  const tail = Buffer.from(`\r\n--${boundary}--\r\n`);
  return { payload: Buffer.concat([head, data, tail]), headers: { "content-type": `multipart/form-data; boundary=${boundary}` } };
}
