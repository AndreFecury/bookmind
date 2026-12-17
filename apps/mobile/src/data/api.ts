import * as FileSystem from "expo-file-system/legacy";
import * as SecureStore from "expo-secure-store";
import type { TokenPair } from "@bookmind/shared/schemas";
import { API_URL } from "./config";

const KEY = "bookmind.session.v1";

type Session = Pick<TokenPair, "accessToken" | "refreshToken" | "user">;

let session: Session | null = null;
let onSessionLost: (() => void) | null = null;
let refreshing: Promise<boolean> | null = null;

export class ApiError extends Error {
  constructor(readonly status: number, readonly code: string, message: string) { super(message); }
}

/* ---------------------------------------------------------------- sessão */

export async function loadSession(): Promise<Session | null> {
  try {
    const raw = await SecureStore.getItemAsync(KEY);
    session = raw ? (JSON.parse(raw) as Session) : null;
  } catch { session = null; }
  return session;
}

export async function setSession(next: TokenPair | null) {
  session = next ? { accessToken: next.accessToken, refreshToken: next.refreshToken, user: next.user } : null;
  try {
    if (session) await SecureStore.setItemAsync(KEY, JSON.stringify(session));
    else await SecureStore.deleteItemAsync(KEY);
  } catch { /* sem armazenamento seguro: a sessão fica só em memória */ }
}

export const currentSession = () => session;
export const setOnSessionLost = (fn: (() => void) | null) => { onSessionLost = fn; };

/** Troca o refresh token (rotativo). Chamadas simultâneas compartilham a mesma tentativa. */
async function refresh(): Promise<boolean> {
  if (!session) return false;
  refreshing ??= (async () => {
    try {
      const res = await fetch(`${API_URL}/auth/refresh`, {
        method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ refreshToken: session!.refreshToken }),
      });
      if (!res.ok) { await setSession(null); onSessionLost?.(); return false; }
      await setSession((await res.json()) as TokenPair);
      return true;
    } catch { return false; } // sem rede: mantém a sessão, tenta depois
    finally { refreshing = null; }
  })();
  return refreshing;
}

/** Access token válido para usos fora do `request` (ex.: streaming por XHR). */
export async function freshAccessToken(): Promise<string | null> {
  return session?.accessToken ?? null;
}
export const refreshSession = refresh;

/* --------------------------------------------------------------- requests */

async function request<T>(method: string, path: string, body?: unknown, retry = true): Promise<T> {
  const headers: Record<string, string> = {};
  if (body !== undefined && !(body instanceof FormData)) headers["content-type"] = "application/json";
  if (session) headers.authorization = `Bearer ${session.accessToken}`;
  const res = await fetch(`${API_URL}${path}`, {
    method, headers,
    body: body === undefined ? undefined : body instanceof FormData ? body : JSON.stringify(body),
  });
  if (res.status === 401 && retry && session && (await refresh())) return request<T>(method, path, body, false);
  if (!res.ok) {
    let j: { error?: string; message?: string } = {};
    try { j = await res.json(); } catch { /* sem corpo */ }
    throw new ApiError(res.status, j.error ?? "error", j.message ?? `HTTP ${res.status}`);
  }
  if (res.status === 204) return undefined as T;
  return (await res.json()) as T;
}

export const api = {
  get: <T>(path: string) => request<T>("GET", path),
  post: <T>(path: string, body?: unknown) => request<T>("POST", path, body ?? {}),
  put: <T>(path: string, body: unknown) => request<T>("PUT", path, body),
  del: <T>(path: string) => request<T>("DELETE", path),
  upload: <T>(path: string, form: FormData) => request<T>("POST", path, form),
  /** Envia um arquivo local como multipart pelo código nativo. O FormData com { uri, name, type } do RN não
   *  funciona com o fetch do Expo ("Unsupported FormDataPart implementation"). */
  uploadFile: async <T>(path: string, file: { uri: string; mimeType?: string }, retry = true): Promise<T> => {
    const r = await FileSystem.uploadAsync(`${API_URL}${path}`, file.uri, {
      httpMethod: "POST",
      uploadType: FileSystem.FileSystemUploadType.MULTIPART,
      fieldName: "file",
      mimeType: file.mimeType,
      headers: session ? { authorization: `Bearer ${session.accessToken}` } : {},
    });
    if (r.status === 401 && retry && session && (await refresh())) return api.uploadFile<T>(path, file, false);
    if (r.status < 200 || r.status >= 300) {
      let j: { error?: string; message?: string } = {};
      try { j = JSON.parse(r.body); } catch { /* sem corpo */ }
      throw new ApiError(r.status, j.error ?? "error", j.message ?? `HTTP ${r.status}`);
    }
    return JSON.parse(r.body) as T;
  },
};

export const authApi = {
  async login(email: string, password: string) {
    const r = await fetch(`${API_URL}/auth/login`, { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ email, password }) });
    return finish(r);
  },
  async register(email: string, password: string) {
    const r = await fetch(`${API_URL}/auth/register`, { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ email, password }) });
    return finish(r);
  },
  async logout() {
    const s = session;
    await setSession(null);
    if (s) await fetch(`${API_URL}/auth/logout`, { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ refreshToken: s.refreshToken }) }).catch(() => {});
  },
};

async function finish(res: Response): Promise<TokenPair> {
  const j = await res.json().catch(() => ({}));
  if (!res.ok) throw new ApiError(res.status, (j as any).error ?? "error", (j as any).message ?? `HTTP ${res.status}`);
  await setSession(j as TokenPair);
  return j as TokenPair;
}
