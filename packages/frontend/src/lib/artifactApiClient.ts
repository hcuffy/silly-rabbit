import { API_BASE_URL } from "./apiClient.js";

export function runTraceUrl(runId: string): string {
  return `${API_BASE_URL}/runs/${runId}/trace`;
}

export function playwrightSpecUrl(runId: string): string {
  return `${API_BASE_URL}/runs/${runId}/playwright`;
}

export async function isArtifactAvailable(url: string): Promise<boolean> {
  const response = await fetch(url, { method: "HEAD", credentials: "include" });
  return response.ok;
}
