import type { AuthOutcome } from "@silly-rabbit/shared";
import type { Browser } from "playwright";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { AuthenticationFailedError } from "../authentication.js";
import { explore } from "../explore.js";
import { launchChromium } from "../launchChromium.js";
import { startLoginCapture } from "../loginCapture.js";
import { startAuthTargetServer, type AuthTargetServer } from "./authTargetServer.js";

const CHARTER = "test the locations flow";

describe("explore() attaches the stored login and reports an honest auth outcome", () => {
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

  async function captureStorageState(): Promise<Awaited<ReturnType<Awaited<ReturnType<typeof startLoginCapture>>["snapshot"]>>["storageState"]> {
    const session = await startLoginCapture({ loginUrl: `${target.baseUrl}/sso`, allowedDomains: [new URL(target.baseUrl).host], headless: true });
    try {
      return (await session.snapshot()).storageState;
    } finally {
      await session.close();
    }
  }

  function collectOutcomes(): { outcomes: AuthOutcome[]; onAuthOutcome: (outcome: AuthOutcome) => void } {
    const outcomes: AuthOutcome[] = [];
    return { outcomes, onAuthOutcome: (outcome) => void outcomes.push(outcome) };
  }

  it("a valid stored login reaches the protected page and reports authenticated/storage_state", async () => {
    const storageState = await captureStorageState();
    const capturedAt = new Date();
    const { outcomes, onAuthOutcome } = collectOutcomes();

    const observations = await explore({
      charter: CHARTER,
      baseUrl: target.baseUrl,
      browser,
      storageState,
      storageStateCapturedAt: capturedAt,
      loginUrl: `${target.baseUrl}/login`,
      charterNav: { locationsPath: "/dashboard" },
      onAuthOutcome,
    });

    expect(observations).toHaveLength(1);
    expect(observations[0]?.url).toBe(`${target.baseUrl}/dashboard`);
    expect(outcomes).toHaveLength(1);
    expect(outcomes[0]).toMatchObject({ loginStatus: "authenticated", method: "storage_state", storageStateCapturedAt: capturedAt });
  });

  it("an expired stored login aborts before any observation is captured and never reports authenticated", async () => {
    const storageState = await captureStorageState();
    target.revokeSessions();
    const { outcomes, onAuthOutcome } = collectOutcomes();

    const error = await explore({
      charter: CHARTER,
      baseUrl: target.baseUrl,
      browser,
      storageState,
      loginUrl: `${target.baseUrl}/login`,
      charterNav: { locationsPath: "/dashboard" },
      onAuthOutcome,
    }).catch((caught: unknown) => caught);

    expect(error).toBeInstanceOf(AuthenticationFailedError);
    expect((error as AuthenticationFailedError).authOutcome.loginStatus).toBe("expired");
    expect(outcomes).toEqual([]);
  });

  it("with nothing configured and a protected page, reports unauthenticated and still runs (no silent pass, no abort)", async () => {
    const { outcomes, onAuthOutcome } = collectOutcomes();

    const observations = await explore({
      charter: CHARTER,
      baseUrl: target.baseUrl,
      browser,
      charterNav: { locationsPath: "/dashboard" },
      onAuthOutcome,
    });

    expect(observations).toHaveLength(1);
    expect(outcomes).toHaveLength(1);
    expect(outcomes[0]).toMatchObject({ loginStatus: "unauthenticated", method: "none" });
  });

  it("with nothing configured and a public page, reports not_configured", async () => {
    const { outcomes, onAuthOutcome } = collectOutcomes();

    await explore({ charter: CHARTER, baseUrl: target.baseUrl, browser, charterNav: { locationsPath: "/public" }, onAuthOutcome });

    expect(outcomes[0]).toMatchObject({ loginStatus: "not_configured", method: "none" });
  });

  it("credentials take precedence: a failed credential login reports unauthenticated/credentials even with a stored login supplied", async () => {
    const storageState = await captureStorageState();
    const { outcomes, onAuthOutcome } = collectOutcomes();

    const error = await explore({
      charter: CHARTER,
      baseUrl: target.baseUrl,
      browser,
      storageState,
      loginCreds: {
        loginUrl: `${target.baseUrl}/login`,
        email: "someone@example.com",
        password: "not-a-real-password",
        emailSelector: "input[name=email]",
        passwordSelector: "input[name=password]",
        submitSelector: "button",
        timeoutMs: 300,
      },
      charterNav: { locationsPath: "/dashboard" },
      onAuthOutcome,
    }).catch((caught: unknown) => caught);

    expect(error).toBeInstanceOf(AuthenticationFailedError);
    expect((error as AuthenticationFailedError).authOutcome).toMatchObject({ loginStatus: "unauthenticated", method: "credentials" });
    expect((error as Error).message).not.toContain("not-a-real-password");
    expect(outcomes).toEqual([]);
  });

  describe("together with smoke mode and routes.exclude", () => {
    it("smoke mode attaches the stored login: the protected root is visited and reported authenticated", async () => {
      const storageState = await captureStorageState();
      const { outcomes, onAuthOutcome } = collectOutcomes();

      const observations = await explore({
        charter: "smoke",
        mode: "smoke",
        baseUrl: target.baseUrl,
        browser,
        storageState,
        loginUrl: `${target.baseUrl}/login`,
        routes: { include: ["/dashboard"], exclude: [] },
        onAuthOutcome,
      });

      expect(observations.map((observation) => new URL(observation.url).pathname)).toEqual(["/", "/dashboard"]);
      expect(outcomes).toHaveLength(1);
      expect(outcomes[0]).toMatchObject({ loginStatus: "authenticated", method: "storage_state" });
    });

    it("smoke mode with an expired stored login fails with the expired outcome instead of smoke-testing the login page", async () => {
      const storageState = await captureStorageState();
      target.revokeSessions();

      const error = await explore({
        charter: "smoke",
        mode: "smoke",
        baseUrl: target.baseUrl,
        browser,
        storageState,
        loginUrl: `${target.baseUrl}/login`,
      }).catch((caught: unknown) => caught);

      expect(error).toBeInstanceOf(AuthenticationFailedError);
      expect((error as AuthenticationFailedError).authOutcome.loginStatus).toBe("expired");
    });

    it("a post-load drop by routes.exclude is not mistaken for an expired login, and the authenticated outcome comes from a kept page", async () => {
      const storageState = await captureStorageState();
      const { outcomes, onAuthOutcome } = collectOutcomes();

      const observations = await explore({
        charter: "smoke",
        mode: "smoke",
        baseUrl: target.baseUrl,
        browser,
        storageState,
        routes: { include: ["/public"], exclude: ["/"] },
        onAuthOutcome,
      });

      expect(observations.map((observation) => new URL(observation.url).pathname)).toEqual(["/public"]);
      expect(outcomes).toHaveLength(1);
      expect(outcomes[0]?.loginStatus).toBe("authenticated");
    });

    it("an expired login redirecting into an excluded route is dropped as excluded, not reported as an auth failure", async () => {
      const storageState = await captureStorageState();
      target.revokeSessions();

      const error = await explore({
        charter: CHARTER,
        baseUrl: target.baseUrl,
        browser,
        storageState,
        charterNav: { locationsPath: "/dashboard" },
        routes: { include: [], exclude: ["/login"] },
      }).catch((caught: unknown) => caught);

      expect(error).not.toBeInstanceOf(AuthenticationFailedError);
      expect((error as Error).message).toContain("routes.exclude");
    });
  });
});
