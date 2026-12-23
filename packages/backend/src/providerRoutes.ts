import type { ProvidersStatus } from "@silly-rabbit/shared";
import type { FastifyInstance } from "fastify";
import type { RunLlmDeps } from "./runLlm.js";

const NO_PROVIDERS_STATUS: ProvidersStatus = { providers: [], configuredProviderIds: [], availableTiers: [], defaultPick: null };

export function registerProviderRoutes(app: FastifyInstance, deps: RunLlmDeps): void {
  app.get("/providers/status", async () => (deps.llmRuntime ? deps.llmRuntime.status() : NO_PROVIDERS_STATUS));
}
