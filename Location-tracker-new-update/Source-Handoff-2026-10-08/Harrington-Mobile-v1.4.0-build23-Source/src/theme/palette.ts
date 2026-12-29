/** Every colour of the app. A screen takes its colours from here and nowhere else. */
export type ThemeMode = "light" | "dark" | "auto";
export type Tone = "emerald" | "sapphire" | "brass" | "graphite";

const light = {
  dark: false,
  bg: "#FFFFFF",
  surface: "#F2F5F3",
  line: "#E4E9E6",
  text: "#13201A",
  muted: "#5D6B64",
  /** Unused marks: empty hours on the dial, empty bars, the grip of a sheet. */
  tick: "#D5DDD9",
  danger: "#C2362B",
  online: "#1E9E60",
  /** The current time on the dial. */
  now: "#B9822A",
  scrim: "rgba(16,28,22,0.46)",
  /** A menu standing over the scrim. */
  raised: "#FFFFFF",
};

const dark: typeof light = {
  dark: true,
  bg: "#0F1412",
  surface: "#1B2220",
  line: "#28312D",
  text: "#EDF2EF",
  muted: "#9AA7A0",
  tick: "#35403B",
  danger: "#F0776C",
  online: "#3CC584",
  now: "#DBA548",
  scrim: "rgba(0,0,0,0.66)",
  raised: "#1B2220",
};

/** fill: buttons and own messages. tint: a pale ground. ink: icons and links on the page. */
const tones = {
  light: {
    emerald: { fill: "#0B6B4D", tint: "#E2F0EA", ink: "#0B6B4D" },
    sapphire: { fill: "#2258C9", tint: "#E6EDFB", ink: "#2258C9" },
    brass: { fill: "#84601C", tint: "#F5EDDC", ink: "#7A5717" },
    graphite: { fill: "#2C3632", tint: "#E7ECE9", ink: "#2C3632" },
  },
  dark: {
    emerald: { fill: "#107354", tint: "#153328", ink: "#66CBA5" },
    sapphire: { fill: "#2C62D4", tint: "#1A2748", ink: "#93B4FF" },
    brass: { fill: "#89641F", tint: "#352A15", ink: "#E2BC70" },
    graphite: { fill: "#45524C", tint: "#262F2B", ink: "#D6DEDA" },
  },
} satisfies Record<"light" | "dark", Record<Tone, { fill: string; tint: string; ink: string }>>;

/** The same in every theme. */
const fixed = { onFill: "#FFFFFF", onFillMuted: "rgba(255,255,255,0.8)", onFillFaint: "rgba(255,255,255,0.34)", onFillSoft: "rgba(255,255,255,0.18)", end: "#CB3A2F", answer: "#168452" };

export type Theme = typeof light & typeof fixed & { tone: Tone; fill: string; tint: string; ink: string };

export const TONES: Array<{ tone: Tone; label: string }> = [
  { tone: "emerald", label: "Emerald" },
  { tone: "sapphire", label: "Sapphire" },
  { tone: "brass", label: "Brass" },
  { tone: "graphite", label: "Graphite" },
];
export const MODES: Array<{ mode: ThemeMode; label: string }> = [
  { mode: "light", label: "Light" },
  { mode: "dark", label: "Dark" },
  { mode: "auto", label: "Same as phone" },
];

const made = new Map<string, Theme>();

/** The same object for the same choice, so nothing redraws without a change. */
export function themeOf(isDark: boolean, tone: Tone): Theme {
  const key = `${isDark}:${tone}`;
  let theme = made.get(key);
  if (!theme) {
    theme = { ...(isDark ? dark : light), ...fixed, tone, ...tones[isDark ? "dark" : "light"][tone] };
    made.set(key, theme);
  }
  return theme;
}

export type ThemeChoice = { mode: ThemeMode; tone: Tone; /** What the phone itself showed last, for the first picture of the next start. */ phoneDark: boolean };
export const DEFAULT_CHOICE: ThemeChoice = { mode: "light", tone: "emerald", phoneDark: false };

/** A saved choice can be missing, damaged or from another version. */
export function readChoice(saved: unknown): ThemeChoice {
  const value = (saved && typeof saved === "object" ? saved : {}) as Partial<ThemeChoice>;
  return {
    mode: MODES.some((item) => item.mode === value.mode) ? value.mode as ThemeMode : DEFAULT_CHOICE.mode,
    tone: TONES.some((item) => item.tone === value.tone) ? value.tone as Tone : DEFAULT_CHOICE.tone,
    phoneDark: value.phoneDark === true,
  };
}

export const themeFor = (choice: ThemeChoice) => themeOf(choice.mode === "auto" ? choice.phoneDark : choice.mode === "dark", choice.tone);
