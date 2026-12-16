import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { ActivityIndicator, Modal, Pressable, StatusBar, StyleSheet, View } from "react-native";
import { useLocalSearchParams, useRouter } from "expo-router";
import type { WebViewMessageEvent } from "react-native-webview";
import { WebView, type WebViewHandle } from "@/features/reader/WebView";
import { useSafeAreaInsets } from "react-native-safe-area-context";
import * as FileSystem from "expo-file-system/legacy";
import * as Haptics from "expo-haptics";
import Animated, { FadeIn, FadeOut } from "react-native-reanimated";
import { ArrowLeft, Type, List } from "lucide-react-native";

import { colors, hit } from "@bookmind/shared/design-tokens";
import { Text } from "@/design-system/Text";
import { Button } from "@/design-system/Button";
import { useReduceMotion } from "@/design-system/theme";
import { api } from "@/data/api";

import { buildReaderHtml } from "@/features/reader/readerHtml";
import { SelectionBar, type SelectionAction } from "@/features/reader/SelectionBar";
import { ExplainSheet } from "@/features/ai/ExplainSheet";
import { AppearanceSheet } from "@/features/reader/AppearanceSheet";
import { useReaderStore } from "@/features/reader/useReaderStore";
import { useReadingProgress } from "@/features/reader/useReadingProgress";
import { THEME_COLORS, type FromWeb, type ReadingPosition, type SelectionPayload, type ToWeb } from "@/features/reader/types";

interface BookMeta {
  id: string; title: string; format: "epub" | "txt" | "pdf";
  position: ReadingPosition | null; ingestStatus: string; ingestProgress: number;
}
type FileUrlResponse =
  | { kind: "epub"; url: string }
  | { kind: "txt"; text: string; chapters: { title: string; start: number; end: number }[] }
  | { status: string; error: string | null };
interface TxtPayload { text: string; chapters: { title: string; start: number; end: number }[] }

type LoadState = { kind: "loading" } | { kind: "error"; message: string } | { kind: "ready" };

