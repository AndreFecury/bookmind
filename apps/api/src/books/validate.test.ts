import AdmZip from "adm-zip";
import { describe, expect, it } from "vitest";
import { makeEpub, makeTxt } from "../test/fixtures";
import { UploadRejected, detectFormat, titleFromFilename } from "./validate";

describe("validação de upload por conteúdo", () => {
  it("aceita EPUB e TXT válidos", () => {
    expect(detectFormat(makeEpub())).toBe("epub");
    expect(detectFormat(makeTxt())).toBe("txt");
  });

  it("rejeita vazio", () => {
    expect(() => detectFormat(Buffer.alloc(0))).toThrow(UploadRejected);
  });

  it("rejeita binário com extensão enganosa (executável/PNG com nome .epub)", () => {
    const png = Buffer.concat([Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 0, 0, 0, 13]), Buffer.alloc(200, 1)]);
    expect(() => detectFormat(png)).toThrow(UploadRejected);
    expect(() => detectFormat(Buffer.concat([Buffer.from("MZ"), Buffer.alloc(300, 0)]))).toThrow(UploadRejected);
  });

  it("rejeita ZIP que não é EPUB (sem mimetype)", () => {
    const z = new AdmZip();
    z.addFile("qualquer.txt", Buffer.from("oi"));
    expect(() => detectFormat(z.toBuffer())).toThrow(UploadRejected);
  });

  it("rejeita ZIP com mimetype errado", () => {
    const z = new AdmZip();
    z.addFile("mimetype", Buffer.from("application/zip"));
    z.addFile("META-INF/container.xml", Buffer.from("<x/>"));
    expect(() => detectFormat(z.toBuffer())).toThrow(UploadRejected);
  });

  it("rejeita ZIP com entradas demais (zip bomb por contagem)", () => {
    const z = new AdmZip();
    z.addFile("mimetype", Buffer.from("application/epub+zip"));
    z.addFile("META-INF/container.xml", Buffer.from("<x/>"));
    for (let i = 0; i < 20; i++) z.addFile(`f${i}.txt`, Buffer.from("x"));
    expect(() => detectFormat(z.toBuffer(), { maxEntries: 10 })).toThrow(UploadRejected);
  });

  it("título provisório sai do nome do arquivo", () => {
    expect(titleFromFilename("meu_livro-legal.epub")).toBe("meu livro legal");
    expect(titleFromFilename(undefined)).toBe("Livro");
  });
});
