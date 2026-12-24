import { isUnsupportedScriptedCharter, UNSUPPORTED_SCRIPTED_CHARTER_MESSAGE } from "@silly-rabbit/shared";
import type { ResolvedRunRequest } from "@silly-rabbit/format";
import { loadRunFileByName, RunFileError } from "@silly-rabbit/driver";
import {
  AllowedActionsSchema,
  AuthProfileNameSchema,
  describeAllowedActionsMisuse,
  describeSmokeCharter,
  RouteScopeSchema,
  RoutingPreferenceSchema,
  RunBudgetSchema,
  RunModeSchema,
  TestPillarsSchema,
  type Run,
} from "@silly-rabbit/shared";
import type { FastifyInstance, FastifyReply } from "fastify";
import { z } from "zod";
import type { AppDeps } from "./app.js";
import { RunCapacityError, startRun } from "./orchestrator.js";
import { applyQuickLaunchOptions, QuickLaunchRejectedError } from "./quickLaunchResolution.js";
import { RunConfigError } from "./runConfig.js";
import { describeRoutingProblem } from "./routingValidation.js";
import {
  resolveActiveProfileForRequest,
  resolveProfileOverridesByReference,
  resolveProfileOverridesById,
  type ResolvedActiveProfileRequest,
} from "./targetProfileResolution.js";

const CreateRunBodySchema = z
  .object({
    charter: z.string().optional(),
    mode: RunModeSchema.optional(),
    targetBaseUrl: z.string().url().optional(),
    cycleId: z.string().uuid().optional(),
    routes: RouteScopeSchema.optional(),
    budget: RunBudgetSchema.optional(),
    profileId: z.string().uuid().optional(),
    recordVideo: z.boolean().optional(),
    routing: RoutingPreferenceSchema.optional(),
    allowedActions: AllowedActionsSchema.optional(),
    pillars: TestPillarsSchema.optional(),
    authProfile: AuthProfileNameSchema.optional(),
  })
  .superRefine((body, context) => {
    const mode = body.mode ?? "charter";
    const misuse = describeAllowedActionsMisuse(mode, body.allowedActions);
    if (misuse) {
      context.addIssue({ code: "custom", path: ["allowedActions"], message: misuse });
    }
    if (mode !== "smoke" && body.charter === undefined) {
      context.addIssue({ code: "custom", path: ["charter"], message: `charter is required when mode is ${mode}` });
    }
    if (isUnsupportedScriptedCharter(mode, body.charter)) {
      context.addIssue({ code: "custom", path: ["charter"], message: UNSUPPORTED_SCRIPTED_CHARTER_MESSAGE });
    }
  });

const CreateRunFromConfigBodySchema = z.object({
  config: z.string().min(1),
  cycleId: z.string().uuid().optional(),
});

interface StartedRunSummary {
  runId: string;
  status: Run["status"];
  charter: string;
}

class RunRequestRejectedError extends Error {}

async function startResolvedRequest(request: ResolvedRunRequest, cycleId: string | undefined, deps: AppDeps): Promise<Run> {
  const routingProblem = await describeRoutingProblem(deps, { mode: request.mode });
  if (routingProblem) {
    throw new RunRequestRejectedError(routingProblem);
  }
  if (isUnsupportedScriptedCharter(request.mode, request.charter)) {
    throw new RunRequestRejectedError(UNSUPPORTED_SCRIPTED_CHARTER_MESSAGE);
  }
  let targetBaseUrl = request.target;
  let effectiveDeps: AppDeps;
  if (request.profile) {
    if (!deps.targetProfileRepo) {
      throw new RunRequestRejectedError("target profiles are not configured on this server");
    }
    const overrides = await resolveProfileOverridesByReference(deps.targetProfileRepo, request.profile).catch((error: unknown) => {
      throw new RunRequestRejectedError(error instanceof Error ? error.message : String(error));
    });
    targetBaseUrl ??= overrides.baseUrl;
    effectiveDeps = { ...deps, ...overrides };
  } else {
    const activeProfile = await resolveActiveProfileForRequest(deps);
    targetBaseUrl ??= activeProfile.activeProfileBaseUrl;
    effectiveDeps = activeProfile.deps;
  }
  if (!targetBaseUrl) {
    throw new RunRequestRejectedError("no target: set target or profile in the run file, or activate a target profile");
  }

  return startRun(
    {
      charter: request.charter,
      mode: request.mode,
      routes: request.routes,
      budget: request.budget,
      recordVideo: request.recordVideo,
      allowedActions: request.allowedActions,
      targetBaseUrl,
      cycleId,
    },
    effectiveDeps,
  );
}

