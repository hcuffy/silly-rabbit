import type * as Driver from "@silly-rabbit/driver";
import type { InjectOptions } from "fastify";
import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";
import { startLoginStateHarness, type LoginStateHarness } from "./loginStateHarness.js";

vi.mock("@silly-rabbit/driver", async (importOriginal) => {
  const driver = await importOriginal<typeof Driver>();
  const cause = new Error("Executable doesn't exist at /home/someone/.cache/ms-playwright/chrome");
  return { ...driver, startLoginCapture: () => Promise.reject(new driver.LoginCaptureLaunchError(cause)) };
});

describe("capture routes when the browser cannot launch", () => {
  let harness: LoginStateHarness;

  beforeAll(async () => {
    harness = await startLoginStateHarness();
  }, 30_000);

  afterAll(async () => {
    await harness.close();
  });

  it("answers 503 with an actionable message and no path or raw error, on both capture routes", async () => {
    const profileId = await harness.createProfile();
    const calls: InjectOptions[] = [
      { method: "POST", url: `/target-profiles/${profileId}/login-state/capture` },
      { method: "POST", url: "/auth-profiles/capture", payload: { name: "work", targetUrl: `${harness.target.baseUrl}/sso` } },
    ];

    for (const call of calls) {
      const response = await harness.injectAuthed(call);

      expect(response.statusCode).toBe(503);
      expect(response.json<{ error: string }>().error).toMatch(/Chromium is installed/);
      expect(response.body).not.toMatch(/ms-playwright|\/home\/|Executable doesn't exist/);
    }
  });
});
