import { vi } from "vitest";

export const RUN_ID = "3f0b6c44-0e62-4a43-a3a2-6b9d0a0a1c11";

export function jsonResponse(body: unknown, status = 200): Response {
  return new Response(JSON.stringify(body), { status, headers: { "content-type": "application/json" } });
}

export function makeRunDetail(overrides: Record<string, unknown> = {}): Record<string, unknown> {
  return {
    id: RUN_ID,
    charter: "open the locations list",
    mode: "smoke",
    targetBaseUrl: "https://dev.example/app",
    status: "COMPLETED",
    startedAt: "2026-01-01T00:00:00.000Z",
    stepsUsed: 3,
    llmCallsUsed: 2,
    costUsd: 0,
    testRun: null,
    findings: [],
    ...overrides,
  };
}

export function makeFinding(id: string, overrides: Record<string, unknown> = {}): Record<string, unknown> {
  return {
    id,
    runId: RUN_ID,
    screenId: "screen-1",
    type: "BEHAVIOR_CHECK_FAILED",
    featureId: "locations",
    evidence: {},
    dedupKey: `dedup-${id}`,
    status: "NEW",
    createdAt: "2026-01-01T00:00:00.000Z",
    updatedAt: "2026-01-01T00:00:00.000Z",
    ...overrides,
  };
}

export function stubRunFetch(detail: () => Record<string, unknown>): ReturnType<typeof vi.fn> {
  const fetchMock = vi.fn((url: string, init?: RequestInit) => {
    if (url.includes("/findings/stats")) {
      return Promise.resolve(jsonResponse({ newCount: 0, suppressedCount: 0, agree: 0, disagree: 0 }));
    }
    if (init?.method === "POST") {
      return Promise.resolve(new Response(null, { status: 204 }));
    }
    return Promise.resolve(jsonResponse(detail()));
  });
  vi.stubGlobal("fetch", fetchMock);
  return fetchMock;
}
