export const colors = {
  bg: "#08090B",
  surface: "#101216",
  surface2: "#151820",
  border: "#242933",
  text: "#F5F7FA",
  textMuted: "#9299A6",
  accent: "#4DA3FF",
  warm: "#FF8A3D",
  success: "#48D597",
  danger: "#FF5C5C",
} as const;

export const spacing = { 0: 0, 1: 4, 2: 8, 3: 12, 4: 16, 5: 20, 6: 24, 8: 32, 10: 40, 12: 48 } as const;
export const radius = { sm: 6, md: 10, lg: 14, full: 999 } as const;

export const motion = {
  fast: 120,
  base: 200,
  slow: 300,
  spring: { damping: 18, stiffness: 220, mass: 0.9 },
} as const;

export const type = {
  ui: { family: "Inter", sizes: { xs: 12, sm: 14, md: 16, lg: 20, xl: 28, xxl: 36 } },
  mono: { family: "JetBrainsMono", sizes: { xs: 11, sm: 13 } },
} as const;

export const hit = { min: 44 } as const; // área mínima de toque
