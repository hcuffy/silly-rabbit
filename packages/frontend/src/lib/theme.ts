export type ThemePreference = "system" | "light" | "dark";

export const THEME_STORAGE_KEY = "silly-rabbit.theme";
const DARK_SCHEME_QUERY = "(prefers-color-scheme: dark)";

let currentPreference: ThemePreference = "system";
const preferenceListeners = new Set<() => void>();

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

function adoptPreference(preference: ThemePreference): void {
  currentPreference = preference;
  applyTheme();
  preferenceListeners.forEach((listener) => listener());
}

function adoptPreferenceFromOtherTab(event: StorageEvent): void {
  if (event.key === THEME_STORAGE_KEY || event.key === null) {
    adoptPreference(isThemePreference(event.newValue) ? event.newValue : "system");
  }
}

export function getThemePreference(): ThemePreference {
  return currentPreference;
}

export function setThemePreference(preference: ThemePreference): void {
  storePreference(preference);
  adoptPreference(preference);
}

export function subscribeThemePreference(listener: () => void): () => void {
  preferenceListeners.add(listener);
  return () => preferenceListeners.delete(listener);
}

export function initializeTheme(): () => void {
  currentPreference = readStoredPreference();
  applyTheme();
  const media = darkSchemeMedia();
  media?.addEventListener("change", applyTheme);
  window.addEventListener("storage", adoptPreferenceFromOtherTab);
  return () => {
    media?.removeEventListener("change", applyTheme);
    window.removeEventListener("storage", adoptPreferenceFromOtherTab);
  };
}
