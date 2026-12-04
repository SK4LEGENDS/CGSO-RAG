"use client";

import { useCallback, useEffect, useState } from "react";
import { THEME_STORAGE_KEY as STORAGE_KEY } from "@/lib/theme-script";

export type ThemePreference = "light" | "dark" | "system";

export function readThemePreference(): ThemePreference {
  try {
    const value = window.localStorage.getItem(STORAGE_KEY);
    return value === "light" || value === "dark" ? value : "system";
  } catch {
    return "system";
  }
}

function resolve(preference: ThemePreference): "light" | "dark" {
  if (preference !== "system") return preference;
  return window.matchMedia("(prefers-color-scheme: dark)").matches ? "dark" : "light";
}

export function applyTheme(preference: ThemePreference): void {
  document.documentElement.dataset.theme = resolve(preference);
}

/** The saved theme preference, a setter that persists and applies it, and the resolved theme. */
export function useTheme() {
  const [preference, setPreferenceState] = useState<ThemePreference>("system");
  const [resolved, setResolved] = useState<"light" | "dark">("light");

  useEffect(() => {
    const initial = readThemePreference();
    setPreferenceState(initial);
    setResolved(resolve(initial));
  }, []);

  // Other useTheme instances (e.g. Settings and the command palette) stay in step.
  useEffect(() => {
    const onChange = (event: Event) => {
      const next = (event as CustomEvent<ThemePreference>).detail;
      setPreferenceState(next);
      setResolved(resolve(next));
    };
    window.addEventListener("pluto:theme", onChange);
    return () => window.removeEventListener("pluto:theme", onChange);
  }, []);

  // Follow the operating system while the preference is "system".
  useEffect(() => {
    if (preference !== "system") return;
    const query = window.matchMedia("(prefers-color-scheme: dark)");
    const onChange = () => {
      applyTheme("system");
      setResolved(resolve("system"));
    };
    query.addEventListener("change", onChange);
    return () => query.removeEventListener("change", onChange);
  }, [preference]);

  const setPreference = useCallback((next: ThemePreference) => {
    try {
      window.localStorage.setItem(STORAGE_KEY, next);
    } catch {
      // storage blocked: the theme still applies for this page view
    }
    applyTheme(next);
    window.dispatchEvent(new CustomEvent<ThemePreference>("pluto:theme", { detail: next }));
  }, []);

  return { preference, resolved, setPreference };
}
