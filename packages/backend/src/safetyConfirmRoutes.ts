import { SafetyConfirmBodySchema } from "@silly-rabbit/shared";
import type { FastifyInstance } from "fastify";
import type { AppDeps } from "./app.js";
import { settleSafetyGate } from "./safetyGate.js";

const STALE_SESSION_MESSAGE =
  "this paused session is no longer live on this server (it timed out, was already answered, or the server restarted); " +
  "the run can only be cancelled";

export function registerSafetyConfirmRoutes(app: FastifyInstance, deps: AppDeps): void {
  app.post<{ Params: { id: string } }>("/runs/:id/safety-confirm", async (request, reply) => {
    const parsed = SafetyConfirmBodySchema.safeParse(request.body);
    if (!parsed.success) {
      return reply.status(400).send({ error: 'invalid request body: expected { "decision": "approve" | "abort" }' });
    }

    const run = await deps.runRepo.get(request.params.id);
    if (!run) {
      return reply.status(404).send({ error: "run not found" });
    }
    if (run.status !== "AWAITING_SAFETY_CONFIRMATION") {
      return reply.status(409).send({ error: `run is ${run.status}, not paused for a safety check` });
    }
    if (!settleSafetyGate(run.id, parsed.data.decision)) {
      return reply.status(409).send({
        error: STALE_SESSION_MESSAGE,
      });
    }
    return reply.status(202).send({ runId: run.id, decision: parsed.data.decision });
  });
}
