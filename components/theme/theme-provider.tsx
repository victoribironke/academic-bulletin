"use client";

/**
 * Light and dark mode (DAP, December 2, 2026). The site follows the device's
 * setting until the person chooses with the header's toggle
 * (components/theme/theme-toggle.tsx); the choice is remembered on this
 * device. Printing is always light, so a printed draft or bulletin looks the
 * same whatever the screen shows.
 */
import { useEffect } from "react";
import { ThemeProvider as NextThemesProvider } from "next-themes";

export const THEME_STORAGE_KEY = "abrs-theme";

function PrintInLight() {
  useEffect(() => {
    const root = document.documentElement;
    let wasDark = false;
    const before = () => {
      wasDark = root.classList.contains("dark");
      if (wasDark) root.classList.remove("dark");
    };
    const after = () => {
      if (wasDark) root.classList.add("dark");
    };
    window.addEventListener("beforeprint", before);
    window.addEventListener("afterprint", after);
    return () => {
      window.removeEventListener("beforeprint", before);
      window.removeEventListener("afterprint", after);
    };
  }, []);
  return null;
}

export function ThemeProvider({ children }: { children: React.ReactNode }) {
  return (
    <NextThemesProvider attribute="class" defaultTheme="system" enableSystem disableTransitionOnChange storageKey={THEME_STORAGE_KEY}>
      <PrintInLight />
      {children}
    </NextThemesProvider>
  );
}
