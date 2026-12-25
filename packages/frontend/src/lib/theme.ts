export type ThemePreference = "system" | "light" | "dark";

export const THEME_STORAGE_KEY = "silly-rabbit.theme";
const DARK_SCHEME_QUERY = "(prefers-color-scheme: dark)";

let currentPreference: ThemePreference = "system";

function isThemePreference(value: unknown): value is ThemePreference {
  return value === "system" || value === "light" || value === "dark";
}

function readStoredPreference(): ThemePreference {
  try {
    const stored = window.localStorage.getItem(THEME_STORAGE_KEY);
    return isThemePreference(stored) ? stored : "system";
  } catch {
    return "system";
  }
}

function storePreference(preference: ThemePreference): void {
  try {
    window.localStorage.setItem(THEME_STORAGE_KEY, preference);
  } catch {
    return;
  }
}

function darkSchemeMedia(): MediaQueryList | undefined {
  return typeof window.matchMedia === "function" ? window.matchMedia(DARK_SCHEME_QUERY) : undefined;
}

function applyTheme(): void {
  const systemTheme = darkSchemeMedia()?.matches ? "dark" : "light";
  const theme = currentPreference === "system" ? systemTheme : currentPreference;
  document.documentElement.dataset.theme = theme;
  document.documentElement.style.colorScheme = theme;
}

export function getThemePreference(): ThemePreference {
  return currentPreference;
}

export function setThemePreference(preference: ThemePreference): void {
  currentPreference = preference;
  storePreference(preference);
  applyTheme();
}

export function initializeTheme(): () => void {
  currentPreference = readStoredPreference();
  applyTheme();
  const media = darkSchemeMedia();
  media?.addEventListener("change", applyTheme);
  return () => media?.removeEventListener("change", applyTheme);
}
