import { describeSmokeCharter, type AllowedActions, type RouteScope, type RunBudget, type RunMode } from "@silly-rabbit/shared";
import type { RabbitRun } from "./runFileSchema.js";

export interface ResolvedRunRequest {
  mode: RunMode;
  charter: string;
  target?: string;
  profile?: string;
  routes: RouteScope;
  budget: RunBudget;
  recordVideo?: boolean;
  allowedActions?: AllowedActions;
}

export function resolveRunFile(run: RabbitRun): ResolvedRunRequest[] {
  const shared = {
    mode: run.mode,
    target: run.target,
    profile: run.profile,
    routes: { include: run.routes?.include ?? [], exclude: run.routes?.exclude ?? [] },
    budget: { ...run.budget },
    recordVideo: run.recordVideo,
    allowedActions: run.allowedActions,
  };
  const charters = run.mode === "smoke" ? [describeSmokeCharter(run.name)] : (run.charters ?? []);
  return charters.map((charter) => ({ ...shared, charter }));
}
