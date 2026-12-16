import type { AiStreamEvent } from "@bookmind/shared/schemas";

/** Remove do buffer os eventos SSE completos e devolve o que sobrou (evento ainda incompleto). */
export function parseSseBuffer(buffer: string): { events: AiStreamEvent[]; rest: string } {
  const events: AiStreamEvent[] = [];
  let rest = buffer;
  let i: number;
  while ((i = rest.indexOf("\n\n")) >= 0) {
    const block = rest.slice(0, i);
    rest = rest.slice(i + 2);
    const event = /^event: (.*)$/m.exec(block)?.[1];
    const data = /^data: (.*)$/m.exec(block)?.[1];
    if (!event || data == null) continue;
    try { events.push({ event, data: JSON.parse(data) } as AiStreamEvent); } catch { /* bloco malformado: ignora */ }
  }
  return { events, rest };
}

export interface SseHandlers {
  onEvent: (ev: AiStreamEvent) => void;
  /** Resposta que não é SSE (404/409/401...): devolve o status e o JSON de erro. */
  onHttpError: (status: number, body: { error?: string; message?: string } | null) => void;
  onNetworkError: () => void;
}

/**
 * POST com resposta em streaming SSE. O `fetch` do React Native não expõe o corpo em fluxo, então usamos
 * XMLHttpRequest e lemos `responseText` a cada `progress`. Devolve uma função para cancelar.
 */
export function streamSse(url: string, accessToken: string, body: unknown, h: SseHandlers): () => void {
  const xhr = new XMLHttpRequest();
  let consumed = 0;
  let buffer = "";
  let isSse = false;

  const pump = () => {
    const text = xhr.responseText ?? "";
    buffer += text.slice(consumed);
    consumed = text.length;
    const { events, rest } = parseSseBuffer(buffer);
    buffer = rest;
    for (const ev of events) h.onEvent(ev);
  };

  xhr.open("POST", url);
  xhr.setRequestHeader("content-type", "application/json");
  xhr.setRequestHeader("authorization", `Bearer ${accessToken}`);
  xhr.onreadystatechange = () => {
    if (xhr.readyState === xhr.HEADERS_RECEIVED) isSse = (xhr.getResponseHeader("content-type") ?? "").includes("text/event-stream");
  };
  xhr.onprogress = () => { if (isSse) pump(); };
  xhr.onload = () => {
    if (isSse) { pump(); return; }
    let parsed: { error?: string; message?: string } | null = null;
    try { parsed = JSON.parse(xhr.responseText); } catch { /* sem corpo */ }
    h.onHttpError(xhr.status, parsed);
  };
  xhr.onerror = () => h.onNetworkError();
  xhr.ontimeout = () => h.onNetworkError();
  xhr.send(JSON.stringify(body));
  return () => xhr.abort();
}
