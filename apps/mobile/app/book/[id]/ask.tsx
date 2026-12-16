import { useState } from "react";
import { KeyboardAvoidingView, Platform, ScrollView, StyleSheet, TextInput, View } from "react-native";
import { useLocalSearchParams, useRouter } from "expo-router";
import { useSafeAreaInsets } from "react-native-safe-area-context";
import { colors, radius, hit } from "@bookmind/shared/design-tokens";
import { Text } from "@/design-system/Text";
import { Button } from "@/design-system/Button";
import { AiAnswer } from "@/features/ai/AiAnswer";
import { useAiStream } from "@/features/ai/useAiStream";

/** Perguntar ao livro: POST /books/:id/ask (RAG híbrido), resposta com citações verificadas. */
export default function AskScreen() {
  const { id, text } = useLocalSearchParams<{ id: string; text?: string }>();
  const router = useRouter();
  const insets = useSafeAreaInsets();
  const { state, start } = useAiStream();
  const [question, setQuestion] = useState(text ? `About this passage: “${text.slice(0, 200)}”` : "");
  const busy = state.kind === "streaming";
  const send = () => { if (question.trim().length >= 2) start(`/books/${id}/ask`, { question: question.trim().slice(0, 1000) }); };

  return (
    <KeyboardAvoidingView style={[styles.root, { paddingTop: insets.top + 12 }]} behavior={Platform.OS === "ios" ? "padding" : undefined}>
      <View style={styles.header}>
        <Text variant="mono" style={{ color: colors.accent }}>ASK THE BOOK</Text>
        <Button label="Close" variant="ghost" onPress={() => router.back()} />
      </View>
      <ScrollView contentContainerStyle={{ padding: 20, gap: 20 }} keyboardShouldPersistTaps="handled">
        <AiAnswer state={state} onRetry={send} />
        {state.kind === "error" && state.notReady && (
          <Text variant="caption">Asking the whole book needs the AI index, which is still being built.</Text>
        )}
      </ScrollView>
      <View style={[styles.composer, { paddingBottom: insets.bottom + 12 }]}>
        <TextInput
          value={question}
          onChangeText={setQuestion}
          placeholder="Ask anything about this book"
          placeholderTextColor={colors.textMuted}
          multiline
          maxLength={1000}
          accessibilityLabel="Your question"
          style={styles.input}
        />
        <Button label="Ask" onPress={send} loading={busy} disabled={question.trim().length < 2} />
      </View>
    </KeyboardAvoidingView>
  );
}

const styles = StyleSheet.create({
  root: { flex: 1, backgroundColor: colors.bg },
  header: { flexDirection: "row", alignItems: "center", justifyContent: "space-between", paddingHorizontal: 20 },
  composer: { padding: 16, gap: 10, borderTopWidth: StyleSheet.hairlineWidth, borderTopColor: colors.border, backgroundColor: colors.surface },
  input: { minHeight: hit.min, maxHeight: 140, color: colors.text, backgroundColor: colors.surface2, borderRadius: radius.md, paddingHorizontal: 14, paddingVertical: 10, fontSize: 16 },
});
