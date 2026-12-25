import type { FastifyInstance } from "fastify";
import { createReadStream } from "node:fs";
import { z } from "zod";
import type { AppDeps } from "./app.js";
import { resolveStepScreenshot } from "./stepScreenshotStore.js";

const ParametersSchema = z.object({
  id: z.string().uuid(),
  stepIndex: z
    .string()
    .regex(/^\d{1,6}$/)
    .transform(Number),
});

export function registerStepScreenshotRoutes(app: FastifyInstance, deps: AppDeps): void {
  app.get("/runs/:id/steps/:stepIndex/screenshot", async (request, reply) => {
    const parsed = ParametersSchema.safeParse(request.params);
    if (!parsed.success) {
      return reply.status(400).send({ error: "invalid run id or step index" });
    }
    const { id, stepIndex } = parsed.data;
    const run = await deps.runRepo.get(id);
    const step = run?.steps?.find((candidate) => candidate.index === stepIndex);
    const file = step?.hasScreenshot ? await resolveStepScreenshot(deps.screenshotDirectory, { runId: id, stepIndex }) : undefined;
    if (!file) {
      return reply.status(404).send({ error: "no screenshot for this step" });
    }
    return reply
      .header("Content-Type", "image/jpeg")
      .header("Content-Length", file.sizeBytes)
      .header("Cache-Control", "no-store")
      .header("X-Content-Type-Options", "nosniff")
      .header("Content-Security-Policy", "default-src 'none'")
      .send(createReadStream(file.path));
  });
}
