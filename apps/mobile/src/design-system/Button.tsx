import { Pressable, ActivityIndicator } from "react-native";
import * as Haptics from "expo-haptics";
import { colors, radius, hit } from "@bookmind/shared/design-tokens";
import { Text } from "./Text";

type Props = {
  label: string;
  onPress: () => void | Promise<void>;
  variant?: "primary" | "ghost";
  loading?: boolean;
  disabled?: boolean;
};

export function Button({ label, onPress, variant = "primary", loading, disabled }: Props) {
  const isPrimary = variant === "primary";
  return (
    <Pressable
      accessibilityRole="button"
      accessibilityLabel={label}
      accessibilityState={{ disabled: !!disabled || !!loading, busy: !!loading }}
      disabled={disabled || loading}
      onPress={async () => { Haptics.selectionAsync(); await onPress(); }}
      style={({ pressed }) => ({
        minHeight: hit.min,
        paddingHorizontal: 20,
        borderRadius: radius.md,
        alignItems: "center",
        justifyContent: "center",
        backgroundColor: isPrimary ? colors.text : "transparent",
        borderWidth: isPrimary ? 0 : 1,
        borderColor: colors.border,
        opacity: disabled ? 0.4 : pressed ? 0.85 : 1,
      })}
    >
      {loading ? (
        <ActivityIndicator color={isPrimary ? colors.bg : colors.text} />
      ) : (
        <Text style={{ color: isPrimary ? colors.bg : colors.text, fontWeight: "600" }}>{label}</Text>
      )}
    </Pressable>
  );
}
