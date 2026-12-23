import type { AnthropicLike } from "@silly-rabbit/engine";
import { randomUUID } from "node:crypto";
import { mkdtemp } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { AuthenticationFailedError } from "../authentication.js";
import { runCharterAgainstLocalStore, type CharterLocalRunResult } from "../charterLocalRun.js";
import { startLoginCapture } from "../loginCapture.js";
import type { BrowserStorageState } from "../storageStateStore.js";
import { startAuthTargetServer, type AuthTargetServer } from "./authTargetServer.js";

const throwingJudgeClient = (): AnthropicLike => ({
  messages: {
    create: () => {
      throw new Error("judge should not be called — no divergence expected");
    },
  },
});

describe("runCharterAgainstLocalStore with a stored login (CLI --profile path)", () => {
  let target: AuthTargetServer;

  beforeAll(async () => {
    target = await startAuthTargetServer();
  });

  afterAll(async () => {
    await target.close();
  });

  async function captureStorageState(): Promise<BrowserStorageState> {
    const session = await startLoginCapture({ loginUrl: `${target.baseUrl}/sso`, allowedDomains: [new URL(target.baseUrl).host], headless: true });
    try {
      return (await session.snapshot()).storageState;
    } finally {
      await session.close();
    }
  }

  async function runWithStoredLogin(storageState: BrowserStorageState): Promise<CharterLocalRunResult> {
    return runCharterAgainstLocalStore({
      charter: "test the locations flow",
      runId: randomUUID(),
      statePath: join(await mkdtemp(join(tmpdir(), "silly-rabbit-charter-auth-")), "state.json"),
      outputDirectory: await mkdtemp(join(tmpdir(), "silly-rabbit-charter-auth-out-")),
      judgeClientFactory: throwingJudgeClient,
      baseUrl: target.baseUrl,
      storageState,
      storageStateCapturedAt: new Date(),
      loginUrl: `${target.baseUrl}/login`,
      locationsPath: "/dashboard",
      allowedDomains: [new URL(target.baseUrl).host],
    });
  }

  it("a valid stored login runs against the real target (not the mock) and reports authenticated", async () => {
    const result = await runWithStoredLogin(await captureStorageState());

    expect(result.stepsUsed).toBe(1);
    expect(result.authOutcome).toMatchObject({ loginStatus: "authenticated", method: "storage_state" });
  });

  it("an expired stored login rejects with the expired outcome attached", async () => {
    const storageState = await captureStorageState();
    target.revokeSessions();

    const failure = await runWithStoredLogin(storageState).catch((caught: unknown) => caught);

    expect(failure).toBeInstanceOf(AuthenticationFailedError);
    expect((failure as AuthenticationFailedError).authOutcome).toMatchObject({ loginStatus: "expired", method: "storage_state" });
  });
});
