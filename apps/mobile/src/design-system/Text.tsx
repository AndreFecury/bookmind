import { Text as RNText, TextProps } from "react-native";
import { colors, type } from "@bookmind/shared/design-tokens";

type Variant = "title" | "body" | "caption" | "mono";
const styles = {
  title:   { fontFamily: type.ui.family,   fontSize: type.ui.sizes.xl, color: colors.text, letterSpacing: -0.4 },
  body:    { fontFamily: type.ui.family,   fontSize: type.ui.sizes.md, color: colors.text, lineHeight: 24 },
  caption: { fontFamily: type.ui.family,   fontSize: type.ui.sizes.sm, color: colors.textMuted },
  mono:    { fontFamily: type.mono.family, fontSize: type.mono.sizes.sm, color: colors.textMuted },
} as const;

export function Text({ variant = "body", style, ...p }: TextProps & { variant?: Variant }) {
  return <RNText allowFontScaling maxFontSizeMultiplier={1.6} style={[styles[variant], style]} {...p} />;
}
