import type { RouteScope, RunMode } from "@silly-rabbit/shared";
import { resolveCharter, type CharterNavConfig } from "./charter.js";
import type { CharterPlan, CharterStep } from "./types.js";

export interface ExplorationPlanInput {
  mode: RunMode;
  charter: string;
  nav?: CharterNavConfig;
  routes?: RouteScope;
}

const BASE_URL_ROOT_PATH = "";

function buildIncludedSteps(routes: RouteScope | undefined, alreadyPlanned: readonly CharterStep[]): CharterStep[] {
  const plannedPaths = new Set(alreadyPlanned.flatMap((step) => (step.kind === "navigate" ? [step.path] : [])));
  const includedSteps: CharterStep[] = [];
  for (const path of routes?.include ?? []) {
    if (!plannedPaths.has(path)) {
      plannedPaths.add(path);
      includedSteps.push({ kind: "navigate", path });
    }
  }
  return includedSteps;
}

export function resolveExplorationPlan(input: ExplorationPlanInput): CharterPlan {
  if (input.mode === "agent") {
    throw new Error("agent mode has no scripted plan; it is driven by the LLM agent");
  }
  if (input.mode === "smoke") {
    const rootStep: CharterStep = { kind: "navigate", path: BASE_URL_ROOT_PATH };
    return { name: "smoke", steps: [rootStep, ...buildIncludedSteps(input.routes, [rootStep])] };
  }

  const charterPlan = resolveCharter(input.charter, input.nav);
  const steps = [...charterPlan.steps, ...buildIncludedSteps(input.routes, charterPlan.steps)];
  if (steps.length === 0) {
    throw new Error("the charter names only destructive or unsupported routes; list them in routes.include to visit them deliberately");
  }
  return { ...charterPlan, steps };
}
