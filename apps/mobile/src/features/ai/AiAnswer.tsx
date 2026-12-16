import { ActivityIndicator, StyleSheet, View } from "react-native";
import { colors, radius } from "@bookmind/shared/design-tokens";
import { Text } from "@/design-system/Text";
import { Button } from "@/design-system/Button";
import type { AiState } from "./useAiStream";

/** Mostra a resposta em streaming, as frases com a fonte citada e as marcadas como interpretação. */
export function AiAnswer({ state, onRetry }: { state: AiState; onRetry?: () => void }) {
  if (state.kind === "idle") return null;

  if (state.kind === "error") {
    return (
      <View accessibilityLiveRegion="polite" style={{ gap: 12 }}>
        <Text style={{ color: colors.danger }}>{state.message}</Text>
        {onRetry && <Button label="Try again" variant="ghost" onPress={onRetry} />}
      </View>
    );
  }

  if (state.kind === "streaming") {
    return (
      <View accessibilityLiveRegion="polite" style={{ gap: 8 }}>
        {state.text === "" ? <ActivityIndicator color={colors.accent} /> : <Text>{state.text}</Text>}
      </View>
    );
  }

  const cited = new Map(state.citations.map((c) => [c.id, c]));
  return (
    <View style={{ gap: 16 }}>
      <Text accessibilityLabel={state.answer}>
        {state.segments.map((s, i) => (
          <Text key={i} style={s.inference ? styles.inference : undefined}>{s.text} </Text>
        ))}
      </Text>
      {state.segments.some((s) => s.inference) && (
        <Text variant="caption">Sentences in grey are interpretation, not from the book.</Text>
      )}
      {state.citations.length > 0 && (
        <View style={{ gap: 8 }}>
          <Text variant="mono">SOURCES IN THE BOOK</Text>
          {[...cited.values()].map((c) => (
            <View key={c.id} style={styles.cite} accessible accessibilityLabel={`Source ${c.id}, ${c.chapterTitle || "chapter unknown"}`}>
              <Text variant="mono">[{c.id}] {c.chapterTitle || "Chapter unknown"} · {Math.round(c.percent * 100)}%</Text>
              <Text variant="caption" numberOfLines={4}>“{c.quote}”</Text>
            </View>
          ))}
        </View>
      )}
    </View>
  );
}

const styles = StyleSheet.create({
  inference: { color: colors.textMuted },
  cite: { backgroundColor: colors.surface2, borderRadius: radius.md, padding: 12, gap: 4, borderWidth: StyleSheet.hairlineWidth, borderColor: colors.border },
});
