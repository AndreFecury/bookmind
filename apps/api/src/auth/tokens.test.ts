import { describe, expect, it } from "vitest";
import { SignJWT } from "jose";
import { hashRefreshToken, newRefreshToken, signAccessToken, verifyAccessToken, type TokenConfig } from "./tokens";
import { hashPassword, verifyPassword } from "./password";

const cfg: TokenConfig = {
  accessSecret: "a".repeat(40),
  refreshSecret: "b".repeat(40),
  accessTtlSeconds: 900,
  refreshTtlDays: 30,
};

describe("tokens de acesso (JWT)", () => {
  it("assina e verifica, devolvendo o userId", async () => {
    const t = await signAccessToken(cfg, "11111111-1111-1111-1111-111111111111");
    expect(await verifyAccessToken(cfg, t)).toBe("11111111-1111-1111-1111-111111111111");
  });

  it("rejeita assinatura de outro segredo", async () => {
    const t = await signAccessToken({ ...cfg, accessSecret: "c".repeat(40) }, "u1");
    expect(await verifyAccessToken(cfg, t)).toBeNull();
  });

  it("rejeita token expirado", async () => {
    const t = await signAccessToken({ ...cfg, accessTtlSeconds: -10 }, "u1");
    expect(await verifyAccessToken(cfg, t)).toBeNull();
  });

  it("rejeita token sem emissor/audiência corretos e lixo", async () => {
    const forged = await new SignJWT({}).setProtectedHeader({ alg: "HS256" }).setSubject("u1").setExpirationTime("1h").sign(new TextEncoder().encode(cfg.accessSecret));
    expect(await verifyAccessToken(cfg, forged)).toBeNull();
    expect(await verifyAccessToken(cfg, "isto.nao.e-jwt")).toBeNull();
  });
});

describe("refresh token", () => {
  it("é aleatório e só o HMAC é derivado dele", () => {
    const a = newRefreshToken(), b = newRefreshToken();
    expect(a).not.toBe(b);
    expect(a.length).toBeGreaterThanOrEqual(43);
    expect(hashRefreshToken(cfg, a)).toBe(hashRefreshToken(cfg, a));
    expect(hashRefreshToken(cfg, a)).not.toBe(hashRefreshToken({ ...cfg, refreshSecret: "z".repeat(40) }, a));
    expect(hashRefreshToken(cfg, a)).not.toContain(a);
  });
});

describe("senha (argon2id)", () => {
  it("gera hash argon2id e verifica", async () => {
    const h = await hashPassword("uma-senha-bem-longa");
    expect(h.startsWith("$argon2id$")).toBe(true);
    expect(await verifyPassword(h, "uma-senha-bem-longa")).toBe(true);
    expect(await verifyPassword(h, "outra-senha")).toBe(false);
    expect(await verifyPassword("hash-invalido", "x")).toBe(false);
  });
});
