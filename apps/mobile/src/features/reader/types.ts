export type ReaderTheme = "dark" | "light" | "sepia" | "black";

export interface ReaderPrefs {
  theme: ReaderTheme;
  fontSize: number;      // px, 14–28
  lineHeight: number;    // 1.3–2.0
  fontFamily: "serif" | "sans";
  margin: number;        // px, 12–48
}

export const DEFAULT_PREFS: ReaderPrefs = { theme: "dark", fontSize: 18, lineHeight: 1.6, fontFamily: "serif", margin: 24 };

export const THEME_COLORS: Record<ReaderTheme, { bg: string; fg: string; link: string; selection: string }> = {
  dark:  { bg: "#101216", fg: "#E6E9EF", link: "#4DA3FF", selection: "rgba(77,163,255,0.35)" },
  light: { bg: "#FAFAF7", fg: "#1A1C20", link: "#1F6FD1", selection: "rgba(31,111,209,0.25)" },
  sepia: { bg: "#F4ECD8", fg: "#3B3226", link: "#8A5A1F", selection: "rgba(138,90,31,0.28)" },
  black: { bg: "#000000", fg: "#D8DBE2", link: "#4DA3FF", selection: "rgba(77,163,255,0.35)" },
};

/** Posição de leitura persistida. EPUB: CFI. TXT: offset de caractere no texto normalizado. */
export type ReadingPosition =
  | { kind: "epub"; cfi: string; percent: number }
  | { kind: "txt"; offset: number; percent: number };

export interface SelectionPayload {
  text: string;
  /** EPUB: CFI do range. TXT: offsets. */
  anchor: { kind: "epub"; cfiRange: string } | { kind: "txt"; start: number; end: number };
  /** Retângulo em coordenadas da WebView (px CSS). */
  rect: { x: number; y: number; width: number; height: number };
  /** Parágrafo/sentença ao redor, para dar contexto à IA. */
  context: string;
}

/* Mensagens WebView -> RN */
export type FromWeb =
  | { t: "ready" }
  | { t: "toc"; chapters: { title: string; href: string }[] }
  | { t: "position"; pos: ReadingPosition; chapterTitle: string | null }
  | { t: "selection"; sel: SelectionPayload }
  | { t: "selection-cleared" }
  | { t: "tap"; zone: "left" | "center" | "right" }
  | { t: "error"; message: string };

/* Mensagens RN -> WebView */
export type ToWeb =
  | { t: "prefs"; prefs: ReaderPrefs }
  | { t: "goto"; target: { kind: "cfi"; cfi: string } | { kind: "href"; href: string } | { kind: "offset"; offset: number } }
  | { t: "clear-selection" }
  | { t: "highlights"; items: { id: string; color: string; anchor: SelectionPayload["anchor"] }[] };
