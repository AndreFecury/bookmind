import { useCallback, useEffect, useRef } from "react";
import { AppState } from "react-native";
import { api } from "@/data/api"; // cliente HTTP autenticado (módulo da Etapa 2/3)
import type { ReadingPosition } from "./types";

/** Debounce de 1.5 s + flush ao sair/backgrounding. Nunca bloqueia a UI. */
export function useReadingProgress(bookId: string) {
  const pending = useRef<ReadingPosition | null>(null);
  const timer = useRef<ReturnType<typeof setTimeout> | null>(null);

  const flush = useCallback(async () => {
    if (timer.current) { clearTimeout(timer.current); timer.current = null; }
    const pos = pending.current;
    if (!pos) return;
    pending.current = null;
    try { await api.put(`/books/${bookId}/progress`, { position: pos }); }
    catch { pending.current = pos; } // reenvia no próximo flush
  }, [bookId]);

  const save = useCallback((pos: ReadingPosition) => {
    pending.current = pos;
    if (timer.current) clearTimeout(timer.current);
    timer.current = setTimeout(flush, 1500);
  }, [flush]);

  useEffect(() => {
    const sub = AppState.addEventListener("change", (s) => { if (s !== "active") flush(); });
    return () => { sub.remove(); flush(); };
  }, [flush]);

  return { save, flush };
}
