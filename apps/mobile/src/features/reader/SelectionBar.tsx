import { useEffect } from "react";
import { Pressable, StyleSheet, useWindowDimensions } from "react-native";
import Animated, { FadeIn, FadeOut } from "react-native-reanimated";
import * as Haptics from "expo-haptics";
import { Sparkles, Lightbulb, AlignLeft, MessageCircle, Highlighter, StickyNote } from "lucide-react-native";
import { colors, radius, hit } from "@bookmind/shared/design-tokens";
import { Text } from "@/design-system/Text";
import { useReduceMotion } from "@/design-system/theme";

export type SelectionAction = "explain" | "simplify" | "summarize" | "ask" | "highlight" | "note";

const ACTIONS: { id: SelectionAction; label: string; Icon: typeof Sparkles; ai: boolean }[] = [
  { id: "explain",   label: "Explain",   Icon: Sparkles,      ai: true },
  { id: "simplify",  label: "Simplify",  Icon: Lightbulb,     ai: true },
  { id: "summarize", label: "Summarize", Icon: AlignLeft,     ai: true },
  { id: "ask",       label: "Ask",       Icon: MessageCircle, ai: true },
  { id: "highlight", label: "Highlight", Icon: Highlighter,   ai: false },
  { id: "note",      label: "Note",      Icon: StickyNote,    ai: false },
];

interface Props {
  rect: { x: number; y: number; width: number; height: number };
  onAction: (a: SelectionAction) => void;
  bottomInset: number;
  /** Só as ações com lógica real aparecem (nada de botão sem função). Padrão: todas. */
  actions?: SelectionAction[];
}

const BAR_H = 52;

export function SelectionBar({ rect, onAction, bottomInset, actions }: Props) {
  const { width, height } = useWindowDimensions();
  const reduce = useReduceMotion();

  // Posiciona acima da seleção; se não couber, abaixo. Sempre dentro da tela.
  const barW = Math.min(width - 16, 420);
  const above = rect.y - BAR_H - 12;
  const top = above > 72 ? above : Math.min(rect.y + rect.height + 12, height - bottomInset - BAR_H - 8);
  const left = Math.max(8, Math.min(rect.x + rect.width / 2 - barW / 2, width - barW - 8));

  useEffect(() => { Haptics.selectionAsync(); }, []);

  return (
    <Animated.View
      entering={reduce ? undefined : FadeIn.duration(120)}
      exiting={reduce ? undefined : FadeOut.duration(100)}
      style={[styles.bar, { top, left, width: barW }]}
      accessibilityRole="toolbar"
      accessibilityLabel="Text actions"
    >
      {ACTIONS.filter((a) => !actions || actions.includes(a.id)).map(({ id, label, Icon, ai }) => (
        <Pressable
          key={id}
          accessibilityRole="button"
          accessibilityLabel={label}
          onPress={() => { Haptics.impactAsync(Haptics.ImpactFeedbackStyle.Light); onAction(id); }}
          hitSlop={4}
          style={({ pressed }) => [styles.item, pressed && { backgroundColor: colors.surface2 }]}
        >
          <Icon size={18} color={ai ? colors.accent : colors.text} strokeWidth={1.75} />
          <Text variant="caption" style={styles.label} numberOfLines={1}>{label}</Text>
        </Pressable>
      ))}
    </Animated.View>
  );
}

const styles = StyleSheet.create({
  bar: {
    position: "absolute",
    height: BAR_H,
    flexDirection: "row",
    alignItems: "center",
    justifyContent: "space-between",
    paddingHorizontal: 4,
    backgroundColor: colors.surface,
    borderRadius: radius.lg,
    borderWidth: StyleSheet.hairlineWidth,
    borderColor: colors.border,
    zIndex: 20,
  },
  item: { flex: 1, minHeight: hit.min, borderRadius: radius.md, alignItems: "center", justifyContent: "center", gap: 2 },
  label: { fontSize: 10, color: colors.textMuted },
});
