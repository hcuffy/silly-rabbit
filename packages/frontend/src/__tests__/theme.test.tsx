import { act, render, screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { readFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { runInNewContext } from "node:vm";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { ThemeToggle } from "../components/ThemeToggle.js";
import { getThemePreference, initializeTheme, setThemePreference, subscribeThemePreference, THEME_STORAGE_KEY } from "../lib/theme.js";

const BOOT_SCRIPT = readFileSync(join(dirname(fileURLToPath(import.meta.url)), "..", "..", "public", "theme-boot.js"), "utf-8");

function stubSystemScheme(initiallyDark: boolean) {
  const listeners = new Set<() => void>();
  const media = {
    matches: initiallyDark,
    addEventListener: (_type: string, listener: () => void) => listeners.add(listener),
    removeEventListener: (_type: string, listener: () => void) => listeners.delete(listener),
  };
  vi.stubGlobal("matchMedia", () => media);
  return {
    listeners,
    change(dark: boolean) {
      media.matches = dark;
      listeners.forEach((listener) => listener());
    },
  };
}

function createStorage() {
  const entries = new Map<string, string>();
  return {
    getItem: (key: string) => entries.get(key) ?? null,
    setItem: (key: string, value: string) => void entries.set(key, value),
  };
}

function blockedStorage() {
  const fail = () => {
    throw new Error("storage blocked");
  };
  return { getItem: fail, setItem: fail };
}

const appliedTheme = () => document.documentElement.dataset.theme;

beforeEach(() => {
  vi.stubGlobal("localStorage", createStorage());
});

afterEach(() => {
  vi.unstubAllGlobals();
  delete document.documentElement.dataset.theme;
  document.documentElement.style.colorScheme = "";
});

describe("theme preference", () => {
  it.each([
    [false, "light"],
    [true, "dark"],
  ])("defaults to system and follows the OS (dark=%s)", (dark, expected) => {
    stubSystemScheme(dark);
    initializeTheme();

    expect(getThemePreference()).toBe("system");
    expect(appliedTheme()).toBe(expected);
    expect(document.documentElement.style.colorScheme).toBe(expected);
  });

  it("persists an explicit choice and restores it over the OS scheme", () => {
    stubSystemScheme(false);
    initializeTheme();
    setThemePreference("dark");

    expect(window.localStorage.getItem(THEME_STORAGE_KEY)).toBe("dark");
    delete document.documentElement.dataset.theme;
    initializeTheme();
    expect(getThemePreference()).toBe("dark");
    expect(appliedTheme()).toBe("dark");
  });

  it("falls back to system when the stored value is corrupt", () => {
    stubSystemScheme(true);
    window.localStorage.setItem(THEME_STORAGE_KEY, "sepia");
    initializeTheme();

    expect(getThemePreference()).toBe("system");
    expect(appliedTheme()).toBe("dark");
  });

  it("keeps working when storage throws, and an explicit choice survives OS changes", () => {
    const system = stubSystemScheme(false);
    vi.stubGlobal("localStorage", blockedStorage());
    initializeTheme();
    setThemePreference("dark");
    system.change(false);

    expect(appliedTheme()).toBe("dark");
  });

  it("reacts to OS changes only in system mode and removes its listener on cleanup", () => {
    const system = stubSystemScheme(false);
    const cleanup = initializeTheme();
    system.change(true);
    expect(appliedTheme()).toBe("dark");

    setThemePreference("light");
    system.change(true);
    expect(appliedTheme()).toBe("light");

    cleanup();
    expect(system.listeners.size).toBe(0);
  });
});

describe("ThemeToggle", () => {
  it("cycles System, Light, Dark and back, updating data-theme and storage", async () => {
    stubSystemScheme(true);
    initializeTheme();
    const user = userEvent.setup();
    render(<ThemeToggle collapsed={false} iconSize={18} />);

    await user.click(screen.getByRole("button", { name: "Theme: System. Switch to Light" }));
    expect(appliedTheme()).toBe("light");
    await user.click(screen.getByRole("button", { name: "Theme: Light. Switch to Dark" }));
    expect(appliedTheme()).toBe("dark");
    expect(window.localStorage.getItem(THEME_STORAGE_KEY)).toBe("dark");
    await user.click(screen.getByRole("button", { name: "Theme: Dark. Switch to System" }));
    expect(window.localStorage.getItem(THEME_STORAGE_KEY)).toBe("system");
    expect(screen.getByText("Theme: System")).toBeInTheDocument();
  });

  it("keeps its accessible name when collapsed to an icon", () => {
    setThemePreference("system");
    render(<ThemeToggle collapsed iconSize={18} />);

    expect(screen.getByRole("button", { name: "Theme: System. Switch to Light" })).toBeInTheDocument();
    expect(screen.queryByText("Theme: System")).not.toBeInTheDocument();
  });
});

function changeInOtherTab(key: string | null, newValue: string | null) {
  act(() => void window.dispatchEvent(new StorageEvent("storage", { key, newValue })));
}

describe("cross-tab sync", () => {
  it("follows a theme chosen in another tab and updates the toggle label", () => {
    stubSystemScheme(false);
    const cleanup = initializeTheme();
    render(<ThemeToggle collapsed={false} iconSize={18} />);

    changeInOtherTab(THEME_STORAGE_KEY, "dark");
    expect(appliedTheme()).toBe("dark");
    expect(screen.getByText("Theme: Dark")).toBeInTheDocument();

    changeInOtherTab("unrelated", "light");
    expect(appliedTheme()).toBe("dark");

    changeInOtherTab(null, null);
    expect(appliedTheme()).toBe("light");
    expect(screen.getByText("Theme: System")).toBeInTheDocument();
    cleanup();
  });

  it("stops listening after cleanup", () => {
    stubSystemScheme(false);
    initializeTheme()();

    changeInOtherTab(THEME_STORAGE_KEY, "dark");
    expect(getThemePreference()).toBe("system");
    expect(appliedTheme()).toBe("light");
  });

  it("stops notifying a subscriber once it unsubscribes", () => {
    const listener = vi.fn();
    const unsubscribe = subscribeThemePreference(listener);
    setThemePreference("dark");
    unsubscribe();
    setThemePreference("light");

    expect(listener).toHaveBeenCalledTimes(1);
  });
});

describe("pre-paint boot script", () => {
  it.each([
    ["dark", false, "dark"],
    ["light", true, "light"],
    [null, true, "dark"],
    ["sepia", false, "light"],
    ["throws", true, "dark"],
  ])("stored=%s osDark=%s applies %s", (stored, osDark, expected) => {
    const root = { dataset: {} as Record<string, string>, style: {} as Record<string, string> };
    const localStorage = stored === "throws" ? blockedStorage() : { getItem: () => stored };
    runInNewContext(BOOT_SCRIPT, {
      window: { localStorage, matchMedia: () => ({ matches: osDark }) },
      document: { documentElement: root },
    });

    expect(root.dataset.theme).toBe(expected);
    expect(root.style.colorScheme).toBe(expected);
  });

  it("reads the same storage key as the app", () => {
    expect(BOOT_SCRIPT).toContain(`"${THEME_STORAGE_KEY}"`);
  });
});
