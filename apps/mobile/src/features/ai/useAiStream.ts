import { useCallback, useEffect, useRef, useState } from "react";
import type { AnswerSegment, ResolvedCitation } from "@bookmind/shared/schemas";
import { API_URL } from "@/data/config";
import { freshAccessToken, refreshSession } from "@/data/api";
import { streamSse } from "@/data/sse";

export type AiState =
  | { kind: "idle" }
  | { kind: "streaming"; text: string }
  | { kind: "done"; answer: string; segments: AnswerSegment[]; citations: ResolvedCitation[] }
  | { kind: "error"; message: string; notReady?: boolean };

const ERRORS: Record<string, string> = {
  not_found: "We couldn't find this book.",
  not_ready: "This book isn't ready for this yet. Try again in a moment.",
  unauthorized: "Your session expired. Sign in again.",
};

/** Hook para os endpoints SSE (/explain e /ask): deltas ao vivo, resposta final com citações verificadas. */
export function useAiStream() {
  const [state, setState] = useState<AiState>({ kind: "idle" });
  const cancel = useRef<(() => void) | null>(null);

  const stop = useCallback(() => { cancel.current?.(); cancel.current = null; }, []);
  useEffect(() => stop, [stop]);

  const start = useCallback(async (path: string, body: unknown, retry = true) => {
    stop();
    setState({ kind: "streaming", text: "" });
    const token = await freshAccessToken();
    if (!token) { setState({ kind: "error", message: ERRORS.unauthorized! }); return; }
    let text = "";
    cancel.current = streamSse(`${API_URL}${path}`, token, body, {
      onEvent: (ev) => {
        if (ev.event === "delta") { text += ev.data.text; setState({ kind: "streaming", text }); }
        else if (ev.event === "final") setState({ kind: "done", answer: ev.data.answer, segments: ev.data.segments, citations: ev.data.citations });
        else if (ev.event === "error") setState({ kind: "error", message: "We couldn't generate an answer right now. Try again." });
      },
      onHttpError: async (status, json) => {
        if (status === 401 && retry && (await refreshSession())) return start(path, body, false);
        setState({ kind: "error", message: ERRORS[json?.error ?? ""] ?? "Something went wrong. Try again.", notReady: json?.error === "not_ready" });
      },
      onNetworkError: () => setState({ kind: "error", message: "No connection. AI features need the internet." }),
    });
  }, [stop]);

  const reset = useCallback(() => { stop(); setState({ kind: "idle" }); }, [stop]);
  return { state, start, reset, stop };
}
