import { chromium } from "playwright";
import { afterEach, describe, expect, it, vi } from "vitest";
import { buildChromiumLaunchOptions, launchChromium } from "../launchChromium.js";

describe("buildChromiumLaunchOptions — Chromium sandbox is on by default", () => {
  it("enables the sandbox when the opt-out variable is absent", () => {
    expect(buildChromiumLaunchOptions({}, {})).toEqual({ chromiumSandbox: true });
  });

  it("keeps the sandbox enabled for any value other than the explicit opt-in", () => {
    expect(buildChromiumLaunchOptions({}, { CHROMIUM_SANDBOX_DISABLED: "false" })).toEqual({ chromiumSandbox: true });
    expect(buildChromiumLaunchOptions({}, { CHROMIUM_SANDBOX_DISABLED: "1" })).toEqual({ chromiumSandbox: true });
  });

  it("disables the sandbox only when CHROMIUM_SANDBOX_DISABLED=true", () => {
    expect(buildChromiumLaunchOptions({}, { CHROMIUM_SANDBOX_DISABLED: "true" })).toEqual({ chromiumSandbox: false });
  });

  it("preserves caller options such as headless alongside the sandbox flag", () => {
    expect(buildChromiumLaunchOptions({ headless: false }, {})).toEqual({ headless: false, chromiumSandbox: true });
  });

  it("a caller cannot smuggle chromiumSandbox: false past the type or the builder", () => {
    const options = buildChromiumLaunchOptions({ headless: true, chromiumSandbox: false } as Parameters<typeof buildChromiumLaunchOptions>[0], {});
    expect(options.chromiumSandbox).toBe(true);
  });
});

describe("launchChromium", () => {
  afterEach(() => {
    vi.unstubAllEnvs();
    vi.restoreAllMocks();
  });

  it("passes chromiumSandbox: true to Playwright by default", async () => {
    vi.stubEnv("CHROMIUM_SANDBOX_DISABLED", "");
    const launch = vi.spyOn(chromium, "launch").mockResolvedValue({} as Awaited<ReturnType<typeof chromium.launch>>);
    await launchChromium();
    expect(launch).toHaveBeenCalledWith({ chromiumSandbox: true });
  });

  it("passes chromiumSandbox: false only with the explicit opt-in", async () => {
    vi.stubEnv("CHROMIUM_SANDBOX_DISABLED", "true");
    const launch = vi.spyOn(chromium, "launch").mockResolvedValue({} as Awaited<ReturnType<typeof chromium.launch>>);
    await launchChromium();
    expect(launch).toHaveBeenCalledWith({ chromiumSandbox: false });
  });

  it.skipIf(process.env.CHROMIUM_SANDBOX_DISABLED === "true")("really launches and drives a page with the sandbox enabled", async () => {
    vi.stubEnv("CHROMIUM_SANDBOX_DISABLED", "");
    const browser = await launchChromium();
    try {
      const page = await browser.newPage();
      await page.setContent("<h1>sandboxed</h1>");
      expect(await page.getByRole("heading").textContent()).toBe("sandboxed");
    } finally {
      await browser.close();
    }
  });
});
