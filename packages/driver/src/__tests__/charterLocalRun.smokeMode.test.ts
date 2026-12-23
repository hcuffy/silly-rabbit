import type { AnthropicLike } from "@silly-rabbit/engine";
import { randomUUID } from "node:crypto";
import { mkdtemp } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import { runCharterAgainstLocalStore } from "../charterLocalRun.js";
import { loadLocalStore } from "../localStore.js";

const LOCATIONS_PATH = "/fleet/auth/platform/locations";

function throwingJudgeClient(): AnthropicLike {
  return {
    messages: {
      create: () => {
        throw new Error("judge must not be called in smoke mode");
      },
    },
  };
}

async function freshPaths(): Promise<{ statePath: string; outputDirectory: string }> {
  const stateDirectory = await mkdtemp(join(tmpdir(), "silly-rabbit-smoke-state-"));
  const outputDirectory = await mkdtemp(join(tmpdir(), "silly-rabbit-smoke-out-"));
  return { statePath: join(stateDirectory, "driver-state.json"), outputDirectory };
}

describe("runCharterAgainstLocalStore — mode is no longer hardcoded to the locations charter", () => {
  it("smoke mode runs with a charter the scripted explorer would reject, visiting the root", async () => {
    const paths = await freshPaths();

    const result = await runCharterAgainstLocalStore({
      ...paths,
      charter: "smoke check: nothing relevant here",
      mode: "smoke",
      runId: randomUUID(),
      judgeClientFactory: throwingJudgeClient,
    });

    expect(result.stepsUsed).toBe(1);
    expect(result.llmCallsUsed).toBe(0);
    expect(result.newBaselines).toBe(0);
    expect(result.findings).toEqual([]);
    expect((await loadLocalStore(paths.statePath)).baselines).toEqual([]);
  });

  it("the same unrecognised charter in charter mode is still rejected, so mode is what changes behaviour", async () => {
    await expect(
      runCharterAgainstLocalStore({
        ...(await freshPaths()),
        charter: "smoke check: nothing relevant here",
        mode: "charter",
        runId: randomUUID(),
        judgeClientFactory: throwingJudgeClient,
      }),
    ).rejects.toThrow(/charter-scripted only/);
  });

  it("omitting mode behaves as charter, learning a baseline for the locations screen", async () => {
    const result = await runCharterAgainstLocalStore({
      ...(await freshPaths()),
      charter: "test the locations flow",
      runId: randomUUID(),
      judgeClientFactory: throwingJudgeClient,
    });

    expect(result.newBaselines).toBe(1);
  });

  it("smoke mode visits routes.include in addition to the root", async () => {
    const result = await runCharterAgainstLocalStore({
      ...(await freshPaths()),
      charter: "smoke check: with routes",
      mode: "smoke",
      routes: { include: [LOCATIONS_PATH] },
      runId: randomUUID(),
      judgeClientFactory: throwingJudgeClient,
    });

    expect(result.stepsUsed).toBe(2);
  });

  it("routes.exclude skips an excluded included route", async () => {
    const result = await runCharterAgainstLocalStore({
      ...(await freshPaths()),
      charter: "smoke check: with exclusion",
      mode: "smoke",
      routes: { include: [LOCATIONS_PATH], exclude: [LOCATIONS_PATH] },
      runId: randomUUID(),
      judgeClientFactory: throwingJudgeClient,
    });

    expect(result.stepsUsed).toBe(1);
  });

  it("fails loudly when every planned route is excluded", async () => {
    await expect(
      runCharterAgainstLocalStore({
        ...(await freshPaths()),
        charter: "test the locations flow",
        mode: "charter",
        routes: { exclude: [LOCATIONS_PATH] },
        runId: randomUUID(),
        judgeClientFactory: throwingJudgeClient,
      }),
    ).rejects.toThrow(/excluded by routes\.exclude/);
  });

  it("maxSteps caps the smoke plan", async () => {
    const result = await runCharterAgainstLocalStore({
      ...(await freshPaths()),
      charter: "smoke check: capped",
      mode: "smoke",
      routes: { include: [LOCATIONS_PATH] },
      maxSteps: 1,
      runId: randomUUID(),
      judgeClientFactory: throwingJudgeClient,
    });

    expect(result.stepsUsed).toBe(1);
  });
});
