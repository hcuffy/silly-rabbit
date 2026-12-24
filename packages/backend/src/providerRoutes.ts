import type { ProvidersStatus } from "@silly-rabbit/shared";
import type { FastifyInstance } from "fastify";
import type { RunLlmDeps } from "./runLlm.js";

const NO_PROVIDERS_STATUS: ProvidersStatus = {
  providers: [],
  configuredProviderIds: [],
  availableTiers: [],
  recommendedDefault: null,
  videoJudgeReady: false,
};

interface ProviderRouteDeps extends RunLlmDeps {
  videoDirectory?: string;
}

export function registerProviderRoutes(app: FastifyInstance, deps: ProviderRouteDeps): void {
  app.get("/providers/status", async () => {
    if (!deps.llmRuntime) {
      return NO_PROVIDERS_STATUS;
    }
    const status = await deps.llmRuntime.status();
    return { ...status, videoJudgeReady: status.videoJudgeReady && Boolean(deps.videoDirectory) };
  });
}
