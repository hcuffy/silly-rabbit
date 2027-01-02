import type { Run } from "@silly-rabbit/shared";
import { randomUUID } from "node:crypto";
import { access, mkdtemp, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import { deleteRunCascade, type RunCascadeDeps } from "../cascadeDelete.js";
import { buildRunTraceRequest, type RunRecordingDeps } from "../runRecording.js";
import { resolveTraceSettings } from "../runTraceStore.js";

const DEPS_WITHOUT_STORAGE = {
  runRepo: { delete: () => Promise.resolve() },
  testRunRepo: { getByRunId: () => Promise.resolve(null) },
  findingRepo: { releaseRuns: () => Promise.resolve([]) },
};

describe("traces with recording turned off", () => {
  it("records nothing but still deletes an earlier trace with its run", async () => {
    const directory = await mkdtemp(join(tmpdir(), "silly-rabbit-trace-cascade-"));
    const settings = resolveTraceSettings({ RUN_TRACE_DIR: directory });
    const runId = randomUUID();
    const tracePath = join(directory, `${runId}.zip`);
    await writeFile(tracePath, "session cookies");

    expect(buildRunTraceRequest({ id: runId } as Run, settings as unknown as RunRecordingDeps)).toBeUndefined();
    await deleteRunCascade(runId, { ...DEPS_WITHOUT_STORAGE, ...settings } as unknown as RunCascadeDeps);

    await expect(access(tracePath)).rejects.toThrow();
  });

  it("deletes a run whose id is not a UUID without touching the trace directory", async () => {
    const settings = resolveTraceSettings({});

    await expect(deleteRunCascade("not-a-uuid", { ...DEPS_WITHOUT_STORAGE, ...settings } as unknown as RunCascadeDeps)).resolves.toEqual({
      deletedFindings: 0,
      deletedTestRun: false,
    });
  });
});
