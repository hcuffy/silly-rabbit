import type { Browser, BrowserContext, Page } from "playwright";
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it } from "vitest";
import { assessPageAuthentication, AuthenticationFailedError, establishAuthenticatedSession, extractAuthOutcome } from "../authentication.js";
import { launchChromium } from "../launchChromium.js";
import { startAuthTargetServer, type AuthTargetServer } from "./authTargetServer.js";

describe("login wall detection and auth outcome classification (real chromium)", () => {
  let target: AuthTargetServer;
  let browser: Browser;
  let context: BrowserContext;
  let page: Page;

  beforeAll(async () => {
    target = await startAuthTargetServer();
    browser = await launchChromium();
  });

  afterAll(async () => {
    await browser.close();
    await target.close();
  });

  beforeEach(async () => {
    context = await browser.newContext();
    page = await context.newPage();
  });

  afterEach(async () => {
    await context.close();
  });

  const storedLogin = { capturedAt: new Date("2026-01-02T03:04:05.000Z") };

  it("no stored login and a public page → not_configured (nothing configured, nothing required)", async () => {
    const outcome = await establishAuthenticatedSession({ page, targetUrl: `${target.baseUrl}/public` });

    expect(outcome).toMatchObject({ loginStatus: "not_configured", method: "none" });
    expect(outcome.storageStateCapturedAt).toBeUndefined();
  });

  it("no stored login and a redirect to the login page → unauthenticated, recorded not thrown", async () => {
    const outcome = await establishAuthenticatedSession({
      page,
      targetUrl: `${target.baseUrl}/dashboard`,
      loginUrl: `${target.baseUrl}/login`,
    });

    expect(outcome.loginStatus).toBe("unauthenticated");
    expect(outcome.method).toBe("none");
    expect(outcome.detail).toContain("login page");
  });

  it("a stored login that lands on the login page → expired, thrown as AuthenticationFailedError carrying the outcome", async () => {
    const error = await establishAuthenticatedSession({
      page,
      targetUrl: `${target.baseUrl}/dashboard`,
      loginUrl: `${target.baseUrl}/login`,
      storedLogin,
    }).catch((caught: unknown) => caught);

    expect(error).toBeInstanceOf(AuthenticationFailedError);
    const outcome = extractAuthOutcome(error);
    expect(outcome).toMatchObject({ loginStatus: "expired", method: "storage_state", storageStateCapturedAt: storedLogin.capturedAt });
    expect((error as Error).message).toContain("capture the login again");
  });

  it("detects the login wall by login-like path even when the profile has no loginUrl", async () => {
    const outcome = await establishAuthenticatedSession({ page, targetUrl: `${target.baseUrl}/dashboard` });

    expect(outcome.loginStatus).toBe("unauthenticated");
    expect(outcome.detail).toContain("/login");
  });

  it("an HTTP 401 answer is a login wall", async () => {
    const outcome = await establishAuthenticatedSession({ page, targetUrl: `${target.baseUrl}/unauthorized` });

    expect(outcome.loginStatus).toBe("unauthenticated");
    expect(outcome.detail).toContain("401");
  });

  it("a login form served on the requested URL itself (no redirect) is still a login wall", async () => {
    const outcome = await establishAuthenticatedSession({ page, targetUrl: `${target.baseUrl}/inline-login`, storedLogin }).catch((caught: unknown) =>
      extractAuthOutcome(caught),
    );

    expect(outcome?.loginStatus).toBe("expired");
    expect(outcome?.detail).toContain("login form");
  });

  it("an authenticated page that merely has several password fields (change-password) is not mistaken for a wall", async () => {
    const outcome = await establishAuthenticatedSession({ page, targetUrl: `${target.baseUrl}/settings`, storedLogin });

    expect(outcome).toMatchObject({ loginStatus: "authenticated", method: "storage_state" });
  });

  it("a stored login on a page without a wall → authenticated with the capture time carried through", async () => {
    const outcome = await establishAuthenticatedSession({ page, targetUrl: `${target.baseUrl}/public`, storedLogin });

    expect(outcome).toMatchObject({ loginStatus: "authenticated", method: "storage_state", storageStateCapturedAt: storedLogin.capturedAt });
  });

  it("a redirect blocked by the navigation guard while a stored login is applied is reported expired, not as a raw network error", async () => {
    await page.route("**/*", (route) => (route.request().url().includes("/dashboard") ? route.abort("blockedbyclient") : route.fallback()));

    const error = await establishAuthenticatedSession({ page, targetUrl: `${target.baseUrl}/dashboard`, storedLogin }).catch(
      (caught: unknown) => caught,
    );

    const outcome = extractAuthOutcome(error);
    expect(outcome?.loginStatus).toBe("expired");
    expect(outcome?.detail).toContain("identity provider");
  });

  it("a blocked navigation with no stored login keeps its original error", async () => {
    await page.route("**/*", (route) => route.abort("blockedbyclient"));

    const error = await establishAuthenticatedSession({ page, targetUrl: `${target.baseUrl}/public` }).catch((caught: unknown) => caught);

    expect(error).not.toBeInstanceOf(AuthenticationFailedError);
    expect((error as Error).message).toContain("ERR_BLOCKED_BY_CLIENT");
  });

  it("assessPageAuthentication reads the page the caller already loaded — no second navigation", async () => {
    await page.goto(`${target.baseUrl}/public`);

    const outcome = await assessPageAuthentication({ page, requestedUrl: `${target.baseUrl}/public` });

    expect(outcome.loginStatus).toBe("not_configured");
    expect(page.url()).toBe(`${target.baseUrl}/public`);
  });
});