export default function ReaderScreen() {
  const { id } = useLocalSearchParams<{ id: string }>();
  const router = useRouter();
  const insets = useSafeAreaInsets();
  const reduce = useReduceMotion();

  const web = useRef<WebViewHandle>(null);
  const prefs = useReaderStore((s) => s.prefs);
  const hydrated = useReaderStore((s) => s.hydrated);
  const hydrate = useReaderStore((s) => s.hydrate);
  const updatePrefs = useReaderStore((s) => s.update);
  const { save: saveProgress, flush } = useReadingProgress(id);

  const [book, setBook] = useState<BookMeta | null>(null);
  const [state, setState] = useState<LoadState>({ kind: "loading" });
  const [controls, setControls] = useState(true);
  const [webReady, setWebReady] = useState(false);
  const [position, setPosition] = useState<{ percent: number; chapter: string | null }>({ percent: 0, chapter: null });
  const [selection, setSelection] = useState<SelectionPayload | null>(null);
  const [showAppearance, setShowAppearance] = useState(false);
  const [toc, setToc] = useState<{ title: string; href: string }[]>([]);
  const [showToc, setShowToc] = useState(false);
  const [explain, setExplain] = useState<{ action: "explain" | "simplify"; selection: SelectionPayload } | null>(null);

  const send = useCallback((m: ToWeb | { t: "open-epub"; base64: string; startCfi?: string } | { t: "open-txt"; payload: TxtPayload; startOffset?: number }) => {
    web.current?.postMessage(JSON.stringify(m));
  }, []);

  useEffect(() => { if (!hydrated) hydrate(); }, [hydrated, hydrate]);

  /* -------- 1. Carrega metadados e arquivo -------- */
  const initialPrefs = useRef(prefs);
  useEffect(() => { if (hydrated) initialPrefs.current = useReaderStore.getState().prefs; }, [hydrated]);

  const loadBook = useCallback(async () => {
    setState({ kind: "loading" }); setWebReady(false);
    try {
      const meta = await api.get<BookMeta>(`/books/${id}`);
      if (meta.format === "pdf") throw new Error("PDF reading isn't supported yet.");
      if (!["ready_to_read", "embedding", "ready"].includes(meta.ingestStatus)) {
        throw new Error("This book is still being prepared.");
      }
      setBook(meta);
      // Cache local: baixa uma vez, reabre offline.
      const dir = `${FileSystem.documentDirectory}books/`;
      await FileSystem.makeDirectoryAsync(dir, { intermediates: true }).catch(() => {});
      const local = `${dir}${id}.${meta.format === "epub" ? "epub" : "json"}`;
      const info = await FileSystem.getInfoAsync(local);
      if (!info.exists) {
        const f = await api.get<FileUrlResponse>(`/books/${id}/file-url`);
        if ("kind" in f && f.kind === "txt") {
          // TXT: a API devolve o texto normalizado + capítulos (offsets); gravamos o JSON para abrir offline.
          await FileSystem.writeAsStringAsync(local, JSON.stringify({ text: f.text, chapters: f.chapters }));
        } else if ("kind" in f && f.kind === "epub") {
          const res = await FileSystem.downloadAsync(f.url, local); // URL assinada de curta duração
          if (res.status !== 200) throw new Error("Download failed");
        } else {
          throw new Error("This book is still being prepared.");
        }
      }
      setState({ kind: "ready" });
    } catch (e) {
      setState({ kind: "error", message: (e as Error).message });
    }
  }, [id]);

  useEffect(() => { loadBook(); }, [loadBook]);

  /* -------- 2. Quando a WebView carrega, injeta o livro -------- */
  const openBookInWeb = useCallback(async () => {
    if (!book) return;
    const dir = `${FileSystem.documentDirectory}books/`;
    try {
      if (book.format === "epub") {
        const b64 = await FileSystem.readAsStringAsync(`${dir}${id}.epub`, { encoding: FileSystem.EncodingType.Base64 });
        send({ t: "open-epub", base64: b64, startCfi: book.position?.kind === "epub" ? book.position.cfi : undefined });
      } else {
        const raw = await FileSystem.readAsStringAsync(`${dir}${id}.json`);
        const payload = JSON.parse(raw) as TxtPayload;
        send({ t: "open-txt", payload, startOffset: book.position?.kind === "txt" ? book.position.offset : undefined });
      }
    } catch {
      setState({ kind: "error", message: "Couldn't open this book." });
    }
  }, [book, id, send]);

  /* -------- 3. Mensagens da WebView -------- */
  const onMessage = useCallback((ev: WebViewMessageEvent) => {
    let m: FromWeb;
    try { m = JSON.parse(ev.nativeEvent.data); } catch { return; }
    switch (m.t) {
      case "ready": setWebReady(true); break;
      case "toc": setToc(m.chapters); break;
      case "position":
        setPosition({ percent: m.pos.percent, chapter: m.chapterTitle });
        saveProgress(m.pos);
        break;
      case "selection": setSelection(m.sel); setControls(false); break;
      case "selection-cleared": setSelection(null); break;
      case "tap":
        if (selection) { send({ t: "clear-selection" }); setSelection(null); return; }
        if (m.zone === "center") setControls((v) => !v);
        break;
      case "error": setState({ kind: "error", message: "Couldn't display this book." }); break;
    }
  }, [saveProgress, send, selection]);

  /* -------- 4. Preferências ao vivo -------- */
  useEffect(() => { if (webReady) send({ t: "prefs", prefs }); }, [prefs, webReady, send]);

  /* -------- 5. Ações da barra contextual -------- */
  const onAction = useCallback((a: SelectionAction) => {
    if (!selection) return;
    if (a === "explain" || a === "simplify") setExplain({ action: a, selection }); // sheet ligada a POST /books/:id/explain
    else if (a === "ask") router.push({ pathname: "/book/[id]/ask", params: { id, text: selection.text } });
    send({ t: "clear-selection" });
    setSelection(null);
  }, [selection, router, id, send]);

  /* -------- Render -------- */
  const html = useMemo(() => buildReaderHtml(book?.format === "txt" ? "txt" : "epub", initialPrefs.current), [book?.format]);
  const theme = THEME_COLORS[prefs.theme];
  const goBack = useCallback(async () => { await flush(); router.back(); }, [flush, router]);

  if (state.kind === "error") {
    return (
      <View style={[styles.center, { backgroundColor: colors.bg, paddingTop: insets.top }]}>
        <Text variant="title" style={{ textAlign: "center" }}>Something went wrong.</Text>
        <Text variant="caption" style={{ textAlign: "center", marginVertical: 12 }}>{state.message}</Text>
        <View style={{ gap: 8, alignSelf: "stretch" }}>
          <Button label="Try again" onPress={loadBook} />
          <Button label="Back to library" variant="ghost" onPress={goBack} />
        </View>
      </View>
    );
  }

  return (
    <View style={[styles.root, { backgroundColor: theme.bg }]}>
      <StatusBar hidden={!controls} barStyle={prefs.theme === "light" || prefs.theme === "sepia" ? "dark-content" : "light-content"} />

      {state.kind === "ready" && book && (
        <WebView
          ref={web}
          originWhitelist={["about:blank"]}
          source={{ html }}
          onMessage={onMessage}
          onLoadEnd={openBookInWeb}
          javaScriptEnabled
          domStorageEnabled={false}
          allowFileAccess={false}
          setSupportMultipleWindows={false}
          scrollEnabled={book.format === "txt"}
          bounces={false}
          overScrollMode="never"
          showsVerticalScrollIndicator={false}
          // `contextMenuHidden` não existe em react-native-webview 14 (risco #6 do HANDOFF confirmado).
          // `menuItems` vazio remove os itens customizados; o menu nativo do Android precisa ser conferido em aparelho.
          menuItems={[]}
          onShouldStartLoadWithRequest={(r) => r.url === "about:blank" || r.url.startsWith("data:")}
          style={{ backgroundColor: theme.bg }}
          accessibilityLabel="Book content"
        />
      )}

      {(state.kind === "loading" || (state.kind === "ready" && !webReady)) && (
        <View style={[StyleSheet.absoluteFill, styles.center, { backgroundColor: theme.bg }]} accessibilityLiveRegion="polite">
          <ActivityIndicator color={theme.fg} />
        </View>
      )}

      {controls && (
        <Animated.View entering={reduce ? undefined : FadeIn.duration(150)} exiting={reduce ? undefined : FadeOut.duration(120)}
          style={[styles.top, { paddingTop: insets.top + 6, backgroundColor: colors.surface }]}>
          <Pressable accessibilityRole="button" accessibilityLabel="Back" onPress={goBack} style={styles.iconBtn}>
            <ArrowLeft size={22} color={colors.text} strokeWidth={1.75} />
          </Pressable>
          <Text variant="caption" numberOfLines={1} style={styles.topTitle}>{position.chapter ?? book?.title ?? ""}</Text>
          <Pressable accessibilityRole="button" accessibilityLabel="Table of contents" onPress={() => setShowToc(true)} style={styles.iconBtn}>
            <List size={22} color={colors.text} strokeWidth={1.75} />
          </Pressable>
          <Pressable accessibilityRole="button" accessibilityLabel="Appearance" onPress={() => setShowAppearance(true)} style={styles.iconBtn}>
            <Type size={22} color={colors.text} strokeWidth={1.75} />
          </Pressable>
        </Animated.View>
      )}

      {controls && (
        <Animated.View entering={reduce ? undefined : FadeIn.duration(150)} exiting={reduce ? undefined : FadeOut.duration(120)}
          style={[styles.bottom, { paddingBottom: insets.bottom + 10, backgroundColor: colors.surface }]}>
          <View style={styles.track} accessibilityRole="progressbar" accessibilityValue={{ min: 0, max: 100, now: Math.round(position.percent * 100) }}>
            <View style={[styles.fill, { width: `${Math.round(position.percent * 100)}%` }]} />
          </View>
          <Text variant="mono">{Math.round(position.percent * 100)}%</Text>
        </Animated.View>
      )}

      {selection && <SelectionBar rect={selection.rect} onAction={onAction} bottomInset={insets.bottom} actions={["explain", "simplify", "ask"]} />}

      {explain && <ExplainSheet bookId={id} action={explain.action} selection={explain.selection} onClose={() => setExplain(null)} />}

      <Modal visible={showAppearance} transparent animationType={reduce ? "none" : "slide"} onRequestClose={() => setShowAppearance(false)}>
        <Pressable style={styles.scrim} onPress={() => setShowAppearance(false)} accessibilityLabel="Close appearance" />
        <View style={[styles.sheet, { paddingBottom: insets.bottom }]}>
          <AppearanceSheet prefs={prefs} onChange={updatePrefs} />
        </View>
      </Modal>

      <Modal visible={showToc} transparent animationType={reduce ? "none" : "slide"} onRequestClose={() => setShowToc(false)}>
        <Pressable style={styles.scrim} onPress={() => setShowToc(false)} accessibilityLabel="Close table of contents" />
        <View style={[styles.sheet, { paddingBottom: insets.bottom, maxHeight: "70%" }]}>
          <Animated.ScrollView contentContainerStyle={{ padding: 20, gap: 4 }}>
            {toc.map((c, i) => (
              <Pressable key={`${c.href}-${i}`} accessibilityRole="button" accessibilityLabel={c.title}
                style={styles.tocItem}
                onPress={() => { Haptics.selectionAsync(); send({ t: "goto", target: { kind: "href", href: c.href } }); setShowToc(false); setControls(false); }}>
                <Text numberOfLines={2}>{c.title}</Text>
              </Pressable>
            ))}
          </Animated.ScrollView>
        </View>
      </Modal>
    </View>
  );
}

