import { randomUUID } from "node:crypto";
import type { Db } from "../types/infra";
import type { TokenPair } from "@bookmind/shared/schemas";
import { DUMMY_HASH_PROMISE, hashPassword, verifyPassword } from "./password";
import { hashRefreshToken, newRefreshToken, signAccessToken, type TokenConfig } from "./tokens";

export class AuthError extends Error {
  constructor(readonly code: "email_taken" | "invalid_credentials" | "invalid_refresh", message: string) { super(message); }
}

export class AuthService {
  constructor(private readonly db: Db, private readonly cfg: TokenConfig) {}

  async register(email: string, password: string): Promise<TokenPair> {
    const passwordHash = await hashPassword(password);
    try {
      const r = await this.db.query<{ id: string }>(
        `INSERT INTO users (email, password_hash) VALUES ($1, $2) RETURNING id`, [email, passwordHash]);
      return this.issue(r.rows[0]!.id, email, randomUUID());
    } catch (e: any) {
      if (e?.code === "23505") throw new AuthError("email_taken", "Este e-mail já está cadastrado.");
      throw e;
    }
  }

  async login(email: string, password: string): Promise<TokenPair> {
    const r = await this.db.query<{ id: string; password_hash: string }>(
      `SELECT id, password_hash FROM users WHERE lower(email) = lower($1)`, [email]);
    const user = r.rows[0];
    // Sempre roda um verify, mesmo sem usuário, para não revelar (por tempo) se o e-mail existe.
    const ok = await verifyPassword(user?.password_hash ?? (await DUMMY_HASH_PROMISE), password);
    if (!user || !ok) throw new AuthError("invalid_credentials", "E-mail ou senha incorretos.");
    return this.issue(user.id, email, randomUUID());
  }

  /**
   * Rotação: cada refresh token vale uma vez. Reapresentar um token já usado revoga a família
   * inteira (o token pode ter sido roubado), e o usuário precisa entrar de novo.
   */
  async refresh(refreshToken: string): Promise<TokenPair> {
    const hash = hashRefreshToken(this.cfg, refreshToken);
    const client = await this.db.connect();
    try {
      await client.query("BEGIN");
      const r = await client.query<{ id: string; user_id: string; family_id: string; used_at: Date | null; revoked_at: Date | null; expires_at: Date; email: string }>(
        `SELECT t.id, t.user_id, t.family_id, t.used_at, t.revoked_at, t.expires_at, u.email
         FROM refresh_tokens t JOIN users u ON u.id = t.user_id
         WHERE t.token_hash = $1 FOR UPDATE OF t`, [hash]);
      const row = r.rows[0];
      if (!row) { await client.query("ROLLBACK"); throw new AuthError("invalid_refresh", "Sessão inválida."); }
      if (row.used_at || row.revoked_at) {
        await client.query(`UPDATE refresh_tokens SET revoked_at = now() WHERE family_id = $1 AND revoked_at IS NULL`, [row.family_id]);
        await client.query("COMMIT");
        throw new AuthError("invalid_refresh", "Sessão inválida.");
      }
      if (row.expires_at.getTime() < Date.now()) { await client.query("ROLLBACK"); throw new AuthError("invalid_refresh", "Sessão expirada."); }
      await client.query(`UPDATE refresh_tokens SET used_at = now() WHERE id = $1`, [row.id]);
      const pair = await this.issue(row.user_id, row.email, row.family_id, client);
      await client.query("COMMIT");
      return pair;
    } catch (e) {
      if (!(e instanceof AuthError)) await client.query("ROLLBACK").catch(() => {});
      throw e;
    } finally {
      client.release();
    }
  }

  async logout(refreshToken: string): Promise<void> {
    const hash = hashRefreshToken(this.cfg, refreshToken);
    await this.db.query(
      `UPDATE refresh_tokens SET revoked_at = now()
       WHERE family_id = (SELECT family_id FROM refresh_tokens WHERE token_hash = $1) AND revoked_at IS NULL`, [hash]);
  }

  private async issue(userId: string, email: string, familyId: string, q: Pick<Db, "query"> = this.db): Promise<TokenPair> {
    const refreshToken = newRefreshToken();
    await q.query(
      `INSERT INTO refresh_tokens (user_id, family_id, token_hash, expires_at) VALUES ($1, $2, $3, now() + ($4 || ' days')::interval)`,
      [userId, familyId, hashRefreshToken(this.cfg, refreshToken), String(this.cfg.refreshTtlDays)]);
    return {
      accessToken: await signAccessToken(this.cfg, userId),
      refreshToken,
      expiresIn: this.cfg.accessTtlSeconds,
      user: { id: userId, email },
    };
  }
}
