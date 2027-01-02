import type { Run } from "@silly-rabbit/shared";
import { exportSessionToPlaywrightSpec } from "./sessionSpec.js";

export type ExportableRun = Pick<Run, "id" | "targetBaseUrl" | "status" | "mode" | "agent" | "recordedSteps"> & { hasFailedChecks: boolean };

export function exportRunToPlaywrightSpec(run: ExportableRun): string {
  const { id, targetBaseUrl, status, mode, agent, recordedSteps, hasFailedChecks } = run;
  if (!recordedSteps?.length) {
    throw new Error(`run ${id} has no recorded actions; only agent and explorer runs can be exported`);
  }
  if (status !== "COMPLETED" || hasFailedChecks || (mode === "agent" && !agent?.endStateVerified)) {
    throw new Error(`cannot export run ${id} because it did not pass`);
  }
  return exportSessionToPlaywrightSpec({ targetBaseUrl, steps: recordedSteps });
}
