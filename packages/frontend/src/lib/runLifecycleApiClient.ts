import { isExplorerRun, type Run, type SafetyConfirmDecision } from "@silly-rabbit/shared";
import { API_BASE_URL, request } from "./apiClient.js";

export async function cancelRunRequest(run: Pick<Run, "id" | "charter">): Promise<void> {
  await request(`${isExplorerRun(run) ? "/explorer" : ""}/runs/${run.id}/cancel`, { method: "POST" });
}

export async function deleteRunRequest(run: Pick<Run, "id" | "charter">): Promise<void> {
  await request(`${isExplorerRun(run) ? "/explorer" : ""}/runs/${run.id}`, { method: "DELETE" });
}

export function runVideoUrl(runId: string): string {
  return `${API_BASE_URL}/runs/${runId}/video`;
}

export interface SafetyConfirmInput {
  runId: string;
  decision: SafetyConfirmDecision;
}

export async function confirmSafetyCheckRequest(input: SafetyConfirmInput): Promise<void> {
  await request(`/runs/${input.runId}/safety-confirm`, { method: "POST", body: JSON.stringify({ decision: input.decision }) });
}
