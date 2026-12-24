import type { RunRepo } from "./repos/runRepo.js";
import type { SessionReplayRunRepo } from "./repos/sessionReplayRunRepo.js";
import type { TestRunRepo } from "./repos/testRunRepo.js";

export const STALE_RUN_ERROR = "run interrupted: the process running it stopped before it finished";

export interface StaleRunDeps {
  runRepo: RunRepo;
  sessionReplayRunRepo: SessionReplayRunRepo;
  testRunRepo: TestRunRepo;
}

export async function failStaleRuns(deps: StaleRunDeps): Promise<void> {
  await deps.runRepo.failStale(STALE_RUN_ERROR);
  await deps.sessionReplayRunRepo.failStale(STALE_RUN_ERROR);
  const activeRunIds = await deps.testRunRepo.findActiveRunIds();
  const runs = await Promise.all(activeRunIds.map((runId) => deps.runRepo.get(runId)));
  const endedRunIds = runs.flatMap((run) => (run?.status === "FAILED" || run?.status === "CANCELLED" ? [run.id] : []));
  await deps.testRunRepo.failByRunStatus(endedRunIds, STALE_RUN_ERROR);
}
