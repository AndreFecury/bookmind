import { View, Pressable, StyleSheet } from "react-native";
import Slider from "@react-native-community/slider";
import { Text } from "@/design-system/Text";
import { colors, radius, hit } from "@bookmind/shared/design-tokens";
import { THEME_COLORS, type ReaderPrefs, type ReaderTheme } from "./types";

interface Props { prefs: ReaderPrefs; onChange: (p: Partial<ReaderPrefs>) => void }

const THEMES: { id: ReaderTheme; label: string }[] = [
  { id: "dark", label: "Dark" }, { id: "light", label: "Light" }, { id: "sepia", label: "Sepia" }, { id: "black", label: "Black" },
];

export function AppearanceSheet({ prefs, onChange }: Props) {
  return (
    <View style={styles.wrap}>
      <View style={styles.row}>
        {THEMES.map((t) => {
          const c = THEME_COLORS[t.id];
          const active = prefs.theme === t.id;
          return (
            <Pressable
              key={t.id}
              accessibilityRole="radio"
              accessibilityState={{ selected: active }}
              accessibilityLabel={`${t.label} theme`}
              onPress={() => onChange({ theme: t.id })}
              style={[styles.swatch, { backgroundColor: c.bg, borderColor: active ? colors.accent : colors.border, borderWidth: active ? 2 : 1 }]}
            >
              <Text style={{ color: c.fg, fontSize: 16 }}>Aa</Text>
            </Pressable>
          );
        })}
      </View>

      <Labeled label="Font size" value={`${prefs.fontSize}`}>
        <Slider minimumValue={14} maximumValue={28} step={1} value={prefs.fontSize}
          onSlidingComplete={(v) => onChange({ fontSize: v })}
          minimumTrackTintColor={colors.text} maximumTrackTintColor={colors.border} thumbTintColor={colors.text}
          accessibilityLabel="Font size" />
      </Labeled>

      <Labeled label="Line spacing" value={prefs.lineHeight.toFixed(1)}>
        <Slider minimumValue={1.3} maximumValue={2} step={0.1} value={prefs.lineHeight}
          onSlidingComplete={(v) => onChange({ lineHeight: Math.round(v * 10) / 10 })}
          minimumTrackTintColor={colors.text} maximumTrackTintColor={colors.border} thumbTintColor={colors.text}
          accessibilityLabel="Line spacing" />
      </Labeled>

      <View style={styles.row}>
        {(["serif", "sans"] as const).map((f) => (
          <Pressable key={f} accessibilityRole="radio" accessibilityState={{ selected: prefs.fontFamily === f }}
            onPress={() => onChange({ fontFamily: f })}
            style={[styles.chip, prefs.fontFamily === f && { borderColor: colors.text }]}>
            <Text style={{ fontFamily: f === "serif" ? "Georgia" : undefined }}>{f === "serif" ? "Serif" : "Sans"}</Text>
          </Pressable>
        ))}
      </View>
    </View>
  );
}

function Labeled({ label, value, children }: { label: string; value: string; children: React.ReactNode }) {
  return (
    <View style={{ gap: 4 }}>
      <View style={styles.between}><Text variant="caption">{label}</Text><Text variant="mono">{value}</Text></View>
      {children}
    </View>
  );
}

const styles = StyleSheet.create({
  wrap: { gap: 20, padding: 20 },
  row: { flexDirection: "row", gap: 10 },
  between: { flexDirection: "row", justifyContent: "space-between" },
  swatch: { flex: 1, height: 56, borderRadius: radius.md, alignItems: "center", justifyContent: "center" },
  chip: { flex: 1, minHeight: hit.min, borderRadius: radius.md, borderWidth: 1, borderColor: colors.border, alignItems: "center", justifyContent: "center" },
});
