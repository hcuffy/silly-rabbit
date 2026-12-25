import type { LaunchDraft, LaunchMode } from "./launchDraft.js";
import { PROVIDER_LABELS } from "./providerLabels.js";

export const LAUNCH_MODE_LABELS: Record<LaunchMode, string> = {
  auto: "Automatic — smoke audit, or an agent run when you give a goal",
  charter: "Charter — follow a plain-language instruction",
  smoke: "Smoke — visit the target and any listed routes, no charter needed",
  agent: "Agent — an AI navigates by accessibility snapshot, then a script verifies the end state",
  explorer: "Explorer — find one section by description and decide what to test",
};

export interface AdvancedOverrideNames {
  profileName: string | undefined;
  cycleName: string | undefined;
}

function describeMode(mode: LaunchMode): string {
  return LAUNCH_MODE_LABELS[mode].split(" — ")[0] ?? mode;
}

export function describeAdvancedOverrides(draft: LaunchDraft, names: AdvancedOverrideNames): string[] {
  const isExplorer = draft.mode === "explorer";
  const ignoresGoal = isExplorer || draft.mode === "smoke" || (draft.mode === "auto" && !draft.pillars.includes("features"));
  const usesGoal = !ignoresGoal && draft.goal.trim().length > 0;
  const overrides = [
    draft.mode !== "auto" && `Mode: ${describeMode(draft.mode)}`,
    usesGoal && (draft.mode === "charter" ? "Charter set" : "Goal set"),
    !isExplorer && draft.profileId && `Profile: ${names.profileName ?? "selected"}`,
    !isExplorer && draft.routing !== "auto" && `Provider: ${PROVIDER_LABELS[draft.routing]}`,
    !isExplorer &&
      draft.recordVideo !== undefined &&
      draft.recordVideo !== draft.pillars.includes("uiux") &&
      `Video ${draft.recordVideo ? "on" : "off"}`,
    draft.cycleId && `Cycle: ${names.cycleName ?? "selected"}`,
  ];
  return overrides.filter((override): override is string => typeof override === "string" && override.length > 0);
}
