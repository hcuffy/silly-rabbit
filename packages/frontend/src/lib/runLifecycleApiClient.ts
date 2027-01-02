import { isExplorerRun, type Run, type SafetyConfirmDecision } from "@silly-rabbit/shared";
import { API_BASE_URL, request } from "./apiClient.js";

export type LifecycleTarget = Pick<Run, "id"> & ({ charter: string } | { sessionReplay: true });

function runPath(run: LifecycleTarget): string {
  if ("sessionReplay" in run) {
    return `/session-replay/runs/${run.id}`;
  }
  return `${isExplorerRun(run) ? "/explorer" : ""}/runs/${run.id}`;
}

export async function cancelRunRequest(run: LifecycleTarget): Promise<void> {
  await request(`${runPath(run)}/cancel`, { method: "POST" });
}

export async function deleteRunRequest(run: LifecycleTarget): Promise<void> {
  await request(runPath(run), { method: "DELETE" });
}

export function runTraceUrl(runId: string): string {
  return runVideoUrl(runId).replace(/\/video$/, "/trace");
}

export function runVideoUrl(runId: string): string {
  return `${API_BASE_URL}/runs/${runId}/video`;
}

export function stepScreenshotUrl(runId: string, stepIndex: number): string {
  return `${API_BASE_URL}/runs/${runId}/steps/${stepIndex}/screenshot`;
}

export interface SafetyConfirmInput {
  runId: string;
  decision: SafetyConfirmDecision;
}

export async function confirmSafetyCheckRequest(input: SafetyConfirmInput): Promise<void> {
  await request(`/runs/${input.runId}/safety-confirm`, { method: "POST", body: JSON.stringify({ decision: input.decision }) });
}
