import { resolveConfinedFile } from "@silly-rabbit/driver";
import type { FastifyInstance } from "fastify";
import { createReadStream } from "node:fs";
import type { AppDeps } from "./app.js";
import { runTracePath } from "./runTraceStore.js";

export function registerRunTraceRoutes(app: FastifyInstance, deps: AppDeps & { traceDirectory: string }): void {
  app.get<{ Params: { id: string } }>("/runs/:id/trace", async (request, reply) => {
    const run = await deps.runRepo.get(request.params.id);
    const trace = run ? await resolveConfinedFile(deps.traceDirectory, runTracePath(deps.traceDirectory, run.id)) : undefined;
    if (!run || !trace) {
      return reply.status(404).send({ error: "no trace for this run" });
    }
    return reply
      .header("Content-Type", "application/zip")
      .header("Cache-Control", "private, no-store")
      .header("Content-Disposition", `attachment; filename="trace-${run.id}.zip"`)
      .header("Content-Length", trace.sizeBytes)
      .send(createReadStream(trace.path));
  });
}
