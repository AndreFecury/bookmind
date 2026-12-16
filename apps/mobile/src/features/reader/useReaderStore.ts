import { create } from "zustand";
import * as SecureStore from "expo-secure-store";
import { DEFAULT_PREFS, type ReaderPrefs } from "./types";

const KEY = "reader.prefs.v1";

interface State {
  prefs: ReaderPrefs;
  hydrated: boolean;
  hydrate: () => Promise<void>;
  update: (patch: Partial<ReaderPrefs>) => void;
}

// NOTA: SecureStore é para segredos (limite ~2 KB). Uso provisório; migrar para expo-sqlite na Etapa 13.
export const useReaderStore = create<State>((set, get) => ({
  prefs: DEFAULT_PREFS,
  hydrated: false,
  hydrate: async () => {
    try {
      const raw = await SecureStore.getItemAsync(KEY);
      if (raw) set({ prefs: { ...DEFAULT_PREFS, ...JSON.parse(raw) }, hydrated: true });
      else set({ hydrated: true });
    } catch { set({ hydrated: true }); }
  },
  update: (patch) => {
    const prefs = { ...get().prefs, ...patch };
    set({ prefs });
    SecureStore.setItemAsync(KEY, JSON.stringify(prefs)).catch(() => {});
  },
}));
