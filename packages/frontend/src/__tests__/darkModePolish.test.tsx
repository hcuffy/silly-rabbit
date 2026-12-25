import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { render, screen, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { readFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { MemoryRouter } from "react-router";
import { afterEach, describe, expect, it } from "vitest";
import { AppShell } from "../AppShell.js";
import { getThemePreference, setThemePreference } from "../lib/theme.js";
import { LoginScreen } from "../views/LoginScreen.js";

const css = readFileSync(join(dirname(fileURLToPath(import.meta.url)), "..", "styles.css"), "utf-8");
const mobileCss = css.slice(css.indexOf("@media (max-width: 720px)"));

function ruleBody(source: string, selector: string): string {
  const start = source.indexOf(`${selector} {`);
  return start === -1 ? "" : source.slice(start, source.indexOf("}", start));
}

function token(block: string, name: string): string {
  return ruleBody(css, block).match(new RegExp(`--${name}: (#[0-9a-f]{6});`))?.[1] ?? "";
}

function luminance(hex: string): number {
  const [red = 0, green = 0, blue = 0] = [1, 3, 5].map((start) => {
    const channel = Number.parseInt(hex.slice(start, start + 2), 16) / 255;
    return channel <= 0.03928 ? channel / 12.92 : ((channel + 0.055) / 1.055) ** 2.4;
  });
  return 0.2126 * red + 0.7152 * green + 0.0722 * blue;
}

function contrast(first: string, second: string): number {
  const [lighter = 0, darker = 0] = [luminance(first), luminance(second)].sort((left, right) => right - left);
  return (lighter + 0.05) / (darker + 0.05);
}

afterEach(() => setThemePreference("system"));

describe("login screen theme toggle", () => {
  it("drives the shared theme store before sign-in and leaves focus on the password field", async () => {
    setThemePreference("system");
    const user = userEvent.setup();
    render(
      <QueryClientProvider client={new QueryClient()}>
        <LoginScreen />
      </QueryClientProvider>,
    );

    expect(screen.getByLabelText("Password")).toHaveFocus();
    await user.click(screen.getByRole("button", { name: "Theme: System. Switch to Light" }));
    await user.click(screen.getByRole("button", { name: "Theme: Light. Switch to Dark" }));

    expect(getThemePreference()).toBe("dark");
    expect(document.documentElement.dataset.theme).toBe("dark");
  });
});

describe("mobile theme toggle", () => {
  it("sits outside the scrolling link strip", () => {
    render(
      <MemoryRouter>
        <AppShell />
      </MemoryRouter>,
    );
    const navigation = screen.getByRole("navigation", { name: "Main" });
    const links = navigation.querySelector<HTMLElement>(".app-shell__links");

    expect(within(navigation).getByRole("button", { name: /^Theme:/ }).parentElement).toBe(navigation);
    expect(within(links as HTMLElement).getAllByRole("link")).toHaveLength(5);
  });

  it("wraps the rail and scrolls only the link strip", () => {
    const rail = ruleBody(mobileCss, ".app-shell--collapsed .app-shell__rail");
    const links = ruleBody(mobileCss, ".app-shell--collapsed .app-shell__links");

    expect(rail).toContain("flex-wrap: wrap;");
    expect(rail).not.toContain("overflow-x");
    expect(links).toContain("order: 1;");
    expect(links).toContain("width: 100%;");
    expect(links).toContain("overflow-x: auto;");
  });

  it("leaves the scrolling link strip room for the keyboard focus ring", () => {
    const links = ruleBody(mobileCss, ".app-shell--collapsed .app-shell__links");

    expect(links).toContain("padding: var(--space-1);");
    expect(links).toContain("margin: calc(-1 * var(--space-1));");
  });
});

describe("brand logo", () => {
  it("paints the logo mask with the themed accent color", () => {
    const logo = ruleBody(css, ".app-shell__brand-logo");

    expect(logo).toContain("background-color: var(--accent);");
    expect(logo).toContain('mask: url("/images/silly-rabbit-logo-detailed-1024.png")');
  });

  it("stays visible in forced-colors mode", () => {
    const forcedColors = css.slice(css.indexOf("@media (forced-colors: active)"));

    expect(ruleBody(forcedColors, ".app-shell__brand-logo")).toContain("background-color: CanvasText;");
  });

  it.each([
    ["light", ":root", 4.5],
    ["dark", ':root[data-theme="dark"]', 7],
  ])("has strong contrast against the %s rail", (_theme, block, minimum) => {
    expect(contrast(token(block, "accent"), token(block, "surface"))).toBeGreaterThanOrEqual(minimum);
  });
});
