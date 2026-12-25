import type { Browser } from "playwright";
import { randomUUID } from "node:crypto";
import { mkdtemp, stat } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { assessPageAuthentication, AuthenticationFailedError } from "../authentication.js";
import { launchChromium } from "../launchChromium.js";
import { startLoginCapture } from "../loginCapture.js";
import { loadLoginState, saveLoginState, storageStatePathForProfile } from "../storageStateStore.js";
import { startAuthTargetServer, type AuthTargetServer } from "./authTargetServer.js";

describe("interactive login capture → persisted storageState → reused context", () => {
  let target: AuthTargetServer;
  let browser: Browser;

  beforeAll(async () => {
    target = await startAuthTargetServer();
    browser = await launchChromium();
  });

  afterAll(async () => {
    await browser.close();
    await target.close();
  });

  async function captureAndSave(directory: string, profileId: string): Promise<void> {
    const session = await startLoginCapture({ loginUrl: `${target.baseUrl}/sso`, allowedDomains: [new URL(target.baseUrl).host], headless: true });
    try {
      const { storageState, capturedFromOrigin } = await session.snapshot();
      await saveLoginState(directory, profileId, { targetOrigin: target.baseUrl, capturedFromOrigin, storageState });
    } finally {
      await session.close();
    }
  }

  it("captures the cookie and localStorage a login produced, with 0600 permissions on disk", async () => {
    const directory = await mkdtemp(join(tmpdir(), "silly-rabbit-capture-"));
    const profileId = randomUUID();

    await captureAndSave(directory, profileId);

    const stored = await loadLoginState(directory, profileId);
    expect(stored?.storageState.cookies.map((cookie) => cookie.name)).toEqual(["session"]);
    expect(stored?.storageState.origins).toMatchObject([{ origin: target.baseUrl, localStorage: [{ name: "token", value: "local-storage-token" }] }]);
    expect(stored?.capturedFromOrigin).toBe(target.baseUrl);
    expect((await stat(storageStatePathForProfile(directory, profileId))).mode & 0o777).toBe(0o600);
  });

  it("a fresh context loaded from the stored state is signed in: cookie sent, localStorage restored → authenticated", async () => {
    const directory = await mkdtemp(join(tmpdir(), "silly-rabbit-reuse-"));
    const profileId = randomUUID();
    await captureAndSave(directory, profileId);
    const stored = await loadLoginState(directory, profileId);
    if (!stored) {
      throw new Error("unreachable — saved above");
    }

    const context = await browser.newContext({ storageState: stored.storageState });
    try {
      const page = await context.newPage();
      const response = await page.goto(`${target.baseUrl}/dashboard`);
      const outcome = await assessPageAuthentication({
        page,
        requestedUrl: `${target.baseUrl}/dashboard`,
        loginUrl: `${target.baseUrl}/login`,
        responseStatus: response?.status(),
        storedLogin: { capturedAt: stored.capturedAt },
      });

      expect(await page.locator("h1").textContent()).toBe("Dashboard");
      expect(await page.locator("#token").textContent()).toBe("local-storage-token");
      expect(outcome).toMatchObject({ loginStatus: "authenticated", method: "storage_state", storageStateCapturedAt: stored.capturedAt });
    } finally {
      await context.close();
    }
  });

  it("once the server drops the session, the same stored state is reported expired — the login wall is never silently tested", async () => {
    const directory = await mkdtemp(join(tmpdir(), "silly-rabbit-expired-"));
    const profileId = randomUUID();
    await captureAndSave(directory, profileId);
    const stored = await loadLoginState(directory, profileId);
    if (!stored) {
      throw new Error("unreachable — saved above");
    }
    target.revokeSessions();

    const context = await browser.newContext({ storageState: stored.storageState });
    try {
      const page = await context.newPage();
      const response = await page.goto(`${target.baseUrl}/dashboard`);
      const assessment = assessPageAuthentication({
        page,
        requestedUrl: `${target.baseUrl}/dashboard`,
        loginUrl: `${target.baseUrl}/login`,
        responseStatus: response?.status(),
        storedLogin: { capturedAt: stored.capturedAt },
      });

      const error = await assessment.catch((caught: unknown) => caught);
      expect(error).toBeInstanceOf(AuthenticationFailedError);
      expect((error as AuthenticationFailedError).authOutcome).toMatchObject({
        loginStatus: "expired",
        method: "storage_state",
        storageStateCapturedAt: stored.capturedAt,
      });
    } finally {
      await context.close();
    }
  });

  it("cookies and storage from hosts outside allowedDomains are not captured", async () => {
    const session = await startLoginCapture({ loginUrl: `${target.baseUrl}/sso`, allowedDomains: ["idp-only.example"], headless: true });
    try {
      const { storageState } = await session.snapshot();

      expect(storageState.cookies).toEqual([]);
      expect(storageState.origins).toEqual([]);
    } finally {
      await session.close();
    }
  });

  it.each([
    ["/login", true],
    ["/public", true],
    ["/sso", false],
  ])("flags a capture of %s without signing in as signed out: %s", async (path, expected) => {
    const session = await startLoginCapture({ loginUrl: `${target.baseUrl}${path}`, allowedDomains: [new URL(target.baseUrl).host], headless: true });
    try {
      expect((await session.snapshot()).looksSignedOut).toBe(expected);
    } finally {
      await session.close();
    }
  });

  it("closing the login window before confirming is reported, not silently saved empty", async () => {
    const session = await startLoginCapture({ loginUrl: `${target.baseUrl}/login`, allowedDomains: [new URL(target.baseUrl).host], headless: true });
    await session.close();
    await session.closed;

    await expect(session.snapshot()).rejects.toThrow(/closed before the login was captured/);
  });

  it("a login URL that cannot load fails the capture start and leaves no browser behind", async () => {
    await expect(startLoginCapture({ loginUrl: "http://127.0.0.1:1/", allowedDomains: ["127.0.0.1:1"], headless: true })).rejects.toThrow();
  });
});
