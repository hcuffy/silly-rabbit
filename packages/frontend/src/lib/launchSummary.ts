import { TEST_PILLAR_LABELS, type RoutingPreference, type TestPillar } from "@silly-rabbit/shared";
import { AUTO_ROUTING_LABEL, PROVIDER_LABELS } from "./providerLabels.js";

export interface LaunchSummaryInput {
  pillars: readonly TestPillar[];
  goal: string;
  routing: RoutingPreference;
  cheapestModel: string | undefined;
}

function describeProvider(routing: RoutingPreference, cheapestModel: string | undefined): string {
  if (routing !== "auto") {
    return `provider: ${PROVIDER_LABELS[routing]}`;
  }
  return cheapestModel ? `provider: ${AUTO_ROUTING_LABEL}, starting on ${cheapestModel}` : `provider: ${AUTO_ROUTING_LABEL}`;
}

export function describeLaunchSummary({ pillars, goal, routing, cheapestModel }: LaunchSummaryInput): string {
  const usesAgent = pillars.includes("features") && goal.trim().length > 0;
  const pillarText = pillars.length > 0 ? pillars.map((pillar) => TEST_PILLAR_LABELS[pillar]).join(", ") : "no pillars selected";
  return [usesAgent ? "Agent run toward your goal" : "Smoke audit", pillarText, describeProvider(routing, cheapestModel)].join(" · ");
}
