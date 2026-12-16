import { mkdir, readFile, rm, writeFile } from "node:fs/promises";
import path from "node:path";
import { createHmac, timingSafeEqual } from "node:crypto";
import type { Storage } from "../types/infra";

/** Storage em disco para dev/testes. URLs "assinadas" por HMAC com expiração curta. */
export class LocalStorage implements Storage {
  constructor(private readonly root: string, private readonly publicUrl: string, private readonly secret: string) {}

  private resolve(key: string) {
    const p = path.resolve(this.root, key);
    if (!p.startsWith(path.resolve(this.root) + path.sep)) throw new Error("chave inválida");
    return p;
  }

  async getObject(key: string) { return readFile(this.resolve(key)); }

  async putObject(key: string, body: Buffer | string, _contentType: string) {
    const p = this.resolve(key);
    await mkdir(path.dirname(p), { recursive: true });
    await writeFile(p, body);
  }

  async deletePrefix(prefix: string) {
    await rm(this.resolve(prefix), { recursive: true, force: true });
  }

  async getSignedUrl(key: string, ttlSeconds: number) {
    const exp = Math.floor(Date.now() / 1000) + ttlSeconds;
    const sig = this.sign(key, exp);
    return `${this.publicUrl}/files?key=${encodeURIComponent(key)}&exp=${exp}&sig=${sig}`;
  }

  verify(key: string, exp: number, sig: string): boolean {
    if (!Number.isFinite(exp) || exp < Math.floor(Date.now() / 1000)) return false;
    const expected = Buffer.from(this.sign(key, exp));
    const got = Buffer.from(sig);
    return expected.length === got.length && timingSafeEqual(expected, got);
  }

  private sign(key: string, exp: number) {
    return createHmac("sha256", this.secret).update(`${key}.${exp}`).digest("base64url");
  }
}