async function resolveCreateRunContext(profileId: string | undefined, deps: AppDeps): Promise<ResolvedActiveProfileRequest<AppDeps>> {
  if (profileId === undefined) {
    return resolveActiveProfileForRequest(deps);
  }
  if (!deps.targetProfileRepo) {
    throw new RunRequestRejectedError("target profiles are not configured on this server");
  }
  const overrides = await resolveProfileOverridesById(deps.targetProfileRepo, profileId).catch((error: unknown) => {
    throw new RunRequestRejectedError(error instanceof Error ? error.message : String(error));
  });
  return { activeProfileBaseUrl: overrides.baseUrl, deps: { ...deps, ...overrides } };
}

function rejectRunRequest(reply: FastifyReply, error: unknown, startedRuns: StartedRunSummary[]): FastifyReply {
  if (error instanceof RunCapacityError) {
    return reply.status(429).send({ error: error.message, runs: startedRuns });
  }
  if (error instanceof RunRequestRejectedError || error instanceof RunConfigError || error instanceof QuickLaunchRejectedError) {
    return reply.status(400).send({ error: error.message, runs: startedRuns });
  }
  throw error;
}

export function registerRunRoutes(app: FastifyInstance, deps: AppDeps): void {
  app.post("/runs", async (request, reply) => {
    const parsed = CreateRunBodySchema.safeParse(request.body);
    if (!parsed.success) {
      return reply.status(400).send({ error: "invalid request body", details: parsed.error.flatten() });
    }

    const { profileId, ...runFields } = parsed.data;
    try {
      const { activeProfileBaseUrl, deps: resolvedDeps } = await resolveCreateRunContext(profileId, deps);
      const targetBaseUrl = runFields.targetBaseUrl ?? activeProfileBaseUrl;
      if (!targetBaseUrl) {
        return reply.status(400).send({ error: "targetBaseUrl is required (no active target profile provides a default)" });
      }

      const mode = runFields.mode ?? "charter";
      const routingProblem = await describeRoutingProblem(deps, { mode, routing: runFields.routing });
      if (routingProblem) {
        return reply.status(400).send({ error: routingProblem });
      }
      const charter = runFields.charter ?? describeSmokeCharter(new URL(targetBaseUrl).host);
      const launchDeps = await applyQuickLaunchOptions(resolvedDeps, {
        targetBaseUrl,
        pillars: runFields.pillars,
        authProfile: runFields.authProfile,
      });
      const run = await startRun({ ...runFields, mode, charter, targetBaseUrl }, launchDeps);
      return reply.status(202).send({ runId: run.id, status: run.status, mode: run.mode });
    } catch (error) {
      return rejectRunRequest(reply, error, []);
    }
  });

  app.post("/runs/from-config", async (request, reply) => {
    const parsed = CreateRunFromConfigBodySchema.safeParse(request.body);
    if (!parsed.success) {
      return reply.status(400).send({ error: "invalid request body", details: parsed.error.flatten() });
    }
    if (!deps.runConfigDirectory) {
      return reply.status(404).send({ error: "run files are not configured on this server (set RUN_CONFIG_DIR)" });
    }

    const loaded = await loadRunFileByName(parsed.data.config, deps.runConfigDirectory).catch((error: unknown) => {
      if (error instanceof RunFileError) {
        return error;
      }
      throw error;
    });
    if (loaded instanceof RunFileError) {
      return reply.status(400).send({ error: loaded.message, details: loaded.formatErrors });
    }

    const startedRuns: StartedRunSummary[] = [];
    try {
      for (const resolvedRequest of loaded.requests) {
        const run = await startResolvedRequest(resolvedRequest, parsed.data.cycleId, deps);
        startedRuns.push({ runId: run.id, status: run.status, charter: run.charter });
      }
    } catch (error) {
      return rejectRunRequest(reply, error, startedRuns);
    }
    return reply.status(202).send({ runs: startedRuns });
  });
}
