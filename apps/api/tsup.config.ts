import { defineConfig } from "tsup";

export default defineConfig({
  entry: ["src/server.ts", "src/db/migrate-cli.ts"],
  format: ["esm"],
  target: "node20",
  clean: true,
  // O pacote compartilhado é TypeScript puro (sem build): entra no bundle.
  noExternal: ["@bookmind/shared"],
});
