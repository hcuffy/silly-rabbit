import { pillarsForRunMode, TEST_PILLAR_LABELS, type RoutingPreference, type TestPillar } from "@silly-rabbit/shared";
import type { LaunchMode } from "./launchDraft.js";
import { AUTO_ROUTING_LABEL, PROVIDER_LABELS } from "./providerLabels.js";

export interface LaunchSummaryInput {
  pillars: readonly TestPillar[];
  goal: string;
  routing: RoutingPreference;
  cheapestModel: string | undefined;
  mode?: LaunchMode;
}

function describeProvider(routing: RoutingPreference, cheapestModel: string | undefined): string {
  if (routing !== "auto") {
    return `provider: ${PROVIDER_LABELS[routing]}`;
  }
  return cheapestModel ? `provider: ${AUTO_ROUTING_LABEL}, starting on ${cheapestModel}` : `provider: ${AUTO_ROUTING_LABEL}`;
}

const EXPLICIT_MODE_LABELS = {
  charter: "Charter run",
  smoke: "Smoke audit",
  agent: "Agent run toward your goal",
} as const;

export function describeLaunchSummary({ pillars, goal, routing, cheapestModel, mode = "auto" }: LaunchSummaryInput): string {
  if (mode === "explorer") {
    return "Explorer run · finds one section of the app and decides what to test";
  }
  const usesAgent = pillars.includes("features") && goal.trim().length > 0;
  const automaticLabel = usesAgent ? "Agent run toward your goal" : "Smoke audit";
  const modeLabel = mode === "auto" ? automaticLabel : EXPLICIT_MODE_LABELS[mode];
  const runMode = mode === "auto" ? (usesAgent ? "agent" : "smoke") : mode;
  const runPillars = pillarsForRunMode(pillars, runMode);
  const pillarText = runPillars.length > 0 ? runPillars.map((pillar) => TEST_PILLAR_LABELS[pillar]).join(", ") : "no pillars selected";
  return [modeLabel, pillarText, describeProvider(routing, cheapestModel)].join(" · ");
}
