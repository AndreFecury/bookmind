// Executa: node apps/mobile/scripts/build-reader-assets.mjs
// Baixa versões PINADAS, grava em src/features/reader/vendor/ e gera reader-vendor.ts
import { mkdir, writeFile } from "node:fs/promises";

const LIBS = [
  { name: "jszip", url: "https://cdn.jsdelivr.net/npm/jszip@3.10.1/dist/jszip.min.js" },
  { name: "epubjs", url: "https://cdn.jsdelivr.net/npm/epubjs@0.3.93/dist/epub.min.js" },
];

await mkdir("apps/mobile/src/features/reader/vendor", { recursive: true });
let out = "// GERADO por scripts/build-reader-assets.mjs. Não edite.\n";
for (const l of LIBS) {
  const res = await fetch(l.url);
  if (!res.ok) throw new Error(`${l.name}: ${res.status}`);
  const code = await res.text();
  out += `export const ${l.name}Source = ${JSON.stringify(code)};\n`;
  console.log(l.name, (code.length / 1024).toFixed(0) + " KB");
}
await writeFile("apps/mobile/src/features/reader/vendor/reader-vendor.ts", out);
