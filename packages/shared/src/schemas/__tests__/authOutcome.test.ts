import { randomUUID } from "node:crypto";
import { describe, expect, it } from "vitest";
import { AuthOutcomeSchema, LoginStatusSchema, StorageStateMetadataSchema } from "../authOutcome.js";
import { RunSchema } from "../run.js";
import { SessionReplayRunSchema } from "../sessionReplayRun.js";

const baseRun = {
  id: randomUUID(),
  charter: "test the locations flow",
  targetBaseUrl: "https://app.example.com",
  status: "COMPLETED" as const,
  startedAt: new Date(),
  stepsUsed: 1,
  llmCallsUsed: 0,
  costUsd: 0,
};

describe("auth outcome schemas", () => {
  it("accepts exactly the four login statuses", () => {
    for (const status of ["authenticated", "expired", "unauthenticated", "not_configured"]) {
      expect(LoginStatusSchema.parse(status)).toBe(status);
    }
    expect(() => LoginStatusSchema.parse("logged_in")).toThrow();
  });

  it("a Run without an authOutcome (pre-existing records) still parses", () => {
    expect(RunSchema.parse(baseRun).authOutcome).toBeUndefined();
  });

  it("a Run carries a structured authOutcome through parse", () => {
    const authOutcome = { loginStatus: "expired", method: "storage_state", checkedAt: new Date(), storageStateCapturedAt: new Date(), detail: "x" };

    expect(RunSchema.parse({ ...baseRun, authOutcome }).authOutcome).toEqual(authOutcome);
  });

  it("a Run rejects an authOutcome with an unknown status", () => {
    expect(() => RunSchema.parse({ ...baseRun, authOutcome: { loginStatus: "maybe", method: "none", checkedAt: new Date() } })).toThrow();
  });

  it("a SessionReplayRun carries authOutcome too", () => {
    const run = SessionReplayRunSchema.parse({
      id: randomUUID(),
      sessionId: randomUUID(),
      replayMode: "live",
      status: "FAILED",
      startedAt: new Date(),
      summary: { stepsExecuted: 0, stepsDrifted: 0, stepsErrored: 0 },
      authOutcome: { loginStatus: "authenticated", method: "credentials", checkedAt: new Date() },
    });

    expect(run.authOutcome?.loginStatus).toBe("authenticated");
  });

  it("method is restricted to credentials | storage_state | none", () => {
    expect(() => AuthOutcomeSchema.parse({ loginStatus: "authenticated", method: "magic", checkedAt: new Date() })).toThrow();
  });

  it("storage state metadata has no field that could carry a cookie or localStorage value", () => {
    const keys = Object.keys(StorageStateMetadataSchema.shape).sort();

    expect(keys).toEqual([
      "authProfile",
      "capturedAt",
      "capturedFromOrigin",
      "cookieCount",
      "cookieDomains",
      "localStorageOrigins",
      "profileId",
      "targetOrigin",
    ]);
  });
});
