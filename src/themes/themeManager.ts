import type { AppSettings, FontFamilyChoice, ThemeId } from "../types";

export interface ThemeMeta {
  id: ThemeId;
  label: string;
  mode: "light" | "dark" | "auto";
}

export const THEME_OPTIONS: ThemeMeta[] = [
  { id: "system", label: "System (Auto)", mode: "auto" },
  { id: "light", label: "Daylight (Light)", mode: "light" },
  { id: "dark", label: "Midnight (Dark)", mode: "dark" },
  { id: "solarized-light", label: "Solarized Light", mode: "light" },
  { id: "solarized-dark", label: "Solarized Dark", mode: "dark" },
  { id: "dracula", label: "Dracula", mode: "dark" },
  { id: "nord", label: "Nord", mode: "dark" },
  { id: "sepia", label: "Sepia Paper", mode: "light" },
  { id: "high-contrast", label: "High Contrast", mode: "dark" },
];

const DARK_THEMES = new Set<string>([
  "dark",
  "solarized-dark",
  "dracula",
  "nord",
  "high-contrast",
]);

const FONT_STACKS: Record<FontFamilyChoice, string> = {
  sans: '"Segoe UI Variable", "Segoe UI", -apple-system, BlinkMacSystemFont, Roboto, Helvetica, Arial, sans-serif',
  serif: 'Georgia, "Cambria", "Times New Roman", Times, serif',
  mono: '"Cascadia Code", "Fira Code", "JetBrains Mono", Consolas, monospace',
};

const OVERRIDE_CSS_VARS: Array<[keyof NonNullable<AppSettings["themeOverrides"][string]>, string]> = [
  ["heading1", "--heading-1"],
  ["heading2", "--heading-2"],
  ["heading3", "--heading-3"],
  ["heading4", "--heading-4"],
  ["heading5", "--heading-5"],
  ["heading6", "--heading-6"],
  ["codeBlockBg", "--code-block-bg"],
  ["calloutNote", "--callout-note-color"],
  ["calloutWarning", "--callout-warning-color"],
];

export function resolveThemeId(theme: ThemeId): string {
  if (theme === "system") {
    const prefersDark = window.matchMedia?.("(prefers-color-scheme: dark)").matches ?? false;
    return prefersDark ? "dark" : "light";
  }
  return theme;
}

export function isResolvedDark(resolvedTheme: string): boolean {
  return DARK_THEMES.has(resolvedTheme);
}

/**
 * Applies the selected theme, typography variables, and per-theme color overrides immediately.
 */
export function applyAppearanceSettings(settings: AppSettings): string {
  const root = document.documentElement;
  const resolved = resolveThemeId(settings.theme);
  const dark = isResolvedDark(resolved);

  root.dataset.theme = resolved;
  root.dataset.themeMode = dark ? "dark" : "light";

  root.style.setProperty("--font-preview", FONT_STACKS[settings.fontFamily] ?? FONT_STACKS.sans);
  root.style.setProperty("--editor-font-size", `${settings.editorFontSize}px`);
  root.style.setProperty("--preview-font-size", `${settings.previewFontSize}px`);
  root.style.setProperty("--preview-line-height", String(settings.lineHeight));
  root.style.setProperty(
    "--preview-max-width",
    settings.contentWidth >= 1400 ? "100%" : `${settings.contentWidth}px`,
  );

  // Clear previous inline color overrides before applying active theme's overrides
  for (const [, cssVar] of OVERRIDE_CSS_VARS) {
    root.style.removeProperty(cssVar);
  }

  const overrides = settings.themeOverrides[resolved];
  if (overrides) {
    for (const [key, cssVar] of OVERRIDE_CSS_VARS) {
      const value = overrides[key];
      if (value && value.trim()) {
        root.style.setProperty(cssVar, value.trim());
      }
    }
  }

  return resolved;
}
