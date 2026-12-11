import type { AnthropicLike } from "@silly-rabbit/engine";
import { randomUUID } from "node:crypto";
import { mkdtemp } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import { runCharterAgainstLocalStore } from "../charterLocalRun.js";
import { loadLocalStore } from "../localStore.js";

const CHARTER = "test the locations flow";

function throwingJudgeClient(): AnthropicLike {
  return {
    messages: {
      create: () => {
        throw new Error("judge should not be called — no divergence expected");
      },
    },
  };
}

describe("runCharterAgainstLocalStore — Mongo-free charter path (mcp-ephemeral-mode-spec §5)", () => {
  it("learns a baseline against the bundled mock with no Mongo and no existing store file", async () => {
    const stateDirectory = await mkdtemp(join(tmpdir(), "silly-rabbit-charter-local-"));
    const outputDirectory = await mkdtemp(join(tmpdir(), "silly-rabbit-charter-local-out-"));
    const statePath = join(stateDirectory, "driver-state.json");
    const runId = randomUUID();

    const result = await runCharterAgainstLocalStore({
      charter: CHARTER,
      runId,
      statePath,
      outputDirectory,
      judgeClientFactory: throwingJudgeClient,
    });

    expect(result.runId).toBe(runId);
    expect(result.newBaselines).toBe(1);
    expect(result.findings.filter((finding) => finding.type === "STATE_DIVERGENCE")).toHaveLength(0);
    const stored = await loadLocalStore(statePath);
    expect(stored.baselines).toHaveLength(1);
  });

  it("second run against changed-regression produces a STATE_DIVERGENCE on the same store file", async () => {
    const stateDirectory = await mkdtemp(join(tmpdir(), "silly-rabbit-charter-local-div-"));
    const outputDirectory = await mkdtemp(join(tmpdir(), "silly-rabbit-charter-local-div-out-"));
    const statePath = join(stateDirectory, "driver-state.json");

    await runCharterAgainstLocalStore({
      charter: CHARTER,
      runId: randomUUID(),
      statePath,
      outputDirectory,
      variant: "baseline",
      judgeClientFactory: throwingJudgeClient,
    });

    const second = await runCharterAgainstLocalStore({
      charter: CHARTER,
      runId: randomUUID(),
      statePath,
      outputDirectory,
      variant: "changed-regression",
      judgeClientFactory: throwingJudgeClient,
    });

    expect(second.newBaselines).toBe(0);
    expect(second.findings.some((finding) => finding.type === "STATE_DIVERGENCE")).toBe(true);
  });
});
