import { AccessibilityInfo, PixelRatio } from "react-native";
import { colors, motion } from "@bookmind/shared/design-tokens";
import { useEffect, useState } from "react";

export function useReduceMotion() {
  const [reduce, setReduce] = useState(false);
  useEffect(() => {
    AccessibilityInfo.isReduceMotionEnabled().then(setReduce);
    const sub = AccessibilityInfo.addEventListener("reduceMotionChanged", setReduce);
    return () => sub.remove();
  }, []);
  return reduce;
}

export const fontScale = () => Math.min(PixelRatio.getFontScale(), 1.6); // limita p/ não quebrar layout
export const duration = (reduce: boolean, ms: number) => (reduce ? 0 : ms);
export { colors, motion };
