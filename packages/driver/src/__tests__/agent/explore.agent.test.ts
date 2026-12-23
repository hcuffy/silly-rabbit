import { chromium, type Browser } from "playwright";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { explore } from "../../explore.js";
import { FIXTURE_BASE_URL, installAgentFixture } from "./agentFixtureSite.js";

describe("explore in agent mode (real chromium)", () => {
  let browser: Browser;

  beforeAll(async () => {
    browser = await chromium.launch();
  });

  afterAll(async () => {
    await browser.close();
  });

  it("drives the supplied agent over the fixture, returns its recorded observations and reports auth", async () => {
    const indexes: number[] = [];
    let authLoginStatus: string | undefined;
    const observations = await explore({
      charter: "sign in",
      mode: "agent",
      baseUrl: FIXTURE_BASE_URL,
      browser,
      installRoutes: installAgentFixture,
      onAuthOutcome: (outcome) => {
        authLoginStatus = outcome.loginStatus;
      },
      onObservation: (_observation, index) => {
        indexes.push(index);
      },
      agent: {
        drive: async (session) => {
          await session.executeBatch([
            { kind: "fill", target: { by: "label", value: "Email" }, text: "person@example.test" },
            { kind: "click", target: { by: "role", role: "button", value: "Sign in" } },
          ]);
          await session.recordObservation();
        },
      },
    });

    expect(observations).toHaveLength(1);
    expect(observations[0]?.url).toContain("/dashboard");
    expect(observations[0]?.ariaSnapshot).toContain("Welcome back");
    expect(indexes).toEqual([0]);
    expect(authLoginStatus).toBe("unauthenticated");
  });

  it("refuses agent mode when no agent driver is supplied", async () => {
    await expect(explore({ charter: "x", mode: "agent", baseUrl: FIXTURE_BASE_URL, browser })).rejects.toThrow(
      /agent mode needs an LLM-driven agent/,
    );
  });
});