const styles = StyleSheet.create({
  root: { flex: 1 },
  center: { flex: 1, alignItems: "center", justifyContent: "center", padding: 24 },
  top: { position: "absolute", top: 0, left: 0, right: 0, flexDirection: "row", alignItems: "center", paddingHorizontal: 8, paddingBottom: 6, borderBottomWidth: StyleSheet.hairlineWidth, borderBottomColor: colors.border },
  topTitle: { flex: 1, textAlign: "center", marginHorizontal: 8 },
  iconBtn: { width: hit.min, height: hit.min, alignItems: "center", justifyContent: "center" },
  bottom: { position: "absolute", bottom: 0, left: 0, right: 0, flexDirection: "row", alignItems: "center", gap: 12, paddingHorizontal: 20, paddingTop: 12, borderTopWidth: StyleSheet.hairlineWidth, borderTopColor: colors.border },
  track: { flex: 1, height: 2, backgroundColor: colors.border, borderRadius: 1, overflow: "hidden" },
  fill: { height: 2, backgroundColor: colors.text },
  scrim: { flex: 1, backgroundColor: "rgba(0,0,0,0.5)" },
  sheet: { backgroundColor: colors.surface, borderTopLeftRadius: 16, borderTopRightRadius: 16 },
  tocItem: { minHeight: hit.min, justifyContent: "center", paddingVertical: 8 },
});
