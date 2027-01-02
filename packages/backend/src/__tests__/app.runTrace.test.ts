import type { Run } from "@silly-rabbit/shared";
import Fastify from "fastify";
import { randomUUID } from "node:crypto";
import { mkdtemp, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import type { AppDeps } from "../app.js";
import { registerRunTraceRoutes } from "../runTraceRoutes.js";

describe("GET /runs/:id/trace", () => {
  it("downloads a recorded trace and answers 404 when there is none", async () => {
    const traceDirectory = await mkdtemp(join(tmpdir(), "silly-rabbit-trace-route-"));
    const runId = randomUUID();
    await writeFile(join(traceDirectory, `${runId}.zip`), "zip-bytes");
    const runRepo = { get: (id: string) => Promise.resolve({ id } as Run) };
    const app = Fastify();
    registerRunTraceRoutes(app, { runRepo, traceDirectory } as unknown as AppDeps & { traceDirectory: string });

    const found = await app.inject({ method: "GET", url: `/runs/${runId}/trace` });
    const missing = await app.inject({ method: "GET", url: `/runs/${randomUUID()}/trace` });

    expect(found.statusCode).toBe(200);
    expect(found.headers["content-disposition"]).toBe(`attachment; filename="trace-${runId}.zip"`);
    expect(found.headers["cache-control"]).toBe("private, no-store");
    expect(found.body).toBe("zip-bytes");
    expect(missing.statusCode).toBe(404);
  });
});
