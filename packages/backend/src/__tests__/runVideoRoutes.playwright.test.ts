import Fastify from "fastify";
import { describe, expect, it } from "vitest";
import type { AppDeps } from "../app.js";
import { registerRunVideoRoutes } from "../runVideoRoutes.js";

const RUN_ID = "9b1deb4d-3b7d-4bad-9bdd-2b0d7b3dcb6d";

const deps = {
  videoDirectory: "unused",
  sessionReplayRunRepo: { get: () => Promise.resolve({ sessionId: "session" }) },
  sessionRecordingRepo: {
    get: () =>
      Promise.resolve({
        sessionId: "session",
        targetBaseUrl: "http://app.test",
        recordedAt: new Date(),
        steps: [{ action: "click", selectorStrategy: "role", role: "button", accessibleName: "Save", timestampOffsetMs: 0 }],
      }),
  },
} as unknown as AppDeps & { videoDirectory: string };

describe("GET /runs/:id/playwright", () => {
  it("exports a replay run's recording as a Playwright spec", async () => {
    const app = Fastify();
    registerRunVideoRoutes(app, deps);

    const spec = await app.inject({ method: "GET", url: `/runs/${RUN_ID}/playwright` });

    expect(spec.statusCode).toBe(200);
    expect(spec.headers["content-disposition"]).toContain(`run-${RUN_ID}.spec.ts`);
    expect(spec.body).toContain("@playwright/test");
    await app.close();
  });

  it("does not report a database failure as a run that cannot be exported", async () => {
    const app = Fastify();
    registerRunVideoRoutes(app, { ...deps, sessionReplayRunRepo: { get: () => Promise.reject(new Error("db down")) } } as unknown as typeof deps);

    const response = await app.inject({ method: "GET", url: `/runs/${RUN_ID}/playwright` });

    expect(response.statusCode).toBe(500);
    await app.close();
  });
});
