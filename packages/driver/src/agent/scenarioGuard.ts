import { assertScenarioAllowsTarget, SafetyViolation, type AllowedActions } from "@silly-rabbit/shared";
import type { GuardEffectTarget } from "./guardLabels.js";

export function isTargetAllowlistActive(allowed: AllowedActions | undefined): boolean {
  return allowed?.targets !== undefined;
}

export function assertScenarioTargets(allowed: AllowedActions | undefined, targets: readonly GuardEffectTarget[] | undefined): void {
  if (!isTargetAllowlistActive(allowed)) {
    return;
  }
  if (targets === undefined || targets.length === 0) {
    throw new SafetyViolation(
      "SCENARIO_ALLOWLIST",
      "the action's target could not be identified, so it cannot be checked against the scenario's allowed targets",
    );
  }
  for (const target of targets) {
    assertScenarioAllowsTarget(allowed, { role: target.role, accessibleName: target.name });
  }
}
