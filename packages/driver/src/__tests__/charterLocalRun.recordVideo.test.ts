import type { AnthropicLike } from "@silly-rabbit/engine";
import { mkdtemp, stat } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import { runCharterAgainstLocalStore } from "../charterLocalRun.js";

function throwingJudgeClient(): AnthropicLike {
  return {
    messages: {
      create: () => {
        throw new Error("judge must not be called in smoke mode");
      },
    },
  };
}

async function runSmoke(runId: string, recordVideo: boolean | undefined) {
  const stateDirectory = await mkdtemp(join(tmpdir(), "silly-rabbit-video-state-"));
  const outputDirectory = await mkdtemp(join(tmpdir(), "silly-rabbit-video-out-"));
  const result = await runCharterAgainstLocalStore({
    charter: "smoke check: video",
    mode: "smoke",
    runId,
    statePath: join(stateDirectory, "driver-state.json"),
    outputDirectory,
    judgeClientFactory: throwingJudgeClient,
    recordVideo,
  });
  return { result, outputDirectory };
}

describe("runCharterAgainstLocalStore — video recording", () => {
  it("records <out>/videos/<run-id>.webm and returns its path when recordVideo is on", async () => {
    const { result, outputDirectory } = await runSmoke("local-1", true);

    expect(result.videoPath).toBe(join(outputDirectory, "videos", "local-1.webm"));
    expect((await stat(result.videoPath as string)).size).toBeGreaterThan(0);
  });

  it("sanitizes the run id so it cannot escape the videos directory", async () => {
    const { result, outputDirectory } = await runSmoke("../../escape", true);

    expect(result.videoPath).toBe(join(outputDirectory, "videos", "______escape.webm"));
  });

  it("records nothing by default at the library level", async () => {
    const { result } = await runSmoke("local-2", undefined);

    expect(result.videoPath).toBeUndefined();
  });
});
