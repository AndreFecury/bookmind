import { SignJWT, jwtVerify } from "jose";
import { createHmac, randomBytes } from "node:crypto";

const ISSUER = "bookmind-api";
const AUDIENCE = "bookmind-app";

export interface TokenConfig {
  accessSecret: string;
  refreshSecret: string;
  accessTtlSeconds: number;
  refreshTtlDays: number;
}

const key = (s: string) => new TextEncoder().encode(s);

export async function signAccessToken(cfg: TokenConfig, userId: string): Promise<string> {
  return new SignJWT({})
    .setProtectedHeader({ alg: "HS256" })
    .setSubject(userId)
    .setIssuer(ISSUER)
    .setAudience(AUDIENCE)
    .setIssuedAt()
    .setExpirationTime(`${cfg.accessTtlSeconds}s`)
    .sign(key(cfg.accessSecret));
}

/** Devolve o userId ou null (assinatura, expiração, emissor ou audiência inválidos). */
export async function verifyAccessToken(cfg: TokenConfig, token: string): Promise<string | null> {
  try {
    const { payload } = await jwtVerify(token, key(cfg.accessSecret), { issuer: ISSUER, audience: AUDIENCE, algorithms: ["HS256"] });
    return typeof payload.sub === "string" ? payload.sub : null;
  } catch {
    return null;
  }
}

/** Refresh token opaco: 256 bits aleatórios. No banco guardamos só o HMAC com JWT_REFRESH_SECRET. */
export function newRefreshToken(): string {
  return randomBytes(32).toString("base64url");
}

export function hashRefreshToken(cfg: TokenConfig, token: string): string {
  return createHmac("sha256", cfg.refreshSecret).update(token).digest("hex");
}
