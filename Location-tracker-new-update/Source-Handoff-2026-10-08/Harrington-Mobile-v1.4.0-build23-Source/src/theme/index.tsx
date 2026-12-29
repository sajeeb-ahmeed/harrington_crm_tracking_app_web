import { useEffect } from "react";
import { Appearance, StatusBar, StyleSheet, type ImageStyle, type TextStyle, type ViewStyle } from "react-native";
import { create } from "zustand";
import { readCache, writeCache } from "../storage/cache";
import { readChoice, themeFor, type Theme, type ThemeChoice } from "./palette";

const CACHE_KEY = "appearance";

function savedChoice(): ThemeChoice {
  try { return readChoice(readCache(CACHE_KEY)); } catch { return readChoice(null); }
}

/** This phone's look. It belongs to the phone, not to the account, so signing out keeps it. */
export const useAppearance = create<ThemeChoice & { theme: Theme }>(() => {
  const choice = savedChoice();
  return { ...choice, theme: themeFor(choice) };
});

export function setAppearance(patch: Partial<ThemeChoice>) {
  const { mode, tone, phoneDark } = useAppearance.getState();
  const choice = { mode, tone, phoneDark, ...patch };
  useAppearance.setState({ ...choice, theme: themeFor(choice) });
  try { writeCache(CACHE_KEY, choice); } catch { /* The look still changes until the app restarts. */ }
}

export const useTheme = () => useAppearance((state) => state.theme);

type Named<T> = { [Key in keyof T]: ViewStyle | TextStyle | ImageStyle };

/** Styles that follow the theme: each theme's set is made once, when first shown. */
// eslint-disable-next-line @typescript-eslint/no-explicit-any
export function makeStyles<T extends Named<T> | Named<any>>(make: (c: Theme) => T & Named<any>): () => T {
  const sets = new WeakMap<Theme, T>();
  return function useStyles() {
    const theme = useTheme();
    let styles = sets.get(theme);
    if (!styles) {
      styles = StyleSheet.create(make(theme)) as T;
      sets.set(theme, styles);
    }
    return styles;
  };
}

/**
 * Tells Android which look the app has (its own dialogs and the bars follow),
 * and, for "Same as phone", keeps up with the phone. The app was built as
 * always light, so without this the phone's dark mode is never reported.
 */
export function ThemeKeeper() {
  const mode = useAppearance((state) => state.mode);
  const dark = useAppearance((state) => state.theme.dark);
  useEffect(() => {
    if (mode !== "auto") {
      Appearance.setColorScheme(mode);
      return;
    }
    const follow = () => {
      const phoneDark = Appearance.getColorScheme() === "dark";
      if (phoneDark !== useAppearance.getState().phoneDark) setAppearance({ phoneDark });
    };
    const subscription = Appearance.addChangeListener(follow);
    Appearance.setColorScheme("unspecified");
    // Android switches on its own thread; the listener is silent when nothing changed.
    const timer = setTimeout(follow, 300);
    return () => { subscription.remove(); clearTimeout(timer); };
  }, [mode]);
  return <StatusBar animated barStyle={dark ? "light-content" : "dark-content"} />;
}

export type { Theme } from "./palette";
