import { create } from "zustand";
import { authApi, currentSession, loadSession, setOnSessionLost } from "@/data/api";

interface AuthState {
  status: "loading" | "signedOut" | "signedIn";
  email: string | null;
  boot: () => Promise<void>;
  signIn: (email: string, password: string, mode: "login" | "register") => Promise<void>;
  signOut: () => Promise<void>;
}

export const useAuth = create<AuthState>((set) => ({
  status: "loading",
  email: null,
  boot: async () => {
    setOnSessionLost(() => set({ status: "signedOut", email: null }));
    const s = await loadSession();
    set(s ? { status: "signedIn", email: s.user.email } : { status: "signedOut", email: null });
  },
  signIn: async (email, password, mode) => {
    const r = mode === "login" ? await authApi.login(email, password) : await authApi.register(email, password);
    set({ status: "signedIn", email: r.user.email });
  },
  signOut: async () => {
    await authApi.logout();
    set({ status: "signedOut", email: null });
  },
}));

export const isSignedIn = () => currentSession() != null;
