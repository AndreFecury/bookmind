import { z } from "zod";

export const emailSchema = z.string().trim().toLowerCase().email().max(254);
export const passwordSchema = z.string().min(10, "mínimo de 10 caracteres").max(200);

export const registerBody = z.object({ email: emailSchema, password: passwordSchema });
export const loginBody = z.object({ email: emailSchema, password: z.string().min(1).max(200) });
export const refreshBody = z.object({ refreshToken: z.string().min(20).max(200) });

export const tokenPairSchema = z.object({
  accessToken: z.string(),
  refreshToken: z.string(),
  expiresIn: z.number(),
  user: z.object({ id: z.string().uuid(), email: z.string() }),
});
export type TokenPair = z.infer<typeof tokenPairSchema>;

export const readingPositionSchema = z.discriminatedUnion("kind", [
  z.object({ kind: z.literal("epub"), cfi: z.string().max(2000), percent: z.number().min(0).max(1) }),
  z.object({ kind: z.literal("txt"), offset: z.number().int().min(0), percent: z.number().min(0).max(1) }),
]);
export type ReadingPositionDto = z.infer<typeof readingPositionSchema>;

export const progressBody = z.object({ position: readingPositionSchema });

export const ingestStatusSchema = z.enum(["pending", "extracting", "ready_to_read", "embedding", "ready", "failed"]);
export type IngestStatus = z.infer<typeof ingestStatusSchema>;

export const bookSummarySchema = z.object({
  id: z.string().uuid(),
  title: z.string(),
  author: z.string().nullable(),
  format: z.enum(["epub", "txt", "pdf"]).nullable(),
  ingestStatus: ingestStatusSchema,
  ingestProgress: z.number(),
  indexingFailed: z.boolean(),
  percent: z.number(),
  createdAt: z.string(),
});
export type BookSummary = z.infer<typeof bookSummarySchema>;

export const bookDetailSchema = bookSummarySchema.extend({
  position: readingPositionSchema.nullable(),
});
export type BookDetail = z.infer<typeof bookDetailSchema>;

/* ---------- IA ---------- */

export const selectionAnchorSchema = z.union([
  z.object({ kind: z.literal("txt"), start: z.number().int().min(0), end: z.number().int().min(0) }),
  z.object({ kind: z.literal("epub"), cfiRange: z.string().max(2000) }),
]);

export const explainBody = z.object({
  text: z.string().trim().min(1).max(2000),
  /** Parágrafo/sentença ao redor enviado pelo leitor (fallback quando o servidor não localiza o trecho). */
  context: z.string().max(4000).optional(),
  anchor: selectionAnchorSchema.optional(),
  action: z.enum(["explain", "simplify"]).default("explain"),
});
export type ExplainBody = z.infer<typeof explainBody>;

export const askBody = z.object({ question: z.string().trim().min(2).max(1000) });
export type AskBody = z.infer<typeof askBody>;

export interface ResolvedCitation {
  id: string;            // "S1"
  chapterIdx: number;
  chapterTitle: string;
  charStart: number;
  charEnd: number;
  percent: number;       // posição aproximada no livro (0..1), calculada pelo servidor
  quote: string;         // trecho real do livro (nunca vem do modelo)
}

export interface AnswerSegment {
  text: string;
  citations: string[];   // IDs válidos citados nesta frase
  inference: boolean;    // true quando a frase não cita nenhuma fonte
}

/** Eventos SSE emitidos por /explain e /ask. */
export type AiStreamEvent =
  | { event: "delta"; data: { text: string } }
  | { event: "final"; data: { answer: string; segments: AnswerSegment[]; citations: ResolvedCitation[]; discardedCitationIds: string[] } }
  | { event: "error"; data: { message: string } }
  | { event: "done"; data: Record<string, never> };
