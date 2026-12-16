import { useCallback, useEffect } from "react";
import { Modal, Pressable, ScrollView, StyleSheet, View } from "react-native";
import { useSafeAreaInsets } from "react-native-safe-area-context";
import { colors, radius } from "@bookmind/shared/design-tokens";
import { Text } from "@/design-system/Text";
import { AiAnswer } from "./AiAnswer";
import { useAiStream } from "./useAiStream";
import type { SelectionPayload } from "@/features/reader/types";

interface Props {
  bookId: string;
  action: "explain" | "simplify";
  selection: SelectionPayload;
  onClose: () => void;
}

/** Sheet do leitor: Explicar/Simplificar a seleção, ligado a POST /books/:id/explain (SSE). */
export function ExplainSheet({ bookId, action, selection, onClose }: Props) {
  const insets = useSafeAreaInsets();
  const { state, start, stop } = useAiStream();

  const run = useCallback(() => {
    start(`/books/${bookId}/explain`, {
      text: selection.text.slice(0, 2000),
      context: selection.context.slice(0, 4000),
      anchor: selection.anchor.kind === "txt" ? selection.anchor : undefined,
      action,
    });
  }, [start, bookId, selection, action]);

  useEffect(() => { run(); }, [run]);

  return (
    <Modal visible transparent animationType="slide" onRequestClose={() => { stop(); onClose(); }}>
      <Pressable style={styles.scrim} onPress={() => { stop(); onClose(); }} accessibilityLabel="Close" />
      <View style={[styles.sheet, { paddingBottom: insets.bottom + 12 }]} accessibilityViewIsModal>
        <View style={styles.handle} />
        <Text variant="mono" style={{ color: colors.accent }}>{action === "explain" ? "EXPLAIN" : "SIMPLIFY"}</Text>
        <Text variant="caption" numberOfLines={3} style={styles.quote}>“{selection.text}”</Text>
        <ScrollView contentContainerStyle={{ paddingBottom: 16 }}>
          <AiAnswer state={state} onRetry={run} />
        </ScrollView>
      </View>
    </Modal>
  );
}

const styles = StyleSheet.create({
  scrim: { flex: 1, backgroundColor: "rgba(0,0,0,0.5)" },
  sheet: { backgroundColor: colors.surface, borderTopLeftRadius: 16, borderTopRightRadius: 16, padding: 20, gap: 10, maxHeight: "75%", minHeight: 240 },
  handle: { alignSelf: "center", width: 36, height: 4, borderRadius: 2, backgroundColor: colors.border, marginBottom: 4 },
  quote: { borderLeftWidth: 2, borderLeftColor: colors.accent, paddingLeft: 10, borderRadius: radius.sm },
});
